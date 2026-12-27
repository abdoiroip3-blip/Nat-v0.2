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
 * Skydive Overlay (v2):
 * - System 1: Structured Screen-Map Index (silent internal lookup; zero screenshots, zero preview menu).
 * - System 2: On-Device Literal Command Compiler & Semantic Executor (zero coordinates, zero autonomous actions).
 *   Executes clear literal commands locally with zero server dependency, and calls the server only when
 *   natural-language phrasing cannot be matched deterministically.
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

    private data class HttpReply(
        val code: Int,
        val body: String?,
        val error: String?
    )

    private data class LocalCompileResult(
        val status: String,
        val reply: String,
        val step: JSONObject?,
        val remainingClauses: List<String>
    )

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
            .setContentText("التنفيذ الحرفي نشط")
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

        // Header row (no screen-preview menu button!)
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
            text = "تنفيذ حرفي فقط"
            setTextColor(Color.parseColor("#6EE7B7"))
            textSize = 10.5f
        }
        subtitleTextView = subtitleView
        titleCol.addView(titleView)
        titleCol.addView(subtitleView)
        header.addView(titleCol)

        val spkBtn = iconButton(if (speakerOn) "🔊" else "🔇") {
            speakerOn = !speakerOn
            speakerBtnView?.text = if (speakerOn) "🔊" else "🔇"
        }
        speakerBtnView = spkBtn
        val minBtn = iconButton("—") { toggleExpanded(false) }
        val closeBtn = iconButton("✕") { stopSelf() }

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
            text = "جاهزة. اكتب أو قل أمرك وسأنفّذه بالحرف فقط."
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
     * Executes clear literal commands DIRECTLY ON THE DEVICE (no server required!),
     * and calls the server only when natural phrasing cannot be matched deterministically.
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

                // Stage 1: On-device deterministic literal compiler (works even offline / without server update)
                val local = compileLocalLiteralPlan(pendingCommand, screenMap, installedApps)
                var status = local.status
                var replyText = local.reply
                var step: JSONObject? = local.step
                var remainingList = local.remainingClauses

                // Stage 2: Server text-only JSON planner fallback (only for unmatched phrasing)
                if (status == "needs_ai_plan") {
                    val reqBody = JSONObject()
                        .put("message", pendingCommand)
                        .put("screenMap", screenMap)
                        .put("installedApps", installedApps)
                        .put("hasAccessibility", a11y != null)

                    var respHttp = postJsonWithStatus("$baseUrl/api/skydive/command", reqBody)
                    if (respHttp.code == 404 || respHttp.code == 405) {
                        respHttp = postJsonWithStatus("$baseUrl/api/skydive/step", reqBody)
                    }
                    if (cancelRequested.get()) break

                    if (respHttp.code == 404 || respHttp.code == 405) {
                        // Compatibility bridge for live published server running /api/chat only (zero screenshots, zero coordinates)
                        val chatBridge = requestPlanViaChatEndpoint(baseUrl, pendingCommand, screenMap, installedApps)
                        if (cancelRequested.get()) break
                        if (chatBridge != null) {
                            status = chatBridge.status
                            replyText = chatBridge.reply
                            step = chatBridge.step
                            remainingList = chatBridge.remainingClauses
                        } else {
                            setReplyAndSpeak("تعذّر تحليل الصيغة الحرة عبر الخادم — لم أنفّذ أي إجراء.")
                            break
                        }
                    } else if (respHttp.code !in 200..299 || respHttp.body.isNullOrBlank()) {
                        val msg = if (respHttp.code > 0) {
                            "الخادم أعاد خطأ (${respHttp.code}) — لم أنفّذ أي إجراء."
                        } else {
                            "لا يوجد اتصال بخادم نواة حالياً — جرّب أمراً مباشراً (مثل: اضغط / افتح / اكتب / انزل / رجوع)."
                        }
                        setReplyAndSpeak(msg)
                        break
                    } else {
                        val resp = JSONObject(respHttp.body)
                        status = resp.optString("status")
                        replyText = resp.optString("reply").ifEmpty { "لم أنفّذ أي إجراء." }
                        val plan = resp.optJSONArray("plan") ?: JSONArray()
                        step = if (plan.length() > 0) plan.getJSONObject(0) else null
                        val remainingArr = resp.optJSONArray("remainingClauses") ?: JSONArray()
                        val parsedRem = ArrayList<String>()
                        for (i in 0 until remainingArr.length()) {
                            val part = remainingArr.optString(i).trim()
                            if (part.isNotEmpty()) parsedRem.add(part)
                        }
                        remainingList = parsedRem
                    }
                }

                if (status != "ready" || step == null) {
                    setReplyAndSpeak(replyText)
                    break
                }

                val op = step.optString("op").uppercase()
                if (op == "NO_OP") {
                    setReplyAndSpeak(replyText)
                    break
                }

                if (a11y == null) {
                    setReplyAndSpeak("صلاحية «نواة — خريطة العناصر» غير مفعّلة في تسهيل الاستخدام.")
                    break
                }

                val exec = a11y.executeSemanticPlanStep(step)
                val execOk = exec.optBoolean("ok", false)
                val execMsg = exec.optString("message").ifEmpty { replyText }
                setReplyAndSpeak(execMsg)

                if (!execOk || remainingList.isEmpty()) {
                    break
                }

                pendingCommand = remainingList.joinToString(" ثم ")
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

    // --- On-Device Literal Command Engine (mirrors server/skydiveCommandEngine.ts) ---

    private fun normalizeText(raw: String): String {
        return raw.lowercase(Locale.ROOT)
            .replace(Regex("[\\u200B-\\u200F\\u202A-\\u202E\\u2066-\\u2069\\uFEFF\\u00A0]"), " ")
            .replace(Regex("[\"'«»“”‘’]"), "")
            .replace(Regex("[أإآ]"), "ا")
            .replace("ة", "ه")
            .replace("ى", "ي")
            .replace(Regex("[\\u064B-\\u0652]"), "")
            .replace(Regex("[^\\p{L}\\p{N}\\s._:-]+"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
    }

    private fun stripLeadingDefinite(raw: String): String {
        return raw
            .replace(Regex("^(?:زر|ايقونه|خيار|قائمه|تبويب|عنصر|كلمه|رابط|تطبيق|برنامج|لعبه|الزر|الايقونه|الخيار|التطبيق|البرنامج|اللعبه)\\s+", RegexOption.IGNORE_CASE), "")
            .replace(Regex("^ال(?=\\S{2,})"), "")
            .trim()
    }

    private fun isNonActionOrNegated(rawPrompt: String): Boolean {
        val trimmed = rawPrompt.trim()
        val p = normalizeText(trimmed)
        if (p.isEmpty()) return true

        if (Regex("^(?:توقف|توقفي|قف|قفي|اقف|وقف|وقفي|خلاص|بس|الغاء|الغي|لا\\s+تعمل\\s+شيء|لا\\s+تسوي\\s+شي|stop|cancel|halt)$", RegexOption.IGNORE_CASE).matches(p)) {
            return true
        }
        if (Regex("^(?:لا|مش|مو|ما|بدون|ممنوع)\\s+(?:تضغط|تضغطي|تدوس|تدوسي|تنقر|تنقري|تكبس|تكبسي|تفتح|تفتحي|تشغل|تشغلي|تبحث|تبحثي|تدور|تدوري|تنزل|تنزلي|تطلع|تطلعي|تمرر|تمرري|تسحب|تسحبي|تكتب|تكتبي|ترسل|ترسلي|تحذف|تحذفي|تثبت|تثبتي|تحدث|تحدثي|تقفل|تقفلي|ترجع|ترجعي|تسوي|تعمل|تروح|تروحي)", RegexOption.IGNORE_CASE).containsMatchIn(p)) {
            return true
        }
        if (Regex("^(?:do\\s+not|don't|dont|never)\\s+(?:tap|click|press|open|launch|search|scroll|swipe|type|send|delete|install|update|lock)", RegexOption.IGNORE_CASE).containsMatchIn(trimmed)) {
            return true
        }
        val hasQuestion = trimmed.contains('؟') || trimmed.contains('?') ||
            Regex("^(?:ما\\s+هو|ما\\s+هي|ماذا|وش\\b|ايش|ليش|لماذا|كيف|هل\\s+|اشرح|وضح|what\\s+is|why\\s+|how\\s+|explain\\s+)", RegexOption.IGNORE_CASE).containsMatchIn(p)
        val hasImperative = Regex("(?:^|\\s)(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري|اكبس|اكبسي|افتح|افتحي|شغل|شغلي|انزل|انزلي|اطلع|اطلعي|مرر|مرري|اسحب|اسحبي|اكتب|اكتبي|ارجع|ارجعي|اقفل|اقفلي|tap|click|press|open|launch|scroll|swipe|type)(?:\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(p)
        return hasQuestion && !hasImperative
    }

    private fun splitExplicitClauses(rawPrompt: String): List<String> {
        val clean = rawPrompt.trim()
        if (clean.isEmpty()) return emptyList()
        val parts = clean
            .split(Regex("\\s+(?:ثم|وبعدين|وبعدها|بعد\\s+ذلك|بعدين|بعدها|then|and\\s+then|after\\s+that)\\s+", RegexOption.IGNORE_CASE))
            .map { it.trim() }
            .filter { it.isNotEmpty() }
        if (parts.size > 1) return parts

        val waParts = clean
            .split(Regex("\\s+و(?=(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري|اكبس|اكبسي|اكتب|اكتبي|افتح|افتحي|شغل|شغلي|انزل|انزلي|اطلع|اطلعي|مرر|مرري|اسحب|اسحبي|ارجع|ارجعي|اقفل|اقفلي)\\b)", RegexOption.IGNORE_CASE))
            .map { it.trim() }
            .filter { it.isNotEmpty() }
        return if (waParts.size > 1) waParts else listOf(clean)
    }

    private fun compileLocalLiteralPlan(
        message: String,
        screenMap: JSONObject,
        installedApps: JSONArray
    ): LocalCompileResult {
        if (isNonActionOrNegated(message)) {
            return LocalCompileResult("no_op", "حاضر، لم أنفّذ أي إجراء.", JSONObject().put("op", "NO_OP"), emptyList())
        }
        val clauses = splitExplicitClauses(message)
        if (clauses.isEmpty()) {
            return LocalCompileResult("no_op", "أرسل أمراً واضحاً لتنفيذه.", JSONObject().put("op", "NO_OP"), emptyList())
        }
        val first = compileSingleLocalClause(clauses[0], screenMap, installedApps)
        return if (first.status == "ready") {
            first.copy(remainingClauses = clauses.drop(1))
        } else {
            first
        }
    }

    private fun compileSingleLocalClause(
        clause: String,
        screenMap: JSONObject,
        installedApps: JSONArray
    ): LocalCompileResult {
        val trimmed = clause.trim()
        val p = normalizeText(trimmed)
        if (isNonActionOrNegated(trimmed)) {
            return LocalCompileResult("no_op", "حاضر، لم أنفّذ أي إجراء.", JSONObject().put("op", "NO_OP"), emptyList())
        }

        // 1. Exact system actions
        val sysAction = when {
            Regex("^(?:رجوع|ارجع|ارجعي|للخلف|back|go\\s+back)$", RegexOption.IGNORE_CASE).matches(p) -> "back" to "أنفّذ الرجوع للخلف."
            Regex("^(?:الرئيسيه|الشاشه\\s+الرئيسيه|الهوم|home|go\\s+home)$", RegexOption.IGNORE_CASE).matches(p) -> "home" to "أنتقل إلى الشاشة الرئيسية."
            Regex("^(?:التطبيقات\\s+المفتوحه|الحديثه|المهام|recents)$", RegexOption.IGNORE_CASE).matches(p) -> "recents" to "أفتح التطبيقات المفتوحة."
            Regex("^(?:اقفل|اقفلي|قفل)\\s+(?:ال)?شاشه$|^lock\\s+screen$", RegexOption.IGNORE_CASE).matches(p) -> "lock" to "أقفل الشاشة الآن."
            Regex("^(?:(?:افتح|افتحي|open)\\s+)?(?:ال)?(?:اعدادات|ضبط|settings)$", RegexOption.IGNORE_CASE).matches(p) -> "settings" to "أفتح الإعدادات."
            Regex("^(?:(?:افتح|افتحي|open)\\s+)?(?:الضبط\\s+السريع|الاختصارات|quick\\s+settings)$", RegexOption.IGNORE_CASE).matches(p) -> "quick_settings" to "أفتح الضبط السريع."
            Regex("^(?:(?:افتح|افتحي|open)\\s+)?(?:درج\\s+التطبيقات|قائمه\\s+التطبيقات|كل\\s+التطبيقات|app\\s+drawer|all\\s+apps)$", RegexOption.IGNORE_CASE).matches(p) -> "app_drawer" to "أفتح قائمة التطبيقات."
            else -> null
        }
        if (sysAction != null) {
            return LocalCompileResult(
                "ready",
                sysAction.second,
                JSONObject().put("op", "SYSTEM_ACTION").put("name", sysAction.first),
                emptyList()
            )
        }

        // 2. Single scroll commands
        val scrollDir = when {
            Regex("^(?:(?:انزل|انزلي|مرر|مرري|اسحب|اسحبي)\\s*(?:لي\\s*)?(?:للاسفل|الاسفل|اسفل|لتحت|تحت)|scroll\\s*down|تحت|للاسفل)$", RegexOption.IGNORE_CASE).matches(p) -> "down" to "أمرر للأسفل مرة واحدة."
            Regex("^(?:(?:اطلع|اطلعي|مرر|مرري|اسحب|اسحبي)\\s*(?:لي\\s*)?(?:للاعلى|الاعلى|اعلى|لفوق|فوق)|scroll\\s*up|فوق|للاعلى)$", RegexOption.IGNORE_CASE).matches(p) -> "up" to "أمرر للأعلى مرة واحدة."
            Regex("^(?:(?:مرر|مرري|اسحب|اسحبي|روح|روحي)\\s*(?:لي\\s*)?(?:لليمين|اليمين|يمين)|scroll\\s*right|لليمين|يمين)$", RegexOption.IGNORE_CASE).matches(p) -> "right" to "أمرر لليمين مرة واحدة."
            Regex("^(?:(?:مرر|مرري|اسحب|اسحبي|روح|روحي)\\s*(?:لي\\s*)?(?:لليسار|اليسار|يسار)|scroll\\s*left|لليسار|يسار)$", RegexOption.IGNORE_CASE).matches(p) -> "left" to "أمرر لليسار مرة واحدة."
            else -> null
        }
        if (scrollDir != null) {
            return LocalCompileResult(
                "ready",
                scrollDir.second,
                JSONObject().put("op", "SCROLL_DIR").put("direction", scrollDir.first),
                emptyList()
            )
        }

        val elements = screenMap.optJSONArray("elements") ?: JSONArray()

        // 3. Explicit text input: "اكتب <text>"
        val typeMatch = Regex("^(?:اكتب|اكتبي|type)\\s+(.+)$", RegexOption.IGNORE_CASE).find(trimmed)
        if (typeMatch != null) {
            val exactText = typeMatch.groupValues[1].trim()
            val editables = ArrayList<JSONObject>()
            for (i in 0 until elements.length()) {
                val e = elements.getJSONObject(i)
                if (e.optBoolean("editable", false) && e.optBoolean("enabled", true)) {
                    editables.add(e)
                }
            }
            if (editables.isEmpty()) {
                return LocalCompileResult("not_found", "لا يوجد حقل كتابة ظاهر حالياً — لم أنفّذ شيئاً.", null, emptyList())
            }
            val focused = editables.firstOrNull { it.optBoolean("focused", false) }
            if (focused != null || editables.size == 1) {
                val target = focused ?: editables[0]
                val tid = target.optString("id")
                return LocalCompileResult(
                    "ready",
                    "أكتب «${exactText.take(40)}».",
                    JSONObject().put("op", "SET_TEXT").put("targetId", tid).put("text", exactText),
                    emptyList()
                )
            }
            val names = editables.take(4).joinToString("، ") { it.optString("label").take(22) }
            return LocalCompileResult("ambiguous", "يوجد أكثر من حقل كتابة ($names) — حدد الحقل المطلوب.", null, emptyList())
        }

        // 4. Explicit long press
        val longPressMatch = Regex("^(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري)\\s+(?:ضغطا?\\s+)?(?:مطولا?|طويلا?|مطوّلا?)\\s+(?:على|علي)?\\s*(.+)$|^long\\s+press\\s+(?:on\\s+)?(.+)$", RegexOption.IGNORE_CASE).find(trimmed)
        if (longPressMatch != null) {
            val targetLabel = longPressMatch.groupValues[1].ifEmpty { longPressMatch.groupValues[2] }.trim()
            return resolveElementPress(targetLabel, elements, longPress = true)
        }

        // 5. Explicit press
        val pressMatch = Regex("^(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري|اكبس|اكبسي|كليك|tap|click|press)(?:\\s+(?:على|علي|on))?\\s+(.+)$", RegexOption.IGNORE_CASE).find(trimmed)
        if (pressMatch != null) {
            val targetLabel = pressMatch.groupValues[1].trim()
            return resolveElementPress(targetLabel, elements, longPress = false)
        }

        // 6. Explicit app launch (or on-screen element with exact label)
        val openMatch = Regex("^(?:افتح|افتحي|شغل|شغلي|open|launch)(?:\\s+(?:لي|تطبيق|برنامج|لعبه))?\\s+(.+)$", RegexOption.IGNORE_CASE).find(trimmed)
        if (openMatch != null) {
            val targetName = openMatch.groupValues[1].trim()
            val appMatches = findMatchingApps(targetName, installedApps)
            if (appMatches.size == 1) {
                val app = appMatches[0]
                val pkg = app.optString("packageName")
                val lbl = app.optString("label").ifEmpty { pkg }
                return LocalCompileResult(
                    "ready",
                    "أفتح «$lbl».",
                    JSONObject().put("op", "OPEN_APP").put("packageName", pkg).put("label", lbl),
                    emptyList()
                )
            }
            if (appMatches.size > 1) {
                val names = appMatches.take(4).joinToString("، ") { it.optString("label") }
                return LocalCompileResult("ambiguous", "وجدت أكثر من تطبيق مطابق ($names) — حدد الاسم الدقيق.", null, emptyList())
            }
            val nodeRes = resolveElementPress(targetName, elements, longPress = false)
            if (nodeRes.status == "ready" || nodeRes.status == "ambiguous") {
                return nodeRes
            }
            return LocalCompileResult("not_found", "لم أجد تطبيقاً أو عنصراً باسم «$targetName» — لم أنفّذ بديلاً.", null, emptyList())
        }

        return LocalCompileResult("needs_ai_plan", "", null, emptyList())
    }

    private fun resolveElementPress(
        targetRaw: String,
        elements: JSONArray,
        longPress: Boolean
    ): LocalCompileResult {
        val cleanTarget = normalizeText(targetRaw)
        val bareTarget = normalizeText(stripLeadingDefinite(targetRaw))
        if (cleanTarget.isEmpty() && bareTarget.isEmpty()) {
            return LocalCompileResult("not_found", "حدد اسم العنصر المطلوب.", null, emptyList())
        }

        val hits = ArrayList<JSONObject>()
        val partialHits = ArrayList<JSONObject>()
        for (i in 0 until elements.length()) {
            val e = elements.getJSONObject(i)
            if (!e.optBoolean("enabled", true)) continue
            val labels = listOf(e.optString("label"), e.optString("text"), e.optString("desc"), e.optString("hint"))
                .map { normalizeText(it) }
                .filter { it.isNotEmpty() }
            if (labels.any { it == cleanTarget || it == bareTarget || normalizeText(stripLeadingDefinite(it)) == bareTarget }) {
                hits.add(e)
            } else if (bareTarget.length >= 2 && labels.any { it.contains(bareTarget) }) {
                partialHits.add(e)
            }
        }

        val chosenPool = if (hits.isNotEmpty()) hits else partialHits
        if (chosenPool.isEmpty()) {
            return LocalCompileResult("not_found", "لم أجد «$targetRaw» على الشاشة الحالية — لم أضغط شيئاً.", null, emptyList())
        }

        val clickablePool = chosenPool.filter {
            it.optBoolean("clickable", false) ||
                it.optBoolean("editable", false) ||
                it.optString("kind") in listOf("button", "tab", "switch")
        }
        val finalPool = if (clickablePool.isNotEmpty()) clickablePool else chosenPool

        if (finalPool.size > 1) {
            val names = finalPool.take(4).joinToString("، ") { it.optString("label").take(24) }
            return LocalCompileResult("ambiguous", "يوجد أكثر من عنصر مطابق لـ «$targetRaw» ($names) — حدد الاسم بدقة.", null, emptyList())
        }

        val target = finalPool[0]
        val tid = target.optString("id")
        val lbl = target.optString("label")
        val op = if (longPress) "LONG_PRESS_NODE" else "PRESS_NODE"
        val reply = if (longPress) "أضغط مطولاً على «$lbl»." else "أضغط على «$lbl»."
        return LocalCompileResult(
            "ready",
            reply,
            JSONObject().put("op", op).put("targetId", tid).put("label", lbl),
            emptyList()
        )
    }

    private fun findMatchingApps(targetRaw: String, installedApps: JSONArray): List<JSONObject> {
        val q = normalizeText(stripLeadingDefinite(targetRaw))
        val qFull = normalizeText(targetRaw)
        if (q.isEmpty() && qFull.isEmpty()) return emptyList()

        val exact = ArrayList<JSONObject>()
        val partial = ArrayList<JSONObject>()
        for (i in 0 until installedApps.length()) {
            val a = installedApps.getJSONObject(i)
            val pkg = a.optString("packageName").lowercase(Locale.ROOT)
            val ln = normalizeText(a.optString("label"))
            val lnBare = normalizeText(stripLeadingDefinite(a.optString("label")))
            if (ln == qFull || ln == q || lnBare == q || pkg == qFull) {
                exact.add(a)
            } else if (q.length >= 3 && (ln.contains(q) || pkg.contains(q))) {
                partial.add(a)
            }
        }
        if (exact.isNotEmpty()) return exact

        val aliasKey = APP_ALIASES.entries.firstOrNull { (_, words) ->
            words.any { it == qFull || it == q }
        }?.key
        if (aliasKey != null) {
            val aliasHits = ArrayList<JSONObject>()
            for (i in 0 until installedApps.length()) {
                val a = installedApps.getJSONObject(i)
                if (a.optString("packageName").lowercase(Locale.ROOT).contains(aliasKey)) {
                    aliasHits.add(a)
                }
            }
            if (aliasHits.isNotEmpty()) return aliasHits
        }

        return partial
    }

    private fun requestPlanViaChatEndpoint(
        baseUrl: String,
        command: String,
        screenMap: JSONObject,
        installedApps: JSONArray
    ): LocalCompileResult? {
        val elems = screenMap.optJSONArray("elements") ?: JSONArray()
        val mapLines = StringBuilder()
        val limit = elems.length().coerceAtMost(75)
        for (i in 0 until limit) {
            val e = elems.getJSONObject(i)
            val flags = ArrayList<String>()
            if (e.optBoolean("clickable", false)) flags.add("clickable")
            if (e.optBoolean("editable", false)) flags.add("editable")
            if (e.optBoolean("longClickable", false)) flags.add("long")
            if (e.optBoolean("focused", false)) flags.add("focused")
            val flagStr = if (flags.isNotEmpty()) "|${flags.joinToString(",")}" else ""
            mapLines.append(e.optString("id"))
                .append(" [")
                .append(e.optString("kind"))
                .append(flagStr)
                .append("] ")
                .append(e.optString("label").take(60))
                .append("\n")
        }
        val appsLines = StringBuilder()
        val appsLimit = installedApps.length().coerceAtMost(60)
        for (i in 0 until appsLimit) {
            val a = installedApps.getJSONObject(i)
            if (i > 0) appsLines.append(" | ")
            appsLines.append(a.optString("label")).append("=").append(a.optString("packageName"))
        }

        val plannerPrompt = buildString {
            append("أعد JSON فقط بدون أي نص أو شرح إضافي ولا تستدعِ أي أداة.\n")
            append("ممنوع استخدام أي إحداثيات (x/y) وممنوع إضافة أي خطوة خارج أمر المستخدم الحرفي.\n")
            append("أمر المستخدم: \"").append(command.take(260)).append("\"\n")
            append("العناصر الظاهرة:\n")
            if (mapLines.isNotEmpty()) append(mapLines.toString()) else append("(لا توجد عناصر)\n")
            if (appsLines.isNotEmpty()) {
                append("التطبيقات المثبتة: ").append(appsLines.toString()).append("\n")
            }
            append("أعد خطوة واحدة فقط من الصيغ:\n")
            append("{\"steps\":[{\"op\":\"PRESS_NODE\",\"targetId\":\"E#\"}]}\n")
            append("{\"steps\":[{\"op\":\"LONG_PRESS_NODE\",\"targetId\":\"E#\"}]}\n")
            append("{\"steps\":[{\"op\":\"SET_TEXT\",\"targetId\":\"E#\",\"text\":\"...\"}]}\n")
            append("{\"steps\":[{\"op\":\"SCROLL_DIR\",\"direction\":\"down|up|left|right\"}]}\n")
            append("{\"steps\":[{\"op\":\"OPEN_APP\",\"packageName\":\"pkg\"}]}\n")
            append("{\"steps\":[{\"op\":\"SYSTEM_ACTION\",\"name\":\"back|home|recents|lock|settings|quick_settings|app_drawer\"}]}\n")
            append("أو إذا كان الأمر منفياً أو سؤالاً أو غير موجود: {\"steps\":[{\"op\":\"NO_OP\",\"reason\":\"...\"}]}")
        }

        val payload = JSONObject()
            .put("skydiveOverlay", true)
            .put("message", plannerPrompt)
            .put("screenMap", screenMap)
            .put("installedApps", installedApps)

        val respHttp = postJsonWithStatus("$baseUrl/api/chat", payload)
        if (respHttp.code !in 200..299 || respHttp.body.isNullOrBlank()) return null

        val resp = try {
            JSONObject(respHttp.body)
        } catch (_: Throwable) {
            return null
        }

        // If the server already supports Skydive v2 directly on /api/chat
        if (resp.optString("system") == "screen-map-plan-v2") {
            val plan = resp.optJSONArray("plan") ?: JSONArray()
            val step = if (plan.length() > 0) plan.getJSONObject(0) else null
            val remArr = resp.optJSONArray("remainingClauses") ?: JSONArray()
            val rem = ArrayList<String>()
            for (i in 0 until remArr.length()) {
                val part = remArr.optString(i).trim()
                if (part.isNotEmpty()) rem.add(part)
            }
            return LocalCompileResult(
                resp.optString("status").ifEmpty { "no_op" },
                resp.optString("reply").ifEmpty { "لم أنفّذ أي إجراء." },
                step,
                rem
            )
        }

        // Legacy /api/chat server: parse strict JSON ONLY from reply text and validate every field on device!
        val rawReply = resp.optString("reply").trim()
        val parsed = extractFirstJsonObject(rawReply) ?: return LocalCompileResult(
            "not_found",
            "لم أجد إجراءً مطابقاً لما طلبته بالضبط — لم أنفّذ شيئاً.",
            null,
            emptyList()
        )
        val steps = parsed.optJSONArray("steps") ?: return LocalCompileResult(
            "not_found",
            "لم أجد إجراءً مطابقاً لما طلبته بالضبط — لم أنفّذ شيئاً.",
            null,
            emptyList()
        )
        return validateRemotePlanSteps(command, screenMap, installedApps, steps)
    }

    private fun extractFirstJsonObject(raw: String): JSONObject? {
        val cleaned = raw
            .replace(Regex("```(?:json)?", RegexOption.IGNORE_CASE), "")
            .replace("```", "")
            .trim()
        val start = cleaned.indexOf('{')
        val end = cleaned.lastIndexOf('}')
        if (start < 0 || end <= start) return null
        return try {
            JSONObject(cleaned.substring(start, end + 1))
        } catch (_: Throwable) {
            null
        }
    }

    private fun validateRemotePlanSteps(
        command: String,
        screenMap: JSONObject,
        installedApps: JSONArray,
        steps: JSONArray
    ): LocalCompileResult {
        if (isNonActionOrNegated(command)) {
            return LocalCompileResult("no_op", "حاضر، لم أنفّذ أي إجراء.", JSONObject().put("op", "NO_OP"), emptyList())
        }
        val p = normalizeText(command)
        val allowsScroll = Regex("(?:انزل|انزلي|اطلع|اطلعي|مرر|مرري|اسحب|اسحبي|تحت|فوق|يمين|يسار|scroll|swipe)", RegexOption.IGNORE_CASE).containsMatchIn(p)
        val allowsOpen = Regex("(?:افتح|افتحي|شغل|شغلي|ادخل|ادخلي|وديني|روح|روحي|open|launch)", RegexOption.IGNORE_CASE).containsMatchIn(p)
        val allowsType = Regex("(?:اكتب|اكتبي|ادخل|type|write)", RegexOption.IGNORE_CASE).containsMatchIn(p)
        val allowsSys = Regex("(?:رجوع|ارجع|الرئيسيه|الهوم|المهام|الحديثه|اقفل|قفل|اعدادات|ضبط|درج|قائمه\\s+التطبيقات|back|home|recents|lock|settings)", RegexOption.IGNORE_CASE).containsMatchIn(p)
        val allowsLong = Regex("(?:مطول|طويل|مطوّل|long\\s+press)", RegexOption.IGNORE_CASE).containsMatchIn(p)

        val elemsById = HashMap<String, JSONObject>()
        val elemsArr = screenMap.optJSONArray("elements") ?: JSONArray()
        for (i in 0 until elemsArr.length()) {
            val e = elemsArr.getJSONObject(i)
            elemsById[e.optString("id").trim().uppercase(Locale.ROOT)] = e
        }
        val appsByPkg = HashMap<String, JSONObject>()
        for (i in 0 until installedApps.length()) {
            val a = installedApps.getJSONObject(i)
            appsByPkg[a.optString("packageName").trim()] = a
        }

        val clauses = splitExplicitClauses(command)
        val remaining = if (clauses.size > 1) clauses.drop(1) else emptyList()

        for (i in 0 until steps.length()) {
            val s = steps.optJSONObject(i) ?: continue
            // Hard block on coordinates in the new v2 system
            if (s.has("x") || s.has("y") || s.has("xNorm") || s.has("yNorm")) continue

            val op = s.optString("op").ifEmpty { s.optString("action") }.trim().uppercase(Locale.ROOT)
            when (op) {
                "NO_OP" -> {
                    val reason = s.optString("reason").trim().ifEmpty { "لم أنفّذ أي إجراء." }.take(140)
                    return LocalCompileResult("no_op", reason, JSONObject().put("op", "NO_OP"), emptyList())
                }
                "PRESS_NODE" -> {
                    val tid = s.optString("targetId").trim().uppercase(Locale.ROOT)
                    val node = elemsById[tid] ?: continue
                    if (!node.optBoolean("enabled", true)) continue
                    val lbl = node.optString("label")
                    return LocalCompileResult(
                        "ready",
                        "أضغط على «$lbl».",
                        JSONObject().put("op", "PRESS_NODE").put("targetId", tid).put("label", lbl),
                        remaining
                    )
                }
                "LONG_PRESS_NODE" -> {
                    if (!allowsLong) continue
                    val tid = s.optString("targetId").trim().uppercase(Locale.ROOT)
                    val node = elemsById[tid] ?: continue
                    if (!node.optBoolean("enabled", true)) continue
                    val lbl = node.optString("label")
                    return LocalCompileResult(
                        "ready",
                        "أضغط مطولاً على «$lbl».",
                        JSONObject().put("op", "LONG_PRESS_NODE").put("targetId", tid).put("label", lbl),
                        remaining
                    )
                }
                "SET_TEXT" -> {
                    if (!allowsType) continue
                    val tid = s.optString("targetId").trim().uppercase(Locale.ROOT)
                    val txt = s.optString("text", "").take(500)
                    val node = elemsById[tid] ?: continue
                    if (!node.optBoolean("editable", false) || txt.isEmpty()) continue
                    return LocalCompileResult(
                        "ready",
                        "أكتب «${txt.take(40)}».",
                        JSONObject().put("op", "SET_TEXT").put("targetId", tid).put("text", txt),
                        remaining
                    )
                }
                "SCROLL_DIR" -> {
                    if (!allowsScroll) continue
                    val dir = s.optString("direction").trim().lowercase(Locale.ROOT)
                    if (dir !in listOf("down", "up", "left", "right")) continue
                    return LocalCompileResult(
                        "ready",
                        "أمرر الشاشة مرة واحدة.",
                        JSONObject().put("op", "SCROLL_DIR").put("direction", dir),
                        remaining
                    )
                }
                "OPEN_APP" -> {
                    if (!allowsOpen) continue
                    val pkg = s.optString("packageName").trim()
                    val app = appsByPkg[pkg] ?: continue
                    val lbl = app.optString("label").ifEmpty { pkg }
                    return LocalCompileResult(
                        "ready",
                        "أفتح «$lbl».",
                        JSONObject().put("op", "OPEN_APP").put("packageName", pkg).put("label", lbl),
                        remaining
                    )
                }
                "SYSTEM_ACTION" -> {
                    if (!allowsSys) continue
                    val name = s.optString("name").trim().lowercase(Locale.ROOT)
                    if (name !in listOf("back", "home", "recents", "lock", "settings", "quick_settings", "app_drawer")) continue
                    return LocalCompileResult(
                        "ready",
                        "أنفّذ أمر النظام المطلوب.",
                        JSONObject().put("op", "SYSTEM_ACTION").put("name", name),
                        remaining
                    )
                }
            }
        }

        return LocalCompileResult(
            "not_found",
            "لم أنفّذ أي إجراء لأن العنصر أو الأمر غير مطابق تماماً لما طلبته.",
            null,
            emptyList()
        )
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
                if (arr.length() >= 120) break
            }
        } catch (_: Throwable) {}
        return arr
    }

    private fun postJsonWithStatus(urlStr: String, payload: JSONObject): HttpReply {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                connectTimeout = 8000
                readTimeout = 20000
                instanceFollowRedirects = true
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
            }
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use {
                it.write(payload.toString())
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }
            HttpReply(code, body, null)
        } catch (t: Throwable) {
            HttpReply(0, null, t.message)
        } finally {
            conn?.disconnect()
        }
    }

    private fun updateBusyState(busy: Boolean) {
        isBusy = busy
        mainHandler.post {
            stopBtnView?.isEnabled = busy
            sendBtnView?.isEnabled = !busy
            subtitleTextView?.text = if (busy) "جاري تنفيذ أمرك الحرفي..." else "تنفيذ حرفي فقط"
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

    companion object {
        private val APP_ALIASES: Map<String, List<String>> = mapOf(
            "youtube" to listOf("يوتيوب", "اليوتيوب", "youtube", "yt"),
            "whatsapp" to listOf("واتساب", "الواتساب", "واتس", "whatsapp"),
            "telegram" to listOf("تيليجرام", "تليجرام", "تلجرام", "التليجرام", "telegram"),
            "instagram" to listOf("انستقرام", "انستغرام", "انستا", "instagram"),
            "tiktok" to listOf("تيك توك", "تيكتوك", "tiktok"),
            "facebook" to listOf("فيسبوك", "فيس بوك", "facebook"),
            "snapchat" to listOf("سناب", "سناب شات", "snapchat"),
            "twitter" to listOf("تويتر", "اكس", "twitter", "x"),
            "discord" to listOf("ديسكورد", "discord"),
            "spotify" to listOf("سبوتيفاي", "spotify"),
            "netflix" to listOf("نتفلكس", "netflix"),
            "vending" to listOf("متجر بلاي", "بلاي ستور", "بلاي سطور", "جوجل بلاي", "play store"),
            "chrome" to listOf("كروم", "جوجل كروم", "chrome"),
            "maps" to listOf("خرائط", "خرائط جوجل", "maps"),
            "gmail" to listOf("جيميل", "gmail"),
            "capcut" to listOf("كاب كات", "كابكات", "capcut"),
            "github" to listOf("جيت هب", "جيتهب", "github"),
            "pubg" to listOf("ببجي", "pubg"),
            "roblox" to listOf("روبلوكس", "roblox"),
            "minecraft" to listOf("ماين كرافت", "ماينكرافت", "minecraft")
        )
    }
}
