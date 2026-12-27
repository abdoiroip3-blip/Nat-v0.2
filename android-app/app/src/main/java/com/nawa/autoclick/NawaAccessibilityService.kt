package com.nawa.autoclick

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * New Skydive System 1 + System 2 (v2):
 * - System 1: Structured Screen-Map Index (semantic UI element table, zero screenshots/vision).
 * - System 2: Literal Semantic Plan Executor (native Accessibility node actions only, zero coordinate taps/gestures).
 */
class NawaAccessibilityService : AccessibilityService() {

    private data class ElementRef(
        val id: String,
        val windowId: Int,
        val bounds: Rect,
        val kind: String,
        val label: String,
        val text: String,
        val desc: String,
        val hint: String,
        val resourceId: String,
        val className: String,
        val clickable: Boolean,
        val longClickable: Boolean,
        val editable: Boolean,
        val scrollable: Boolean,
        val checked: Boolean,
        val focused: Boolean,
        val enabled: Boolean
    )

    private val worker = Executors.newSingleThreadExecutor()
    private val running = AtomicBoolean(false)
    private val elementRefs = ConcurrentHashMap<String, ElementRef>()
    @Volatile private var lastObservedPackage: String = ""
    @Volatile private var lastObservedLabel: String = ""

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        startPollingLoop()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val pkg = event.packageName?.toString().orEmpty()
        if (pkg.isEmpty() || pkg == packageName || pkg == "com.android.systemui") return
        if (event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            lastObservedPackage = pkg
            lastObservedLabel = resolveAppLabel(pkg)
        }
    }

    override fun onInterrupt() {
        // No-op
    }

    override fun onDestroy() {
        running.set(false)
        elementRefs.clear()
        if (instance === this) instance = null
        worker.shutdownNow()
        super.onDestroy()
    }

    fun getCurrentAppPackage(): String {
        val activeRoot = try {
            findBestTargetRoot()
        } catch (_: Throwable) {
            null
        }
        val pkg = activeRoot?.packageName?.toString().orEmpty()
        if (pkg.isNotEmpty() && pkg != packageName) {
            lastObservedPackage = pkg
            lastObservedLabel = resolveAppLabel(pkg)
            return pkg
        }
        return lastObservedPackage
    }

    /**
     * System 1: Builds a clean semantic Screen-Map JSON with stable E1..En element IDs.
     * Never captures screenshots, pixels, or coordinate overlays.
     */
    @Synchronized
    fun buildScreenMapJson(): JSONObject {
        val newRefs = LinkedHashMap<String, ElementRef>()
        val elementsArr = JSONArray()
        var appPkg = ""
        var focusedElementId: String? = null
        var hasEditable = false
        val fingerprintBuilder = StringBuilder()

        val root = findBestTargetRoot()
        if (root != null) {
            appPkg = root.packageName?.toString().orEmpty()
            if (appPkg.isNotEmpty()) {
                lastObservedPackage = appPkg
                lastObservedLabel = resolveAppLabel(appPkg)
            }
            val windowId = root.windowId
            val collected = ArrayList<ElementRef>(120)
            collectSemanticElements(root, windowId, collected, 0)
            for (ref in collected) {
                if (newRefs.size >= 110) break
                newRefs[ref.id] = ref
                if (ref.editable) hasEditable = true
                if (ref.focused && (focusedElementId == null || ref.editable)) {
                    focusedElementId = ref.id
                }
                val item = JSONObject()
                    .put("id", ref.id)
                    .put("kind", ref.kind)
                    .put("label", ref.label)
                    .put("enabled", ref.enabled)
                if (ref.text.isNotEmpty()) item.put("text", ref.text)
                if (ref.desc.isNotEmpty()) item.put("desc", ref.desc)
                if (ref.hint.isNotEmpty()) item.put("hint", ref.hint)
                if (ref.resourceId.isNotEmpty()) item.put("resourceId", ref.resourceId)
                if (ref.className.isNotEmpty()) item.put("className", ref.className)
                if (ref.clickable) item.put("clickable", true)
                if (ref.longClickable) item.put("longClickable", true)
                if (ref.editable) item.put("editable", true)
                if (ref.scrollable) item.put("scrollable", true)
                if (ref.checked) item.put("checked", true)
                if (ref.focused) item.put("focused", true)
                elementsArr.put(item)
                fingerprintBuilder.append(ref.id).append(':').append(ref.label.take(24)).append('|')
            }
        }

        elementRefs.clear()
        elementRefs.putAll(newRefs)

        val resolvedPkg = appPkg.ifEmpty { lastObservedPackage }
        val resolvedLabel = if (resolvedPkg.isNotEmpty()) resolveAppLabel(resolvedPkg) else ""
        val screenHash = sha1Short("$resolvedPkg|${fingerprintBuilder}")

        val out = JSONObject()
            .put("appPackage", resolvedPkg)
            .put("appLabel", resolvedLabel)
            .put("screenHash", screenHash)
            .put("elementCount", elementsArr.length())
            .put("elements", elementsArr)
            .put("hasEditableField", hasEditable)
        if (focusedElementId != null) {
            out.put("focusedElementId", focusedElementId)
        } else {
            out.put("focusedElementId", JSONObject.NULL)
        }
        return out
    }

    /**
     * Produces a short Arabic preview of the currently indexed Screen-Map elements.
     */
    fun formatScreenMapPreview(maxItems: Int = 18): String {
        val map = buildScreenMapJson()
        val appName = map.optString("appLabel").ifEmpty { map.optString("appPackage").ifEmpty { "الشاشة الحالية" } }
        val elems = map.optJSONArray("elements") ?: JSONArray()
        if (elems.length() == 0) {
            return "لا توجد عناصر مقروءة حالياً في «$appName»."
        }
        val sb = StringBuilder("خريطة «$appName» (${elems.length()} عنصر):\n")
        val limit = elems.length().coerceAtMost(maxItems)
        for (i in 0 until limit) {
            val e = elems.getJSONObject(i)
            val id = e.optString("id")
            val kind = e.optString("kind")
            val label = e.optString("label").take(42)
            sb.append(id).append(" [").append(kind).append("] ").append(label)
            if (i < limit - 1) sb.append("\n")
        }
        if (elems.length() > limit) {
            sb.append("\n... و").append(elems.length() - limit).append(" عنصر إضافي")
        }
        return sb.toString()
    }

    /**
     * System 2: Executes a single validated semantic plan step using native Accessibility actions only.
     * Zero coordinates, zero synthetic touch gestures, zero automatic follow-up steps.
     */
    fun executeSemanticPlanStep(step: JSONObject): JSONObject {
        val op = step.optString("op").trim().uppercase()
        return when (op) {
            "NO_OP" -> JSONObject()
                .put("ok", true)
                .put("status", "no_op")
                .put("message", step.optString("reason").ifEmpty { "لم أنفّذ أي إجراء." })

            "PRESS_NODE" -> {
                val targetId = step.optString("targetId").trim().uppercase()
                val label = step.optString("label").trim()
                val ref = elementRefs[targetId]
                    ?: return resultFail("not_found", "العنصر $targetId لم يعد موجوداً في خريطة الشاشة.")
                val node = findLiveNodeForRef(ref)
                    ?: return resultFail("not_found", "لم أجد العنصر «${ref.label}» ($targetId) حياً الآن — لم أنفّذ بديلاً.")
                val ok = performClickOnNodeOrAncestor(node, longClick = false)
                if (ok) {
                    resultOk("تم الضغط على «${label.ifEmpty { ref.label }}» ($targetId).")
                } else {
                    resultFail("action_failed", "تعذّر تنفيذ الضغط على «${ref.label}» ($targetId).")
                }
            }

            "LONG_PRESS_NODE" -> {
                val targetId = step.optString("targetId").trim().uppercase()
                val label = step.optString("label").trim()
                val ref = elementRefs[targetId]
                    ?: return resultFail("not_found", "العنصر $targetId لم يعد موجوداً في خريطة الشاشة.")
                val node = findLiveNodeForRef(ref)
                    ?: return resultFail("not_found", "لم أجد العنصر «${ref.label}» ($targetId) حياً الآن — لم أنفّذ بديلاً.")
                val ok = performClickOnNodeOrAncestor(node, longClick = true)
                if (ok) {
                    resultOk("تم الضغط المطوّل على «${label.ifEmpty { ref.label }}» ($targetId).")
                } else {
                    resultFail("action_failed", "تعذّر تنفيذ الضغط المطوّل على «${ref.label}» ($targetId).")
                }
            }

            "SET_TEXT" -> {
                val targetId = step.optString("targetId").trim().uppercase()
                val textToWrite = step.optString("text", "")
                val ref = elementRefs[targetId]
                    ?: return resultFail("not_found", "حقل الكتابة $targetId لم يعد موجوداً.")
                val node = findLiveNodeForRef(ref)
                    ?: return resultFail("not_found", "لم أجد حقل الكتابة $targetId حياً الآن.")
                val ok = setTextOnNode(node, textToWrite)
                if (ok) {
                    resultOk("تمت كتابة «${textToWrite.take(40)}» في $targetId.")
                } else {
                    resultFail("action_failed", "تعذّرت الكتابة في الحقل $targetId.")
                }
            }

            "SCROLL_DIR" -> {
                val dir = step.optString("direction").trim().lowercase()
                val ok = performSemanticScroll(dir)
                if (ok) {
                    resultOk("تم التمرير ($dir) مرة واحدة.")
                } else {
                    resultFail("not_scrollable", "لا توجد قائمة قابلة للتمرير في الشاشة الحالية.")
                }
            }

            "OPEN_APP" -> {
                val pkg = step.optString("packageName").trim()
                val label = step.optString("label").trim().ifEmpty { pkg }
                if (pkg.isEmpty()) {
                    return resultFail("invalid_package", "اسم حزمة التطبيق غير صالح.")
                }
                val ok = launchPackageStrict(pkg)
                if (ok) {
                    resultOk("تم فتح «$label».")
                } else {
                    resultFail("launch_failed", "تعذّر فتح التطبيق «$label».")
                }
            }

            "SYSTEM_ACTION" -> {
                val name = step.optString("name").trim().lowercase()
                executeSystemAction(name)
            }

            else -> resultFail("unsupported_op", "تم تجاهل أمر غير مدعوم في النظام الجديد: $op")
        }
    }

    private fun executeSystemAction(name: String): JSONObject {
        return when (name) {
            "back" -> {
                val ok = performGlobalAction(GLOBAL_ACTION_BACK)
                if (ok) resultOk("تم الرجوع للخلف.") else resultFail("action_failed", "تعذّر تنفيذ الرجوع.")
            }
            "home" -> {
                val ok = performGlobalAction(GLOBAL_ACTION_HOME)
                if (ok) resultOk("تم الانتقال إلى الشاشة الرئيسية.") else resultFail("action_failed", "تعذّر فتح الشاشة الرئيسية.")
            }
            "recents" -> {
                val ok = performGlobalAction(GLOBAL_ACTION_RECENTS)
                if (ok) resultOk("تم فتح التطبيقات المفتوحة.") else resultFail("action_failed", "تعذّر فتح التطبيقات المفتوحة.")
            }
            "quick_settings" -> {
                val ok = performGlobalAction(GLOBAL_ACTION_QUICK_SETTINGS)
                if (ok) resultOk("تم فتح الضبط السريع.") else resultFail("action_failed", "تعذّر فتح الضبط السريع.")
            }
            "lock" -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    val ok = performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN)
                    if (ok) resultOk("تم قفل الشاشة.") else resultFail("action_failed", "تعذّر قفل الشاشة.")
                } else {
                    resultFail("unsupported", "قفل الشاشة غير مدعوم على هذا الإصدار من أندرويد.")
                }
            }
            "settings" -> {
                val ok = try {
                    startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    true
                } catch (_: Throwable) {
                    false
                }
                if (ok) resultOk("تم فتح الإعدادات.") else resultFail("launch_failed", "تعذّر فتح الإعدادات.")
            }
            "app_drawer" -> {
                val ok = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    performGlobalAction(GLOBAL_ACTION_ACCESSIBILITY_ALL_APPS)
                } else {
                    performGlobalAction(GLOBAL_ACTION_HOME)
                }
                if (ok) resultOk("تم فتح قائمة التطبيقات.") else resultFail("action_failed", "تعذّر فتح قائمة التطبيقات.")
            }
            else -> resultFail("unsupported_system_action", "أمر نظام غير معروف: $name")
        }
    }

    private fun launchPackageStrict(pkg: String): Boolean {
        return try {
            val intent = packageManager.getLaunchIntentForPackage(pkg) ?: return false
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
            startActivity(intent)
            true
        } catch (_: Throwable) {
            false
        }
    }

    private fun setTextOnNode(node: AccessibilityNodeInfo, text: String): Boolean {
        return try {
            node.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
            val args = Bundle().apply {
                putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
            }
            node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        } catch (_: Throwable) {
            false
        }
    }

    private fun performClickOnNodeOrAncestor(node: AccessibilityNodeInfo, longClick: Boolean): Boolean {
        val actionId = if (longClick) AccessibilityNodeInfo.ACTION_LONG_CLICK else AccessibilityNodeInfo.ACTION_CLICK
        var cur: AccessibilityNodeInfo? = node
        var depth = 0
        while (cur != null && depth < 6) {
            val canAct = if (longClick) cur.isLongClickable else cur.isClickable
            if (canAct && cur.isEnabled) {
                val done = try {
                    cur.performAction(actionId)
                } catch (_: Throwable) {
                    false
                }
                if (done) return true
            }
            // Try direct action on node 0 even if OEM reports clickable=false on custom views
            if (depth == 0 && cur.isEnabled) {
                val direct = try {
                    cur.performAction(actionId)
                } catch (_: Throwable) {
                    false
                }
                if (direct) return true
            }
            cur = try {
                cur.parent
            } catch (_: Throwable) {
                null
            }
            depth += 1
        }
        return false
    }

    private fun performSemanticScroll(direction: String): Boolean {
        val root = findBestTargetRoot() ?: return false
        val scrollables = ArrayList<AccessibilityNodeInfo>()
        collectScrollableNodes(root, scrollables, 0)
        if (scrollables.isEmpty()) return false

        // Pick the largest visible scrollable container
        val best = scrollables.maxByOrNull { node ->
            val r = Rect()
            node.getBoundsInScreen(r)
            (r.width().coerceAtLeast(0).toLong()) * (r.height().coerceAtLeast(0).toLong())
        } ?: return false

        val action = when (direction) {
            "down" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
                best.actionList.any { it.id == AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_DOWN.id }
            ) AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_DOWN.id else AccessibilityNodeInfo.ACTION_SCROLL_FORWARD

            "up" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
                best.actionList.any { it.id == AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_UP.id }
            ) AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_UP.id else AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD

            "right" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
                best.actionList.any { it.id == AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_RIGHT.id }
            ) AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_RIGHT.id else AccessibilityNodeInfo.ACTION_SCROLL_FORWARD

            "left" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
                best.actionList.any { it.id == AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_LEFT.id }
            ) AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_LEFT.id else AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD

            else -> return false
        }
        return try {
            best.performAction(action)
        } catch (_: Throwable) {
            false
        }
    }

    private fun collectScrollableNodes(
        node: AccessibilityNodeInfo?,
        out: MutableList<AccessibilityNodeInfo>,
        depth: Int
    ) {
        if (node == null || depth > 28) return
        if (node.isVisibleToUser && node.isScrollable) {
            out.add(node)
        }
        for (i in 0 until node.childCount) {
            collectScrollableNodes(node.getChild(i), out, depth + 1)
        }
    }

    private fun findBestTargetRoot(): AccessibilityNodeInfo? {
        try {
            val allWins = windows
            if (!allWins.isNullOrEmpty()) {
                val appWindows = allWins
                    .filter { it.type == AccessibilityWindowInfo.TYPE_APPLICATION && it.root != null }
                    .sortedByDescending { it.layer }
                for (w in appWindows) {
                    val r = w.root ?: continue
                    val pkg = r.packageName?.toString().orEmpty()
                    if (pkg.isNotEmpty() && pkg != packageName) {
                        return r
                    }
                }
            }
        } catch (_: Throwable) {}

        val active = try {
            rootInActiveWindow
        } catch (_: Throwable) {
            null
        }
        if (active != null && active.packageName?.toString() != packageName) {
            return active
        }
        return active
    }

    private fun collectSemanticElements(
        node: AccessibilityNodeInfo?,
        windowId: Int,
        out: MutableList<ElementRef>,
        depth: Int
    ) {
        if (node == null || depth > 32 || out.size >= 110) return
        if (!node.isVisibleToUser) return

        val text = node.text?.toString()?.trim().orEmpty().take(100)
        val desc = node.contentDescription?.toString()?.trim().orEmpty().take(100)
        val hint = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            node.hintText?.toString()?.trim().orEmpty().take(60)
        } else {
            ""
        }
        val rawResId = node.viewIdResourceName?.substringAfterLast("/")?.trim().orEmpty().take(60)
        val shortClass = node.className?.toString()?.substringAfterLast(".")?.trim().orEmpty().take(40)

        val clickable = node.isClickable
        val longClickable = node.isLongClickable
        val editable = node.isEditable
        val scrollable = node.isScrollable
        val checked = node.isChecked
        val focused = node.isFocused
        val enabled = node.isEnabled

        val hasLabel = text.isNotEmpty() || desc.isNotEmpty() || hint.isNotEmpty()
        val isMeaningfulInteractive = editable || ((clickable || longClickable) && (hasLabel || rawResId.isNotEmpty()))
        val isMeaningfulText = hasLabel && !scrollable

        if (isMeaningfulInteractive || isMeaningfulText) {
            val bounds = Rect()
            node.getBoundsInScreen(bounds)
            if (bounds.width() > 2 && bounds.height() > 2) {
                val label = when {
                    text.isNotEmpty() -> text
                    desc.isNotEmpty() -> desc
                    hint.isNotEmpty() -> hint
                    rawResId.isNotEmpty() -> rawResId
                    else -> shortClass
                }
                val kind = when {
                    editable -> "input"
                    node.isCheckable -> "switch"
                    shortClass.contains("Tab", ignoreCase = true) -> "tab"
                    shortClass.contains("Button", ignoreCase = true) || clickable -> "button"
                    shortClass.contains("Link", ignoreCase = true) -> "link"
                    longClickable -> "item"
                    else -> "text"
                }
                val id = "E${out.size + 1}"
                out.add(
                    ElementRef(
                        id = id,
                        windowId = windowId,
                        bounds = bounds,
                        kind = kind,
                        label = label,
                        text = text,
                        desc = desc,
                        hint = hint,
                        resourceId = rawResId,
                        className = shortClass,
                        clickable = clickable,
                        longClickable = longClickable,
                        editable = editable,
                        scrollable = scrollable,
                        checked = checked,
                        focused = focused,
                        enabled = enabled
                    )
                )
            }
        }

        for (i in 0 until node.childCount) {
            if (out.size >= 110) break
            collectSemanticElements(node.getChild(i), windowId, out, depth + 1)
        }
    }

    private fun findLiveNodeForRef(ref: ElementRef): AccessibilityNodeInfo? {
        val root = findBestTargetRoot() ?: return null
        var exactMatch: AccessibilityNodeInfo? = null
        var fallbackBoundsMatch: AccessibilityNodeInfo? = null

        fun walk(node: AccessibilityNodeInfo?, depth: Int) {
            if (node == null || depth > 34 || exactMatch != null) return
            if (!node.isVisibleToUser) return
            val bounds = Rect()
            node.getBoundsInScreen(bounds)
            val text = node.text?.toString()?.trim().orEmpty().take(100)
            val desc = node.contentDescription?.toString()?.trim().orEmpty().take(100)
            val resId = node.viewIdResourceName?.substringAfterLast("/")?.trim().orEmpty().take(60)

            val sameBounds = bounds == ref.bounds
            val sameText = (ref.text.isEmpty() || text == ref.text) &&
                (ref.desc.isEmpty() || desc == ref.desc) &&
                (ref.resourceId.isEmpty() || resId == ref.resourceId)
            val sameEditable = node.isEditable == ref.editable

            if (sameBounds && sameText && sameEditable) {
                exactMatch = node
                return
            }
            if (fallbackBoundsMatch == null && sameText && sameEditable &&
                (ref.text.isNotEmpty() || ref.desc.isNotEmpty() || ref.resourceId.isNotEmpty())
            ) {
                val closeX = kotlin.math.abs(bounds.centerX() - ref.bounds.centerX()) <= 48
                val closeY = kotlin.math.abs(bounds.centerY() - ref.bounds.centerY()) <= 48
                if (closeX && closeY) {
                    fallbackBoundsMatch = node
                }
            }
            for (i in 0 until node.childCount) {
                if (exactMatch != null) return
                walk(node.getChild(i), depth + 1)
            }
        }

        walk(root, 0)
        return exactMatch ?: fallbackBoundsMatch
    }

    private fun resolveAppLabel(pkg: String): String {
        return try {
            val info = packageManager.getApplicationInfo(pkg, 0)
            packageManager.getApplicationLabel(info).toString().trim()
        } catch (_: Throwable) {
            pkg
        }
    }

    private fun sha1Short(input: String): String {
        return try {
            val digest = MessageDigest.getInstance("SHA-1").digest(input.toByteArray(Charsets.UTF_8))
            digest.take(6).joinToString("") { "%02x".format(it) }
        } catch (_: Throwable) {
            input.hashCode().toString(16)
        }
    }

    private fun resultOk(message: String): JSONObject =
        JSONObject().put("ok", true).put("status", "ok").put("message", message)

    private fun resultFail(status: String, message: String): JSONObject =
        JSONObject().put("ok", false).put("status", status).put("message", message)

    /**
     * Lightweight bridge poll keeping remote control strictly on the new Screen-Map + semantic actions.
     */
    private fun startPollingLoop() {
        if (!running.compareAndSet(false, true)) return
        worker.execute {
            val model = URLEncoder.encode(Build.MODEL ?: "Android", "UTF-8")
            val androidVer = URLEncoder.encode(Build.VERSION.RELEASE ?: "unknown", "UTF-8")
            while (running.get() && !Thread.currentThread().isInterrupted) {
                try {
                    val baseUrl = BridgeConfig.getServerUrl(this)
                    val pollUrl = "$baseUrl/api/android-bridge/poll?backend=accessibility_v2&model=$model&android=$androidVer"
                    val body = httpGet(pollUrl)
                    if (!body.isNullOrBlank()) {
                        val json = JSONObject(body)
                        val cmds = json.optJSONArray("commands") ?: JSONArray()
                        for (i in 0 until cmds.length()) {
                            val cmd = cmds.getJSONObject(i)
                            executeRemoteBridgeCommand(baseUrl, cmd)
                        }
                    }
                } catch (_: Throwable) {
                    // Retry silently on brief network interruptions
                }
                try {
                    Thread.sleep(1000)
                } catch (_: InterruptedException) {
                    break
                }
            }
        }
    }

    private fun executeRemoteBridgeCommand(baseUrl: String, cmd: JSONObject) {
        val id = cmd.optString("id")
        val action = cmd.optString("action").trim().lowercase()
        val text = cmd.optString("text")
        val pkg = cmd.optString("packageName")

        val reply = when (action) {
            "screen_map", "read_screen" -> {
                val map = buildScreenMapJson()
                resultOk(map.toString())
            }
            "scroll_down" -> executeSemanticPlanStep(JSONObject().put("op", "SCROLL_DIR").put("direction", "down"))
            "scroll_up" -> executeSemanticPlanStep(JSONObject().put("op", "SCROLL_DIR").put("direction", "up"))
            "scroll_left" -> executeSemanticPlanStep(JSONObject().put("op", "SCROLL_DIR").put("direction", "left"))
            "scroll_right" -> executeSemanticPlanStep(JSONObject().put("op", "SCROLL_DIR").put("direction", "right"))
            "back" -> executeSystemAction("back")
            "home" -> executeSystemAction("home")
            "recents" -> executeSystemAction("recents")
            "lock_screen", "lock" -> executeSystemAction("lock")
            "open_settings", "settings" -> executeSystemAction("settings")
            "quick_settings" -> executeSystemAction("quick_settings")
            "open_app_drawer", "app_drawer" -> executeSystemAction("app_drawer")
            "launch", "launch_app", "open_app" -> executeSemanticPlanStep(
                JSONObject().put("op", "OPEN_APP").put("packageName", pkg).put("label", text.ifEmpty { pkg })
            )
            "press_node" -> executeSemanticPlanStep(
                JSONObject().put("op", "PRESS_NODE").put("targetId", cmd.optString("targetId")).put("label", text)
            )
            "long_press_node" -> executeSemanticPlanStep(
                JSONObject().put("op", "LONG_PRESS_NODE").put("targetId", cmd.optString("targetId")).put("label", text)
            )
            "set_text" -> executeSemanticPlanStep(
                JSONObject().put("op", "SET_TEXT").put("targetId", cmd.optString("targetId")).put("text", text)
            )
            else -> resultFail("removed_action", "هذا الإجراء غير متاح في نظام خريطة العناصر الحرفي.")
        }

        if (id.isNotEmpty()) {
            try {
                httpPostJson(
                    "$baseUrl/api/android-bridge/result",
                    JSONObject()
                        .put("id", id)
                        .put("ok", reply.optBoolean("ok", false))
                        .put("output", reply.optString("message"))
                        .put("error", if (reply.optBoolean("ok", false)) "" else reply.optString("message"))
                )
            } catch (_: Throwable) {}
        }
    }

    private fun httpGet(urlStr: String): String? {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            connectTimeout = 5000
            readTimeout = 6000
            requestMethod = "GET"
        }
        return try {
            if (conn.responseCode in 200..299) {
                conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            } else null
        } finally {
            conn.disconnect()
        }
    }

    private fun httpPostJson(urlStr: String, body: JSONObject) {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            connectTimeout = 5000
            readTimeout = 6000
            requestMethod = "POST"
            doOutput = true
            setRequestProperty("Content-Type", "application/json; charset=UTF-8")
        }
        try {
            conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            conn.responseCode
        } finally {
            conn.disconnect()
        }
    }

    companion object {
        @Volatile
        var instance: NawaAccessibilityService? = null
    }
}
