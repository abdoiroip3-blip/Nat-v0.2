package com.nawa.autoclick

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * New Skydive Overlay (v2):
 * - Uses ONLY System 1 (Structured Screen-Map Index) and System 2 (Literal Command Plan Compiler & Executor).
 * - Zero screenshots, zero MediaProjection, zero coordinate tapping, zero visual cursor, zero autonomous actions.
 */
class NawaOverlayService : Service() {

    private lateinit var windowManager: WindowManager
    private var rootView: LinearLayout? = null
    private var expandedCardView: LinearLayout? = null
    private var collapsedBubbleView: LinearLayout? = null
    private var speakerBtnView: Button? = null
    private var stopBtnView: Button? = null
    private var micBtnView: Button? = null
    private var sendBtnView: Button? = null
    private var userBubbleView: TextView? = null
    private var replyView: TextView? = null
    private var replyScrollView: ScrollView? = null
    private var inputView: EditText? = null
    private var subtitleTextView: TextView? = null
    private var params: WindowManager.LayoutParams? = null

    private val mainHandler = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val cancelRequested = AtomicBoolean(false)

    private var speechRecognizer: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var speakerOn = true
    private var isListening = false
    private var isExpanded = true
    private var isBusy = false
    private var isOverlayFocusable = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
        startForegroundSafe()
        initTts()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this)) {
            createOverlayUi()
        } else {
            stopSelf()
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForegroundSafe()
        return START_STICKY
    }

    private fun startForegroundSafe() {
        val channelId = "nawa_skydive_v2"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val mgr = getSystemService(NotificationManager::class.java)
            val ch = NotificationChannel(
                channelId,
                "نواة · سكاي دايف",
                NotificationManager.IMPORTANCE_LOW
            )
            mgr?.createNotificationChannel(ch)
        }
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, channelId)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        val notification = builder
            .setContentTitle("نواة · سكاي دايف")
            .setContentText("نظام خريطة العناصر والتنفيذ الحرفي نشط")
            .setSmallIcon(android.R.drawable.ic_menu_compass)
            .build()
        try {
            startForeground(4402, notification)
        } catch (_: Throwable) {}
    }

    private fun initTts() {
        try {
            tts = TextToSpeech(this) { status ->
                if (status == TextToSpeech.SUCCESS) {
                    val res = tts?.setLanguage(Locale("ar"))
                    ttsReady = res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED
                }
            }
        } catch (_: Throwable) {}
    }

    private fun speak(text: String) {
        if (!speakerOn || !ttsReady || text.isBlank()) return
        try {
            tts?.speak(text.take(180), TextToSpeech.QUEUE_FLUSH, null, "nawa_sd_${System.currentTimeMillis()}")
        } catch (_: Throwable) {}
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun roundedBg(fillHex: String, strokeHex: String? = null, radiusDp: Int = 18): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(radiusDp).toFloat()
            setColor(Color.parseColor(fillHex))
            if (strokeHex != null) {
                setStroke(dp(1), Color.parseColor(strokeHex))
            }
        }
    }

    private fun createOverlayUi() {
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }
        val lp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.END
            x = dp(12)
            y = dp(90)
        }
        params = lp

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        rootView = root

        // Collapsed bubble
        val bubble = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = roundedBg("#F00C1513", "#36F59E0B", 24)
            setPadding(dp(12), dp(8), dp(12), dp(8))
            visibility = View.GONE
        }
        val bubbleTitle = TextView(this).apply {
            text = "نواة"
            setTextColor(Color.WHITE)
            textSize = 13f
            setPadding(dp(6), 0, dp(6), 0)
        }
        bubble.addView(bubbleTitle)
        attachDragAndClick(bubble) { toggleExpanded(true) }
        collapsedBubbleView = bubble

        // Expanded card
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            background = roundedBg("#F50B1110", "#3D34D399", 20)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            minimumWidth = dp(292)
        }

        // Header row
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, 0, 0, dp(6))
        }
        val titleCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val titleView = TextView(this).apply {
            text = "نواة · سكاي دايف"
            setTextColor(Color.WHITE)
            textSize = 14f
        }
        val subtitleView = TextView(this).apply {
            text = "خريطة العناصر · تنفيذ حرفي فقط"
            setTextColor(Color.parseColor("#6EE7B7"))
            textSize = 10.5f
        }
        subtitleTextView = subtitleView
        titleCol.addView(titleView)
        titleCol.addView(subtitleView)
        header.addView(titleCol)

        val mapBtn = iconButton("📋") { previewScreenMap() }
        val spkBtn = iconButton(if (speakerOn) "🔊" else "🔇") {
            speakerOn = !speakerOn
            speakerBtnView?.text = if (speakerOn) "🔊" else "🔇"
        }
        speakerBtnView = spkBtn
        val minBtn = iconButton("—") { toggleExpanded(false) }
        val closeBtn = iconButton("✕") { stopSelf() }

        header.addView(mapBtn)
        header.addView(spkBtn)
        header.addView(minBtn)
        header.addView(closeBtn)
        attachDragAndClick(header, null)
        card.addView(header)

        // Reply & user command area
        val scroll = ScrollView(this).apply {
            layoutParams = LinearLayout.LayoutParams(dp(268), dp(112))
            background = roundedBg("#18FFFFFF", "#1FFFFFFF", 12)
            setPadding(dp(8), dp(6), dp(8), dp(6))
        }
        val msgCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        val userView = TextView(this).apply {
            text = ""
            setTextColor(Color.parseColor("#FCD34D"))
            textSize = 11.5f
            visibility = View.GONE
            setPadding(0, 0, 0, dp(4))
        }
        val rView = TextView(this).apply {
            text = "جاهزة. سأنفّذ فقط ما تطلبه بالحرف عبر خريطة العناصر — بدون تصوير الشاشة أو ضغط عشوائي."
            setTextColor(Color.parseColor("#E5E7EB"))
            textSize = 12f
        }
        userBubbleView = userView
        replyView = rView
        msgCol.addView(userView)
        msgCol.addView(rView)
        scroll.addView(msgCol)
        replyScrollView = scroll
        card.addView(scroll)

        // Input row
        val inputRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(8), 0, 0)
        }
        val input = EditText(this).apply {
            hint = "اكتب أمرك الحرفي..."
            setHintTextColor(Color.parseColor("#9CA3AF"))
            setTextColor(Color.WHITE)
            textSize = 12.5f
            setSingleLine(true)
            imeOptions = EditorInfo.IME_ACTION_SEND
            background = roundedBg("#22FFFFFF", "#2AFFFFFF", 12)
            setPadding(dp(10), dp(7), dp(10), dp(7))
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setOnTouchListener { _, _ ->
                setOverlayFocusable(true)
                requestFocus()
                false
            }
            setOnEditorActionListener { _, actionId, _ ->
                if (actionId == EditorInfo.IME_ACTION_SEND) {
                    submitInput()
                    true
                } else {
                    false
                }
            }
        }
        inputView = input

        val sendBtn = Button(this).apply {
            text = "إرسال"
            textSize = 11.5f
            setTextColor(Color.WHITE)
            background = roundedBg("#059669", null, 12)
            setPadding(dp(10), dp(4), dp(10), dp(4))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                dp(36)
            ).apply {
                marginStart = dp(5)
            }
            setOnClickListener { submitInput() }
        }
        sendBtnView = sendBtn

        val micBtn = iconButton("🎤") { toggleVoiceInput() }
        micBtnView = micBtn

        inputRow.addView(input)
        inputRow.addView(sendBtn)
        inputRow.addView(micBtn)
        card.addView(inputRow)

        // Bottom controls
        val footer = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(6), 0, 0)
        }
        val stopBtn = Button(this).apply {
            text = "إيقاف"
            textSize = 11f
            setTextColor(Color.parseColor("#FCA5A5"))
            background = roundedBg("#2A7F1D1D", "#44EF4444", 10)
            isEnabled = false
            layoutParams = LinearLayout.LayoutParams(0, dp(32), 1f)
            setOnClickListener {
                cancelRequested.set(true)
                setReply("تم إيقاف التنفيذ فوراً.")
                updateBusyState(false)
            }
        }
        stopBtnView = stopBtn

        val openNawaBtn = Button(this).apply {
            text = "فتح نواة"
            textSize = 11f
            setTextColor(Color.parseColor("#D1FAE5"))
            background = roundedBg("#22FFFFFF", "#2AFFFFFF", 10)
            layoutParams = LinearLayout.LayoutParams(0, dp(32), 1f).apply {
                marginStart = dp(6)
            }
            setOnClickListener {
                val i = Intent(this@NawaOverlayService, MainActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                }
                startActivity(i)
            }
        }

        footer.addView(stopBtn)
        footer.addView(openNawaBtn)
        card.addView(footer)

        expandedCardView = card
        root.addView(card)
        root.addView(bubble)

        try {
            windowManager.addView(root, lp)
        } catch (_: Throwable) {
            stopSelf()
        }
    }

    private fun iconButton(label: String, onClick: () -> Unit): Button {
        return Button(this).apply {
            text = label
            textSize = 12f
            setTextColor(Color.WHITE)
            background = roundedBg("#22FFFFFF", null, 10)
            setPadding(dp(2), dp(2), dp(2), dp(2))
            layoutParams = LinearLayout.LayoutParams(dp(30), dp(30)).apply {
                marginStart = dp(4)
            }
            setOnClickListener { onClick() }
        }
    }

    private fun attachDragAndClick(view: View, onClick: (() -> Unit)?) {
        var initialX = 0
        var initialY = 0
        var touchX = 0f
        var touchY = 0f
        var moved = false
        view.setOnTouchListener { _, event ->
            val lp = params ?: return@setOnTouchListener false
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    initialX = lp.x
                    initialY = lp.y
                    touchX = event.rawX
                    touchY = event.rawY
                    moved = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (touchX - event.rawX).toInt()
                    val dy = (event.rawY - touchY).toInt()
                    if (kotlin.math.abs(dx) > 6 || kotlin.math.abs(dy) > 6) moved = true
                    lp.x = initialX + dx
                    lp.y = initialY + dy
                    try {
                        rootView?.let { windowManager.updateViewLayout(it, lp) }
                    } catch (_: Throwable) {}
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!moved) onClick?.invoke()
                    true
                }
                else -> false
            }
        }
    }

    private fun toggleExpanded(expand: Boolean) {
        isExpanded = expand
        expandedCardView?.visibility = if (expand) View.VISIBLE else View.GONE
        collapsedBubbleView?.visibility = if (expand) View.GONE else View.VISIBLE
        if (!expand) setOverlayFocusable(false)
    }

    private fun setOverlayFocusable(focusable: Boolean) {
        if (isOverlayFocusable == focusable) return
        val lp = params ?: return
        val root = rootView ?: return
        isOverlayFocusable = focusable
        lp.flags = if (focusable) {
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
        } else {
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
        }
        try {
            windowManager.updateViewLayout(root, lp)
            if (focusable) {
                inputView?.postDelayed({
                    val imm = getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager
                    inputView?.let { imm?.showSoftInput(it, InputMethodManager.SHOW_IMPLICIT) }
                }, 80L)
            } else {
                val imm = getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager
                imm?.hideSoftInputFromWindow(root.windowToken, 0)
            }
        } catch (_: Throwable) {}
    }

    private fun previewScreenMap() {
        val a11y = NawaAccessibilityService.instance
        if (a11y == null) {
            setReply("فعّل صلاحية «نواة — خريطة العناصر» في تسهيل الاستخدام أولاً.")
            return
        }
        val preview = a11y.formatScreenMapPreview(16)
        setReply(preview)
    }

    private fun submitInput() {
        val raw = inputView?.text?.toString()?.trim().orEmpty()
        if (raw.isEmpty()) return
        inputView?.setText("")
        setOverlayFocusable(false)
        handleUserCommand(raw)
    }

    private fun toggleVoiceInput() {
        if (isListening) {
            stopVoiceInput()
            return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            setReply("التعرّف على الصوت غير متاح على هذا الجهاز.")
            return
        }
        try {
            speechRecognizer?.destroy()
            speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this).apply {
                setRecognitionListener(object : RecognitionListener {
                    override fun onReadyForSpeech(params: Bundle?) {
                        isListening = true
                        micBtnView?.text = "⏹"
                    }
                    override fun onBeginningOfSpeech() {}
                    override fun onRmsChanged(rmsdB: Float) {}
                    override fun onBufferReceived(buffer: ByteArray?) {}
                    override fun onEndOfSpeech() {
                        isListening = false
                        micBtnView?.text = "🎤"
                    }
                    override fun onError(error: Int) {
                        isListening = false
                        micBtnView?.text = "🎤"
                    }
                    override fun onResults(results: Bundle?) {
                        isListening = false
                        micBtnView?.text = "🎤"
                        val spoken = results
                            ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            ?.firstOrNull()
                            ?.trim()
                            .orEmpty()
                        if (spoken.isNotEmpty()) {
                            handleUserCommand(spoken)
                        }
                    }
                    override fun onPartialResults(partialResults: Bundle?) {}
                    override fun onEvent(eventType: Int, params: Bundle?) {}
                })
            }
            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ar-SA")
            }
            speechRecognizer?.startListening(intent)
        } catch (_: Throwable) {
            isListening = false
            micBtnView?.text = "🎤"
        }
    }

    private fun stopVoiceInput() {
        try {
            speechRecognizer?.stopListening()
        } catch (_: Throwable) {}
        isListening = false
        micBtnView?.text = "🎤"
    }

    private fun handleUserCommand(command: String) {
        if (isBusy) {
            cancelRequested.set(true)
            setReply("أوقفت الأمر السابق وسأنفّذ أمرك الجديد فقط.")
        }
        mainHandler.post {
            userBubbleView?.text = "أنت: $command"
            userBubbleView?.visibility = View.VISIBLE
        }
        updateBusyState(true)
        cancelRequested.set(false)

        worker.execute {
            runLiteralPlanChain(command)
        }
    }

    /**
     * Sends the literal command + current Screen-Map (no screenshots!) to /api/skydive/command,
     * executes ONLY verified semantic plan steps, and only proceeds through explicit remainingClauses
     * (from user connectors like "ثم"/"بعدين"/"then") with a fresh Screen-Map each step.
     */
    private fun runLiteralPlanChain(initialCommand: String) {
        try {
            val baseUrl = BridgeConfig.getServerUrl(this)
            val installedApps = collectInstalledAppsJson()
            var pendingCommand = initialCommand
            var clausesExecuted = 0
            val maxExplicitClauses = 6

            while (pendingCommand.isNotBlank() && clausesExecuted < maxExplicitClauses && !cancelRequested.get()) {
                val a11y = NawaAccessibilityService.instance
                val screenMap = a11y?.buildScreenMapJson() ?: JSONObject()
                    .put("appPackage", "")
                    .put("appLabel", "")
                    .put("elementCount", 0)
                    .put("elements", JSONArray())

                val reqBody = JSONObject()
                    .put("message", pendingCommand)
                    .put("screenMap", screenMap)
                    .put("installedApps", installedApps)
                    .put("hasAccessibility", a11y != null)

                val respRaw = postJson("$baseUrl/api/skydive/command", reqBody)
                if (cancelRequested.get()) break
                if (respRaw.isNullOrBlank()) {
                    setReplyAndSpeak("تعذّر الاتصال بخادم نواة — لم أنفّذ أي إجراء.")
                    break
                }

                val resp = JSONObject(respRaw)
                val status = resp.optString("status")
                val replyText = resp.optString("reply").ifEmpty { "لم أنفّذ أي إجراء." }
                val plan = resp.optJSONArray("plan") ?: JSONArray()
                val remaining = resp.optJSONArray("remainingClauses") ?: JSONArray()

                if (status != "ready" || plan.length() == 0) {
                    setReplyAndSpeak(replyText)
                    break
                }

                val step = plan.getJSONObject(0)
                val op = step.optString("op").uppercase()
                if (op == "NO_OP") {
                    setReplyAndSpeak(replyText)
                    break
                }

                if (a11y == null) {
                    setReplyAndSpeak("صلاحية «نواة — خريطة العناصر» غير مفعّلة.")
                    break
                }

                val exec = a11y.executeSemanticPlanStep(step)
                val execOk = exec.optBoolean("ok", false)
                val execMsg = exec.optString("message").ifEmpty { replyText }
                setReplyAndSpeak(execMsg)

                if (!execOk || remaining.length() == 0) {
                    break
                }

                val nextParts = ArrayList<String>()
                for (i in 0 until remaining.length()) {
                    val part = remaining.optString(i).trim()
                    if (part.isNotEmpty()) nextParts.add(part)
                }
                if (nextParts.isEmpty()) break
                pendingCommand = nextParts.joinToString(" ثم ")
                clausesExecuted += 1
                try {
                    Thread.sleep(900L)
                } catch (_: InterruptedException) {
                    break
                }
            }
        } catch (t: Throwable) {
            setReplyAndSpeak("توقفت بأمان: ${t.message?.take(60) ?: "خطأ غير متوقع"}")
        } finally {
            updateBusyState(false)
        }
    }

    private fun collectInstalledAppsJson(): JSONArray {
        val arr = JSONArray()
        try {
            val pm = packageManager
            val apps = pm.getInstalledApplications(0)
            for (info in apps) {
                if (pm.getLaunchIntentForPackage(info.packageName) == null) continue
                val label = pm.getApplicationLabel(info).toString().trim()
                if (label.isEmpty()) continue
                val isUserOrUseful = (info.flags and ApplicationInfo.FLAG_SYSTEM) == 0 ||
                    info.packageName.contains("youtube", true) ||
                    info.packageName.contains("chrome", true) ||
                    info.packageName.contains("settings", true) ||
                    info.packageName.contains("vending", true) ||
                    info.packageName.contains("maps", true)
                if (!isUserOrUseful) continue
                arr.put(JSONObject().put("label", label.take(60)).put("packageName", info.packageName))
                if (arr.length() >= 110) break
            }
        } catch (_: Throwable) {}
        return arr
    }

    private fun postJson(urlStr: String, payload: JSONObject): String? {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            connectTimeout = 8000
            readTimeout = 20000
            requestMethod = "POST"
            doOutput = true
            setRequestProperty("Content-Type", "application/json; charset=UTF-8")
        }
        return try {
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use {
                it.write(payload.toString())
            }
            if (conn.responseCode in 200..299) {
                conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            } else {
                null
            }
        } finally {
            conn.disconnect()
        }
    }

    private fun updateBusyState(busy: Boolean) {
        isBusy = busy
        mainHandler.post {
            stopBtnView?.isEnabled = busy
            sendBtnView?.isEnabled = !busy
            subtitleTextView?.text = if (busy) "جاري تنفيذ أمرك الحرفي..." else "خريطة العناصر · تنفيذ حرفي فقط"
        }
    }

    private fun setReply(text: String) {
        mainHandler.post {
            replyView?.text = text
            replyScrollView?.post { replyScrollView?.fullScroll(View.FOCUS_DOWN) }
        }
    }

    private fun setReplyAndSpeak(text: String) {
        setReply(text)
        speak(text)
    }

    override fun onDestroy() {
        cancelRequested.set(true)
        stopVoiceInput()
        try {
            speechRecognizer?.destroy()
        } catch (_: Throwable) {}
        try {
            tts?.stop()
            tts?.shutdown()
        } catch (_: Throwable) {}
        try {
            rootView?.let { windowManager.removeView(it) }
        } catch (_: Throwable) {}
        worker.shutdownNow()
        super.onDestroy()
    }
}
