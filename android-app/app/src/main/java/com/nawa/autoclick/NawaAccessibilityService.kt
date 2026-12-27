package com.nawa.autoclick

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Base64
import android.util.DisplayMetrics
import android.view.Display
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/**
 * Native autonomous Accessibility Service exclusively for Nawa.
 * Connects directly to /api/android-bridge/ endpoints with zero Termux, ADB, or Shizuku required.
 */
class NawaAccessibilityService : AccessibilityService() {

    private val worker = Executors.newSingleThreadExecutor()
    private val visionPushWorker = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val running = AtomicBoolean(false)
    private val lastAutoPushMs = java.util.concurrent.atomic.AtomicLong(0L)
    private val lastShotMs = java.util.concurrent.atomic.AtomicLong(0L)
    @Volatile private var lastPushedPkg: String = ""
    @Volatile var lastScreenshotStatus: String = "idle"
        private set
    @Volatile var lastSubmitSucceeded: Boolean = false
        private set

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        startPollingLoop()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val pkg = event.packageName?.toString().orEmpty()
        if (pkg.isEmpty() || pkg == packageName || pkg == "com.android.systemui") return
        val type = event.eventType
        val isWindowChange = type == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
        val pkgChanged = pkg != lastPushedPkg
        if (!isWindowChange && !pkgChanged) return
        if (!BridgeConfig.getVisionAlwaysOn(this)) return
        val now = System.currentTimeMillis()
        val prev = lastAutoPushMs.get()
        if (!pkgChanged && now - prev < 1800L) return
        if (!lastAutoPushMs.compareAndSet(prev, now)) return
        lastPushedPkg = pkg
        visionPushWorker.execute {
            try {
                sleepQuietly(350)
                uploadScreenSnapshot(BridgeConfig.getServerUrl(this))
            } catch (_: Throwable) {}
        }
    }

    override fun onInterrupt() {
        // No-op
    }

    override fun onDestroy() {
        running.set(false)
        if (instance === this) instance = null
        worker.shutdownNow()
        visionPushWorker.shutdownNow()
        super.onDestroy()
    }

    private fun startPollingLoop() {
        if (!running.compareAndSet(false, true)) return
        worker.execute {
            val model = URLEncoder.encode(Build.MODEL ?: "Android", "UTF-8")
            val androidVer = URLEncoder.encode(Build.VERSION.RELEASE ?: "unknown", "UTF-8")
            while (running.get() && !Thread.currentThread().isInterrupted) {
                try {
                    val baseUrl = BridgeConfig.getServerUrl(this)
                    val pollUrl = "$baseUrl/api/android-bridge/poll?backend=accessibility&model=$model&android=$androidVer"
                    val body = httpGet(pollUrl)
                    if (!body.isNullOrBlank()) {
                        val json = JSONObject(body)
                        val cmds = json.optJSONArray("commands") ?: JSONArray()
                        for (i in 0 until cmds.length()) {
                            val cmd = cmds.getJSONObject(i)
                            executeOneCommand(baseUrl, cmd)
                        }
                    }
                } catch (_: Throwable) {
                    // Keep polling silently even during brief network drops
                }
                try {
                    Thread.sleep(850)
                } catch (_: InterruptedException) {
                    break
                }
            }
            running.set(false)
        }
    }

    private fun resolveCmdCoord(cmd: JSONObject, rawKey: String, normKey: String, maxPx: Int): Float {
        if (cmd.has(normKey) && !cmd.isNull(normKey)) {
            val nv = cmd.optDouble(normKey, Double.NaN)
            if (!nv.isNaN() && nv >= 0.0) {
                val frac = if (nv > 0.0 && nv < 1.0) nv else nv.coerceIn(0.0, 1000.0) / 1000.0
                return (frac * maxPx).toFloat().coerceIn(6f, (maxPx - 6).toFloat())
            }
        }
        val raw = cmd.optDouble(rawKey, Double.NaN)
        if (!raw.isNaN() && raw >= 0.0) {
            val scaled = if (raw > 0.0 && raw < 1.0) raw * maxPx else raw
            return scaled.toFloat().coerceIn(6f, (maxPx - 6).toFloat())
        }
        return -1f
    }

    private fun executeOneCommand(baseUrl: String, cmd: JSONObject) {
        val id = cmd.optString("id", "")
        if (id.isBlank()) return
        val action = cmd.optString("action", "")
        var ok = false
        var resultMsg = ""
        val (rw, rh) = getRealScreenSize()

        try {
            when (action) {
                "tap" -> {
                    val x = resolveCmdCoord(cmd, "x", "xNorm", rw)
                    val y = resolveCmdCoord(cmd, "y", "yNorm", rh)
                    ok = x >= 0 && y >= 0 && performTapNow(x, y, cmd.optString("note", "ضغط").ifBlank { "ضغط" })
                    resultMsg = if (ok) "tapped ($x,$y)" else "tap failed"
                }
                "double_tap" -> {
                    val x = resolveCmdCoord(cmd, "x", "xNorm", rw)
                    val y = resolveCmdCoord(cmd, "y", "yNorm", rh)
                    val first = x >= 0 && y >= 0 && performTapNow(x, y, "ضغط مزدوج")
                    Thread.sleep(85)
                    val second = first && performTapNow(x, y, "ضغط مزدوج")
                    ok = second
                    resultMsg = if (ok) "double_tapped ($x,$y)" else "double_tap failed"
                }
                "long_press" -> {
                    val target = cmd.optString("text", "").trim()
                    val dur = cmd.optLong("durationMs", 780L).coerceIn(550L, 3500L)
                    val x = resolveCmdCoord(cmd, "x", "xNorm", rw)
                    val y = resolveCmdCoord(cmd, "y", "yNorm", rh)
                    if (x >= 0 && y >= 0) {
                        ok = performLongPressNow(x, y, dur, target.ifBlank { "ضغط مطوّل" })
                        resultMsg = if (ok) "long_pressed ($x,$y)" else "long_press failed"
                    } else if (target.isNotEmpty()) {
                        val hitLabel = longPressTextNow(target, dur)
                        ok = hitLabel != null
                        resultMsg = if (hitLabel != null) "long_pressed_text: $hitLabel" else "element not found: $target"
                    } else {
                        ok = false
                        resultMsg = "long_press missing coords/text"
                    }
                }
                "tap_text" -> {
                    val target = cmd.optString("text", "")
                    val hit = findBestNodeByText(target)
                    if (hit != null) {
                        val clicked = tryClickNodeOrTap(hit.first, hit.second, hit.third, hit.fourth)
                        ok = clicked
                        resultMsg = if (clicked) "tapped_text: ${hit.fourth}" else "tap_text failed: $target"
                    } else {
                        ok = false
                        resultMsg = "element not found: $target"
                    }
                }
                "swipe" -> {
                    val x1 = resolveCmdCoord(cmd, "x", "xNorm", rw)
                    val y1 = resolveCmdCoord(cmd, "y", "yNorm", rh)
                    val x2 = resolveCmdCoord(cmd, "x2", "x2Norm", rw)
                    val y2 = resolveCmdCoord(cmd, "y2", "y2Norm", rh)
                    val dur = cmd.optLong("durationMs", 280L).coerceIn(80L, 4000L)
                    ok = x1 >= 0 && y1 >= 0 && x2 >= 0 && y2 >= 0 && performSwipeNow(x1, y1, x2, y2, dur, "سحب")
                    resultMsg = if (ok) "swiped" else "swipe failed"
                }
                "scroll_down" -> {
                    ok = scrollDirectionNow("down", cmd.optLong("durationMs", 360L))
                    resultMsg = if (ok) "scrolled_down" else "scroll_down failed"
                }
                "scroll_up" -> {
                    ok = scrollDirectionNow("up", cmd.optLong("durationMs", 360L))
                    resultMsg = if (ok) "scrolled_up" else "scroll_up failed"
                }
                "scroll_left" -> {
                    ok = scrollDirectionNow("left", cmd.optLong("durationMs", 360L))
                    resultMsg = if (ok) "scrolled_left" else "scroll_left failed"
                }
                "scroll_right" -> {
                    ok = scrollDirectionNow("right", cmd.optLong("durationMs", 360L))
                    resultMsg = if (ok) "scrolled_right" else "scroll_right failed"
                }
                "search" -> {
                    val q = cmd.optString("text", "").trim()
                    ok = q.isNotEmpty() && searchInScreenNow(q)
                    resultMsg = if (ok) "searched: $q" else "search failed: $q"
                }
                "submit", "enter" -> {
                    ok = submitNow()
                    resultMsg = if (ok) "submitted" else "submit failed"
                }
                "text" -> {
                    val txt = cmd.optString("text", "")
                    val submit = cmd.optBoolean("submit", false)
                    ok = typeTextNative(txt, submit)
                    resultMsg = if (ok) "typed native UTF-8 text" else "no editable field found"
                }
                "key" -> {
                    val code = cmd.optInt("keyCode", 0)
                    ok = performGlobalActionByKey(code)
                    resultMsg = if (ok) "key $code" else "key failed: $code"
                }
                "open_app_drawer" -> {
                    ok = openAppDrawerNow()
                    resultMsg = if (ok) "opened app drawer" else "app drawer failed"
                }
                "open_browser" -> {
                    val url = cmd.optString("url", "https://www.google.com").ifBlank { "https://www.google.com" }
                    ok = openBrowserNow(url)
                    resultMsg = if (ok) "opened browser" else "browser open failed"
                }
                "open_settings" -> {
                    val section = cmd.optString("text", "")
                    ok = openSettingsNow(section)
                    resultMsg = if (ok) "opened settings $section".trim() else "settings failed"
                }
                "quick_settings" -> {
                    ok = performGlobalAction(GLOBAL_ACTION_QUICK_SETTINGS)
                    resultMsg = if (ok) "opened quick settings" else "quick settings failed"
                }
                "lock_screen" -> {
                    ok = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN)
                    } else {
                        false
                    }
                    resultMsg = if (ok) "screen locked" else "lock screen requires Android 9+"
                }
                "launch_app" -> {
                    val appName = cmd.optString("text", "").ifBlank { cmd.optString("packageName", "") }
                    val launchedLabel = openAppVisuallyNow(appName)
                    ok = launchedLabel != null
                    resultMsg = if (ok) "opened visually $launchedLabel" else "app not found: $appName"
                }
                "launch" -> {
                    val pkg = cmd.optString("packageName", "")
                    val labelHint = cmd.optString("text", "")
                    val openedLabel = openAppVisuallyNow(labelHint.ifBlank { pkg })
                    if (openedLabel != null) {
                        ok = true
                        resultMsg = "opened visually $openedLabel"
                    } else {
                        val launchIntent = packageManager.getLaunchIntentForPackage(pkg)
                        if (launchIntent != null) {
                            launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            startActivity(launchIntent)
                            ok = true
                            resultMsg = "launched $pkg"
                        } else {
                            ok = false
                            resultMsg = "package not installed: $pkg"
                        }
                    }
                }
                "open_url" -> {
                    val rawUrl = cmd.optString("url", "")
                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(rawUrl)).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(intent)
                    ok = true
                    resultMsg = "opened $rawUrl"
                }
                "uninstall" -> {
                    val pkg = cmd.optString("packageName", "")
                    val intent = Intent(Intent.ACTION_DELETE, Uri.parse("package:$pkg")).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(intent)
                    ok = true
                    resultMsg = "opened uninstall dialog for $pkg"
                }
                "app_info" -> {
                    val pkg = cmd.optString("packageName", "")
                    val intent = Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:$pkg")
                    ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                    startActivity(intent)
                    ok = true
                    resultMsg = "opened app info for $pkg"
                }
                "wait" -> {
                    val ms = cmd.optLong("durationMs", 1000L).coerceIn(200L, 6000L)
                    Thread.sleep(ms)
                    ok = true
                    resultMsg = "waited ${ms}ms"
                }
                "read_screen" -> {
                    uploadScreenSnapshot(baseUrl)
                    ok = true
                    resultMsg = "screen uploaded"
                }
                "screenshot" -> {
                    ok = uploadScreenshot(baseUrl)
                    resultMsg = if (ok) "screenshot uploaded" else "screenshot unavailable (requires Android 11+)"
                }
                else -> {
                    ok = false
                    resultMsg = "unsupported action: $action"
                }
            }
        } catch (err: Throwable) {
            ok = false
            resultMsg = err.message ?: err.javaClass.simpleName
        }

        // Automatically refresh live screen tree after mutating actions so Nawa immediately sees the result
        when (action) {
            "launch", "launch_app", "open_url", "open_browser", "open_settings", "open_app_drawer", "uninstall", "app_info" -> {
                sleepQuietly(1400)
                uploadScreenSnapshot(baseUrl)
            }
            "tap", "tap_text", "double_tap", "long_press", "swipe", "scroll_down", "scroll_up", "scroll_left", "scroll_right", "text", "search", "submit", "enter", "key", "quick_settings", "wait" -> {
                sleepQuietly(650)
                uploadScreenSnapshot(baseUrl)
            }
        }

        val ack = JSONObject()
            .put("id", id)
            .put("ok", ok)
            .put("result", resultMsg.take(500))
        httpPostJson("$baseUrl/api/android-bridge/ack", ack.toString())
    }

    fun performGlobalActionByKey(code: Int): Boolean {
        if (code == 66 || code == 84) {
            return submitActiveInput()
        }
        val label = when (code) {
            3 -> "الشاشة الرئيسية"
            4 -> "رجوع"
            187 -> "التطبيقات الحديثة"
            83 -> "الإشعارات"
            else -> "زر النظام"
        }
        NawaVisualCursor.showStatus(this, label, 1200L)
        return when (code) {
            3 -> performGlobalAction(GLOBAL_ACTION_HOME)
            4 -> performGlobalAction(GLOBAL_ACTION_BACK)
            187 -> performGlobalAction(GLOBAL_ACTION_RECENTS)
            83 -> performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS)
            else -> performGlobalAction(GLOBAL_ACTION_BACK)
        }
    }

    fun openQuickSettingsNow(): Boolean {
        NawaVisualCursor.showStatus(this, "فتح الضبط السريع", 1200L)
        return performGlobalAction(GLOBAL_ACTION_QUICK_SETTINGS)
    }

    fun lockScreenNow(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            NawaVisualCursor.showStatus(this, "قفل الشاشة", 1000L)
            performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN)
        } else {
            false
        }
    }

    fun scrollNow(down: Boolean): Boolean {
        return scrollDirectionNow(if (down) "down" else "up")
    }

    fun scrollDirectionNow(direction: String, durationMs: Long = 380L): Boolean {
        val (rw, rh) = getRealScreenSize()
        val w = rw.toFloat()
        val h = rh.toFloat()
        val cx = w / 2f
        val cy = h / 2f
        val dur = durationMs.coerceIn(220L, 1200L)
        return when (direction.lowercase()) {
            "up" -> performSwipe(cx, h * 0.26f, cx, h * 0.76f, dur, "تمرير للأعلى")
            "left" -> performSwipe(w * 0.18f, cy, w * 0.82f, cy, dur, "تمرير لليسار")
            "right" -> performSwipe(w * 0.82f, cy, w * 0.18f, cy, dur, "تمرير لليمين")
            else -> performSwipe(cx, h * 0.76f, cx, h * 0.26f, dur, "تمرير للأسفل")
        }
    }

    fun tapTextNow(target: String): String? {
        val hit = findBestNodeByText(target) ?: return null
        return if (tryClickNodeOrTap(hit.first, hit.second, hit.third, hit.fourth)) hit.fourth else null
    }

    fun typeTextNow(text: String, submit: Boolean = false): Boolean {
        return typeTextNative(text, submit)
    }

    fun searchInScreenNow(query: String): Boolean {
        val clean = query.trim()
        if (clean.isEmpty()) return false
        lastSubmitSucceeded = false
        return typeTextNative(clean, submit = true)
    }

    fun getRealScreenSize(): Pair<Int, Int> {
        return try {
            val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val b = wm.maximumWindowMetrics.bounds
                Pair(b.width().coerceAtLeast(1), b.height().coerceAtLeast(1))
            } else {
                val dm = DisplayMetrics()
                @Suppress("DEPRECATION")
                wm.defaultDisplay.getRealMetrics(dm)
                Pair(dm.widthPixels.coerceAtLeast(1), dm.heightPixels.coerceAtLeast(1))
            }
        } catch (_: Throwable) {
            val dm = resources.displayMetrics
            Pair(dm.widthPixels.coerceAtLeast(1), dm.heightPixels.coerceAtLeast(1))
        }
    }

    private fun findClickableNodeAt(x: Float, y: Float): AccessibilityNodeInfo? {
        val root = getTargetAppRoot() ?: return null
        var bestNode: AccessibilityNodeInfo? = null
        var bestArea = Int.MAX_VALUE
        val rect = Rect()
        val xi = x.toInt()
        val yi = y.toInt()
        fun walk(node: AccessibilityNodeInfo?) {
            if (node == null) return
            node.getBoundsInScreen(rect)
            if (rect.contains(xi, yi)) {
                val area = (rect.width().coerceAtLeast(1)) * (rect.height().coerceAtLeast(1))
                if (node.isClickable && area < bestArea) {
                    bestArea = area
                    bestNode = node
                }
                for (i in 0 until node.childCount) {
                    walk(node.getChild(i))
                }
            }
        }
        walk(root)
        return bestNode
    }

    private fun snapToSmallClickableCenter(x: Float, y: Float, maxRadiusPx: Float = 18f): Pair<Float, Float> {
        val (rw, rh) = getRealScreenSize()
        val roots = getTargetAppWindows()
        if (roots.isEmpty()) return Pair(x, y)
        val rect = Rect()
        val xi = x.toInt()
        val yi = y.toInt()
        val maxRadSq = maxRadiusPx * maxRadiusPx
        var insideBestArea = Int.MAX_VALUE
        var insideBest: Pair<Float, Float>? = null
        var nearBestDistSq = Float.MAX_VALUE
        var nearBestArea = Int.MAX_VALUE
        var nearBest: Pair<Float, Float>? = null
        var visited = 0

        fun walk(node: AccessibilityNodeInfo?, depth: Int) {
            if (node == null || depth > 28 || visited > 550) return
            visited++
            if (!node.isVisibleToUser) return
            node.getBoundsInScreen(rect)
            val nw = rect.width()
            val nh = rect.height()
            if (nw <= 0 || nh <= 0 || rect.right <= 0 || rect.bottom <= 0 || rect.left >= rw || rect.top >= rh) {
                return
            }
            val isClickableSmall = (node.isClickable || node.isLongClickable) &&
                nw in 16..140 && nh in 16..115 &&
                node.className?.toString()?.contains("WebView", ignoreCase = true) != true
            if (isClickableSmall) {
                val area = nw * nh
                if (rect.contains(xi, yi)) {
                    if (area < insideBestArea) {
                        insideBestArea = area
                        insideBest = Pair(rect.exactCenterX(), rect.exactCenterY())
                    }
                } else {
                    val dx = when {
                        x < rect.left -> rect.left - x
                        x > rect.right -> x - rect.right
                        else -> 0f
                    }
                    val dy = when {
                        y < rect.top -> rect.top - y
                        y > rect.bottom -> y - rect.bottom
                        else -> 0f
                    }
                    val distSq = dx * dx + dy * dy
                    if (distSq <= maxRadSq && (distSq < nearBestDistSq - 4f || (kotlin.math.abs(distSq - nearBestDistSq) <= 4f && area < nearBestArea))) {
                        nearBestDistSq = distSq
                        nearBestArea = area
                        nearBest = Pair(rect.exactCenterX(), rect.exactCenterY())
                    }
                }
            }
            val count = node.childCount
            for (i in 0 until count) {
                walk(node.getChild(i), depth + 1)
            }
        }

        for (root in roots) {
            walk(root, 0)
        }
        // Only snap when (x, y) is strictly INSIDE a small clickable control — NEVER pull a tap sideways onto a neighbor icon!
        return insideBest ?: Pair(x, y)
    }

    fun performTapNow(x: Float, y: Float, label: String = "ضغط"): Boolean {
        val (rw, rh) = getRealScreenSize()
        val rawX = x.coerceIn(6f, (rw - 6).toFloat())
        val rawY = y.coerceIn(6f, (rh - 6).toFloat())
        val snapped = snapToSmallClickableCenter(rawX, rawY)
        val sx = snapped.first.coerceIn(6f, (rw - 6).toFloat())
        val sy = snapped.second.coerceIn(6f, (rh - 6).toFloat())
        if (performTap(sx, sy, 65L, label)) {
            return true
        }
        // Fallback: if gesture dispatch fails or is blocked, click the smallest clickable node at (x, y)
        val node = findClickableNodeAt(sx, sy)
        if (node != null && node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
            return true
        }
        return false
    }

    fun performLongPressNow(x: Float, y: Float, durationMs: Long = 780L, label: String = "ضغط مطوّل"): Boolean {
        val (rw, rh) = getRealScreenSize()
        val rawX = x.coerceIn(6f, (rw - 6).toFloat())
        val rawY = y.coerceIn(6f, (rh - 6).toFloat())
        val snapped = snapToSmallClickableCenter(rawX, rawY)
        val sx = snapped.first.coerceIn(6f, (rw - 6).toFloat())
        val sy = snapped.second.coerceIn(6f, (rh - 6).toFloat())
        val holdMs = durationMs.coerceIn(600L, 3500L)
        val displayLabel = if (label.isNotBlank() && label != "ضغط مطوّل") "ضغط مطوّل: ${label.take(20)}" else "ضغط مطوّل..."
        NawaVisualCursor.showLongPress(this, sx, sy, displayLabel, holdMs)
        val path = Path().apply { moveTo(sx, sy) }
        val stroke = GestureDescription.StrokeDescription(path, 0, holdMs)
        val gesture = GestureDescription.Builder().addStroke(stroke).build()
        if (dispatchGestureBlocking(gesture)) {
            sleepQuietly(480)
            return true
        }
        // Fallback: try node-level ACTION_LONG_CLICK climbing up parent hierarchy
        var cur: AccessibilityNodeInfo? = findClickableNodeAt(sx, sy)
        var hops = 0
        while (cur != null && hops < 4) {
            if (cur.isLongClickable && cur.performAction(AccessibilityNodeInfo.ACTION_LONG_CLICK)) {
                sleepQuietly(480)
                return true
            }
            cur = cur.parent
            hops++
        }
        return false
    }

    fun longPressTextNow(rawTarget: String, durationMs: Long = 780L): String? {
        val hit = findBestNodeByText(rawTarget) ?: return null
        val ok = performLongPressNow(hit.second, hit.third, durationMs, hit.fourth)
        return if (ok) hit.fourth else null
    }

    fun performSwipeNow(x1: Float, y1: Float, x2: Float, y2: Float, durationMs: Long = 460L, label: String = "سحب"): Boolean {
        val (rw, rh) = getRealScreenSize()
        val sx1 = x1.coerceIn(6f, (rw - 6).toFloat())
        val sy1 = y1.coerceIn(6f, (rh - 6).toFloat())
        val sx2 = x2.coerceIn(6f, (rw - 6).toFloat())
        val sy2 = y2.coerceIn(6f, (rh - 6).toFloat())
        return performSwipe(sx1, sy1, sx2, sy2, durationMs, label)
    }

    fun submitNow(): Boolean {
        return submitActiveInput()
    }

    fun openAppDrawerNow(): Boolean {
        try {
            val allAppsIntent = Intent(Intent.ACTION_ALL_APPS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            if (allAppsIntent.resolveActivity(packageManager) != null) {
                startActivity(allAppsIntent)
                return true
            }
        } catch (_: Throwable) {}
        val wentHome = performGlobalAction(GLOBAL_ACTION_HOME)
        sleepQuietly(380)
        val dm = resources.displayMetrics
        val cx = dm.widthPixels / 2f
        val swiped = performSwipe(cx, dm.heightPixels * 0.86f, cx, dm.heightPixels * 0.22f, 340L)
        return swiped || wentHome
    }

    fun openBrowserNow(url: String = "https://www.google.com"): Boolean {
        return try {
            val browserIntent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(browserIntent)
            true
        } catch (_: Throwable) {
            try {
                val catIntent = Intent(Intent.ACTION_MAIN).apply {
                    addCategory(Intent.CATEGORY_APP_BROWSER)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(catIntent)
                true
            } catch (_: Throwable) {
                false
            }
        }
    }

    fun openSettingsNow(rawSection: String): Boolean {
        val sec = normArabic(rawSection)
        val action = when {
            sec.contains("واي فاي") || sec.contains("wifi") || sec.contains("شبكه") || sec.contains("انترنت") -> Settings.ACTION_WIFI_SETTINGS
            sec.contains("بلوتوث") || sec.contains("bluetooth") -> Settings.ACTION_BLUETOOTH_SETTINGS
            sec.contains("شاشه") || sec.contains("اضاءه") || sec.contains("سطوع") || sec.contains("display") -> Settings.ACTION_DISPLAY_SETTINGS
            sec.contains("صوت") || sec.contains("نغمه") || sec.contains("sound") -> Settings.ACTION_SOUND_SETTINGS
            sec.contains("تطبيقات") || sec.contains("برامج") || sec.contains("apps") -> Settings.ACTION_APPLICATION_SETTINGS
            sec.contains("وصول") || sec.contains("تسهيل") || sec.contains("accessibility") -> Settings.ACTION_ACCESSIBILITY_SETTINGS
            sec.contains("بطاريه") || sec.contains("battery") -> Settings.ACTION_BATTERY_SAVER_SETTINGS
            sec.contains("تخزين") || sec.contains("مساحه") || sec.contains("storage") -> Settings.ACTION_INTERNAL_STORAGE_SETTINGS
            else -> Settings.ACTION_SETTINGS
        }
        return try {
            val intent = Intent(action).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
            startActivity(intent)
            true
        } catch (_: Throwable) {
            false
        }
    }

    fun launchAppByQuery(rawQuery: String): String? {
        val q = normArabic(rawQuery)
            .replace(Regex("^(?:تطبيق|برنامج|لعبه|اللعبه|التطبيق|البرنامج)\\s+"), "")
            .trim()
        if (q.isEmpty()) return null
        val pm = packageManager
        val direct = pm.getLaunchIntentForPackage(rawQuery.trim())
        if (direct != null) {
            direct.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            startActivity(direct)
            return rawQuery.trim()
        }
        val mainIntent = Intent(Intent.ACTION_MAIN, null).apply {
            addCategory(Intent.CATEGORY_LAUNCHER)
        }
        val apps = try { pm.queryIntentActivities(mainIntent, 0) } catch (_: Throwable) { emptyList() }
        val qNoSpace = q.replace(" ", "")
        var bestPkg: String? = null
        var bestLabel: String? = null
        var bestScore = 0
        for (ri in apps) {
            val label = try { ri.loadLabel(pm).toString() } catch (_: Throwable) { continue }
            val ln = normArabic(label)
            val lnNoSpace = ln.replace(" ", "")
            val pkg = ri.activityInfo?.packageName ?: continue
            val pn = pkg.lowercase()
            val words = ln.split(" ").filter { it.isNotEmpty() }
            val pkgLast = pn.substringAfterLast(".")
            val score = when {
                ln == q || lnNoSpace == qNoSpace -> 100
                ln.startsWith(q) || lnNoSpace.startsWith(qNoSpace) -> 90
                words.any { it == q } -> 85
                words.any { it.startsWith(q) && q.length >= 2 } -> 78
                ln.contains(q) || lnNoSpace.contains(qNoSpace) -> 72
                pkgLast == qNoSpace || (qNoSpace.length >= 3 && pkgLast.startsWith(qNoSpace)) -> 68
                q.length >= 3 && ln.length >= 3 && q.contains(ln) -> 58
                qNoSpace.length >= 3 && pn.contains(qNoSpace) -> 52
                else -> 0
            }
            if (score > bestScore) {
                bestScore = score
                bestPkg = pkg
                bestLabel = label
            }
        }
        if (bestPkg != null && bestScore >= 52) {
            val intent = pm.getLaunchIntentForPackage(bestPkg) ?: return null
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            startActivity(intent)
            return bestLabel ?: bestPkg
        }
        return null
    }

    private fun resolveAppInfoByQuery(rawQuery: String): Pair<String, String>? {
        val q = normArabic(rawQuery)
            .replace(Regex("^(?:تطبيق|برنامج|لعبه|اللعبه|التطبيق|البرنامج|متصفح)\\s+"), "")
            .trim()
        val pm = packageManager
        try {
            val info = pm.getApplicationInfo(rawQuery.trim(), 0)
            val lbl = pm.getApplicationLabel(info).toString()
            return Pair(rawQuery.trim(), lbl)
        } catch (_: Throwable) {}
        if (q.isEmpty()) return null
        val mainIntent = Intent(Intent.ACTION_MAIN, null).apply {
            addCategory(Intent.CATEGORY_LAUNCHER)
        }
        val apps = try { pm.queryIntentActivities(mainIntent, 0) } catch (_: Throwable) { emptyList() }
        val qNoSpace = q.replace(" ", "")
        var bestPkg: String? = null
        var bestLabel: String? = null
        var bestScore = 0
        for (ri in apps) {
            val label = try { ri.loadLabel(pm).toString() } catch (_: Throwable) { continue }
            val ln = normArabic(label)
            val lnNoSpace = ln.replace(" ", "")
            val pkg = ri.activityInfo?.packageName ?: continue
            val pn = pkg.lowercase()
            val words = ln.split(" ").filter { it.isNotEmpty() }
            val pkgLast = pn.substringAfterLast(".")
            val score = when {
                ln == q || lnNoSpace == qNoSpace -> 100
                ln.startsWith(q) || lnNoSpace.startsWith(qNoSpace) -> 90
                words.any { it == q } -> 85
                words.any { it.startsWith(q) && q.length >= 2 } -> 78
                ln.contains(q) || lnNoSpace.contains(qNoSpace) -> 72
                pkgLast == qNoSpace || (qNoSpace.length >= 3 && pkgLast.startsWith(qNoSpace)) -> 68
                q.length >= 3 && ln.length >= 3 && q.contains(ln) -> 58
                qNoSpace.length >= 3 && pn.contains(qNoSpace) -> 52
                else -> 0
            }
            if (score > bestScore) {
                bestScore = score
                bestPkg = pkg
                bestLabel = label
            }
        }
        return if (bestPkg != null && bestScore >= 52) Pair(bestPkg, bestLabel ?: rawQuery) else null
    }

    private fun isLauncherPackage(pkg: String): Boolean {
        if (pkg.isBlank()) return false
        val p = pkg.lowercase()
        if (p.contains("launcher") || p.contains("trebuchet") || p.contains("quickstep") || p.contains("home") || p.contains("nexuslauncher")) {
            return true
        }
        return try {
            val homeIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
            val ri = packageManager.resolveActivity(homeIntent, 0)
            ri?.activityInfo?.packageName == pkg
        } catch (_: Throwable) {
            false
        }
    }

    fun isCurrentlyOnLauncher(): Boolean = isLauncherPackage(getCurrentAppPackage())

    private fun isSearchChromeNode(node: AccessibilityNodeInfo): Boolean {
        if (node.isEditable) return true
        val rid = node.viewIdResourceName?.substringAfterLast("/")?.lowercase().orEmpty()
        return rid.contains("search_src_text") ||
            rid.contains("search_bar") ||
            rid.contains("search_box") ||
            rid.contains("search_plate") ||
            rid.contains("edit_query") ||
            rid == "query" ||
            rid == "search_input"
    }

    private fun findAppIconNodeOnScreen(root: AccessibilityNodeInfo?, candidates: List<String>, excludeSearchBar: Boolean = true): NodeMatch? {
        if (root == null) return null
        val qs = candidates.map { normArabic(it) }.filter { it.length >= 2 }.distinct()
        if (qs.isEmpty()) return null
        val (rw, rh) = getRealScreenSize()
        var best: NodeMatch? = null
        fun walk(node: AccessibilityNodeInfo?) {
            if (node == null) return
            if (node.isVisibleToUser && !(excludeSearchBar && isSearchChromeNode(node))) {
                val text = node.text?.toString()?.trim().orEmpty()
                val desc = node.contentDescription?.toString()?.trim().orEmpty()
                val tn = normArabic(text)
                val dn = normArabic(desc)
                val isFolderLike = tn.contains("مجلد") || dn.contains("مجلد") || tn.contains("folder") || dn.contains("folder") ||
                    (node.viewIdResourceName?.lowercase()?.contains("folder") == true)
                val rect = Rect()
                node.getBoundsInScreen(rect)
                val validBounds = !rect.isEmpty &&
                    rect.width() in 24..(rw * 0.92).toInt() &&
                    rect.height() in 24..(rh * 0.30).toInt() &&
                    rect.centerX() in 1 until rw &&
                    rect.centerY() in 1 until rh
                if (validBounds && !(isFolderLike && tn != dn && !qs.any { tn == it })) {
                    var score = 0
                    for (q in qs) {
                        val s = when {
                            tn == q || dn == q -> 125
                            (tn.isNotEmpty() && tn.startsWith(q)) || (dn.isNotEmpty() && dn.startsWith(q)) -> 98
                            tn.contains(q) || (!isFolderLike && dn.contains(q)) -> 78
                            else -> 0
                        }
                        if (s > score) score = s
                    }
                    if (score > 0 && !(isFolderLike && score < 120)) {
                        if (node.isClickable) score += 16
                        else if (node.parent?.isClickable == true) score += 10
                        val label = text.ifEmpty { desc }
                        val cand = NodeMatch(score, node, rect.centerX().toFloat(), rect.centerY().toFloat(), label)
                        if (best == null || cand.score > best!!.score) {
                            best = cand
                        }
                    }
                }
            }
            for (i in 0 until node.childCount) {
                walk(node.getChild(i))
            }
        }
        walk(root)
        return best
    }

    private fun findHomeFolderNodes(root: AccessibilityNodeInfo?, candidates: List<String>): List<NodeMatch> {
        if (root == null) return emptyList()
        val qs = candidates.map { normArabic(it) }.filter { it.length >= 2 }.distinct()
        val (rw, rh) = getRealScreenSize()
        val commonFolderWords = listOf(
            "مجلد", "ملف", "العاب", "ألعاب", "games", "google", "جوجل", "قوقل",
            "تواصل", "social", "ادوات", "أدوات", "tools", "تطبيقات", "apps",
            "ميديا", "media", "فيديو", "موسيقى", "عمل", "شغل", "work", "ترفيه",
            "متصفح", "browser", "اخرى", "أخرى", "more", "folder", "utilities", "microsoft"
        )
        val rawMatches = mutableListOf<NodeMatch>()
        fun walk(node: AccessibilityNodeInfo?) {
            if (node == null) return
            if (node.isVisibleToUser && !isSearchChromeNode(node)) {
                val text = node.text?.toString()?.trim().orEmpty()
                val desc = node.contentDescription?.toString()?.trim().orEmpty()
                val rid = node.viewIdResourceName?.substringAfterLast("/")?.lowercase().orEmpty()
                val tn = normArabic(text)
                val dn = normArabic(desc)
                val isFolder = rid.contains("folder") ||
                    dn.contains("مجلد") || dn.contains("folder") ||
                    commonFolderWords.any { tn == it || (tn.length <= 18 && tn.contains(it)) }
                if (isFolder && (node.isClickable || node.parent?.isClickable == true)) {
                    val rect = Rect()
                    node.getBoundsInScreen(rect)
                    val okSize = !rect.isEmpty &&
                        rect.width() in 48..(rw * 0.42).toInt() &&
                        rect.height() in 48..(rh * 0.28).toInt() &&
                        rect.centerX() in 1 until rw &&
                        rect.centerY() in (rh * 0.06).toInt()..(rh * 0.90).toInt()
                    if (okSize) {
                        var score = 10
                        // HUGE bonus if launcher accessibility description already lists the target app inside this folder!
                        if (qs.any { dn.contains(it) }) score += 200
                        if (dn.contains("مجلد") || dn.contains("folder") || rid.contains("folder")) score += 45
                        val targetAll = qs.joinToString(" ")
                        val isGameQuery = listOf("pubg", "ببجي", "roblox", "روبلوكس", "minecraft", "ماين", "freefire", "فري فاير", "game", "لعب").any { targetAll.contains(it) }
                        val isGoogleQuery = listOf("youtube", "يوتيوب", "gmail", "maps", "خرائط", "chrome", "كروم", "drive", "play").any { targetAll.contains(it) }
                        val isSocialQuery = listOf("whatsapp", "واتس", "telegram", "تلي", "instagram", "انستا", "tiktok", "تيك", "facebook", "فيس", "snap", "سناب", "discord").any { targetAll.contains(it) }
                        if (isGameQuery && (tn.contains("العاب") || tn.contains("game") || dn.contains("العاب") || dn.contains("game"))) score += 80
                        if (isGoogleQuery && (tn.contains("google") || tn.contains("جوجل") || tn.contains("قوقل") || dn.contains("google"))) score += 80
                        if (isSocialQuery && (tn.contains("تواصل") || tn.contains("social") || dn.contains("تواصل") || dn.contains("social"))) score += 80
                        val label = text.ifEmpty { desc.take(24) }.ifEmpty { "مجلد" }
                        rawMatches.add(NodeMatch(score, node, rect.centerX().toFloat(), rect.centerY().toFloat(), label))
                    }
                }
            }
            for (i in 0 until node.childCount) {
                walk(node.getChild(i))
            }
        }
        walk(root)
        // Sort highest score first and deduplicate overlapping folder hits
        val deduped = mutableListOf<NodeMatch>()
        for (m in rawMatches.sortedByDescending { it.score }) {
            val overlaps = deduped.any {
                Math.abs(it.cx - m.cx) < rw * 0.14f && Math.abs(it.cy - m.cy) < rh * 0.10f
            }
            if (!overlaps) deduped.add(m)
        }
        return deduped
    }

    private fun searchInsideVisibleFolders(
        root: AccessibilityNodeInfo?,
        candidates: List<String>,
        displayName: String,
        maxFolders: Int = 4
    ): String? {
        val folders = findHomeFolderNodes(root, candidates).take(maxFolders)
        for (folder in folders) {
            NawaVisualCursor.showStatus(this, "أفحص مجلد «${folder.label.take(18)}»...", 900L)
            if (!tryClickNodeOrTap(folder.node, folder.cx, folder.cy, "مجلد ${folder.label.take(16)}")) continue
            sleepQuietly(640)
            val insideRoot = getTargetAppRoot()
            val hit = findAppIconNodeOnScreen(insideRoot, candidates, excludeSearchBar = true)
            if (hit != null && tryClickNodeOrTap(hit.node, hit.cx, hit.cy, hit.label.ifBlank { displayName })) {
                return hit.label.ifBlank { displayName }
            }
            // Close the folder cleanly before checking the next one
            performGlobalAction(GLOBAL_ACTION_BACK)
            sleepQuietly(430)
        }
        return null
    }

    private fun findHomeAppSearchBar(root: AccessibilityNodeInfo?): NodeMatch? {
        if (root == null) return null
        val keywords = listOf(
            "البحث عن التطبيقات", "بحث عن التطبيقات", "البحث في التطبيقات", "بحث في التطبيقات",
            "search apps", "app search", "finder", "search", "بحث", "ابحث", "search_src_text",
            "apps_search", "drawer_search", "all_apps_search", "qsb", "search_box", "search_plate"
        )
        val (rw, rh) = getRealScreenSize()
        var best: NodeMatch? = null
        fun walk(node: AccessibilityNodeInfo?) {
            if (node == null) return
            if (node.isVisibleToUser) {
                val text = node.text?.toString()?.trim().orEmpty()
                val desc = node.contentDescription?.toString()?.trim().orEmpty()
                val hint = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) node.hintText?.toString()?.trim().orEmpty() else ""
                val rid = node.viewIdResourceName?.substringAfterLast("/")?.trim().orEmpty()
                val combined = normArabic("$text $desc $hint $rid")
                var score = 0
                if (node.isEditable && keywords.any { combined.contains(it) }) {
                    score = 135
                } else if (keywords.any { combined.contains(it) }) {
                    score = if (node.isClickable) 105 else 80
                }
                if (score > 0) {
                    val rect = Rect()
                    node.getBoundsInScreen(rect)
                    if (!rect.isEmpty && rect.width() > 40 && rect.height() in 24..(rh * 0.16).toInt() && rect.centerX() in 1 until rw) {
                        val cand = NodeMatch(score, node, rect.centerX().toFloat(), rect.centerY().toFloat(), text.ifEmpty { desc.ifEmpty { hint.ifEmpty { "بحث التطبيقات" } } })
                        if (best == null || cand.score > best!!.score) {
                            best = cand
                        }
                    }
                }
            }
            for (i in 0 until node.childCount) {
                walk(node.getChild(i))
            }
        }
        walk(root)
        return best
    }

    /**
     * Opens an app/game/browser VISUALLY from the Home Screen so the user watches every tap:
     * 1. Check current screen directly (even if the user already opened a Home Screen folder!).
     * 2. Otherwise go to Home Screen, look for the app icon directly.
     * 3. Check INSIDE visible Home Screen folders (prioritizing folders whose accessibility label lists the app or matches its category!).
     * 4. Check an adjacent Home Screen page (icons + folders).
     * 5. Open App Drawer / Home Screen app search bar (Finder), type the app name character-by-character, and visibly tap the matching app icon!
     * 6. Only if all visual steps fail, fall back cleanly to direct launch intent.
     */
    fun openAppVisuallyNow(rawQuery: String): String? {
        val cleanQuery = rawQuery.trim()
        if (cleanQuery.isEmpty()) return null
        val resolved = resolveAppInfoByQuery(cleanQuery)
        val displayName = resolved?.second ?: cleanQuery
        val candidates = linkedSetOf<String>()
        candidates.add(cleanQuery)
        candidates.add(displayName)
        resolved?.first?.substringAfterLast(".")?.takeIf { it.length >= 3 }?.let { candidates.add(it) }
        val searchTerm = (resolved?.second ?: cleanQuery)
            .replace(Regex("^(?:تطبيق|برنامج|لعبه|اللعبه|التطبيق|البرنامج)\\s+"), "")
            .trim()
            .ifEmpty { cleanQuery }
        val candList = candidates.toList()

        val curPkg = getCurrentAppPackage()
        if (!isLauncherPackage(curPkg)) {
            NawaVisualCursor.showStatus(this, "الانتقال للشاشة الرئيسية...", 1100L)
            performGlobalAction(GLOBAL_ACTION_HOME)
            sleepQuietly(750)
        }

        // Step 1: Check current Home Screen (or already-open folder!) for the app icon directly
        var root = getTargetAppRoot()
        var iconHit = findAppIconNodeOnScreen(root, candList)
        if (iconHit != null) {
            if (tryClickNodeOrTap(iconHit.node, iconHit.cx, iconHit.cy, iconHit.label.ifBlank { displayName })) {
                return iconHit.label.ifBlank { displayName }
            }
        }

        // Step 2: Check inside visible Home Screen folders on the current page!
        val folderHit1 = searchInsideVisibleFolders(root, candList, displayName, maxFolders = 4)
        if (folderHit1 != null) return folderHit1

        // Step 3: Check adjacent Home Screen page (swipe left once) — icons AND folders
        val (rw, rh) = getRealScreenSize()
        performSwipe(rw * 0.82f, rh * 0.5f, rw * 0.18f, rh * 0.5f, 380L, "أبحث عن $displayName")
        sleepQuietly(620)
        root = getTargetAppRoot()
        iconHit = findAppIconNodeOnScreen(root, candList)
        if (iconHit != null) {
            if (tryClickNodeOrTap(iconHit.node, iconHit.cx, iconHit.cy, iconHit.label.ifBlank { displayName })) {
                return iconHit.label.ifBlank { displayName }
            }
        }
        val folderHit2 = searchInsideVisibleFolders(root, candList, displayName, maxFolders = 3)
        if (folderHit2 != null) return folderHit2

        // Step 4: Look for Home Screen app search bar, or swipe up to open the App Drawer
        var searchBar = findHomeAppSearchBar(root)
        if (searchBar == null) {
            performSwipe(rw * 0.5f, rh * 0.84f, rw * 0.5f, rh * 0.24f, 380L, "فتح قائمة التطبيقات")
            sleepQuietly(720)
            root = getTargetAppRoot()
            // Maybe the app is immediately visible right inside the App Drawer!
            iconHit = findAppIconNodeOnScreen(root, candList)
            if (iconHit != null) {
                if (tryClickNodeOrTap(iconHit.node, iconHit.cx, iconHit.cy, iconHit.label.ifBlank { displayName })) {
                    return iconHit.label.ifBlank { displayName }
                }
            }
            searchBar = findHomeAppSearchBar(root)
        }

        // Step 5: Tap the app search bar (Finder), wait for focus, type char-by-char, then tap the matching result icon!
        if (searchBar != null) {
            tryClickNodeOrTap(searchBar.node, searchBar.cx, searchBar.cy, "شريط بحث التطبيقات")
            sleepQuietly(880)
            val typedOk = typeTextNative(searchTerm, submit = false)
            if (typedOk) {
                sleepQuietly(880)
                val resultRoot = getTargetAppRoot()
                val resultHit = findAppIconNodeOnScreen(resultRoot, candList, excludeSearchBar = true)
                if (resultHit != null && tryClickNodeOrTap(resultHit.node, resultHit.cx, resultHit.cy, resultHit.label.ifBlank { displayName })) {
                    return resultHit.label.ifBlank { displayName }
                }
                sleepQuietly(520)
                val retryHit = findAppIconNodeOnScreen(getTargetAppRoot(), candList, excludeSearchBar = true)
                if (retryHit != null && tryClickNodeOrTap(retryHit.node, retryHit.cx, retryHit.cy, retryHit.label.ifBlank { displayName })) {
                    return retryHit.label.ifBlank { displayName }
                }
            }
        }

        // Step 6: Graceful fallback only if launcher hides accessibility labels
        return launchAppByQuery(resolved?.first ?: cleanQuery)
    }

    private fun sleepQuietly(ms: Long) {
        try { Thread.sleep(ms) } catch (_: Throwable) {}
    }

    private fun performTap(x: Float, y: Float, durationMs: Long, label: String = "ضغط"): Boolean {
        NawaVisualCursor.showTap(this, x, y, label, 780L)
        val path = Path().apply { moveTo(x, y) }
        val stroke = GestureDescription.StrokeDescription(path, 0, durationMs)
        val gesture = GestureDescription.Builder().addStroke(stroke).build()
        val ok = dispatchGestureBlocking(gesture)
        if (ok) sleepQuietly(420)
        return ok
    }

    private fun performSwipe(x1: Float, y1: Float, x2: Float, y2: Float, durationMs: Long, label: String = "سحب"): Boolean {
        NawaVisualCursor.showSwipe(this, x1, y1, x2, y2, label, durationMs.coerceAtLeast(460L))
        val path = Path().apply {
            moveTo(x1, y1)
            lineTo(x2, y2)
        }
        val stroke = GestureDescription.StrokeDescription(path, 0, durationMs)
        val gesture = GestureDescription.Builder().addStroke(stroke).build()
        return dispatchGestureBlocking(gesture)
    }

    private fun dispatchGestureBlocking(gesture: GestureDescription): Boolean {
        val latch = CountDownLatch(1)
        val okRef = AtomicBoolean(false)
        val dispatched = dispatchGesture(gesture, object : GestureResultCallback() {
            override fun onCompleted(gestureDescription: GestureDescription?) {
                okRef.set(true)
                latch.countDown()
            }
            override fun onCancelled(gestureDescription: GestureDescription?) {
                okRef.set(false)
                latch.countDown()
            }
        }, mainHandler)
        if (!dispatched) return false
        latch.await(4, TimeUnit.SECONDS)
        return okRef.get()
    }

    private fun findSearchTriggerNode(root: AccessibilityNodeInfo?): NodeMatch? {
        if (root == null) return null
        val (rw, rh) = getRealScreenSize()
        val exactLabels = setOf(
            "بحث", "ابحث", "ابحثي", "البحث", "search", "find", "عدسه", "عدسة",
            "search or type", "search or type url", "search or type web address",
            "بحث او كتابه عنوان ويب", "بحث أو كتابة عنوان ويب", "عنوان الويب", "اكتب عنوان",
            "البحث في التطبيقات", "البحث عن التطبيقات", "search apps", "search games",
            "بحث في play", "search play", "ask google", "search youtube", "بحث في youtube",
            "بحث في يوتيوب", "ابحث في يوتيوب"
        )
        val idKeywords = listOf(
            "url_bar", "omnibox", "location_bar", "toolbar_url", "address_bar",
            "mozac_browser_toolbar_url_view", "search_src_text", "search_edit",
            "search_input", "search_box_text", "search_box", "search_bar",
            "search_button", "search_btn", "menu_item_search", "search_icon",
            "search_tab", "bottom_nav_search", "home_search", "search_plate",
            "fake_search_box", "search_container"
        )
        var best: NodeMatch? = null
        fun walk(node: AccessibilityNodeInfo?) {
            if (node == null) return
            if (node.isVisibleToUser) {
                val text = node.text?.toString()?.trim().orEmpty()
                val desc = node.contentDescription?.toString()?.trim().orEmpty()
                val hint = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    node.hintText?.toString()?.trim().orEmpty()
                } else ""
                val rid = node.viewIdResourceName?.substringAfterLast("/")?.trim().orEmpty().lowercase()
                val tn = normArabic(text)
                val dn = normArabic(desc)
                val hn = normArabic(hint)
                val shortLabel = tn.length <= 36 && dn.length <= 42
                val isSearchId = rid.isNotEmpty() && idKeywords.any { rid == it || rid.contains(it) }
                val isExactLabel = exactLabels.any { lbl ->
                    tn == lbl || dn == lbl || (hn.isNotEmpty() && hn == lbl)
                }
                val isPrefixLabel = shortLabel && (
                    tn.startsWith("بحث في") || tn.startsWith("ابحث عن") || tn.startsWith("search ") ||
                    dn.startsWith("بحث في") || dn.startsWith("ابحث عن") || dn.startsWith("search ") ||
                    hn.startsWith("بحث") || hn.startsWith("ابحث") || hn.startsWith("search")
                )
                var score = 0
                if (node.isEditable && (isSearchId || isExactLabel || isPrefixLabel)) {
                    score = 160
                } else if (isSearchId) {
                    score = if (node.isClickable || node.isEditable) 135 else 95
                } else if (isExactLabel) {
                    score = if (node.isClickable) 128 else 92
                } else if (isPrefixLabel) {
                    score = if (node.isClickable) 112 else 82
                }
                if (score > 0) {
                    val rect = Rect()
                    node.getBoundsInScreen(rect)
                    val validBox = !rect.isEmpty &&
                        rect.width() in 16..rw &&
                        rect.height() in 16..(rh * 0.25).toInt() &&
                        rect.right > 0 && rect.left < rw &&
                        rect.bottom > 0 && rect.top < rh
                    if (validBox) {
                        // Prefer top toolbar / omnibox / bottom nav search tabs over mid-page noise
                        if (rect.centerY() < rh * 0.22f || rect.centerY() > rh * 0.85f) score += 14
                        val label = text.ifEmpty { desc.ifEmpty { hint.ifEmpty { "بحث" } } }
                        val cand = NodeMatch(score, node, rect.centerX().toFloat(), rect.centerY().toFloat(), label)
                        if (best == null || cand.score > best!!.score) {
                            best = cand
                        }
                    }
                }
            }
            for (i in 0 until node.childCount) {
                walk(node.getChild(i))
            }
        }
        walk(root)
        return best
    }

    /**
     * Returns ALL visible foreground non-Nawa app windows (dialogs/popups/bottom-sheets FIRST,
     * followed by the main fullscreen app window), so popups and confirmation sheets are NEVER missed!
     */
    private fun getTargetAppWindows(): List<AccessibilityNodeInfo> {
        val result = mutableListOf<AccessibilityNodeInfo>()
        try {
            val allWindows = windows
            if (!allWindows.isNullOrEmpty()) {
                val (rw, rh) = getRealScreenSize()
                val rect = Rect()
                val appWindows = allWindows
                    .filter { it.type == AccessibilityWindowInfo.TYPE_APPLICATION }
                    .sortedWith(
                        compareByDescending<AccessibilityWindowInfo> { it.isActive || it.isFocused }
                            .thenByDescending { it.layer }
                    )
                var systemUiFallback: AccessibilityNodeInfo? = null
                for (w in appWindows) {
                    val r = w.root ?: continue
                    val pkg = r.packageName?.toString().orEmpty()
                    if (pkg.isEmpty() || pkg == packageName) continue
                    if (pkg == "com.android.systemui") {
                        if (systemUiFallback == null) systemUiFallback = r
                        continue
                    }
                    try { w.getBoundsInScreen(rect) } catch (_: Throwable) { rect.set(0, 0, rw, rh) }
                    if (rect.width() < rw * 0.15f && rect.height() < rh * 0.15f) continue
                    try { r.refresh() } catch (_: Throwable) {}
                    result.add(r)
                    if (result.size >= 3) break
                }
                if (result.isEmpty() && systemUiFallback != null) {
                    try { systemUiFallback.refresh() } catch (_: Throwable) {}
                    result.add(systemUiFallback)
                }
            }
        } catch (_: Throwable) {}
        if (result.isEmpty()) {
            val fallback = try { rootInActiveWindow } catch (_: Throwable) { null }
            if (fallback != null && fallback.packageName?.toString() != packageName) {
                try { fallback.refresh() } catch (_: Throwable) {}
                result.add(fallback)
            }
        }
        return result
    }

    /**
     * Always resolves the real target app/game/browser window UNDERNEATH Nawa's overlay.
     */
    private fun getTargetAppRoot(): AccessibilityNodeInfo? {
        return getTargetAppWindows().firstOrNull()
    }

    private fun getKeyboardRoot(): AccessibilityNodeInfo? {
        return try {
            windows
                ?.filter { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }
                ?.sortedByDescending { it.layer }
                ?.firstOrNull { it.root != null }
                ?.root
        } catch (_: Throwable) {
            null
        }
    }

    private fun ensureEditableNodeVisible(openSearchIfMissing: Boolean): AccessibilityNodeInfo? {
        var wins = getTargetAppWindows()
        for (w in wins) {
            val target = findEditableNode(w)
            if (target != null) return target
        }
        if (openSearchIfMissing) {
            var lastCoords = ""
            repeat(2) {
                wins = getTargetAppWindows()
                if (wins.isEmpty()) return@repeat
                var bestTrigger: NodeMatch? = null
                for (w in wins) {
                    val t = findSearchTriggerNode(w)
                    if (t != null && (bestTrigger == null || t.score > bestTrigger!!.score)) {
                        bestTrigger = t
                    }
                }
                val trigger = bestTrigger ?: return@repeat
                val coordsKey = "${trigger.cx.toInt() / 24}_${trigger.cy.toInt() / 24}"
                if (coordsKey == lastCoords) return@repeat
                lastCoords = coordsKey
                tryClickNodeOrTap(trigger.node, trigger.cx, trigger.cy, "فتح البحث")
                sleepQuietly(760)
                wins = getTargetAppWindows()
                for (w in wins) {
                    val target = findEditableNode(w)
                    if (target != null) return target
                }
            }
        }
        return null
    }

    private fun typeTextNative(text: String, submit: Boolean = false): Boolean {
        val target = ensureEditableNodeVisible(openSearchIfMissing = submit)

        var boxX = -1f
        var boxY = -1f
        if (target != null) {
            val rect = Rect()
            target.getBoundsInScreen(rect)
            if (!rect.isEmpty) {
                boxX = rect.centerX().toFloat()
                boxY = rect.centerY().toFloat()
                val shortLabel = if (submit) "أبحث عن: ${text.take(20)}" else "أكتب: ${text.take(20)}"
                NawaVisualCursor.showTap(this, boxX, boxY, shortLabel, 540L)
            }
            target.performAction(AccessibilityNodeInfo.ACTION_CLICK)
            target.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
            sleepQuietly(320)
        } else {
            NawaVisualCursor.showStatus(this, if (submit) "أبحث عن: ${text.take(20)}" else "أكتب: ${text.take(20)}", 1200L)
        }

        // Stage 1: Native Nawa Keyboard if already selected (now types char-by-char/word-by-word!)
        val ime = NawaInputMethodService.instance
        if (ime != null && ime.commitTextAndMaybeSubmit(text, submit)) {
            if (submit) lastSubmitSucceeded = true
            return true
        }

        var typed = false
        val activeTarget = target ?: getTargetAppWindows().firstNotNullOfOrNull { findEditableNode(it) }
        if (activeTarget != null) {
            // Stage 2: INSTANT single-shot ACTION_SET_TEXT (reliable in Chrome omnibox, YouTube, Play Store, WebViews!)
            val fullArgs = Bundle().apply {
                putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
            }
            val setOk = activeTarget.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, fullArgs)
            if (setOk) {
                NawaVisualCursor.showTyping(this, boxX, boxY, "⌨️ ${text.take(22)}")
                sleepQuietly(200)
                try { activeTarget.refresh() } catch (_: Throwable) {}
                val afterText = activeTarget.text?.toString().orEmpty()
                if (afterText.contains(text.take(6)) || afterText.isNotBlank()) {
                    typed = true
                }
            }
            // Stage 3: Autonomous Clipboard + ACTION_PASTE fallback (for WebViews / Chrome / custom EditTexts)
            if (!typed) {
                try {
                    val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    clipboard.setPrimaryClip(ClipData.newPlainText("nawa", text))
                    activeTarget.performAction(AccessibilityNodeInfo.ACTION_CLICK)
                    activeTarget.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
                    sleepQuietly(180)
                    // Select existing text if possible before pasting so old URLs don't stay stuck
                    val selAll = Bundle().apply {
                        putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, 0)
                        putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, (activeTarget.text?.length ?: 0))
                    }
                    try { activeTarget.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, selAll) } catch (_: Throwable) {}
                    typed = activeTarget.performAction(AccessibilityNodeInfo.ACTION_PASTE)
                } catch (_: Throwable) {}
            }
        }

        if (typed && submit) {
            sleepQuietly(380)
            lastSubmitSucceeded = submitActiveInput(activeTarget)
        }
        return typed
    }

    private fun submitActiveInput(target: AccessibilityNodeInfo? = null): Boolean {
        // 1. Nawa Keyboard dedicated magnifying-glass Search key action if active
        val ime = NawaInputMethodService.instance
        if (ime != null && ime.pressSearchKey()) {
            NawaVisualCursor.showStatus(this, "🔍 ضغط زر البحث", 1000L)
            return true
        }
        val kbRoot = getKeyboardRoot()
        // 2. API 30+ ACTION_IME_ENTER directly on the editable node (safest — NEVER clicks random page links!)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val node = target ?: getTargetAppWindows().firstNotNullOfOrNull { findEditableNode(it) }
            if (node != null) {
                val kbRect = Rect()
                kbRoot?.getBoundsInScreen(kbRect)
                val hasKbCoords = kbRoot != null && !kbRect.isEmpty && kbRect.height() > 140
                val enterX = if (hasKbCoords) kbRect.right - kbRect.width() * 0.10f else -1f
                val enterY = if (hasKbCoords) kbRect.bottom - kbRect.height() * 0.13f else -1f
                if (node.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)) {
                    if (hasKbCoords) {
                        NawaVisualCursor.showTap(this, enterX, enterY, "🔍 زر البحث", 380L)
                    } else {
                        NawaVisualCursor.showStatus(this, "🔍 ضغط زر البحث", 1000L)
                    }
                    sleepQuietly(380)
                    return true
                }
            }
        }
        // 3. Tap the magnifying-glass Search/Go/Enter key strictly on the VISIBLE SOFT KEYBOARD (Gboard / Samsung)
        if (kbRoot != null) {
            val kbHit = findBestNodeInRoot(
                kbRoot,
                listOf(
                    "key_pos_ime_action", "ime_action", "search_button",
                    "search", "بحث", "عدسه", "go", "enter", "send", "ارسال", "انتقال", "ادخال", "done", "تم"
                )
            )
            if (kbHit != null) {
                val tapped = tryClickNodeOrTap(kbHit.first, kbHit.second, kbHit.third, "🔍 زر البحث")
                if (tapped) return true
            }
            val kbRect = Rect()
            kbRoot.getBoundsInScreen(kbRect)
            if (!kbRect.isEmpty && kbRect.height() > 140) {
                val enterX = kbRect.right - kbRect.width() * 0.10f
                val enterY = kbRect.bottom - kbRect.height() * 0.13f
                return performTap(enterX, enterY, 65L, "🔍 زر البحث")
            }
        }
        // 4. Only if keyboard is closed: look for a STRICT dedicated search/submit button ID (NEVER substring "go"!)
        val appRoot = getTargetAppRoot()
        if (appRoot != null) {
            val (rw, rh) = getRealScreenSize()
            val hit = findBestNodeInRoot(
                appRoot,
                listOf("search_btn", "search_button", "search_go_btn", "submit_btn", "search_submit")
            )
            if (hit != null && hit.first != target) {
                val rect = Rect()
                hit.first.getBoundsInScreen(rect)
                val reasonableButton = !rect.isEmpty && rect.width() < rw * 0.42 && rect.height() < rh * 0.12
                if (!rect.isEditableSafe(hit.first) && reasonableButton) {
                    val tapped = tryClickNodeOrTap(hit.first, hit.second, hit.third, "🔍 زر البحث")
                    if (tapped) return true
                }
            }
        }
        return false
    }

    private fun Rect.isEditableSafe(node: AccessibilityNodeInfo): Boolean {
        return node.isEditable && !this.isEmpty
    }

    private fun findEditableNode(root: AccessibilityNodeInfo?): AccessibilityNodeInfo? {
        if (root == null) return null
        val (rw, rh) = getRealScreenSize()
        var bestNode: AccessibilityNodeInfo? = null
        var bestScore = -1
        val rect = Rect()
        fun walk(node: AccessibilityNodeInfo?) {
            if (node == null) return
            if (node.isVisibleToUser && node.isEditable) {
                node.getBoundsInScreen(rect)
                val onScreen = !rect.isEmpty &&
                    rect.width() >= 24 && rect.height() >= 18 &&
                    rect.right > 0 && rect.left < rw &&
                    rect.bottom > 0 && rect.top < rh
                if (onScreen) {
                    val hint = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) node.hintText?.toString().orEmpty() else ""
                    val meta = normArabic("${node.text?.toString().orEmpty()} ${node.contentDescription?.toString().orEmpty()} $hint ${node.viewIdResourceName.orEmpty()}")
                    var score = 20
                    if (node.isFocused) score += 100
                    if (meta.contains("search") || meta.contains("بحث") || meta.contains("url") || meta.contains("omnibox") || meta.contains("location") || meta.contains("query") || meta.contains("عنوان")) {
                        score += 80
                    }
                    if (rect.centerY() < rh * 0.35f) score += 25
                    if (rect.width() >= rw * 0.25f) score += 15
                    if (score > bestScore) {
                        bestScore = score
                        bestNode = node
                    }
                }
            }
            for (i in 0 until node.childCount) {
                walk(node.getChild(i))
            }
        }
        walk(root)
        return bestNode
    }

    private fun tryClickNodeOrTap(node: AccessibilityNodeInfo, cx: Float, cy: Float, label: String = ""): Boolean {
        val displayLabel = if (label.isNotBlank()) "أضغط على: ${label.take(22)}" else "ضغط"
        NawaVisualCursor.showTap(this, cx, cy, displayLabel, 780L)
        // Prefer real coordinate gesture so apps/games/WebViews show genuine touch feedback at the cursor!
        val path = Path().apply { moveTo(cx, cy) }
        val stroke = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 65L))
            .build()
        if (dispatchGestureBlocking(stroke)) {
            sleepQuietly(420)
            return true
        }
        var cur: AccessibilityNodeInfo? = node
        var hops = 0
        while (cur != null && hops < 4) {
            if (cur.isClickable && cur.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                sleepQuietly(420)
                return true
            }
            cur = cur.parent
            hops++
        }
        return false
    }

    private data class NodeMatch(val score: Int, val node: AccessibilityNodeInfo, val cx: Float, val cy: Float, val label: String)

    private fun expandTargetSynonyms(rawTarget: String): List<String> {
        val clean = normArabic(rawTarget)
            .replace(Regex("^(?:علي|على|زر|الزر|مفتاح|تبويب|علامه|كلمه|نص|ايقونه|ايقونة|مربع|خانه|خانة|خيار)\\s+"), "")
            .replace(Regex("^ال(?=\\S{2,})"), "")
            .trim()
        val out = linkedSetOf<String>()
        if (clean.isNotEmpty()) out.add(clean)
        val synGroups = listOf(
            listOf("بحث", "ابحث", "search", "menu_item_search", "search_button", "search_bar", "search_src_text", "find", "url_bar", "omnibox"),
            listOf("اغلاق", "اغلق", "غلق", "close", "dismiss", "x"),
            listOf("رجوع", "الرجوع", "للخلف", "back", "navigate up"),
            listOf("اعدادات", "ضبط", "settings", "preferences"),
            listOf("تشغيل", "شغل", "play"),
            listOf("ايقاف", "توقف", "pause", "stop"),
            listOf("ابدا", "ابدأ", "بدء", "start", "begin", "go"),
            listOf("تخطي", "skip"),
            listOf("موافق", "نعم", "ok", "okay", "yes", "confirm", "تاكيد"),
            listOf("قبول", "موافقه", "accept", "agree", "allow", "سماح"),
            listOf("الغاء", "لا", "cancel", "no", "deny", "رفض"),
            listOf("ارسال", "ارسل", "send", "submit"),
            listOf("تحديث", "update"),
            listOf("تثبيت", "تحميل", "تنزيل", "install", "download", "get"),
            listOf("فتح", "open"),
            listOf("اعجاب", "لايك", "like"),
            listOf("اشتراك", "اشترك", "subscribe"),
            listOf("الرئيسيه", "هوم", "home"),
            listOf("مشاركه", "share"),
            listOf("تعليق", "تعليقات", "comment", "comments"),
            listOf("اشعارات", "notifications"),
            listOf("متجر", "السوق", "store", "shop"),
            listOf("التالي", "next", "continue", "متابعه")
        )
        for (grp in synGroups) {
            if (grp.any { clean == it || clean.contains(it) }) {
                out.addAll(grp)
            }
        }
        return out.toList()
    }

    private fun findBestNodeInRoot(root: AccessibilityNodeInfo, queries: List<String>): Quadruple<AccessibilityNodeInfo, Float, Float, String>? {
        val qs = queries.map { normArabic(it) }.filter { it.isNotEmpty() }
        if (qs.isEmpty()) return null
        var best: NodeMatch? = null

        val (rw, rh) = getRealScreenSize()
        fun visit(node: AccessibilityNodeInfo?) {
            if (node == null) return
            if (node.isVisibleToUser) {
                val text = node.text?.toString()?.trim().orEmpty()
                val desc = node.contentDescription?.toString()?.trim().orEmpty()
                val hint = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    node.hintText?.toString()?.trim().orEmpty()
                } else ""
                val rid = node.viewIdResourceName?.substringAfterLast("/")?.trim().orEmpty()
                val tn = normArabic(text)
                val dn = normArabic(desc)
                val hn = normArabic(hint)
                val rn = normArabic(rid)
                var score = 0
                for (q in qs) {
                    val s = when {
                        tn == q || dn == q || (hn.isNotEmpty() && hn == q) -> 110
                        (tn.isNotEmpty() && tn.startsWith(q)) || (dn.isNotEmpty() && dn.startsWith(q)) -> 90
                        tn.contains(q) || dn.contains(q) || (hn.isNotEmpty() && hn.contains(q)) -> 72
                        rn.isNotEmpty() && (rn == q || rn.contains(q)) -> 60
                        q.length >= 2 && tn.length >= 2 && q.contains(tn) -> 50
                        q.length >= 2 && dn.length >= 2 && q.contains(dn) -> 48
                        else -> 0
                    }
                    if (s > score) score = s
                }
                if (score > 0) {
                    if (node.isClickable) score += 18
                    val rect = Rect()
                    node.getBoundsInScreen(rect)
                    val cx = rect.centerX()
                    val cy = rect.centerY()
                    val onScreen = !rect.isEmpty &&
                        rect.width() > 6 && rect.height() > 6 &&
                        rect.right > 0 && rect.left < rw &&
                        rect.bottom > 0 && rect.top < rh &&
                        cx in 1 until rw && cy in 1 until rh
                    if (onScreen) {
                        val label = text.ifEmpty { desc.ifEmpty { rid } }
                        val candidate = NodeMatch(score, node, cx.toFloat(), cy.toFloat(), label)
                        if (best == null || candidate.score > best!!.score) {
                            best = candidate
                        }
                    }
                }
            }
            for (i in 0 until node.childCount) {
                visit(node.getChild(i))
            }
        }
        visit(root)
        val b = best ?: return null
        return Quadruple(b.node, b.cx, b.cy, b.label)
    }

    private fun findBestNodeByText(rawTarget: String): Quadruple<AccessibilityNodeInfo, Float, Float, String>? {
        val wins = getTargetAppWindows()
        if (wins.isEmpty()) return null
        val synonyms = expandTargetSynonyms(rawTarget)
        for (w in wins) {
            val hit = findBestNodeInRoot(w, synonyms)
            if (hit != null) return hit
        }
        return null
    }

    private data class Quadruple<A, B, C, D>(val first: A, val second: B, val third: C, val fourth: D)

    private fun normArabic(raw: String): String {
        return raw.lowercase()
            .replace(Regex("[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u00A0]"), " ")
            .replace(Regex("[\"'«»“”‘’]"), "")
            .replace(Regex("[أإآ]"), "ا")
            .replace("ة", "ه")
            .replace("ى", "ي")
            .replace(Regex("[\u064B-\u0652]"), "")
            .replace(Regex("\\s+"), " ")
            .trim()
    }

    fun getCurrentAppPackage(): String {
        return try {
            getTargetAppRoot()?.packageName?.toString().orEmpty()
        } catch (_: Throwable) {
            ""
        }
    }

    fun captureScreenSnapshotJson(): JSONObject? {
        val wins = getTargetAppWindows()
        val root = wins.firstOrNull() ?: return null
        val collected = mutableListOf<JSONObject>()
        val seenKeys = mutableSetOf<String>()
        val rect = Rect()
        val maxNodes = 220
        val (rw, rh) = getRealScreenSize()

        fun walk(node: AccessibilityNodeInfo?) {
            if (node == null || collected.size >= maxNodes) return
            if (node.isVisibleToUser) {
                val text = node.text?.toString()?.trim().orEmpty()
                val desc = node.contentDescription?.toString()?.trim().orEmpty()
                val hint = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    node.hintText?.toString()?.trim().orEmpty()
                } else ""
                val rid = node.viewIdResourceName?.substringAfterLast("/")?.trim().orEmpty()
                val clickable = node.isClickable
                val longClickable = node.isLongClickable
                val editable = node.isEditable
                val scrollable = node.isScrollable
                node.getBoundsInScreen(rect)
                val cx = rect.exactCenterX().toInt()
                val cy = rect.exactCenterY().toInt()
                val onScreen = !rect.isEmpty &&
                    rect.width() >= 14 && rect.height() >= 14 &&
                    rect.right > 0 && rect.left < rw &&
                    rect.bottom > 0 && rect.top < rh &&
                    cx in 1 until rw && cy in 1 until rh
                val smallClickableControl = clickable && rect.width() in 28..(rw * 0.85).toInt() && rect.height() in 28..(rh * 0.25).toInt()
                if (onScreen && (text.isNotEmpty() || desc.isNotEmpty() || hint.isNotEmpty() || editable || (clickable && rid.isNotEmpty()) || smallClickableControl)) {
                    val dedupKey = "${text.take(24)}|${desc.take(24)}|${cx / 12}|${cy / 12}"
                    if (seenKeys.add(dedupKey)) {
                        val xNorm = ((cx.toDouble() / rw.coerceAtLeast(1)) * 1000.0).toInt().coerceIn(0, 1000)
                        val yNorm = ((cy.toDouble() / rh.coerceAtLeast(1)) * 1000.0).toInt().coerceIn(0, 1000)
                        val combinedLower = "$text $desc $hint $rid".lowercase()
                        val role = when {
                            editable && (combinedLower.contains("search") || combinedLower.contains("بحث") || combinedLower.contains("url") || combinedLower.contains("omnibox") || combinedLower.contains("عنوان")) -> "search_box"
                            combinedLower.contains("short") || combinedLower.contains("شورت") || combinedLower.contains("reel") || combinedLower.contains("ريل") -> "short_or_reel"
                            combinedLower.contains("http") || combinedLower.contains("www.") || combinedLower.contains(".com") || combinedLower.contains(".org") || combinedLower.contains(".net") -> "link_or_result"
                            (clickable || longClickable) && rect.height() > rh * 0.14 && rect.width() > rw * 0.40 && (text.length > 10 || desc.length > 10) -> "card_or_video"
                            else -> ""
                        }
                        val obj = JSONObject()
                            .put("clickable", clickable)
                            .put("editable", editable)
                            .put("centerX", cx)
                            .put("centerY", cy)
                            .put("xNorm", xNorm)
                            .put("yNorm", yNorm)
                            .put("bounds", "[${rect.left},${rect.top}][${rect.right},${rect.bottom}]")
                        if (longClickable) obj.put("longClickable", true)
                        if (scrollable) obj.put("scrollable", true)
                        if (node.isFocused) obj.put("focused", true)
                        if (role.isNotEmpty()) obj.put("role", role)
                        if (text.isNotEmpty()) obj.put("text", text.take(120))
                        if (desc.isNotEmpty()) obj.put("desc", desc.take(120))
                        if (hint.isNotEmpty() && hint != text) obj.put("hint", hint.take(60))
                        if (rid.isNotEmpty()) obj.put("resourceId", rid.take(60))
                        val cls = node.className?.toString()?.substringAfterLast(".")
                        if (!cls.isNullOrEmpty()) obj.put("className", cls.take(40))
                        collected.add(obj)
                    }
                }
            }
            for (i in 0 until node.childCount) {
                walk(node.getChild(i))
                if (collected.size >= maxNodes) break
            }
        }
        for (w in wins) {
            walk(w)
            if (collected.size >= maxNodes) break
        }

        // Sort strictly top-to-bottom (with small row bucket) then left-to-right so #1, #2, #3 match visual reading order!
        collected.sortWith(compareBy({ it.optInt("yNorm", 0) / 18 }, { it.optInt("xNorm", 0) }))
        val nodes = JSONArray()
        for (i in collected.indices) {
            nodes.put(collected[i].put("order", i + 1))
        }

        val pkg = root.packageName?.toString().orEmpty()
        val appLabel = try {
            val info = packageManager.getApplicationInfo(pkg, 0)
            packageManager.getApplicationLabel(info).toString()
        } catch (_: Throwable) {
            pkg
        }
        return JSONObject()
            .put("appPackage", pkg)
            .put("appLabel", appLabel)
            .put("screenWidth", rw)
            .put("screenHeight", rh)
            .put("nodes", nodes)
    }

    /**
     * Draws ultra-light 0..1000 coordinate calibration ticks strictly on outer edges (+ subtle hairlines)
     * so vision analysis pinpoints YouTube videos, Shorts, and search result links with high accuracy.
     */
    private fun drawCoordinateRuler(src: Bitmap): Bitmap {
        val out = src.copy(Bitmap.Config.ARGB_8888, true) ?: return src
        val w = out.width.toFloat()
        val h = out.height.toFloat()
        val canvas = Canvas(out)

        val minorLinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(26, 20, 184, 166)
            strokeWidth = 1f
        }
        val majorLinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(56, 20, 184, 166)
            strokeWidth = 1.6f
        }
        val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(165, 15, 23, 42)
        }
        val txtPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(245, 94, 234, 212)
            textSize = (w * 0.021f).coerceIn(13f, 22f)
            isFakeBoldText = true
            textAlign = Paint.Align.CENTER
        }
        val tickValues = intArrayOf(100, 200, 300, 400, 500, 600, 700, 800, 900)
        for (tv in tickValues) {
            val fx = w * (tv / 1000f)
            val fy = h * (tv / 1000f)
            val paint = if (tv == 500) majorLinePaint else minorLinePaint
            canvas.drawLine(fx, 0f, fx, h, paint)
            canvas.drawLine(0f, fy, w, fy, paint)
            // Top edge X tick (all 100..900 ticks so narrow buttons like داكن / EN are pinpointed cleanly)
            val tw = 42f
            val th = 20f
            canvas.drawRect(fx - tw / 2f, 0f, fx + tw / 2f, th, bgPaint)
            canvas.drawText(tv.toString(), fx, th - 4f, txtPaint)
            // Left edge Y tick
            val lw = 42f
            val lh = 20f
            canvas.drawRect(0f, fy - lh / 2f, lw, fy + lh / 2f, bgPaint)
            canvas.drawText(tv.toString(), lw / 2f, fy + 5f, txtPaint)
        }
        return out
    }

    private fun captureScreenshotOnce(
        maxW: Int,
        quality: Int,
        drawRuler: Boolean,
        nodesJson: JSONArray? = null,
        screenW: Int = 0,
        screenH: Int = 0
    ): Pair<String?, Int> {
        val latch = CountDownLatch(1)
        val b64Ref = AtomicReference<String?>(null)
        val errRef = java.util.concurrent.atomic.AtomicInteger(0)
        try {
            lastShotMs.set(System.currentTimeMillis())
            takeScreenshot(
                Display.DEFAULT_DISPLAY,
                mainExecutor,
                object : TakeScreenshotCallback {
                    override fun onSuccess(screenshot: ScreenshotResult) {
                        try {
                            val hwBuf = screenshot.hardwareBuffer
                            val cs = screenshot.colorSpace
                            val hwBitmap = try {
                                Bitmap.wrapHardwareBuffer(hwBuf, cs)
                            } catch (_: Throwable) {
                                null
                            } ?: try {
                                Bitmap.wrapHardwareBuffer(hwBuf, null)
                            } catch (_: Throwable) {
                                null
                            }
                            val soft = hwBitmap?.copy(Bitmap.Config.ARGB_8888, false)
                            hwBuf.close()
                            if (soft != null) {
                                val resized = if (soft.width > maxW) {
                                    val nh = (soft.height * (maxW.toFloat() / soft.width)).toInt().coerceAtLeast(1)
                                    Bitmap.createScaledBitmap(soft, maxW, nh, true)
                                } else soft
                                // ALWAYS save clean full-display copy for zoom crop regardless of drawRuler
                                NawaLiveScreenCapture.saveCleanFrameForZoom(resized)
                                val calibrated = if (drawRuler) {
                                    NawaLiveScreenCapture.annotateBitmapForVision(resized, nodesJson, screenW, screenH)
                                } else resized
                                val out = ByteArrayOutputStream()
                                calibrated.compress(Bitmap.CompressFormat.JPEG, quality.coerceIn(55, 90), out)
                                b64Ref.set(Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP))
                                if (calibrated !== resized && calibrated !== soft) calibrated.recycle()
                                if (resized !== soft) resized.recycle()
                                soft.recycle()
                            } else {
                                errRef.set(-2)
                            }
                            hwBitmap?.recycle()
                        } catch (_: Throwable) {
                            b64Ref.set(null)
                            errRef.set(-3)
                        } finally {
                            latch.countDown()
                        }
                    }
                    override fun onFailure(errorCode: Int) {
                        errRef.set(errorCode)
                        latch.countDown()
                    }
                }
            )
            if (!latch.await(4500, TimeUnit.MILLISECONDS)) {
                errRef.set(-4)
            }
        } catch (_: Throwable) {
            errRef.set(-5)
        }
        return Pair(b64Ref.get(), errRef.get())
    }

    fun captureScreenshotBase64(
        maxW: Int = 1080,
        quality: Int = 82,
        drawRuler: Boolean = true,
        nodesJson: JSONArray? = null,
        screenW: Int = 0,
        screenH: Int = 0
    ): String? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            lastScreenshotStatus = "requires_android_11"
            return null
        }
        // Respect Android 11+ minimum 1000ms interval between takeScreenshot() calls
        val elapsed = System.currentTimeMillis() - lastShotMs.get()
        if (elapsed in 0..1060L) {
            sleepQuietly(1090L - elapsed)
        }
        var (b64, err) = captureScreenshotOnce(maxW, quality, drawRuler, nodesJson, screenW, screenH)
        if (b64 == null && err == 3) {
            // ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT: wait and retry once
            sleepQuietly(1120L)
            val retry = captureScreenshotOnce(maxW, quality, drawRuler, nodesJson, screenW, screenH)
            b64 = retry.first
            err = retry.second
        }
        lastScreenshotStatus = when {
            !b64.isNullOrBlank() -> "ok"
            err == 3 -> "rate_limited"
            err == -4 -> "timeout"
            err != 0 -> "error_$err"
            else -> "empty"
        }
        return b64
    }

    private fun uploadScreenSnapshot(baseUrl: String) {
        val payload = captureScreenSnapshotJson() ?: return
        httpPostJson("$baseUrl/api/android-bridge/screen", payload.toString())
    }

    private fun uploadScreenshot(baseUrl: String): Boolean {
        val b64 = captureScreenshotBase64(900, 76) ?: run {
            uploadScreenSnapshot(baseUrl)
            return false
        }
        uploadScreenSnapshot(baseUrl)
        val payload = JSONObject()
            .put("screenshotBase64", b64)
            .put("screenshotMimeType", "image/jpeg")
        return httpPostJson("$baseUrl/api/android-bridge/screen", payload.toString())
    }

    private fun httpGet(urlStr: String): String? {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 6000
            readTimeout = 8000
        }
        return try {
            if (conn.responseCode in 200..299) {
                conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            } else null
        } finally {
            conn.disconnect()
        }
    }

    private fun httpPostJson(urlStr: String, jsonBody: String): Boolean {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 6000
            readTimeout = 12000
            doOutput = true
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
        }
        return try {
            conn.outputStream.use { it.write(jsonBody.toByteArray(Charsets.UTF_8)) }
            conn.responseCode in 200..299
        } catch (_: Throwable) {
            false
        } finally {
            conn.disconnect()
        }
    }

    companion object {
        @Volatile
        var instance: NawaAccessibilityService? = null
    }
}
