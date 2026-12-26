package com.nawa.autoclick

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Base64
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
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
    private val mainHandler = Handler(Looper.getMainLooper())
    private val running = AtomicBoolean(false)

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        startPollingLoop()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Commands pull live screen on demand and right after every action.
    }

    override fun onInterrupt() {
        // No-op
    }

    override fun onDestroy() {
        running.set(false)
        if (instance === this) instance = null
        worker.shutdownNow()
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

    private fun executeOneCommand(baseUrl: String, cmd: JSONObject) {
        val id = cmd.optString("id", "")
        if (id.isBlank()) return
        val action = cmd.optString("action", "")
        var ok = false
        var resultMsg = ""

        try {
            when (action) {
                "tap" -> {
                    val x = cmd.optDouble("x", -1.0).toFloat()
                    val y = cmd.optDouble("y", -1.0).toFloat()
                    ok = x >= 0 && y >= 0 && performTap(x, y, 55L)
                    resultMsg = if (ok) "tapped ($x,$y)" else "tap failed"
                }
                "double_tap" -> {
                    val x = cmd.optDouble("x", -1.0).toFloat()
                    val y = cmd.optDouble("y", -1.0).toFloat()
                    val first = x >= 0 && y >= 0 && performTap(x, y, 50L)
                    Thread.sleep(85)
                    val second = first && performTap(x, y, 50L)
                    ok = second
                    resultMsg = if (ok) "double_tapped ($x,$y)" else "double_tap failed"
                }
                "long_press" -> {
                    val x = cmd.optDouble("x", -1.0).toFloat()
                    val y = cmd.optDouble("y", -1.0).toFloat()
                    val dur = cmd.optLong("durationMs", 700L).coerceIn(300L, 4000L)
                    ok = x >= 0 && y >= 0 && performTap(x, y, dur)
                    resultMsg = if (ok) "long_pressed ($x,$y)" else "long_press failed"
                }
                "tap_text" -> {
                    val target = cmd.optString("text", "")
                    val hit = findBestNodeByText(target)
                    if (hit != null) {
                        val clicked = tryClickNodeOrTap(hit.first, hit.second, hit.third)
                        ok = clicked
                        resultMsg = if (clicked) "tapped_text: ${hit.fourth}" else "tap_text failed: $target"
                    } else {
                        ok = false
                        resultMsg = "element not found: $target"
                    }
                }
                "swipe" -> {
                    val x1 = cmd.optDouble("x", -1.0).toFloat()
                    val y1 = cmd.optDouble("y", -1.0).toFloat()
                    val x2 = cmd.optDouble("x2", -1.0).toFloat()
                    val y2 = cmd.optDouble("y2", -1.0).toFloat()
                    val dur = cmd.optLong("durationMs", 280L).coerceIn(80L, 4000L)
                    ok = performSwipe(x1, y1, x2, y2, dur)
                    resultMsg = if (ok) "swiped" else "swipe failed"
                }
                "scroll_down" -> {
                    val dm = resources.displayMetrics
                    val cx = dm.widthPixels / 2f
                    val y1 = dm.heightPixels * 0.74f
                    val y2 = dm.heightPixels * 0.24f
                    ok = performSwipe(cx, y1, cx, y2, cmd.optLong("durationMs", 320L))
                    resultMsg = if (ok) "scrolled_down" else "scroll_down failed"
                }
                "scroll_up" -> {
                    val dm = resources.displayMetrics
                    val cx = dm.widthPixels / 2f
                    val y1 = dm.heightPixels * 0.28f
                    val y2 = dm.heightPixels * 0.78f
                    ok = performSwipe(cx, y1, cx, y2, cmd.optLong("durationMs", 320L))
                    resultMsg = if (ok) "scrolled_up" else "scroll_up failed"
                }
                "text" -> {
                    val txt = cmd.optString("text", "")
                    ok = typeTextNative(txt)
                    resultMsg = if (ok) "typed native UTF-8 text" else "no focused editable field found"
                }
                "key" -> {
                    val code = cmd.optInt("keyCode", 0)
                    ok = when (code) {
                        3 -> performGlobalAction(GLOBAL_ACTION_HOME)
                        4 -> performGlobalAction(GLOBAL_ACTION_BACK)
                        187 -> performGlobalAction(GLOBAL_ACTION_RECENTS)
                        83 -> performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS)
                        else -> performGlobalAction(GLOBAL_ACTION_BACK)
                    }
                    resultMsg = if (ok) "key $code" else "key failed: $code"
                }
                "launch" -> {
                    val pkg = cmd.optString("packageName", "")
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
            "launch", "open_url", "uninstall", "app_info" -> {
                sleepQuietly(1400)
                uploadScreenSnapshot(baseUrl)
            }
            "tap", "tap_text", "double_tap", "long_press", "swipe", "scroll_down", "scroll_up", "text", "key", "wait" -> {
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

    private fun sleepQuietly(ms: Long) {
        try { Thread.sleep(ms) } catch (_: Throwable) {}
    }

    private fun performTap(x: Float, y: Float, durationMs: Long): Boolean {
        val path = Path().apply { moveTo(x, y) }
        val stroke = GestureDescription.StrokeDescription(path, 0, durationMs)
        val gesture = GestureDescription.Builder().addStroke(stroke).build()
        return dispatchGestureBlocking(gesture)
    }

    private fun performSwipe(x1: Float, y1: Float, x2: Float, y2: Float, durationMs: Long): Boolean {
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

    private fun typeTextNative(text: String): Boolean {
        val root = rootInActiveWindow ?: return false
        val target = findEditableNode(root) ?: return false
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
        }
        if (target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) {
            return true
        }
        // Fallback: copy UTF-8 text to clipboard and paste into node
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("nawa", text))
        return target.performAction(AccessibilityNodeInfo.ACTION_PASTE)
    }

    private fun findEditableNode(node: AccessibilityNodeInfo?): AccessibilityNodeInfo? {
        if (node == null) return null
        if (node.isEditable && node.isFocused) return node
        for (i in 0 until node.childCount) {
            val found = findEditableNode(node.getChild(i))
            if (found != null) return found
        }
        if (node.isEditable) return node
        return null
    }

    private fun tryClickNodeOrTap(node: AccessibilityNodeInfo, cx: Float, cy: Float): Boolean {
        var cur: AccessibilityNodeInfo? = node
        var hops = 0
        while (cur != null && hops < 4) {
            if (cur.isClickable && cur.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                return true
            }
            cur = cur.parent
            hops++
        }
        return performTap(cx, cy, 55L)
    }

    private data class NodeMatch(val score: Int, val node: AccessibilityNodeInfo, val cx: Float, val cy: Float, val label: String)

    private fun findBestNodeByText(rawTarget: String): Quadruple<AccessibilityNodeInfo, Float, Float, String>? {
        val root = rootInActiveWindow ?: return null
        val q = normArabic(rawTarget)
        if (q.isEmpty()) return null
        var best: NodeMatch? = null

        fun visit(node: AccessibilityNodeInfo?) {
            if (node == null) return
            val text = node.text?.toString()?.trim().orEmpty()
            val desc = node.contentDescription?.toString()?.trim().orEmpty()
            val rid = node.viewIdResourceName?.substringAfterLast("/")?.trim().orEmpty()
            val tn = normArabic(text)
            val dn = normArabic(desc)
            val rn = normArabic(rid)
            var score = when {
                tn == q || dn == q -> 100
                (tn.isNotEmpty() && tn.startsWith(q)) || (dn.isNotEmpty() && dn.startsWith(q)) -> 80
                tn.contains(q) || dn.contains(q) -> 65
                q.length >= 3 && tn.length >= 3 && q.contains(tn) -> 45
                rn.isNotEmpty() && rn.contains(q) -> 35
                else -> 0
            }
            if (score > 0) {
                if (node.isClickable) score += 15
                val rect = Rect()
                node.getBoundsInScreen(rect)
                if (!rect.isEmpty) {
                    val label = text.ifEmpty { desc.ifEmpty { rid } }
                    val candidate = NodeMatch(score, node, rect.centerX().toFloat(), rect.centerY().toFloat(), label)
                    if (best == null || candidate.score > best!!.score) {
                        best = candidate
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

    private data class Quadruple<A, B, C, D>(val first: A, val second: B, val third: C, val fourth: D)

    private fun normArabic(raw: String): String {
        return raw.lowercase()
            .replace(Regex("[أإآ]"), "ا")
            .replace("ة", "ه")
            .replace("ى", "ي")
            .replace(Regex("[\u064B-\u0652]"), "")
            .replace(Regex("\\s+"), " ")
            .trim()
    }

    private fun uploadScreenSnapshot(baseUrl: String) {
        val root = rootInActiveWindow ?: return
        val nodes = JSONArray()
        val rect = Rect()
        val maxNodes = 80

        fun walk(node: AccessibilityNodeInfo?) {
            if (node == null || nodes.length() >= maxNodes) return
            val text = node.text?.toString()?.trim().orEmpty()
            val desc = node.contentDescription?.toString()?.trim().orEmpty()
            val rid = node.viewIdResourceName?.substringAfterLast("/")?.trim().orEmpty()
            val clickable = node.isClickable
            if (text.isNotEmpty() || desc.isNotEmpty() || (clickable && rid.isNotEmpty())) {
                node.getBoundsInScreen(rect)
                if (!rect.isEmpty) {
                    val obj = JSONObject()
                        .put("clickable", clickable)
                        .put("centerX", rect.centerX())
                        .put("centerY", rect.centerY())
                        .put("bounds", "[${rect.left},${rect.top}][${rect.right},${rect.bottom}]")
                    if (text.isNotEmpty()) obj.put("text", text.take(100))
                    if (desc.isNotEmpty()) obj.put("desc", desc.take(100))
                    if (rid.isNotEmpty()) obj.put("resourceId", rid.take(60))
                    val cls = node.className?.toString()?.substringAfterLast(".")
                    if (!cls.isNullOrEmpty()) obj.put("className", cls.take(40))
                    nodes.put(obj)
                }
            }
            for (i in 0 until node.childCount) {
                walk(node.getChild(i))
                if (nodes.length() >= maxNodes) break
            }
        }
        walk(root)

        val pkg = root.packageName?.toString().orEmpty()
        val appLabel = try {
            val info = packageManager.getApplicationInfo(pkg, 0)
            packageManager.getApplicationLabel(info).toString()
        } catch (_: Throwable) {
            pkg
        }
        val dm = resources.displayMetrics
        val payload = JSONObject()
            .put("appPackage", pkg)
            .put("appLabel", appLabel)
            .put("screenWidth", dm.widthPixels)
            .put("screenHeight", dm.heightPixels)
            .put("nodes", nodes)
        httpPostJson("$baseUrl/api/android-bridge/screen", payload.toString())
    }

    private fun uploadScreenshot(baseUrl: String): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            uploadScreenSnapshot(baseUrl)
            return false
        }
        val latch = CountDownLatch(1)
        val b64Ref = AtomicReference<String?>(null)
        takeScreenshot(
            Display.DEFAULT_DISPLAY,
            mainExecutor,
            object : TakeScreenshotCallback {
                override fun onSuccess(screenshot: ScreenshotResult) {
                    try {
                        val hwBuf = screenshot.hardwareBuffer
                        val cs = screenshot.colorSpace
                        val hwBitmap = Bitmap.wrapHardwareBuffer(hwBuf, cs)
                        val soft = hwBitmap?.copy(Bitmap.Config.ARGB_8888, false)
                        hwBuf.close()
                        if (soft != null) {
                            val maxW = 900
                            val resized = if (soft.width > maxW) {
                                val nh = (soft.height * (maxW.toFloat() / soft.width)).toInt().coerceAtLeast(1)
                                Bitmap.createScaledBitmap(soft, maxW, nh, true)
                            } else soft
                            val out = ByteArrayOutputStream()
                            resized.compress(Bitmap.CompressFormat.JPEG, 76, out)
                            b64Ref.set(Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP))
                        }
                    } catch (_: Throwable) {
                        b64Ref.set(null)
                    } finally {
                        latch.countDown()
                    }
                }
                override fun onFailure(errorCode: Int) {
                    latch.countDown()
                }
            }
        )
        latch.await(6, TimeUnit.SECONDS)
        val b64 = b64Ref.get() ?: return false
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
