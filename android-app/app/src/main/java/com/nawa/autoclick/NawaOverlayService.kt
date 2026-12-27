package com.nawa.autoclick

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

import android.os.BatteryManager
import android.speech.tts.TextToSpeech
import android.widget.ScrollView
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class NawaOverlayService : Service() {

    private lateinit var windowManager: WindowManager
    private var rootView: LinearLayout? = null
    private var expandedCardView: LinearLayout? = null
    private var collapsedBubbleView: LinearLayout? = null
    private var drawerBody: LinearLayout? = null
    private var toggleBtnView: Button? = null
    private var speakerBtnView: Button? = null
    private var liveStreamBtnView: Button? = null
    private var stopBtnView: Button? = null
    private var micBtnView: Button? = null
    private var bubbleMicBtnView: Button? = null
    private var bubbleStopBtnView: Button? = null
    private var bubbleStatusTextView: TextView? = null
    private var subtitleTextView: TextView? = null
    private var sendBtnView: Button? = null
    private var replyScrollView: ScrollView? = null
    private var userBubbleView: TextView? = null
    private var replyView: TextView? = null
    private var inputView: EditText? = null
    private var params: WindowManager.LayoutParams? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val cancelLoop = AtomicBoolean(false)
    private val overlayHideDepth = AtomicInteger(0)
    @Volatile private var overlayWasVisibleAtOuterHide = false
    @Volatile private var pendingSteerPrompt: String? = null
    @Volatile private var lastObservedPackage: String = ""
    @Volatile private var lastObservedFingerprint: String = ""
    @Volatile private var lastFrameSourceMode: String = "accessibility_snapshot"
    @Volatile private var lastCapturedScreenSnap: JSONObject? = null
    @Volatile private var liveProjectionPromptedThisSession: Boolean = false
    @Volatile private var liveProjectionDeniedThisSession: Boolean = false
    private var isOverlayFocusable = false
    private var speechRecognizer: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var speakerOn = true
    private var isListening = false
    private var isExpanded = true
    private var isBusyNow = false
    private var hasGreetedThisSession = false

    companion object {
        const val ACTION_START_LIVE_PROJECTION = "com.nawa.autoclick.ACTION_START_LIVE_PROJECTION"
        const val ACTION_LIVE_PROJECTION_DENIED = "com.nawa.autoclick.ACTION_LIVE_PROJECTION_DENIED"
        const val EXTRA_PROJECTION_CODE = "extra_projection_code"
        const val EXTRA_PROJECTION_DATA = "extra_projection_data"
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START_LIVE_PROJECTION -> {
                val code = intent.getIntExtra(EXTRA_PROJECTION_CODE, android.app.Activity.RESULT_CANCELED)
                val data: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(EXTRA_PROJECTION_DATA, Intent::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(EXTRA_PROJECTION_DATA)
                }
                if (code == android.app.Activity.RESULT_OK && data != null) {
                    // Android 14 requires promoting foregroundServiceType BEFORE getMediaProjection()!
                    startForegroundNotification(includeMediaProjection = true)
                    val ok = NawaLiveScreenCapture.start(this, code, data) {
                        mainHandler.post { updateLiveStreamBadge() }
                    }
                    if (ok) {
                        liveProjectionDeniedThisSession = false
                        lastFrameSourceMode = "media_projection_live"
                        updateLiveStreamBadge()
                        updateLiveStatus("● بث حي نشط — أرى الشاشة مباشرة")
                    } else {
                        updateLiveStreamBadge()
                    }
                }
            }
            ACTION_LIVE_PROJECTION_DENIED -> {
                liveProjectionDeniedThisSession = true
                updateLiveStreamBadge()
            }
        }
        return START_STICKY
    }

    override fun onCreate() {
        super.onCreate()
        startForegroundNotification(includeMediaProjection = false)
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
        initTts()
        buildOverlayView()
        NawaVisualCursor.warmUp(this)
        updateLiveStreamBadge()
        mainHandler.postDelayed({ maybeRequestLiveProjectionOnce() }, 450L)
        maybeSendProactiveGreeting()
    }

    private fun maybeRequestLiveProjectionOnce() {
        if (NawaLiveScreenCapture.isActive() || liveProjectionPromptedThisSession || liveProjectionDeniedThisSession) {
            return
        }
        liveProjectionPromptedThisSession = true
        requestLiveProjectionPermission()
    }

    private fun requestLiveProjectionPermission() {
        try {
            val intent = Intent(this, ScreenCapturePermissionActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS)
            }
            startActivity(intent)
        } catch (_: Throwable) {}
    }

    private fun updateLiveStreamBadge() {
        val active = NawaLiveScreenCapture.isActive()
        mainHandler.post {
            liveStreamBtnView?.apply {
                text = if (active) "● حي" else "○ بث"
                setTextColor(if (active) Color.parseColor("#5EEAD4") else Color.parseColor("#94A3B8"))
                background = roundedBg(
                    if (active) "#134E4A" else "#1E293B",
                    10,
                    if (active) "#2DD4BF" else "#334155"
                )
            }
        }
    }

    private fun initTts() {
        try {
            tts = TextToSpeech(this) { status ->
                if (status == TextToSpeech.SUCCESS) {
                    try {
                        val res = tts?.setLanguage(Locale("ar"))
                        ttsReady = res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED
                    } catch (_: Throwable) {
                        ttsReady = false
                    }
                }
            }
        } catch (_: Throwable) {
            ttsReady = false
        }
    }

    private fun speakIfEnabled(rawText: String) {
        if (!speakerOn || !ttsReady) return
        val clean = rawText
            .replace("[[SPLIT_MSG]]", ". ")
            .replace("[[SKYDIVE_CONTINUE]]", "")
            .replace(Regex("[*_`#~]+"), "")
            .replace(Regex("\\s+"), " ")
            .trim()
            .take(280)
        if (clean.isEmpty()) return
        try {
            tts?.speak(clean, TextToSpeech.QUEUE_FLUSH, null, "nawa_sky_${System.currentTimeMillis()}")
        } catch (_: Throwable) {}
    }

    private fun buildLiveContextString(): String {
        val fmt = SimpleDateFormat("EEEE yyyy-MM-dd HH:mm", Locale("ar"))
        val nowStr = try { fmt.format(Date()) } catch (_: Throwable) { "" }
        val bm = try { getSystemService(BATTERY_SERVICE) as BatteryManager } catch (_: Throwable) { null }
        val bat = try { bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: -1 } catch (_: Throwable) { -1 }
        return buildString {
            append("الوضع: نافذة سكاي دايف العائمة فوق تطبيقات أندرويد.")
            if (nowStr.isNotEmpty()) append(" الوقت الآن: $nowStr.")
            if (bat in 1..100) append(" بطارية الهاتف: $bat%.")
            append(" الجهاز: ${Build.MODEL ?: "Android"}.")
        }
    }

    private fun maybeSendProactiveGreeting() {
        if (hasGreetedThisSession) return
        hasGreetedThisSession = true
        worker.execute {
            try {
                val baseUrl = BridgeConfig.getServerUrl(this).trimEnd('/')
                val memoryArr = try { JSONArray(BridgeConfig.getSkydiveMemoryJson(this)) } catch (_: Throwable) { JSONArray() }
                val historyArr = try { JSONArray(BridgeConfig.getSkydiveHistoryJson(this)) } catch (_: Throwable) { JSONArray() }
                val conn = (URL("$baseUrl/api/proactive").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    doOutput = true
                    connectTimeout = 9000
                    readTimeout = 16000
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                }
                val body = JSONObject()
                    .put("reason", if (historyArr.length() == 0) "new_conversation" else "reopened_app")
                    .put("conversationTitle", "سكاي دايف")
                    .put("recentMessages", historyArr)
                    .put("memoryEntries", memoryArr)
                    .put("liveContext", buildLiveContextString())
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(body.toString()) }
                if (conn.responseCode in 200..299) {
                    val text = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                    val json = JSONObject(text)
                    val greeting = json.optString("reply", "")
                        .replace("[[SPLIT_MSG]]", "\n")
                        .trim()
                    if (greeting.isNotEmpty() && lastUserPrompt.isEmpty()) {
                        mainHandler.post {
                            replyView?.text = greeting
                            scrollReplyToBottom()
                        }
                        speakIfEnabled(greeting)
                    }
                }
            } catch (_: Throwable) {}
        }
    }

    private fun startForegroundNotification(includeMediaProjection: Boolean = false) {
        val channelId = "nawa_skydive_overlay"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(channelId, "نواة — سكاي دايف", NotificationManager.IMPORTANCE_LOW)
            val nm = getSystemService(NotificationManager::class.java)
            nm?.createNotificationChannel(ch)
        }
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, channelId)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        val notif = builder
            .setContentTitle("نواة · سكاي دايف نشط")
            .setContentText(
                if (includeMediaProjection) "البث الحي للشاشة نشط الآن مع نواة"
                else "نواة فوق شاشتك الآن وجاهزة لتنفيذ أي أمر"
            )
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .build()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val fgsType = if (includeMediaProjection) {
                    android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE or
                        android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                } else {
                    android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                }
                startForeground(4402, notif, fgsType)
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && includeMediaProjection) {
                startForeground(4402, notif, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
            } else {
                startForeground(4402, notif)
            }
        } catch (_: Throwable) {
            // Continue showing overlay window if OEM restricts foreground notification start
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun setOverlayFocusable(focusable: Boolean) {
        mainHandler.post {
            val container = rootView ?: return@post
            val lp = params ?: return@post
            if (isOverlayFocusable == focusable) {
                if (!focusable) {
                    try {
                        val imm = getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager
                        inputView?.windowToken?.let { imm.hideSoftInputFromWindow(it, 0) }
                        inputView?.clearFocus()
                    } catch (_: Throwable) {}
                }
                return@post
            }
            isOverlayFocusable = focusable
            lp.flags = if (focusable) {
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH
            } else {
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH
            }
            try {
                windowManager.updateViewLayout(container, lp)
            } catch (_: Throwable) {}
            if (!focusable) {
                try {
                    val imm = getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager
                    inputView?.windowToken?.let { imm.hideSoftInputFromWindow(it, 0) }
                    inputView?.clearFocus()
                } catch (_: Throwable) {}
            } else {
                try {
                    inputView?.requestFocus()
                    val imm = getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager
                    inputView?.postDelayed({
                        try { imm.showSoftInput(inputView, InputMethodManager.SHOW_IMPLICIT) } catch (_: Throwable) {}
                    }, 80L)
                } catch (_: Throwable) {}
            }
        }
    }

    private fun scrollReplyToBottom() {
        replyScrollView?.post {
            try { replyScrollView?.fullScroll(View.FOCUS_DOWN) } catch (_: Throwable) {}
        }
    }

    private fun updateLiveStatus(text: String) {
        val compact = text.replace("\n", " ").trim().take(28)
        mainHandler.post {
            subtitleTextView?.text = text.take(44)
            bubbleStatusTextView?.text = if (isBusyNow) "⋮⋮ $compact" else "⋮⋮  نواة"
        }
    }

    private fun setBusyUi(busy: Boolean) {
        isBusyNow = busy
        mainHandler.post {
            if (busy) {
                stopBtnView?.text = "⏹ إيقاف"
                stopBtnView?.background = roundedBg("#BE123C", 12, "#FB7185")
                bubbleStopBtnView?.visibility = View.VISIBLE
                bubbleStatusTextView?.background = roundedBg("#0D9488", 18, "#5EEAD4")
                sendBtnView?.text = "↻"
                sendBtnView?.background = roundedBg("#0284C7", 12, null)
                subtitleTextView?.text = "👁 أرى الشاشة وأنفّذ..."
                bubbleStatusTextView?.text = "⋮⋮ أرى الشاشة..."
            } else {
                stopBtnView?.text = "↗ فتح نواة"
                stopBtnView?.background = roundedBg("#1E293B", 12, "#334155")
                bubbleStopBtnView?.visibility = View.GONE
                bubbleStatusTextView?.background = roundedBg("#0F766E", 18, null)
                bubbleStatusTextView?.text = "⋮⋮  نواة"
                sendBtnView?.text = "➤"
                sendBtnView?.background = roundedBg("#0F766E", 12, null)
                subtitleTextView?.text = "نواة ترى الشاشة وتنفّذ تلقائياً"
            }
        }
    }

    private fun roundedBg(fillHex: String, radiusDp: Int, strokeHex: String? = null, strokeDp: Int = 1): GradientDrawable {
        return GradientDrawable().apply {
            setColor(Color.parseColor(fillHex))
            cornerRadius = dp(radiusDp).toFloat()
            if (strokeHex != null) {
                setStroke(dp(strokeDp), Color.parseColor(strokeHex))
            }
        }
    }

    private fun collapseDrawer() {
        setOverlayFocusable(false)
        mainHandler.post {
            isExpanded = false
            expandedCardView?.visibility = View.GONE
            collapsedBubbleView?.visibility = View.VISIBLE
        }
    }

    private fun expandDrawer() {
        mainHandler.post {
            isExpanded = true
            collapsedBubbleView?.visibility = View.GONE
            expandedCardView?.visibility = View.VISIBLE
        }
    }

    private fun attachDrag(handle: View, container: View, onClickNoDrag: (() -> Unit)? = null) {
        var initialX = 0
        var initialY = 0
        var initialTouchX = 0f
        var initialTouchY = 0f
        var moved = false
        handle.setOnTouchListener { _, event ->
            val currentParams = params ?: return@setOnTouchListener false
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    initialX = currentParams.x
                    initialY = currentParams.y
                    initialTouchX = event.rawX
                    initialTouchY = event.rawY
                    moved = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = initialTouchX - event.rawX
                    val dy = event.rawY - initialTouchY
                    if (!moved && (Math.abs(dx) > 8f || Math.abs(dy) > 8f)) moved = true
                    currentParams.x = (initialX + dx).toInt()
                    currentParams.y = (initialY + dy).toInt()
                    try { windowManager.updateViewLayout(container, currentParams) } catch (_: Throwable) {}
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!moved) onClickNoDrag?.invoke()
                    true
                }
                else -> false
            }
        }
    }

    private fun buildOverlayView() {
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        // Start NON-FOCUSABLE so Nawa NEVER steals window focus from YouTube, Chrome, Play Store, or games!
        val lp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.END
            x = dp(10)
            y = dp(110)
        }
        params = lp

        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setOnTouchListener { _, event ->
                if (event.action == MotionEvent.ACTION_OUTSIDE && isOverlayFocusable) {
                    setOverlayFocusable(false)
                }
                false
            }
        }

        // === 1. COLLAPSED SLEEK FLOATING PILL (persistent Nawa Vision button + Mic!) ===
        val bubble = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            visibility = View.GONE
            background = roundedBg("#F00F172A", 24, "#475569")
            setPadding(dp(6), dp(5), dp(6), dp(5))
        }
        val bubbleOpenBtn = TextView(this).apply {
            text = "⋮⋮  نواة"
            setTextColor(Color.WHITE)
            textSize = 12f
            paint.isFakeBoldText = true
            background = roundedBg("#0F766E", 18, null)
            setPadding(dp(12), dp(7), dp(12), dp(7))
            maxWidth = dp(200)
            isSingleLine = true
        }
        bubbleStatusTextView = bubbleOpenBtn
        attachDrag(bubbleOpenBtn, outer) { expandDrawer() }

        val bubbleStopBtn = Button(this).apply {
            text = "⏹"
            textSize = 12f
            visibility = View.GONE
            setTextColor(Color.WHITE)
            background = roundedBg("#BE123C", 17, "#FB7185")
            setPadding(0, 0, 0, 0)
            layoutParams = LinearLayout.LayoutParams(dp(34), dp(34)).apply {
                setMargins(dp(4), 0, 0, 0)
            }
            setOnClickListener {
                cancelLoop.set(true)
                pendingSteerPrompt = null
                NawaVisualCursor.clearNow()
                updateLiveStatus("تم الإيقاف")
                replyView?.text = "تم إيقاف التنفيذ."
                setBusyUi(false)
            }
        }
        bubbleStopBtnView = bubbleStopBtn

        val bubbleMicBtn = Button(this).apply {
            text = "🎤"
            textSize = 13f
            setTextColor(Color.parseColor("#5EEAD4"))
            background = roundedBg("#1E293B", 17, "#334155")
            setPadding(0, 0, 0, 0)
            layoutParams = LinearLayout.LayoutParams(dp(34), dp(34)).apply {
                setMargins(dp(4), 0, 0, 0)
            }
            setOnClickListener {
                setOverlayFocusable(false)
                // Hands-free Skydive voice steering: listen right from the pill without covering the screen!
                toggleVoiceInput()
            }
        }
        bubbleMicBtnView = bubbleMicBtn

        bubble.addView(bubbleOpenBtn)
        bubble.addView(bubbleStopBtn)
        bubble.addView(bubbleMicBtn)
        collapsedBubbleView = bubble

        // === 2. EXPANDED CARD — EXACT MATCH TO USER'S SKYDIVE SCREENSHOT ===
        val cardWidth = dp(338).coerceAtMost(resources.displayMetrics.widthPixels - dp(20))
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(cardWidth, LinearLayout.LayoutParams.WRAP_CONTENT)
            background = roundedBg("#F20F172A", 20, "#334155")
        }

        // Top Draggable Header Bar (✕ | ⤡ | 🔊 | نواة · سكاي دايف + subtitle | ⋮⋮)
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(10), dp(10), dp(10))
        }

        val closeBtn = Button(this).apply {
            text = "✕"
            textSize = 13f
            minWidth = 0
            minimumWidth = 0
            minHeight = 0
            minimumHeight = 0
            setTextColor(Color.parseColor("#CBD5E1"))
            background = roundedBg("#00000000", 10, null)
            setPadding(0, 0, 0, 0)
            layoutParams = LinearLayout.LayoutParams(dp(30), dp(30))
            setOnClickListener {
                cancelLoop.set(true)
                setOverlayFocusable(false)
                stopSelf()
            }
        }

        val toggleBtn = Button(this).apply {
            text = "⤡"
            textSize = 13f
            minWidth = 0
            minimumWidth = 0
            minHeight = 0
            minimumHeight = 0
            setTextColor(Color.parseColor("#CBD5E1"))
            background = roundedBg("#00000000", 10, null)
            setPadding(0, 0, 0, 0)
            layoutParams = LinearLayout.LayoutParams(dp(30), dp(30)).apply {
                setMargins(dp(2), 0, 0, 0)
            }
            setOnClickListener { collapseDrawer() }
        }
        toggleBtnView = toggleBtn

        val speakerBtn = Button(this).apply {
            text = if (speakerOn) "🔊" else "🔇"
            textSize = 13f
            minWidth = 0
            minimumWidth = 0
            minHeight = 0
            minimumHeight = 0
            setTextColor(Color.parseColor("#CBD5E1"))
            background = roundedBg("#00000000", 10, null)
            setPadding(0, 0, 0, 0)
            layoutParams = LinearLayout.LayoutParams(dp(30), dp(30)).apply {
                setMargins(dp(2), 0, 0, 0)
            }
            setOnClickListener {
                speakerOn = !speakerOn
                text = if (speakerOn) "🔊" else "🔇"
                if (!speakerOn) {
                    try { tts?.stop() } catch (_: Throwable) {}
                }
            }
        }
        speakerBtnView = speakerBtn

        val liveBtn = Button(this).apply {
            text = if (NawaLiveScreenCapture.isActive()) "● حي" else "○ بث"
            textSize = 9.5f
            isAllCaps = false
            minWidth = 0
            minimumWidth = 0
            minHeight = 0
            minimumHeight = 0
            setTextColor(Color.parseColor("#94A3B8"))
            background = roundedBg("#1E293B", 10, "#334155")
            setPadding(dp(4), 0, dp(4), 0)
            layoutParams = LinearLayout.LayoutParams(dp(42), dp(26)).apply {
                setMargins(dp(3), 0, 0, 0)
            }
            setOnClickListener {
                if (NawaLiveScreenCapture.isActive()) {
                    NawaLiveScreenCapture.stop()
                    updateLiveStreamBadge()
                    updateLiveStatus("تم إيقاف البث الحي — وضع اللقطات نشط")
                } else {
                    liveProjectionDeniedThisSession = false
                    requestLiveProjectionPermission()
                }
            }
        }
        liveStreamBtnView = liveBtn

        val titleCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.END
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                setMargins(dp(6), 0, dp(8), 0)
            }
        }
        val titleText = TextView(this).apply {
            text = "نواة · سكاي دايف"
            setTextColor(Color.WHITE)
            textSize = 13f
            paint.isFakeBoldText = true
            isSingleLine = true
            ellipsize = android.text.TextUtils.TruncateAt.END
            gravity = Gravity.END
        }
        val subtitleText = TextView(this).apply {
            text = "نواة ترى الشاشة وتنفّذ تلقائياً"
            setTextColor(Color.parseColor("#5EEADB"))
            textSize = 10f
            isSingleLine = true
            ellipsize = android.text.TextUtils.TruncateAt.END
            gravity = Gravity.END
        }
        subtitleTextView = subtitleText
        titleCol.addView(titleText)
        titleCol.addView(subtitleText)

        val gripText = TextView(this).apply {
            text = "⋮⋮"
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 16f
            setPadding(dp(4), dp(2), dp(2), dp(2))
        }

        header.addView(closeBtn)
        header.addView(toggleBtn)
        header.addView(speakerBtn)
        header.addView(liveBtn)
        header.addView(titleCol)
        header.addView(gripText)
        attachDrag(header, outer)

        val divider1 = View(this).apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1))
            setBackgroundColor(Color.parseColor("#1E293B"))
        }

        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }

        // Action Pill Row: Open Nawa / Stop (full width — Nawa presses Search herself!)
        val actionsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(12), dp(9), dp(12), dp(9))
        }

        val openOrStopBtn = Button(this).apply {
            text = "↗ فتح نواة"
            textSize = 11.5f
            isAllCaps = false
            setTextColor(Color.parseColor("#F1F5F9"))
            background = roundedBg("#1E293B", 12, "#334155")
            setPadding(dp(8), dp(2), dp(8), dp(2))
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(38))
            setOnClickListener {
                setOverlayFocusable(false)
                if (isBusyNow) {
                    cancelLoop.set(true)
                    NawaVisualCursor.clearNow()
                    replyView?.text = "تم إيقاف التنفيذ."
                    setBusyUi(false)
                } else {
                    val launch = Intent(this@NawaOverlayService, MainActivity::class.java).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                    }
                    startActivity(launch)
                    collapseDrawer()
                }
            }
        }
        stopBtnView = openOrStopBtn

        actionsRow.addView(openOrStopBtn)

        val divider2 = View(this).apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1))
            setBackgroundColor(Color.parseColor("#1E293B"))
        }

        // Scrollable Conversation Preview
        val scrollView = ScrollView(this).apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(126))
        }
        val msgCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        val userBubble = TextView(this).apply {
            visibility = View.GONE
            setTextColor(Color.parseColor("#CCFBF1"))
            textSize = 11.5f
            gravity = Gravity.END
            setPadding(dp(10), dp(7), dp(10), dp(7))
            background = roundedBg("#4D0F766E", 12, null)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                setMargins(0, 0, 0, dp(6))
            }
        }
        userBubbleView = userBubble

        val reply = TextView(this).apply {
            text = "اسحب هذه القائمة لأي مكان في الشاشة، واضغط الميكروفون أو اكتب لتخبر نواة بما تريده فوراً."
            setTextColor(Color.parseColor("#E2E8F0"))
            textSize = 12f
            gravity = Gravity.END
            setLineSpacing(dp(2).toFloat(), 1.1f)
            setPadding(dp(10), dp(8), dp(10), dp(8))
            background = roundedBg("#CC1E293B", 12, null)
        }
        replyView = reply
        msgCol.addView(userBubble)
        msgCol.addView(reply)
        scrollView.addView(msgCol)
        replyScrollView = scrollView

        val divider3 = View(this).apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1))
            setBackgroundColor(Color.parseColor("#1E293B"))
        }

        // Sleek Rounded Bottom Input Row (Send ➤ | Input pill | Mic 🎤)
        val inputRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), dp(9), dp(10), dp(10))
        }

        val input = EditText(this).apply {
            hint = "قل لنواة ماذا تفعل..."
            setHintTextColor(Color.parseColor("#64748B"))
            setTextColor(Color.WHITE)
            textSize = 12f
            gravity = Gravity.END or Gravity.CENTER_VERTICAL
            imeOptions = EditorInfo.IME_ACTION_SEND
            setSingleLine(true)
            setPadding(dp(12), dp(8), dp(12), dp(8))
            background = roundedBg("#020617", 14, "#334155")
            layoutParams = LinearLayout.LayoutParams(0, dp(42), 1f).apply {
                setMargins(dp(6), 0, dp(6), 0)
            }
            setOnClickListener { setOverlayFocusable(true) }
            setOnFocusChangeListener { _, hasFocus ->
                if (hasFocus) setOverlayFocusable(true)
            }
            setOnEditorActionListener { _, actionId, _ ->
                if (actionId == EditorInfo.IME_ACTION_SEND ||
                    actionId == EditorInfo.IME_ACTION_GO ||
                    actionId == EditorInfo.IME_ACTION_DONE
                ) {
                    val cmd = text?.toString()?.trim().orEmpty()
                    setOverlayFocusable(false)
                    if (cmd.isNotEmpty()) {
                        setText("")
                        handleUserCommand(cmd)
                    }
                    true
                } else false
            }
        }
        inputView = input

        val sendBtn = Button(this).apply {
            text = "➤"
            textSize = 14f
            setTextColor(Color.WHITE)
            background = roundedBg("#0F766E", 12, null)
            setPadding(0, 0, 0, 0)
            layoutParams = LinearLayout.LayoutParams(dp(42), dp(42))
            setOnClickListener {
                setOverlayFocusable(false)
                val cmd = input.text?.toString()?.trim().orEmpty()
                if (isBusyNow) {
                    if (cmd.isNotEmpty()) {
                        // Live Skydive steering: redirect the active loop without restarting!
                        input.setText("")
                        handleUserCommand(cmd)
                    } else {
                        cancelLoop.set(true)
                        pendingSteerPrompt = null
                        NawaVisualCursor.clearNow()
                        replyView?.text = "تم إيقاف التنفيذ."
                        setBusyUi(false)
                    }
                } else if (cmd.isNotEmpty()) {
                    input.setText("")
                    handleUserCommand(cmd)
                }
            }
        }
        sendBtnView = sendBtn

        val micBtn = Button(this).apply {
            text = "🎤"
            textSize = 15f
            setTextColor(Color.parseColor("#5EEAD4"))
            background = roundedBg("#1E293B", 12, "#334155")
            setPadding(0, 0, 0, 0)
            layoutParams = LinearLayout.LayoutParams(dp(42), dp(42))
            setOnClickListener {
                setOverlayFocusable(false)
                toggleVoiceInput()
            }
        }
        micBtnView = micBtn

        inputRow.addView(sendBtn)
        inputRow.addView(input)
        inputRow.addView(micBtn)

        body.addView(actionsRow)
        body.addView(divider2)
        body.addView(scrollView)
        body.addView(divider3)
        body.addView(inputRow)
        drawerBody = body

        container.addView(header)
        container.addView(divider1)
        container.addView(body)
        expandedCardView = container

        outer.addView(bubble)
        outer.addView(container)
        rootView = outer

        try {
            windowManager.addView(outer, lp)
        } catch (_: Throwable) {
            stopSelf()
        }
    }

    private fun isNawaKeyboardEnabled(): Boolean {
        return try {
            val imm = getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager
            imm.enabledInputMethodList.any { it.packageName == packageName }
        } catch (_: Throwable) {
            false
        }
    }

    private fun executeLocalOrSend(cmd: String) {
        worker.execute {
            val local = tryExecuteDirectDeviceCommand(cmd)
            if (local != null) {
                appendHistoryTurn(cmd, local)
                mainHandler.post {
                    userBubbleView?.text = cmd
                    userBubbleView?.visibility = View.VISIBLE
                    replyView?.text = local
                    scrollReplyToBottom()
                }
            } else {
                sendPromptToNawa(cmd)
            }
        }
    }

    private fun toggleVoiceInput() {
        mainHandler.post {
            if (isListening) {
                stopVoiceInput()
                return@post
            }
            if (!SpeechRecognizer.isRecognitionAvailable(this)) {
                replyView?.text = "الإدخال الصوتي غير متاح حالياً على الجهاز؛ يمكنك كتابة أمرك مباشرة."
                return@post
            }
            try {
                speechRecognizer?.destroy()
                val sr = SpeechRecognizer.createSpeechRecognizer(this)
                speechRecognizer = sr
                sr.setRecognitionListener(object : RecognitionListener {
                    override fun onReadyForSpeech(params: Bundle?) {
                        isListening = true
                        micBtnView?.text = "⏹"
                        bubbleMicBtnView?.text = "⏹"
                        updateLiveStatus("🎙 أستمع إليك...")
                        replyView?.text = "أستمع إليك الآن..."
                    }
                    override fun onBeginningOfSpeech() {}
                    override fun onRmsChanged(rmsdB: Float) {}
                    override fun onBufferReceived(buffer: ByteArray?) {}
                    override fun onEndOfSpeech() {
                        isListening = false
                        micBtnView?.text = "🎤"
                        bubbleMicBtnView?.text = "🎤"
                    }
                    override fun onError(error: Int) {
                        isListening = false
                        micBtnView?.text = "🎤"
                        bubbleMicBtnView?.text = "🎤"
                        updateLiveStatus("لم أسمع بوضوح")
                        replyView?.text = "لم أسمع الأمر بوضوح — تأكد من إذن الميكروفون لنواة أو اكتب أمرك."
                    }
                    override fun onResults(results: Bundle?) {
                        isListening = false
                        micBtnView?.text = "🎤"
                        bubbleMicBtnView?.text = "🎤"
                        val spoken = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
                        if (spoken.isNotEmpty()) {
                            inputView?.setText("")
                            handleUserCommand(spoken)
                        }
                    }
                    override fun onPartialResults(partialResults: Bundle?) {
                        val partial = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
                        if (partial.isNotEmpty()) {
                            inputView?.setText(partial)
                        }
                    }
                    override fun onEvent(eventType: Int, params: Bundle?) {}
                })
                val recIntent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ar-SA")
                    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                }
                sr.startListening(recIntent)
            } catch (_: Throwable) {
                isListening = false
                micBtnView?.text = "🎤"
                replyView?.text = "تعذر تشغيل الميكروفون — اسمح بإذن الميكروفون لنواة من إعدادات التطبيق."
            }
        }
    }

    private fun stopVoiceInput() {
        isListening = false
        micBtnView?.text = "🎤"
        bubbleMicBtnView?.text = "🎤"
        try {
            speechRecognizer?.stopListening()
        } catch (_: Throwable) {}
    }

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

    private fun stripArabicTargetFiller(raw: String): String {
        return raw
            .replace(Regex("^(?:لي|لنا|لك|علي|الى|إلى|لـ|ل|في|على|هذا|هذه|ذا|هذي)\\s+"), "")
            .replace(Regex("^(?:تطبيق|برنامج|لعبه|اللعبه|التطبيق|البرنامج)\\s+"), "")
            .replace(Regex("^ال(?=\\S{2,})"), "")
            .trim()
    }

    // Always route user messages through the REAL Nawa (same memory, personality, history, and AI reasoning).
    // When Nawa is already executing a Skydive run, queue the message as LIVE STEERING instead of cancelling!
    private fun handleUserCommand(prompt: String) {
        val clean = prompt.trim()
        if (clean.isEmpty()) return
        val n = normArabic(clean)
        if (isBusyNow && (n == "توقف" || n == "قف" || n == "اقف" || n == "وقف" || n == "وقفي" || n == "خلاص" || n == "الغاء" || n == "stop" || n == "cancel")) {
            cancelLoop.set(true)
            pendingSteerPrompt = null
            NawaVisualCursor.clearNow()
            updateLiveStatus("تم الإيقاف")
            mainHandler.post { replyView?.text = "تم إيقاف التنفيذ فوراً." }
            setBusyUi(false)
            return
        }
        if (isBusyNow) {
            pendingSteerPrompt = clean
            updateLiveStatus("↻ تم التوجيه: ${clean.take(18)}")
            mainHandler.post {
                userBubbleView?.text = clean
                userBubbleView?.visibility = View.VISIBLE
                replyView?.text = "↻ وصلني توجيهك: «$clean» — أعدّل المسار في الخطوة التالية..."
                scrollReplyToBottom()
            }
            return
        }
        sendPromptToNawa(clean)
    }

    private fun computeScreenFingerprint(snap: JSONObject?): String {
        if (snap == null) return "empty"
        val pkg = snap.optString("appPackage", "")
        val nodes = snap.optJSONArray("nodes") ?: return "$pkg|0"
        val sb = StringBuilder()
        sb.append(pkg).append('|').append(nodes.length()).append('|')
        val limit = nodes.length().coerceAtMost(60)
        for (i in 0 until limit) {
            val n = nodes.optJSONObject(i) ?: continue
            val t = n.optString("text", n.optString("desc", "")).take(16)
            val checked = if (n.optBoolean("checked", false)) "1" else "0"
            val selected = if (n.optBoolean("selected", false)) "1" else "0"
            val focused = if (n.optBoolean("focused", false)) "1" else "0"
            val cx = n.optInt("centerX", 0)
            val cy = n.optInt("centerY", 0)
            if (t.isNotEmpty() || checked == "1" || selected == "1") {
                sb.append(t).append(':').append(checked).append(selected).append(focused).append('@').append(cx / 16).append(',').append(cy / 16).append(';')
            }
        }
        return sb.toString()
    }

    private fun collectInstalledAppsJson(): JSONArray {
        val arr = JSONArray()
        val mainIntent = Intent(Intent.ACTION_MAIN, null).apply {
            addCategory(Intent.CATEGORY_LAUNCHER)
        }
        val apps = try { packageManager.queryIntentActivities(mainIntent, 0) } catch (_: Throwable) { emptyList() }
        val seen = HashSet<String>()
        for (ri in apps) {
            val pkg = ri.activityInfo?.packageName ?: continue
            if (!seen.add(pkg)) continue
            val label = try { ri.loadLabel(packageManager).toString().trim() } catch (_: Throwable) { pkg }
            arr.put(
                JSONObject()
                    .put("label", label.take(40))
                    .put("packageName", pkg)
            )
            if (arr.length() >= 80) break
        }
        return arr
    }

    private var lastUserPrompt: String = ""

    private fun isBrowserPackage(pkg: String): Boolean {
        val p = pkg.lowercase()
        return p.contains("chrome") || p.contains("browser") || p.contains("sbrowser") ||
            p.contains("firefox") || p.contains("opera") || p.contains("brave") ||
            p.contains("emmx") || p.contains("duckduckgo") || p.contains("vivaldi") ||
            p.contains("kiwi") || p.contains("ucmobile") || p.contains("yandex") ||
            p.contains("heytap.browser") || p.contains("mi.globalbrowser")
    }

    /**
     * When the user explicitly asks to open a specific browser (e.g. "افتحي متصفح browser",
     * "سامسونج انترنت", "فايرفوكس", "بريف", "اوبرا", "ايدج"), launch THAT exact installed app
     * instead of forcing Chrome!
     */
    private fun tryLaunchSpecificBrowserFromPrompt(rawPrompt: String): Boolean {
        val p = normArabic(rawPrompt)
        val explicitChrome = p.contains("كروم") || p.contains("chrome")
        if (explicitChrome) {
            val intent = packageManager.getLaunchIntentForPackage("com.android.chrome")
            if (intent != null) {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                startActivity(intent)
                return true
            }
            return false
        }

        val specificKeywords = listOf(
            "samsung internet" to listOf("sbrowser", "samsung"),
            "سامسونج انترنت" to listOf("sbrowser", "samsung"),
            "انترنت سامسونج" to listOf("sbrowser", "samsung"),
            "فايرفوكس" to listOf("firefox", "fenix", "mozilla"),
            "firefox" to listOf("firefox", "fenix", "mozilla"),
            "بريف" to listOf("brave"),
            "brave" to listOf("brave"),
            "اوبرا" to listOf("opera"),
            "opera" to listOf("opera"),
            "ايدج" to listOf("emmx", "edge"),
            "edge" to listOf("emmx", "edge"),
            "داك داك" to listOf("duckduckgo"),
            "duckduckgo" to listOf("duckduckgo"),
            "كيوي" to listOf("kiwi"),
            "kiwi" to listOf("kiwi"),
            "ياندكس" to listOf("yandex"),
            "yandex" to listOf("yandex"),
            "فيفالدي" to listOf("vivaldi"),
            "vivaldi" to listOf("vivaldi")
        )
        val mainIntent = Intent(Intent.ACTION_MAIN, null).apply { addCategory(Intent.CATEGORY_LAUNCHER) }
        val apps = try { packageManager.queryIntentActivities(mainIntent, 0) } catch (_: Throwable) { emptyList() }

        for ((kw, pkgHints) in specificKeywords) {
            if (p.contains(kw)) {
                val match = apps.firstOrNull { ri ->
                    val pkg = ri.activityInfo?.packageName?.lowercase().orEmpty()
                    val lbl = try { normArabic(ri.loadLabel(packageManager).toString()) } catch (_: Throwable) { "" }
                    pkgHints.any { pkg.contains(it) || lbl.contains(it) }
                }
                if (match != null) {
                    val pkg = match.activityInfo.packageName
                    packageManager.getLaunchIntentForPackage(pkg)?.let {
                        it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        startActivity(it)
                        return true
                    }
                }
            }
        }

        // If user literally said "browser" (e.g. "افتحي متصفح browser") or "متصفح", prefer an app
        // actually named "Browser" / "Internet" / "متصفح" (excluding Chrome unless requested!)
        if (p.contains("browser") || p.contains("متصفح") || p.contains("المتصفح")) {
            var bestPkg: String? = null
            var bestScore = 0
            for (ri in apps) {
                val pkg = ri.activityInfo?.packageName ?: continue
                if (pkg == "com.android.chrome") continue
                val lbl = try { normArabic(ri.loadLabel(packageManager).toString()) } catch (_: Throwable) { "" }
                val score = when {
                    lbl == "browser" || lbl == "متصفح" || lbl == "المتصفح" -> 100
                    lbl.contains("browser") || lbl.contains("متصفح") -> 88
                    pkg.lowercase().contains("sbrowser") || lbl == "internet" || lbl == "الانترنت" || lbl == "انترنت" -> 80
                    pkg.lowercase().contains("browser") -> 72
                    else -> 0
                }
                if (score > bestScore) {
                    bestScore = score
                    bestPkg = pkg
                }
            }
            if (bestPkg != null && bestScore >= 72) {
                packageManager.getLaunchIntentForPackage(bestPkg)?.let {
                    it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    startActivity(it)
                    return true
                }
            }
        }
        return false
    }

    private fun userExplicitlyWantsBrowser(rawPrompt: String): Boolean {
        val p = normArabic(rawPrompt)
        return p.contains("المتصفح") || p.contains("متصفح") || p.contains("كروم") ||
            p.contains("بالويب") || p.contains("على الويب") || p.contains("علي الويب") ||
            p.contains("في الويب") || p.contains("موقع ") || p.contains("الموقع") ||
            p.contains("رابط") || p.contains("browser") || p.contains("chrome") ||
            p.contains("website") || p.contains("web site") ||
            Regex("\\b[a-z0-9-]+\\.(com|net|org|io|app|dev|me|ai|co)\\b", RegexOption.IGNORE_CASE).containsMatchIn(rawPrompt)
    }

    private fun userExplicitlyWantsNativeApp(rawPrompt: String): Boolean {
        val p = normArabic(rawPrompt)
        return p.contains("تطبيق") || p.contains("برنامج") || p.contains("لعبه") || p.contains("اللعبه") || p.contains("app")
    }

    private fun needsScreenshotForPrompt(rawPrompt: String, nodeCount: Int, currentPkg: String): Boolean {
        // Vision belongs to Nawa automatically and stays permanently ON for every screen interaction
        return true
    }

    private fun isRealActiveAppPackage(pkg: String): Boolean {
        if (pkg.isBlank()) return false
        if (pkg == packageName) return false
        val p = pkg.lowercase()
        if (p.contains("launcher") || p.contains("trebuchet") || p == "com.android.systemui" || p.contains("quickstep")) {
            return false
        }
        return true
    }

    private fun resolveCoord(raw: Double, norm: Double, realMax: Int, otherNorm: Double = Double.NaN): Float {
        if (!norm.isNaN() && norm >= 0.0) {
            // Treat 0..1 as fractional ONLY when BOTH axes look fractional (never map xNorm=1 to 100% right edge!)
            val pairLooksFractional = norm in 0.0..1.0 && (otherNorm.isNaN() || otherNorm in 0.0..1.0)
            val frac = if (pairLooksFractional && (norm < 1.0 || (!otherNorm.isNaN() && otherNorm < 1.0))) {
                norm
            } else {
                norm.coerceIn(0.0, 1000.0) / 1000.0
            }
            return (frac * realMax).toFloat().coerceIn(6f, (realMax - 6).toFloat())
        }
        if (!raw.isNaN() && raw >= 0.0) {
            if (raw > 0.0 && raw < 1.0) {
                return (raw * realMax).toFloat().coerceIn(6f, (realMax - 6).toFloat())
            }
            return raw.toFloat().coerceIn(6f, (realMax - 6).toFloat())
        }
        return -1f
    }

    private fun detectLocalSingleIntent(rawPrompt: String): String {
        val p = normArabic(rawPrompt)
        if (p.isEmpty()) return ""
        val hasConnector = Regex("(?:\\s(?:ثم|بعدين|بعدها|وبعدين|وبعدها|بعد ذلك)\\s|\\sو(?:اضغط|اضغطي|اكتب|اكتبي|ابحث|ابحثي|دوس|دوسي|شغل|شغلي|افتح|افتحي|مرر|مرري|اسحب|اسحبي|انزل|انزلي|اطلع|اطلعي|اختار|اختاري|ادخل|ادخلي|ارسل|ارسلي|فعل|فعلي|بدل|بدلي)|\\b(?:then|and then|and tap|and click|and type|and search|and press|and open|and scroll|after that)\\b)", RegexOption.IGNORE_CASE).containsMatchIn(p)
        if (hasConnector) return ""
        val isMultiOnly = Regex("(?:^|\\s)(?:حدث|تحديث|ثبت|تثبيت|الغاء\\s*تثبيت|حمل|العب|ارسل|اطلب|اشتر|install|update|uninstall|send\\s+message)(?:\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(p)
        if (isMultiOnly) return ""
        val hasSearchVerb = Regex("(?:^|\\s)(?:ابحث|ابحثي|دور|دوري|دورلي|فتش|فتشي|search)(?:\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(p)
        val justTapSearchIcon = Regex("(?:اضغط|اضغطي|افتح|افتحي|دوس|دوسي|انقر|انقري|اكبس|اكبسي)\\s+(?:على\\s+|علي\\s+)?(?:زر\\s+|ايقونه\\s+|علامه\\s+)?(?:ال)?بحث").containsMatchIn(p)
        if (hasSearchVerb && !justTapSearchIcon) return ""
        if (Regex("(?:^|\\s)نزل\\s+(?:تطبيق|لعبه|البرنامج|برنامج|ملف)").containsMatchIn(p)) return ""
        val matched = mutableListOf<String>()
        if (Regex("(?:^|\\s)(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري|اكبس|اكبسي|كليك|اختار|اختاري|فعل|فعلي|بدل|بدلي|حول|حولي|عطل|عطلي|طق|طقي|tap|click|press)(?:\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(p)) matched.add("tap")
        if (Regex("(?:^|\\s)(?:افتح|افتحي|وديني|روح|روحي|ادخل|ادخلي|open|launch)(?:\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(p)) matched.add("open")
        if (Regex("(?:^|\\s)(?:شغل|شغلي|play)(?:\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(p)) matched.add("tap_or_open")
        if (Regex("(?:^|\\s)(?:انزل|انزلي|اطلع|اطلعي|مرر|مرري|اسحب|اسحبي|scroll|swipe)(?:\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(p)) matched.add("scroll")
        if (Regex("(?:^|\\s)(?:ارجع|ارجعي|رجوع|للخلف|الرئيسيه|الهوم|اقفل|back|home|lock)(?:\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(p)) matched.add("nav")
        if (Regex("(?:^|\\s)(?:اكتب|اكتبي|type)(?:\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(p)) matched.add("type")
        return if (matched.size == 1) matched[0] else ""
    }

    private fun doesActionFulfillIntent(intent: String, actionName: String): Boolean {
        val act = actionName.trim().lowercase()
        if (intent.isEmpty() || act.isEmpty()) return false
        return when (intent) {
            "tap" -> act == "tap" || act == "tap_text" || act == "double_tap" || act == "long_press"
            "open", "tap_or_open" -> act == "launch" || act == "launch_app" || act == "open_browser" ||
                act == "open_url" || act == "open_settings" || act == "quick_settings" ||
                act == "open_app_drawer" || act == "tap" || act == "tap_text" || act == "double_tap" || act == "long_press"
            "scroll" -> act == "scroll_down" || act == "scroll_up" || act == "scroll_left" || act == "scroll_right" || act == "swipe"
            "nav" -> act == "key" || act == "lock_screen"
            "type" -> act == "text" || act == "search"
            else -> false
        }
    }

    private fun isMultiStepPrompt(rawPrompt: String): Boolean {
        val p = normArabic(rawPrompt)
        val hasConnector = p.contains(" ثم ") || p.contains(" وبعدين ") || p.contains(" وبعدها ") ||
            p.contains(" بعدها ") || p.contains(" بعدين ") ||
            Regex("\\sو(?:اضغط|اضغطي|اكتب|اكتبي|ابحث|ابحثي|دوس|دوسي|شغل|شغلي|افتح|افتحي|مرر|مرري|اسحب|اسحبي|انزل|انزلي|اطلع|اطلعي|اختار|اختاري|ادخل|ادخلي|ارسل|ارسلي)").containsMatchIn(p) ||
            Regex("\\b(then|and then|and tap|and click|and type|and search|and press|and open)\\b", RegexOption.IGNORE_CASE).containsMatchIn(rawPrompt)
        if (hasConnector) return true
        // Single requests mentioning BOTH an app and an in-app verb (e.g. "في يوتيوب اضغطي على البحث")
        val hasActionVerb = p.contains("اضغط") || p.contains("دوس") || p.contains("اكتب") ||
            p.contains("ابحث") || p.contains("دور") || p.contains("فتش") ||
            p.contains("انقر") || p.contains("اكبس") || p.contains("شغل")
        val isSearchAction = p.contains("ابحث") || p.contains("دور") || p.contains("فتش") ||
            Regex("\\bsearch\\b", RegexOption.IGNORE_CASE).containsMatchIn(rawPrompt)
        if (isSearchAction) return true
        val mentionsApp = p.contains("يوتيوب") || p.contains("متصفح") || p.contains("كروم") ||
            p.contains("بلاي") || p.contains("واتس") || p.contains("تلي") || p.contains("انستا") ||
            p.contains("تيك") || p.contains("فيس") || p.contains("ببجي") || p.contains("روبلوكس") ||
            p.contains("كاميرا") || p.contains("معرض") || p.contains("صور") || p.contains("اعدادات") ||
            p.contains("ضبط") || p.contains("منبه") || p.contains("ساعه") || p.contains("ملفات") ||
            p.contains("خرائط") || p.contains("ملاحظات") || p.contains("رسائل") || p.contains("اتصال") ||
            p.contains("هاتف") || p.contains("متجر") || p.contains("جوجل") || p.contains("قوقل") ||
            p.contains("سبوتيفاي") || p.contains("ديسكورد") || p.contains("سناب") || p.contains("تويتر") ||
            p.contains("اللعبه") || p.contains("تطبيق")
        return hasActionVerb && mentionsApp
    }

    private fun <T> runWithOverlayHidden(settleBeforeMs: Long = 160L, block: () -> T): T {
        val depth = overlayHideDepth.incrementAndGet()
        if (depth == 1) {
            val wasVisible = if (Looper.myLooper() == Looper.getMainLooper()) {
                val vis = rootView?.visibility == View.VISIBLE
                if (vis) {
                    rootView?.alpha = 0f
                    rootView?.visibility = View.INVISIBLE
                    rootView?.invalidate()
                }
                vis
            } else {
                val checkLatch = CountDownLatch(1)
                val visRef = AtomicBoolean(false)
                mainHandler.post {
                    val vis = rootView?.visibility == View.VISIBLE
                    visRef.set(vis)
                    if (vis) {
                        rootView?.alpha = 0f
                        rootView?.visibility = View.INVISIBLE
                        rootView?.invalidate()
                    }
                    checkLatch.countDown()
                }
                try { checkLatch.await(350L, TimeUnit.MILLISECONDS) } catch (_: Throwable) {}
                visRef.get()
            }
            overlayWasVisibleAtOuterHide = wasVisible
            if (wasVisible) {
                try { Thread.sleep(settleBeforeMs) } catch (_: Throwable) {}
            }
        }
        return try {
            block()
        } finally {
            val remaining = overlayHideDepth.decrementAndGet().coerceAtLeast(0)
            if (remaining == 0 && overlayWasVisibleAtOuterHide) {
                overlayWasVisibleAtOuterHide = false
                mainHandler.post {
                    rootView?.alpha = 1f
                    rootView?.visibility = View.VISIBLE
                }
            }
        }
    }

    private fun captureScreenshotHidingOverlay(
        a11y: NawaAccessibilityService?,
        screenSnap: JSONObject? = null
    ): String? {
        // Hide cursor visually WITHOUT detaching its WindowManager surface so Tap #1 renders instantly!
        NawaVisualCursor.setTemporarilyHidden(true)
        val snapNodes = screenSnap?.optJSONArray("nodes")
        val snapW = screenSnap?.optInt("screenWidth", 0) ?: 0
        val snapH = screenSnap?.optInt("screenHeight", 0) ?: 0
        return try {
            // PRIMARY (Android 11+): AccessibilityService.takeScreenshot()!
            // Guarantees exact full physical display in the EXACT coordinate space of dispatchGesture() & getBoundsInScreen()
            // — immune to Android 14+ single-app MediaProjection trap, stale buffers, rotation letterboxing, and rowStride skew!
            // Send 100% CLEAN, UNOBSTRUCTED frame (drawRuler = false) so Gemini's native box_2d grounding hits dead-center!
            if (a11y != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                var shot = runWithOverlayHidden(260L) {
                    a11y.captureScreenshotBase64(1080, 84, false, snapNodes, snapW, snapH)
                }
                if (!shot.isNullOrBlank()) {
                    lastFrameSourceMode = "accessibility_screenshot"
                    return shot
                }
                // One clean retry if Android rate-limited or transient failure
                if (a11y.lastScreenshotStatus != "requires_android_11") {
                    if (NawaLiveScreenCapture.isActive()) {
                        val seqBefore = NawaLiveScreenCapture.getLatestFrameSeq()
                        val liveFallback = runWithOverlayHidden(180L) {
                            NawaLiveScreenCapture.captureFreshFrameBase64(
                                afterSeq = seqBefore,
                                maxW = 1080,
                                quality = 84,
                                timeoutMs = 820L,
                                nodesJson = snapNodes,
                                screenW = snapW,
                                screenH = snapH,
                                drawOverlay = false,
                                context = this
                            )
                        }
                        if (!liveFallback.isNullOrBlank()) {
                            lastFrameSourceMode = "media_projection_live"
                            return liveFallback
                        }
                    }
                    val delayMs = if (a11y.lastScreenshotStatus == "rate_limited") 1120L else 420L
                    try { Thread.sleep(delayMs) } catch (_: Throwable) {}
                    shot = runWithOverlayHidden(280L) {
                        a11y.captureScreenshotBase64(1080, 84, false, snapNodes, snapW, snapH)
                    }
                    if (!shot.isNullOrBlank()) {
                        lastFrameSourceMode = "accessibility_screenshot"
                        return shot
                    }
                }
            }
            // FALLBACK (Android < 11 or Accessibility unavailable): validated MediaProjection live stream (clean frame!)
            if (NawaLiveScreenCapture.isActive()) {
                val seqBeforeHide = NawaLiveScreenCapture.getLatestFrameSeq()
                val liveShot = runWithOverlayHidden(180L) {
                    NawaLiveScreenCapture.captureFreshFrameBase64(
                        afterSeq = seqBeforeHide,
                        maxW = 1080,
                        quality = 84,
                        timeoutMs = 820L,
                        nodesJson = snapNodes,
                        screenW = snapW,
                        screenH = snapH,
                        drawOverlay = false,
                        context = this
                    )
                }
                if (!liveShot.isNullOrBlank()) {
                    lastFrameSourceMode = "media_projection_live"
                    return liveShot
                }
            }
            null
        } finally {
            NawaVisualCursor.setTemporarilyHidden(false)
        }
    }

    private fun sendPromptToNawa(prompt: String) {
        lastUserPrompt = prompt
        cancelLoop.set(false)
        pendingSteerPrompt = null
        setOverlayFocusable(false)
        setBusyUi(true)
        NawaVisualCursor.warmUp(this)
        updateLiveStatus("👁 أرى الشاشة...")
        mainHandler.post {
            userBubbleView?.text = prompt
            userBubbleView?.visibility = View.VISIBLE
            replyView?.text = "نواة تشوف الشاشة وتفكّر..."
            scrollReplyToBottom()
        }
        worker.execute {
            var multiStepHint = isMultiStepPrompt(prompt)
            val maxSteps = if (multiStepHint) 10 else 3
            val executedLog = mutableListOf<String>()
            val executedSuccessSignatures = mutableSetOf<String>()
            var consecutiveFailures = 0
            var anyActionExecutedOverall = false
            var visualRetriesUsed = 0
            var selfCorrectionsUsed = 0
            var finalReply = ""
            var activePrompt = prompt
            var activeSteerNote = ""
            var autoCollapsedForRun = false
            try {
                val baseUrl = BridgeConfig.getServerUrl(this).trimEnd('/')
                val installedAppsArr = collectInstalledAppsJson()

                for (step in 1..maxSteps) {
                    if (cancelLoop.get()) {
                        if (finalReply.isBlank()) finalReply = "تم إيقاف التنفيذ."
                        break
                    }
                    // Dequeue any live conversational steering sent while Nawa was working!
                    val steer = pendingSteerPrompt
                    if (!steer.isNullOrBlank()) {
                        pendingSteerPrompt = null
                        activeSteerNote = steer
                        activePrompt = steer
                        lastUserPrompt = steer
                        multiStepHint = isMultiStepPrompt(steer)
                        executedLog.add("LIVE_USER_STEER at step $step: \"$steer\"")
                        updateLiveStatus("↻ أعدّل: ${steer.take(18)}")
                    } else {
                        activeSteerNote = ""
                    }

                    // Give the previous screen transition a tiny settle moment before inspecting
                    if (step > 1) {
                        updateLiveStatus("👁 خطوة $step: أتحقق...")
                        mainHandler.post { replyView?.text = "خطوة $step: أقرأ الشاشة الجديدة..." }
                    }

                    val a11y = NawaAccessibilityService.instance
                    // Capture fresh screenSnapshot + screenshot together WITH overlay hidden so the AI ALWAYS sees the exact live page!
                    var screenSnap: JSONObject? = null
                    var shotB64: String? = null
                    val canCaptureLive = NawaLiveScreenCapture.isActive()
                    runWithOverlayHidden(180L) {
                        screenSnap = a11y?.captureScreenSnapshotJson()
                        if (a11y != null && (screenSnap == null || (screenSnap?.optJSONArray("nodes")?.length() ?: 0) == 0)) {
                            try { Thread.sleep(160L) } catch (_: Throwable) {}
                            screenSnap = a11y.captureScreenSnapshotJson()
                        }
                        val tmpNodes = screenSnap?.optJSONArray("nodes")?.length() ?: 0
                        val tmpPkg = screenSnap?.optString("appPackage", "").orEmpty()
                        val wantsShotNow = (a11y != null || canCaptureLive) && (step >= 2 || needsScreenshotForPrompt(activePrompt, tmpNodes, tmpPkg))
                        if (wantsShotNow) {
                            shotB64 = captureScreenshotHidingOverlay(a11y, screenSnap)
                        }
                    }
                    val beforeFingerprint = computeScreenFingerprint(screenSnap)
                    val currentPkg = screenSnap?.optString("appPackage", "").orEmpty()
                    val nodeCount = screenSnap?.optJSONArray("nodes")?.length() ?: 0
                    if (currentPkg.isNotEmpty()) {
                        lastObservedPackage = currentPkg
                    }
                    if (beforeFingerprint.isNotEmpty()) {
                        lastObservedFingerprint = beforeFingerprint
                    }
                    lastCapturedScreenSnap = screenSnap
                    val wantsShot = (a11y != null || canCaptureLive) && (step >= 2 || needsScreenshotForPrompt(activePrompt, nodeCount, currentPkg))
                    val beforeVisualHash = if (canCaptureLive) NawaLiveScreenCapture.getLatestVisualHash() else 0L
                    if (shotB64.isNullOrBlank() && wantsShot) {
                        val reason = a11y?.lastScreenshotStatus ?: "no_capture"
                        updateLiveStatus("⚠ تعذّر التقاط الشاشة ($reason)")
                    }

                    val prevArr = JSONArray()
                    for (entry in executedLog) prevArr.put(entry)

                    // Pure isolated Skydive payload (ZERO chat history, ZERO memory vault, ZERO chat mode!)
                    val payload = JSONObject().apply {
                        put("message", activePrompt)
                        put("skydiveOverlay", true)
                        put("skydiveStep", step)
                        put("skydiveMaxSteps", maxSteps)
                        put("skydivePreviousActions", prevArr)
                        if (activeSteerNote.isNotBlank()) {
                            put("skydiveSteerNote", activeSteerNote)
                        }
                        put("hasAccessibility", a11y != null)
                        put("hasKeyboard", true)
                        put("visionAlwaysOn", true)
                        put("installedApps", installedAppsArr)
                        val effectiveSnap = screenSnap ?: JSONObject()
                        effectiveSnap.put("frameMode", lastFrameSourceMode)
                        effectiveSnap.put(
                            "screenshotStatus",
                            when {
                                !shotB64.isNullOrBlank() -> "ok"
                                a11y == null -> "accessibility_off"
                                !wantsShot -> "skipped"
                                else -> a11y.lastScreenshotStatus
                            }
                        )
                        put("screenSnapshot", effectiveSnap)
                        if (!shotB64.isNullOrBlank()) {
                            val srcLabel = if (lastFrameSourceMode == "media_projection_live") {
                                "البث الحي المباشر للشاشة (سكاي دايف — خطوة $step)"
                            } else {
                                "لقطة الشاشة الكاملة المطابقة للإحداثيات (سكاي دايف — خطوة $step)"
                            }
                            put(
                                "liveFrame",
                                JSONObject()
                                    .put("data", shotB64)
                                    .put("mimeType", "image/jpeg")
                                    .put("sourceLabel", srcLabel)
                            )
                        }
                    }
                    var code = 0
                    var text = ""
                    var json = JSONObject()
                    var attempt = 0
                    var endpointPath = "/api/skydive/step"
                    val payloadStr = payload.toString()
                    while (attempt < 2) {
                        val reqConn = (URL("${baseUrl}${endpointPath}").openConnection() as HttpURLConnection).apply {
                            requestMethod = "POST"
                            doOutput = true
                            connectTimeout = 15000
                            readTimeout = 50000
                            setRequestProperty("Content-Type", "application/json; charset=utf-8")
                        }
                        OutputStreamWriter(reqConn.outputStream, Charsets.UTF_8).use { writer ->
                            writer.write(payloadStr)
                        }
                        code = reqConn.responseCode
                        val stream = if (code in 200..299) reqConn.inputStream else reqConn.errorStream
                        text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                        json = try { JSONObject(text) } catch (_: Throwable) { JSONObject() }
                        if (code == 404 && endpointPath == "/api/skydive/step" && attempt == 0 && !cancelLoop.get()) {
                            endpointPath = "/api/chat"
                            attempt++
                            continue
                        }
                        if ((code == 429 || code == 503) && attempt == 0 && !cancelLoop.get()) {
                            updateLiveStatus("↻ أعيد المحاولة...")
                            mainHandler.post { replyView?.text = "الخادم مزدحم لحظياً — أعيد المحاولة تلقائياً..." }
                            try { Thread.sleep(2200L) } catch (_: Throwable) {}
                            attempt++
                            continue
                        }
                        break
                    }

                    if (code !in 200..299) {
                        if (step == 1) {
                            val localFallback = tryExecuteDirectDeviceCommand(activePrompt)
                            if (localFallback != null) {
                                anyActionExecutedOverall = true
                                finalReply = localFallback
                                break
                            }
                        }
                        finalReply = json.optString("error", "تعذر الاتصال بخادم نواة (HTTP $code).")
                        break
                    }

                    var stepExecutedCount = 0
                    var stepSkippedDuplicateCount = 0
                    var stepChangedApp = false
                    var stepDidScroll = false
                    var stepNeedsVerifyRetry = false
                    var stepNeedsSearchSubmit = false
                    val exactSingleIntent = json.optString("exactSingleIntent", "").trim().ifEmpty { detectLocalSingleIntent(activePrompt) }
                    var fulfilledExactIntent = false
                    val deviceActions = json.optJSONArray("deviceActions")
                    if (deviceActions != null && deviceActions.length() > 0) {
                        // True Skydive UX: auto-collapse big card to sleek corner pill so user watches the FULL screen unobstructed!
                        if (!autoCollapsedForRun && isExpanded) {
                            autoCollapsedForRun = true
                            collapseDrawer()
                        }
                        var currentFingerprint = beforeFingerprint
                        for (i in 0 until deviceActions.length()) {
                            if (cancelLoop.get() || pendingSteerPrompt != null) break
                            val act = deviceActions.optJSONObject(i) ?: continue
                            val actName = act.optString("action", "")
                            val actLower = actName.trim().lowercase()
                            val isReadOnlyAct = actLower == "status" || actLower == "read_screen" || actLower == "screenshot" || actLower == "wait"
                            val targetPreview = act.optString("text", act.optString("packageName", "")).take(32)
                            val xBucket = if (act.has("xNorm")) (Math.round(act.optDouble("xNorm", 0.0) / 20.0) * 20L).toString() else ""
                            val yBucket = if (act.has("yNorm")) (Math.round(act.optDouble("yNorm", 0.0) / 20.0) * 20L).toString() else ""
                            val pkgSig = act.optString("packageName", "").trim().lowercase()
                            val urlSig = act.optString("url", "").trim().lowercase()
                            val actSig = "$actLower|${targetPreview.trim().lowercase()}|$pkgSig|$urlSig|$xBucket,$yBucket"
                            if (!isReadOnlyAct && executedSuccessSignatures.contains(actSig)) {
                                stepSkippedDuplicateCount += 1
                                executedLog.add("step $step: skipped duplicate succeeded $actName($targetPreview)")
                                continue
                            }
                            val actLabel = describeStepLabel(actName, act.optString("text", act.optString("packageName", "")))
                            updateLiveStatus(actLabel)
                            mainHandler.post {
                                replyView?.text = "خطوة $step: $actLabel"
                            }
                            val ok = executeDeviceAction(act, activePrompt)
                            if (ok) {
                                consecutiveFailures = 0
                                if (!isReadOnlyAct) {
                                    executedSuccessSignatures.add(actSig)
                                }
                                val a11yAfter = NawaAccessibilityService.instance
                                val afterSnap = a11yAfter?.captureScreenSnapshotJson()
                                val afterFingerprint = computeScreenFingerprint(afterSnap)
                                val pixelChanged = if (NawaLiveScreenCapture.isActive() && beforeVisualHash != 0L) {
                                    NawaLiveScreenCapture.hasVisualHashChanged(beforeVisualHash, NawaLiveScreenCapture.getLatestVisualHash()) ||
                                        NawaLiveScreenCapture.waitForVisualChange(beforeVisualHash, 280L)
                                } else false
                                val screenChanged = pixelChanged || (afterFingerprint != currentFingerprint)
                                currentFingerprint = afterFingerprint
                                if (actName == "search" && a11yAfter != null && !a11yAfter.lastSubmitSucceeded) {
                                    executedLog.add("step $step: search($targetPreview) -> typed ok, screenChanged=$screenChanged, BUT search/enter button was NOT clicked yet! Inspect liveFrame and call action='submit' or action='tap' on the magnifying-glass Search button now.")
                                    stepNeedsVerifyRetry = true
                                    stepNeedsSearchSubmit = true
                                } else if (!screenChanged && (actName == "submit" || actName == "search_key") && selfCorrectionsUsed < 1) {
                                    executedLog.add("step $step: $actName($targetPreview) -> ok BUT screenChanged=false! Tap the magnifying-glass Search button visible in liveFrame once, then stop.")
                                    stepNeedsVerifyRetry = true
                                } else {
                                    // NEVER re-tap tap/tap_text/long_press just because WebView/toggle nodes kept the same text!
                                    executedLog.add("step $step: $actName($targetPreview) -> ok (screenChanged=$screenChanged)")
                                }
                                stepExecutedCount += 1
                                anyActionExecutedOverall = true
                                if (actName == "scroll_down" || actName == "scroll_up" || actName == "scroll_left" || actName == "scroll_right") {
                                    stepDidScroll = true
                                }
                                if (actName == "launch" || actName == "launch_app" || actName == "open_browser" || actName == "open_url" || actName == "open_app_drawer" || actName == "open_settings") {
                                    stepChangedApp = true
                                }
                                if (exactSingleIntent.isNotEmpty() && !stepNeedsSearchSubmit && doesActionFulfillIntent(exactSingleIntent, actLower)) {
                                    fulfilledExactIntent = true
                                    break
                                }
                            } else if (actName == "tap_text") {
                                consecutiveFailures += 1
                                executedLog.add("step $step: tap_text($targetPreview) -> text node not found in accessibility tree! If you SEE it anywhere in THIS liveFrame screenshot (even inside a website/WebView/game/icon), immediately call action='tap' with exact xNorm and yNorm from the 0..1000 ruler! Do NOT press random buttons and ONLY scroll if it is genuinely NOT visible in liveFrame.")
                            } else {
                                consecutiveFailures += 1
                                executedLog.add("step $step: $actName($targetPreview) -> failed")
                            }
                            if (consecutiveFailures >= 2) {
                                break
                            }
                            // Visible Skydive pacing between steps inside the same turn
                            if (i < deviceActions.length() - 1 && !cancelLoop.get() && pendingSteerPrompt == null) {
                                val waitMs = if (actName == "launch" || actName == "launch_app" || actName == "open_browser" || actName == "open_url") 1350L else 680L
                                try { Thread.sleep(waitMs) } catch (_: Throwable) {}
                            }
                        }
                    }

                    val npCheck = normArabic(activePrompt)
                    val isTapOrInAppIntent = npCheck.contains("اضغط") || npCheck.contains("دوس") || npCheck.contains("انقر") ||
                        npCheck.contains("اكبس") || npCheck.contains("مطول") || npCheck.contains("طويل") ||
                        npCheck.contains("عليه") || npCheck.contains("عليها") ||
                        npCheck.contains("تلك") || npCheck.contains("هذا") || npCheck.contains("هذه") ||
                        npCheck.contains("هنا") || npCheck.contains("ابحث") || npCheck.contains("ابحثي") ||
                        npCheck.contains("اول") || npCheck.contains("ثاني") || npCheck.contains("ثالث") ||
                        npCheck.contains("زر") || npCheck.contains("اخضر") || npCheck.contains("احمر") ||
                        npCheck.contains("ازرق") || npCheck.contains("لعبه") || npCheck.contains("فيديو") ||
                        npCheck.contains("شورت") || npCheck.contains("سورتش") || npCheck.contains("ريل") ||
                        npCheck.contains("موقع") || npCheck.contains("نتيجه") || npCheck.contains("اكتب") ||
                        npCheck.contains("اسحب") || npCheck.contains("مرر") || npCheck.contains("عدسه") ||
                        npCheck.contains("فاتح") || npCheck.contains("داكن") || npCheck.contains("مظهر") ||
                        npCheck.contains("ليلي") || npCheck.contains("نهاري") || npCheck.contains("بدل") ||
                        npCheck.contains("حول") || npCheck.contains("فعل") || npCheck.contains("عطل") ||
                        npCheck.contains("معاينه") || npCheck.contains("تشغيل") || npCheck.contains("ايقاف") ||
                        npCheck.contains("حفظ") || npCheck.contains("نسخ") || npCheck.contains("مسح") ||
                        npCheck.contains("موافق") || npCheck.contains("فتح ملف")
                    // Smart exact-node local rescue: if server returned NO valid tap action (or hallucinated off-app)
                    // on a clear button-tap request inside the current screen, click the exact matching text node right here!
                    if (stepExecutedCount == 0 && isTapOrInAppIntent && a11y != null && !cancelLoop.get() && !userExplicitlyAskedToLeaveCurrentApp(activePrompt)) {
                        val candidateBtn = npCheck
                            .replace(Regex("(?:اضغطي|اضغط|دوسي|دوس|انقري|انقر|اكبسي|اكبس|اختاري|اختار|فعلي|فعل|بدلي|بدل|حولي|حول|شغلي|شغل)"), " ")
                            .replace(Regex("\\b(?:على|علي|الزر|زر|خيار|الوضع|المظهر|الآن|الان|لو|سمحت|من|فضلك|لي|هذا|هذه)\\b"), " ")
                            .replace(Regex("\\s+"), " ")
                            .trim()
                        if (candidateBtn.length in 2..28) {
                            val hit = runWithOverlayHidden(140L) { a11y.tapTextNow(candidateBtn) }
                            if (hit != null) {
                                stepExecutedCount += 1
                                anyActionExecutedOverall = true
                                finalReply = "أضغط الآن على «$candidateBtn»."
                                executedLog.add("step $step: exact_node_rescue($candidateBtn) -> ok")
                            }
                        }
                    }

                    // Local safety fallback ONLY on step 1 for clear app/system/search commands (never leave app for button/tap commands!)
                    val np = normArabic(activePrompt)
                    val isScreenRef = np.contains("هنا") || np.contains("هن") || np.contains("هذا") || np.contains("هذه") ||
                        np.contains("تلك") || np.contains("ذلك") || np.contains("عليها") || np.contains("عليه") ||
                        np.contains("هذيك") || np.contains("هذاك") || np.contains("الشاشه") || np.contains("تشوف") ||
                        np.contains("شوفي") || np.contains("انظري")
                    if (step == 1 && !anyActionExecutedOverall && !isScreenRef && !isTapOrInAppIntent && !cancelLoop.get()) {
                        val safety = tryExecuteDirectDeviceCommand(activePrompt)
                        if (safety != null) {
                            anyActionExecutedOverall = true
                            stepExecutedCount += 1
                            executedLog.add("step 1: direct_local -> ok")
                            finalReply = safety
                            if (!multiStepHint && pendingSteerPrompt == null) break
                        }
                    }

                    val stepReply = json.optString("reply", if (stepExecutedCount > 0) "تم التنفيذ." else "")
                        .replace("[[SPLIT_MSG]]", "\n")
                        .trim()
                    if (stepReply.isNotEmpty()) {
                        finalReply = stepReply
                    }

                    val serverDone = json.optBoolean("skydiveDone", true)
                    if (cancelLoop.get()) break
                    // Always continue immediately if user steered mid-task!
                    if (pendingSteerPrompt != null && step < maxSteps) {
                        continue
                    }
                    // Hard stop after 2 consecutive failures or if only duplicate already-succeeded actions came back
                    if (consecutiveFailures >= 2) {
                        finalReply = "توقفت بعد فشل محاولتين متتاليتين حتى لا أضغط عشوائياً."
                        break
                    }
                    if (stepSkippedDuplicateCount > 0 && stepExecutedCount == 0 && !stepNeedsSearchSubmit) {
                        if (finalReply.isBlank()) finalReply = "تم تنفيذ الطلب بالفعل وتوقفت فوراً."
                        break
                    }
                    // Exact single-intent lock: user asked for ONE specific action (e.g. "اضغطي على هذا الزر")
                    // and that exact matching action just succeeded => STOP 100% immediately!
                    if (fulfilledExactIntent && !stepNeedsSearchSubmit) {
                        break
                    }
                    // Strict stop-on-success: when the server marks done and an action already executed,
                    // STOP immediately unless a search box still needs its Enter/Search button tapped!
                    if (serverDone && anyActionExecutedOverall && !stepNeedsSearchSubmit && !(multiStepHint && step == 1 && stepChangedApp)) {
                        break
                    }
                    if (stepNeedsVerifyRetry && step < maxSteps && selfCorrectionsUsed < 1 && (stepNeedsSearchSubmit || !serverDone)) {
                        selfCorrectionsUsed += 1
                        val settleRetry = if (stepChangedApp) 1100L else 650L
                        try { Thread.sleep(settleRetry) } catch (_: Throwable) {}
                        continue
                    }
                    val canVisualRetry = step < maxSteps && visualRetriesUsed < 1 && stepExecutedCount == 0 && !cancelLoop.get() &&
                        !anyActionExecutedOverall &&
                        executedLog.any {
                            it.contains("text node not found") ||
                            it.contains("NOT ON CURRENT VISIBLE SCREEN") ||
                            it.contains("search(") ||
                            it.contains("text(") ||
                            it.contains("-> failed")
                        }
                    if (canVisualRetry) {
                        visualRetriesUsed += 1
                    }
                    if (stepExecutedCount == 0 && !canVisualRetry) break
                    // Stop cleanly the moment the server says the task is DONE!
                    if (serverDone && !stepNeedsSearchSubmit && !canVisualRetry && !(multiStepHint && step == 1 && stepChangedApp)) break
                    val pureScrollOnly = (np.contains("انزل") || np.contains("مرر") || np.contains("اسحب") || np.contains("اطلع") || np.contains("لليمين") || np.contains("لليسار")) &&
                        !np.contains("اضغط") && !np.contains("دوس") && !np.contains("انقر") && !np.contains("اكبس") && !np.contains("ابحث") && !np.contains("افتح") && !np.contains("شغل")
                    val shouldContinueAfterScroll = stepDidScroll && !pureScrollOnly && !serverDone
                    if (!canVisualRetry && !shouldContinueAfterScroll && serverDone && !(multiStepHint && step == 1 && stepChangedApp)) break
                    if (step >= maxSteps) break

                    // Wait for the new app/screen to settle before Nawa takes the next closed-loop screenshot
                    val settleMs = if (stepChangedApp) 1300L else 850L
                    try { Thread.sleep(settleMs) } catch (_: Throwable) {}
                }

                val displayReply = if (finalReply.isNotBlank()) finalReply else if (anyActionExecutedOverall) "تم التنفيذ." else "جاهز."
                appendHistoryTurn(activePrompt, displayReply)
                updateLiveStatus("✓ تم")
                mainHandler.post {
                    replyView?.text = displayReply
                    scrollReplyToBottom()
                }
                speakIfEnabled(displayReply)
            } catch (_: Throwable) {
                if (!anyActionExecutedOverall && !cancelLoop.get()) {
                    val localFallback = tryExecuteDirectDeviceCommand(prompt)
                    if (localFallback != null) {
                        appendHistoryTurn(prompt, localFallback)
                        mainHandler.post {
                            replyView?.text = localFallback
                            scrollReplyToBottom()
                        }
                        speakIfEnabled(localFallback)
                        return@execute
                    }
                }
                mainHandler.post {
                    replyView?.text = if (finalReply.isNotBlank()) finalReply else "تعذر الاتصال بخادم نواة حالياً."
                    scrollReplyToBottom()
                }
            } finally {
                pendingSteerPrompt = null
                NawaVisualCursor.clearNow(if (anyActionExecutedOverall) 1600L else 0L)
                setBusyUi(false)
            }
        }
    }

    private fun describeStepLabel(action: String, text: String): String {
        val t = text.take(24)
        return when (action.lowercase()) {
            "launch", "launch_app" -> "جاري فتح $t..."
            "open_app_drawer" -> "جاري فتح قائمة التطبيقات..."
            "open_browser" -> "جاري فتح المتصفح..."
            "open_url" -> "جاري فتح الرابط..."
            "open_settings" -> "جاري فتح الإعدادات..."
            "quick_settings" -> "جاري فتح الضبط السريع..."
            "tap_text", "tap", "double_tap" -> if (t.isNotEmpty()) "أضغط على «$t»..." else "أضغط على الشاشة..."
            "long_press" -> if (t.isNotEmpty()) "أضغط ضغطاً مطوّلاً على «$t»..." else "أضغط ضغطاً مطوّلاً..."
            "swipe" -> "أسحب على الشاشة..."
            "text" -> if (t.isNotEmpty()) "أكتب: $t..." else "أكتب النص..."
            "submit", "enter", "search_key" -> "أضغط زر البحث 🔍..."
            "search" -> if (t.isNotEmpty()) "أبحث عن: $t..." else "جاري البحث..."
            "scroll_down" -> "أمرر للأسفل..."
            "scroll_up" -> "أمرر للأعلى..."
            "scroll_left" -> "أمرر لليسار..."
            "scroll_right" -> "أمرر لليمين..."
            "key" -> "أنفّذ زر النظام..."
            else -> "نواة تنفّذ الخطوة..."
        }
    }

    private fun appendHistoryTurn(userText: String, modelText: String) {
        // Skydive runs 100% independently from Chat Nawa — do NOT push overlay commands into chat outbox!
        try {
            val prev = try { JSONArray(BridgeConfig.getSkydiveHistoryJson(this)) } catch (_: Throwable) { JSONArray() }
            prev.put(JSONObject().put("role", "user").put("text", userText.take(300)))
            prev.put(JSONObject().put("role", "model").put("text", modelText.take(300)))
            val trimmed = JSONArray()
            val start = (prev.length() - 6).coerceAtLeast(0)
            for (i in start until prev.length()) {
                trimmed.put(prev.get(i))
            }
            BridgeConfig.setSkydiveHistoryJson(this, trimmed.toString())
        } catch (_: Throwable) {}
    }

    private fun executeExternalLaunchItem(item: JSONObject, userPrompt: String = lastUserPrompt): Boolean {
        val appId = item.optString("appId", "").lowercase()
        val appLabel = item.optString("appLabel", item.optString("appName", ""))
        val rawUrl = item.optString("url", "").trim()
        val wantsBrowser = userExplicitlyWantsBrowser(userPrompt) || appId == "browser" || appId == "chrome"

        val idToPkg = mapOf(
            "youtube" to "com.google.android.youtube",
            "whatsapp" to "com.whatsapp",
            "telegram" to "org.telegram.messenger",
            "instagram" to "com.instagram.android",
            "tiktok" to "com.zhiliaoapp.musically",
            "facebook" to "com.facebook.katana",
            "messenger" to "com.facebook.orca",
            "twitter" to "com.twitter.android",
            "x" to "com.twitter.android",
            "snapchat" to "com.snapchat.android",
            "discord" to "com.discord",
            "spotify" to "com.spotify.music",
            "netflix" to "com.netflix.mediaclient",
            "playstore" to "com.android.vending",
            "chrome" to "com.android.chrome",
            "maps" to "com.google.android.apps.maps",
            "gmail" to "com.google.android.gm",
            "chatgpt" to "com.openai.chatgpt",
            "capcut" to "com.lemon.lvoverseas"
        )

        // If user explicitly asked for browser/website -> ALWAYS open strictly in the browser!
        if (wantsBrowser) {
            collapseDrawer()
            val targetUrl = if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://")) rawUrl else "https://www.google.com"
            return openBrowserOnly(targetUrl)
        }

        // Otherwise prefer NATIVE APP if installed (never hijack into browser!)
        val mappedPkg = idToPkg[appId]
        if (mappedPkg != null) {
            if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://") || rawUrl.startsWith("market://") || rawUrl.startsWith("vnd.")) {
                if (openInSpecificApp(mappedPkg, rawUrl)) {
                    collapseDrawer()
                    return true
                }
            }
            val intent = packageManager.getLaunchIntentForPackage(mappedPkg)
            if (intent != null) {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                startActivity(intent)
                collapseDrawer()
                return true
            }
        }

        if (appLabel.isNotBlank()) {
            val launched = tryLaunchAnyApp(appLabel)
            if (launched != null) {
                collapseDrawer()
                return true
            }
        }

        if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://") || rawUrl.startsWith("market://")) {
            collapseDrawer()
            return openBrowserOnly(rawUrl)
        }
        return false
    }

    private fun userExplicitlyAskedToLeaveCurrentApp(rawPrompt: String): Boolean {
        val p = normArabic(rawPrompt)
        val hasLeaveVerb = Regex("(?:افتحي|افتح|شغلي|شغل|ادخلي|ادخل|وديني|روح|روحي|انتقلي|انتقل|حطي|حط|اظهري|اظهر|وريني|طلعي|طلع|ثبتي|ثبت|حملي|حمل|نزلي|نزل|حدثي|حدث|الغاء تثبيت|احذفي|احذف|الاعدادات|اعدادات|الضبط|درج التطبيقات|قائمه التطبيقات|الشاشه الرئيسيه|الرئيسيه|المتصفح|متصفح|كروم|فايرفوكس|الويب|رابط|https?://|\\bopen\\b|\\blaunch\\b|\\binstall\\b|\\buninstall\\b|\\bsettings\\b|\\bbrowser\\b|\\bchrome\\b|\\bhome\\b|\\bswitch\\b)").containsMatchIn(p)
        if (!hasLeaveVerb) return false
        val isInAppOpen = Regex("(?:افتحي?|افتح|شغلي?|شغل)\\s+(?:ال)?(?:ملف|فيديو|مقطع|صوره|قائمه|خيار|زر|تبويب|اعداد|التعليقات|الوصف|اول|ثاني|ثالث|هذا|هذه)").containsMatchIn(p)
        val namesSystemApp = Regex("(?:كاميرا|معرض|استوديو|صور|اعدادات|ضبط|منبه|ساعه|ملفات|حاسبه|هاتف|اتصال|رسائل|متجر|بلاي|متصفح|كروم|يوتيوب|واتس|انستا|تيك|تليجرام|تلجرام|سناب|تويتر|فيس|سبوتيفاي|ديسكورد|خرائط|جوجل|قوقل|ملاحظات|http)").containsMatchIn(p)
        if (isInAppOpen && !namesSystemApp) return false
        return true
    }

    private fun resolveElementNodeCoords(act: JSONObject): Pair<Float, Float>? {
        val elId = act.optInt("elementId", -1)
        if (elId <= 0) return null
        val snap = lastCapturedScreenSnap ?: return null
        val nodes = snap.optJSONArray("nodes") ?: return null
        for (i in 0 until nodes.length()) {
            val n = nodes.optJSONObject(i) ?: continue
            if (n.optInt("order", -1) == elId) {
                val cx = n.optDouble("centerX", Double.NaN)
                val cy = n.optDouble("centerY", Double.NaN)
                if (!cx.isNaN() && !cy.isNaN() && cx > 0 && cy > 0) {
                    return Pair(cx.toFloat(), cy.toFloat())
                }
            }
        }
        return null
    }

    private fun refineTapWithZoomCrop(
        act: JSONObject,
        userPrompt: String,
        rw: Int,
        rh: Int,
        roughX: Float,
        roughY: Float
    ): Pair<Float, Float>? {
        if (rw <= 1 || rh <= 1) return null
        if (!act.optBoolean("needsZoomRefine", false) || act.optInt("elementId", -1) > 0) return null
        return try {
            val baseUrl = BridgeConfig.getServerUrl(this).trimEnd('/')
            if (baseUrl.isEmpty()) return null
            val cxNorm = (roughX.toDouble() / rw.toDouble()) * 1000.0
            val cyNorm = (roughY.toDouble() / rh.toDouble()) * 1000.0
            val boxW = act.optInt("boxW", 0)
            val boxH = act.optInt("boxH", 0)
            val isTiny = (boxW in 1..120) || (boxH in 1..70)
            val halfW = if (isTiny) 155.0 else 195.0
            val halfH = if (isTiny) 95.0 else 115.0
            val crop = NawaLiveScreenCapture.createZoomCropForTap(cxNorm, cyNorm, halfW, halfH, 960) ?: return null
            val targetLabel = act.optString("text", "").trim().ifEmpty { userPrompt.take(80) }
            val payload = JSONObject()
                .put("cropBase64", crop.base64)
                .put("mimeType", "image/jpeg")
                .put("targetLabel", targetLabel)
                .put("userPrompt", userPrompt.take(240))
            val conn = (URL("${baseUrl}/api/skydive/refine-tap").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 3500
                readTimeout = 5000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
            }
            try {
                conn.outputStream.use { os ->
                    os.write(payload.toString().toByteArray(Charsets.UTF_8))
                }
                if (conn.responseCode !in 200..299) return null
                val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                val resp = JSONObject(body)
                if (!resp.optBoolean("found", false)) return null
                val conf = resp.optDouble("confidence", 0.0)
                if (conf < 0.45) return null
                var lx = resp.optDouble("xNorm", Double.NaN)
                var ly = resp.optDouble("yNorm", Double.NaN)
                if (lx.isNaN() || ly.isNaN()) return null
                if (lx in 0.0..1.0) lx *= 1000.0
                if (ly in 0.0..1.0) ly *= 1000.0
                val fullXNorm = crop.xMinNorm + (lx.coerceIn(0.0, 1000.0) / 1000.0) * (crop.xMaxNorm - crop.xMinNorm)
                val fullYNorm = crop.yMinNorm + (ly.coerceIn(0.0, 1000.0) / 1000.0) * (crop.yMaxNorm - crop.yMinNorm)
                val px = ((fullXNorm / 1000.0) * rw.toDouble()).toFloat().coerceIn(6f, (rw - 6).toFloat())
                val py = ((fullYNorm / 1000.0) * rh.toDouble()).toFloat().coerceIn(6f, (rh - 6).toFloat())
                Pair(px, py)
            } finally {
                try { conn.disconnect() } catch (_: Throwable) {}
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun executeDeviceAction(act: JSONObject, userPrompt: String = lastUserPrompt): Boolean {
        val action = act.optString("action", "").lowercase()
        val a11y = NawaAccessibilityService.instance
        val wantsBrowser = act.optBoolean("preferBrowser", false) || userExplicitlyWantsBrowser(userPrompt)
        val wantsApp = userExplicitlyWantsNativeApp(userPrompt)
        // IRONCLAD Android-side stay-on-screen firewall: NEVER open browser / Play Store / another app
        // when the user is inside a real app and did NOT explicitly ask to leave it!
        val appLeavingActions = setOf(
            "launch", "launch_app", "open_app_drawer", "open_browser",
            "open_url", "open_settings", "quick_settings", "lock_screen", "uninstall", "app_info"
        )
        if (action in appLeavingActions && a11y != null && isRealActiveAppPackage(a11y.getCurrentAppPackage()) && !userExplicitlyAskedToLeaveCurrentApp(userPrompt)) {
            return false
        }
        return try {
            when (action) {
                "launch" -> {
                    val pkg = act.optString("packageName", "").trim()
                    val fallbackText = act.optString("text", "").trim()
                    if (wantsBrowser && !wantsApp && !isBrowserPackage(pkg)) {
                        val siteUrl = resolveWebsiteUrl(fallbackText.ifEmpty { pkg })
                        if (siteUrl != null) {
                            NawaVisualCursor.showStatus(this, "أفتح الموقع في المتصفح", 1200L)
                            collapseDrawer()
                            return openBrowserOnly(siteUrl)
                        }
                    }
                    val targetName = fallbackText.ifEmpty { pkg }
                    // 1. DETERMINISTIC DIRECT LAUNCH FIRST (instant, zero random folder swiping!)
                    if (pkg.isNotEmpty()) {
                        val directIntent = packageManager.getLaunchIntentForPackage(pkg)
                        if (directIntent != null) {
                            directIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
                            NawaVisualCursor.showStatus(this, "أفتح ${targetName.take(20)}...", 1100L)
                            collapseDrawer()
                            startActivity(directIntent)
                            return true
                        }
                    }
                    // 2. Smart installed-app alias/label lookup
                    if (targetName.isNotEmpty()) {
                        val launched = tryLaunchAnyApp(targetName)
                        if (launched != null) {
                            NawaVisualCursor.showStatus(this, "أفتح ${launched.take(20)}...", 1100L)
                            collapseDrawer()
                            return true
                        }
                    }
                    // 3. Visual fallback ONLY if no installed package matched
                    if (a11y != null && targetName.isNotEmpty()) {
                        collapseDrawer()
                        val opened = runWithOverlayHidden(160L) { a11y.openAppVisuallyNow(targetName) }
                        if (opened != null) {
                            return true
                        }
                    }
                    false
                }
                "launch_app" -> {
                    val name = act.optString("text", act.optString("packageName", "")).trim()
                    val rawPkg = act.optString("packageName", "").trim()
                    if (wantsBrowser && !wantsApp) {
                        val siteUrl = resolveWebsiteUrl(name)
                        if (siteUrl != null) {
                            NawaVisualCursor.showStatus(this, "أفتح موقع $name", 1200L)
                            collapseDrawer()
                            return openBrowserOnly(siteUrl)
                        }
                    }
                    // 1. Direct package intent if packageName supplied
                    if (rawPkg.isNotEmpty()) {
                        val directIntent = packageManager.getLaunchIntentForPackage(rawPkg)
                        if (directIntent != null) {
                            directIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
                            collapseDrawer()
                            startActivity(directIntent)
                            return true
                        }
                    }
                    // 2. Smart installed-app alias/label lookup (instant, deterministic!)
                    if (name.isNotEmpty()) {
                        val launched = tryLaunchAnyApp(name)
                        if (launched != null) {
                            NawaVisualCursor.showStatus(this, "أفتح ${launched.take(20)}...", 1100L)
                            collapseDrawer()
                            return true
                        }
                    }
                    // 3. Visual fallback ONLY if direct lookup couldn't match
                    if (a11y != null && name.isNotEmpty()) {
                        collapseDrawer()
                        val opened = runWithOverlayHidden(160L) { a11y.openAppVisuallyNow(name) }
                        if (opened != null) {
                            return true
                        }
                    }
                    false
                }
                "open_app_drawer" -> {
                    NawaVisualCursor.showStatus(this, "أفتح قائمة التطبيقات", 1400L)
                    collapseDrawer()
                    if (a11y != null) {
                        a11y.openAppDrawerNow()
                    } else {
                        val allApps = Intent(Intent.ACTION_ALL_APPS).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                        if (allApps.resolveActivity(packageManager) != null) {
                            startActivity(allApps)
                            true
                        } else {
                            openHomeFallback()
                            true
                        }
                    }
                }
                "open_browser" -> {
                    val requestedUrl = act.optString("url", "").trim()
                    val requestedName = act.optString("text", "").trim()
                    NawaVisualCursor.showStatus(this, "أفتح المتصفح", 1400L)
                    try { Thread.sleep(240L) } catch (_: Throwable) {}
                    collapseDrawer()
                    val hasSpecificSite = requestedUrl.isNotEmpty() && !requestedUrl.equals("https://www.google.com", true) && !requestedUrl.equals("https://www.google.com/", true)
                    if (!hasSpecificSite && tryLaunchSpecificBrowserFromPrompt(if (requestedName.isNotEmpty()) "$userPrompt $requestedName" else userPrompt)) {
                        true
                    } else {
                        openBrowserOnly(requestedUrl.ifBlank { "https://www.google.com" })
                    }
                }
                "open_url" -> {
                    val rawUrl = act.optString("url", "").trim()
                    val pkg = act.optString("packageName", "").trim()
                    if (rawUrl.isNotEmpty() && !rawUrl.startsWith("javascript:", true)) {
                        NawaVisualCursor.showStatus(this, if (wantsBrowser) "أفتح في المتصفح" else "أفتح الرابط", 1400L)
                        try { Thread.sleep(240L) } catch (_: Throwable) {}
                        collapseDrawer()
                        if (!wantsBrowser && pkg.isNotEmpty() && openInSpecificApp(pkg, rawUrl)) {
                            true
                        } else if (wantsBrowser) {
                            openBrowserOnly(rawUrl)
                        } else {
                            openBrowserDirect(rawUrl)
                        }
                    } else false
                }
                "open_settings" -> {
                    NawaVisualCursor.showStatus(this, "أفتح الإعدادات", 1400L)
                    collapseDrawer()
                    openSettingsDirect(normArabic(act.optString("text", "")))
                }
                "quick_settings" -> a11y?.openQuickSettingsNow() ?: false
                "lock_screen" -> a11y?.lockScreenNow() ?: false
                "uninstall" -> {
                    val pkg = act.optString("packageName", "").trim()
                    if (pkg.isNotEmpty()) {
                        startActivity(Intent(Intent.ACTION_DELETE, Uri.parse("package:$pkg")).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) })
                        true
                    } else false
                }
                "app_info" -> {
                    val pkg = act.optString("packageName", "").trim()
                    if (pkg.isNotEmpty()) {
                        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$pkg")).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) })
                        true
                    } else false
                }
                "key" -> {
                    val code = act.optInt("keyCode", 4)
                    if (code == 3) collapseDrawer()
                    if (a11y != null) a11y.performGlobalActionByKey(code)
                    else if (code == 3) { openHomeFallback(); true } else false
                }
                "scroll_down" -> a11y?.let { runWithOverlayHidden(120L) { it.scrollDirectionNow("down") } } ?: false
                "scroll_up" -> a11y?.let { runWithOverlayHidden(120L) { it.scrollDirectionNow("up") } } ?: false
                "scroll_left" -> a11y?.let { runWithOverlayHidden(120L) { it.scrollDirectionNow("left") } } ?: false
                "scroll_right" -> a11y?.let { runWithOverlayHidden(120L) { it.scrollDirectionNow("right") } } ?: false
                "tap", "double_tap", "long_press" -> {
                    if (a11y != null) {
                        val (rw, rh) = a11y.getRealScreenSize()
                        val rawXNorm = act.optDouble("xNorm", Double.NaN)
                        val rawYNorm = act.optDouble("yNorm", Double.NaN)
                        val elHit = resolveElementNodeCoords(act)
                        var x = resolveCoord(act.optDouble("x", Double.NaN), rawXNorm, rw, rawYNorm)
                        var y = resolveCoord(act.optDouble("y", Double.NaN), rawYNorm, rh, rawXNorm)
                        val groundSrc = act.optString("groundSource", "")
                        // NEVER let a stale/wrong elementId overwrite visually grounded coordinates!
                        if (elHit != null && (x < 0f || y < 0f || groundSrc == "element_id")) {
                            x = elHit.first
                            y = elHit.second
                        }
                        val holdDur = act.optLong("durationMs", 780L).coerceIn(600L, 3500L)
                        val isExactNode = groundSrc == "element_id" || groundSrc == "node_exact"
                        if (x >= 0f && y >= 0f && !isExactNode && act.optBoolean("needsZoomRefine", false)) {
                            NawaVisualCursor.showStatus(this, "🎯 أدقّق التصويب...", 1600L)
                            val refined = refineTapWithZoomCrop(act, userPrompt, rw, rh, x, y)
                            if (refined != null) {
                                x = refined.first
                                y = refined.second
                            }
                        }
                        if (x >= 0f && y >= 0f) {
                            val pxNorm = ((x / rw.coerceAtLeast(1).toFloat()) * 1000f).toInt().coerceIn(0, 1000)
                            val pyNorm = ((y / rh.coerceAtLeast(1).toFloat()) * 1000f).toInt().coerceIn(0, 1000)
                            val srcAr = when (lastFrameSourceMode) {
                                "accessibility_screenshot" -> "شاشة كاملة"
                                "media_projection_live" -> "بث مباشر"
                                else -> "عناصر"
                            }
                            updateLiveStatus("🎯 ($pxNorm,$pyNorm) • $srcAr")
                        }
                        runWithOverlayHidden(150L) {
                            if (x >= 0f && y >= 0f) {
                                val defaultLbl = if (action == "long_press") "ضغط مطوّل" else "ضغط"
                                val txt = act.optString("text", defaultLbl).ifBlank { defaultLbl }
                                when (action) {
                                    "long_press" -> a11y.performLongPressNow(x, y, holdDur, txt)
                                    "double_tap" -> {
                                        val ok1 = a11y.performTapNow(x, y, txt)
                                        if (ok1) {
                                            try { Thread.sleep(140L) } catch (_: Throwable) {}
                                            a11y.performTapNow(x, y, txt)
                                        } else false
                                    }
                                    else -> a11y.performTapNow(x, y, txt)
                                }
                            } else {
                                val txt = act.optString("text", "").trim()
                                if (txt.isEmpty()) false
                                else if (action == "long_press") a11y.longPressTextNow(txt, holdDur) != null
                                else a11y.tapTextNow(txt) != null
                            }
                        }
                    } else false
                }
                "swipe" -> {
                    if (a11y != null) {
                        val (rw, rh) = a11y.getRealScreenSize()
                        val xn1 = act.optDouble("xNorm", Double.NaN)
                        val yn1 = act.optDouble("yNorm", Double.NaN)
                        val xn2 = act.optDouble("x2Norm", Double.NaN)
                        val yn2 = act.optDouble("y2Norm", Double.NaN)
                        val x1 = resolveCoord(act.optDouble("x", Double.NaN), xn1, rw, yn1)
                        val y1 = resolveCoord(act.optDouble("y", Double.NaN), yn1, rh, xn1)
                        val x2 = resolveCoord(act.optDouble("x2", Double.NaN), xn2, rw, yn2)
                        val y2 = resolveCoord(act.optDouble("y2", Double.NaN), yn2, rh, xn2)
                        if (x1 >= 0f && y1 >= 0f && x2 >= 0f && y2 >= 0f) {
                            runWithOverlayHidden(140L) {
                                a11y.performSwipeNow(x1, y1, x2, y2, act.optLong("durationMs", 460L).coerceIn(280L, 1200L), "سحب")
                            }
                        } else false
                    } else false
                }
                "submit", "enter", "search_key" -> {
                    a11y?.submitNow() == true
                }
                "tap_text" -> {
                    val txt = act.optString("text", "").trim()
                    if (a11y != null) {
                        val (rw, rh) = a11y.getRealScreenSize()
                        val rawXn = act.optDouble("xNorm", Double.NaN)
                        val rawYn = act.optDouble("yNorm", Double.NaN)
                        val fx = resolveCoord(act.optDouble("x", Double.NaN), rawXn, rw, rawYn)
                        val fy = resolveCoord(act.optDouble("y", Double.NaN), rawYn, rh, rawXn)
                        runWithOverlayHidden(150L) {
                            val byText = if (txt.isNotEmpty()) a11y.tapTextNow(txt) != null else false
                            if (byText) {
                                true
                            } else if (fx >= 0f && fy >= 0f) {
                                a11y.performTapNow(fx, fy, txt.ifBlank { "ضغط" })
                            } else if (txt.isNotEmpty() && a11y.isCurrentlyOnLauncher()) {
                                // App may live inside a Home Screen folder or App Drawer!
                                a11y.openAppVisuallyNow(txt) != null
                            } else {
                                false
                            }
                        }
                    } else false
                }
                "text" -> {
                    val txt = act.optString("text", "")
                    val submit = act.optBoolean("submit", false)
                    txt.isNotEmpty() && a11y?.let { runWithOverlayHidden(120L) { it.typeTextNow(txt, submit) } } == true
                }
                "search" -> {
                    val q = act.optString("text", act.optString("query", "")).trim()
                    val curPkg = a11y?.getCurrentAppPackage().orEmpty()
                    val np = normArabic(userPrompt)
                    val explicitInPlay = np.contains("في بلاي") || np.contains("في متجر") || np.contains("في المتجر") || np.contains("ببلاي") || np.contains("بالمتجر")
                    val explicitInYoutube = np.contains("في يوتيوب") || np.contains("في اليوتيوب") || np.contains("علي يوتيوب") || np.contains("على يوتيوب") || np.contains("باليوتيوب")
                    val explicitInBrowser = np.contains("في المتصفح") || np.contains("في متصفح") || np.contains("في كروم") || np.contains("في جوجل") || np.contains("في قوقل") || np.contains("بالويب")
                    if (q.isNotEmpty()) {
                        // When Accessibility is active inside ANY app (Play Store, YouTube, browser, games),
                        // NEVER hijack into opening a URL if the search box isn't open yet!
                        // Returning false triggers visual retry so Nawa taps the search icon on screen with the cursor first!
                        if (explicitInPlay || (curPkg == "com.android.vending" && !explicitInYoutube && !explicitInBrowser)) {
                            if (a11y != null) {
                                runWithOverlayHidden(140L) { a11y.searchInScreenNow(q) }
                            } else {
                                collapseDrawer()
                                val marketUrl = "market://search?q=${URLEncoder.encode(q, "UTF-8")}"
                                openInSpecificApp("com.android.vending", marketUrl) || openBrowserDirect("https://play.google.com/store/search?q=${URLEncoder.encode(q, "UTF-8")}&c=apps")
                            }
                        } else if (explicitInYoutube || (curPkg == "com.google.android.youtube" && !explicitInBrowser)) {
                            if (a11y != null) {
                                runWithOverlayHidden(140L) { a11y.searchInScreenNow(q) }
                            } else {
                                collapseDrawer()
                                val ytUrl = "https://www.youtube.com/results?search_query=${URLEncoder.encode(q, "UTF-8")}"
                                openInSpecificApp("com.google.android.youtube", ytUrl) || openBrowserOnly(ytUrl)
                            }
                        } else if (explicitInBrowser || isBrowserPackage(curPkg)) {
                            if (a11y != null) {
                                runWithOverlayHidden(140L) { a11y.searchInScreenNow(q) }
                            } else {
                                collapseDrawer()
                                val gUrl = "https://www.google.com/search?q=${URLEncoder.encode(q, "UTF-8")}"
                                openBrowserOnly(gUrl)
                            }
                        } else if (a11y != null && isRealActiveAppPackage(curPkg)) {
                            runWithOverlayHidden(140L) { a11y.searchInScreenNow(q) }
                        } else {
                            collapseDrawer()
                            val gUrl = "https://www.google.com/search?q=${URLEncoder.encode(q, "UTF-8")}"
                            openBrowserOnly(gUrl)
                        }
                    } else false
                }
                "wait" -> {
                    val ms = act.optLong("durationMs", 700L).coerceIn(200L, 4000L)
                    try { Thread.sleep(ms) } catch (_: Throwable) {}
                    true
                }
                else -> false
            }
        } catch (_: Throwable) {
            false
        }
    }

    private fun tryExecuteDirectDeviceCommand(prompt: String): String? {
        val p = normArabic(prompt)
        val a11y = NawaAccessibilityService.instance

        // 1. App drawer / place with multiple apps
        if (p.contains("درج التطبيقات") ||
            p.contains("قائمه التطبيقات") ||
            p.contains("كل التطبيقات") ||
            p.contains("جميع التطبيقات") ||
            p.contains("عده تطبيقات") ||
            p.contains("وين التطبيقات") ||
            p.contains("مكان التطبيقات") ||
            p.contains("صفحه التطبيقات") ||
            p == "التطبيقات" ||
            p.contains("app drawer") ||
            p.contains("all apps")
        ) {
            if (a11y != null) {
                collapseDrawer()
                worker.execute { a11y.openAppDrawerNow() }
                return "تم فتح قائمة التطبيقات."
            }
            return try {
                val allApps = Intent(Intent.ACTION_ALL_APPS).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                if (allApps.resolveActivity(packageManager) != null) {
                    startActivity(allApps)
                    collapseDrawer()
                    "تم فتح قائمة التطبيقات."
                } else {
                    openHomeFallback()
                    "تم فتح الشاشة الرئيسية — فعّل «نواة — تحكم ذاتي» من تسهيل الاستخدام لفتح درج التطبيقات تلقائياً."
                }
            } catch (_: Throwable) {
                openHomeFallback()
                "تم فتح الشاشة الرئيسية — فعّل «نواة — تحكم ذاتي» لفتح قائمة التطبيقات تلقائياً."
            }
        }

        // 2. Home screen
        if (p.contains("الشاشه الرئيسيه") || p.contains("الرئيسيه") || p.contains("الهوم") || p.contains("اطلع برا") || p == "home" || p == "اخرج") {
            collapseDrawer()
            if (a11y != null && a11y.performGlobalActionByKey(3)) {
                return "تم الانتقال للشاشة الرئيسية."
            }
            openHomeFallback()
            return "تم الانتقال للشاشة الرئيسية."
        }

        // 3. Back
        if (p == "رجوع" || p == "ارجع" || p == "ارجعي" || p == "للخلف" || p.contains("ارجع للخلف") || p == "back") {
            return if (a11y != null && a11y.performGlobalActionByKey(4)) {
                "تم الرجوع للخلف."
            } else {
                "لتنفيذ الرجوع تلقائياً فعّل خدمة «نواة — تحكم ذاتي» من إعدادات تسهيل الاستخدام."
            }
        }

        // 4. Recents / app switcher
        if (p.contains("التطبيقات المفتوحه") || p.contains("الحديثه") || p.contains("المهام") || p.contains("recents")) {
            return if (a11y != null && a11y.performGlobalActionByKey(187)) {
                "تم فتح التطبيقات الحديثة."
            } else {
                "فعّل «نواة — تحكم ذاتي» لفتح التطبيقات المفتوحة."
            }
        }

        // 5. Notifications / Quick settings
        if (p.contains("الضبط السريع") || p.contains("الاختصارات") || p.contains("quick settings")) {
            return if (a11y != null && a11y.openQuickSettingsNow()) {
                "تم فتح الضبط السريع."
            } else {
                "فعّل «نواة — تحكم ذاتي» لفتح الضبط السريع."
            }
        }
        if (p.contains("الاشعارات") || p.contains("نزل الستاره") || p.contains("notifications")) {
            return if (a11y != null && a11y.performGlobalActionByKey(83)) {
                "تم فتح الإشعارات."
            } else {
                "فعّل «نواة — تحكم ذاتي» لفتح الإشعارات."
            }
        }

        // 6. Lock screen
        if (p.contains("اقفل الشاشه") || p.contains("اقفلي الشاشه") || p.contains("قفل الشاشه") || p.contains("lock screen")) {
            return if (a11y != null && a11y.lockScreenNow()) {
                "تم قفل الشاشة."
            } else {
                "لقفل الشاشة فعّل «نواة — تحكم ذاتي» (Android 9 فأعلى)."
            }
        }

        // 7. Scroll down / up / left / right
        if (Regex("(?:انزل|انزلي|اسحب|اسحبي|مرر|مرري)\\s*(?:لي\\s*)?(?:للاسفل|الاسفل|اسفل|لتحت|تحت)|scroll\\s*down").containsMatchIn(p)) {
            return if (a11y != null) {
                worker.execute { runWithOverlayHidden(120L) { a11y.scrollDirectionNow("down") } }
                "تم التمرير للأسفل."
            } else {
                "فعّل «نواة — تحكم ذاتي» للتمرير على الشاشة."
            }
        }
        if (Regex("(?:اطلع|اطلعي|اسحب|اسحبي|مرر|مرري)\\s*(?:لي\\s*)?(?:للاعلى|الاعلى|اعلى|لفوق|فوق)|scroll\\s*up").containsMatchIn(p)) {
            return if (a11y != null) {
                worker.execute { runWithOverlayHidden(120L) { a11y.scrollDirectionNow("up") } }
                "تم التمرير للأعلى."
            } else {
                "فعّل «نواة — تحكم ذاتي» للتمرير على الشاشة."
            }
        }
        if (Regex("(?:اسحب|اسحبي|مرر|مرري|روح|روحي)\\s*(?:لي\\s*)?(?:لليمين|اليمين|يمين)|scroll\\s*right").containsMatchIn(p)) {
            return if (a11y != null) {
                worker.execute { runWithOverlayHidden(120L) { a11y.scrollDirectionNow("right") } }
                "تم التمرير لليمين."
            } else {
                "فعّل «نواة — تحكم ذاتي» للتمرير على الشاشة."
            }
        }
        if (Regex("(?:اسحب|اسحبي|مرر|مرري|روح|روحي)\\s*(?:لي\\s*)?(?:لليسار|اليسار|يسار)|scroll\\s*left").containsMatchIn(p)) {
            return if (a11y != null) {
                worker.execute { runWithOverlayHidden(120L) { a11y.scrollDirectionNow("left") } }
                "تم التمرير لليسار."
            } else {
                "فعّل «نواة — تحكم ذاتي» للتمرير على الشاشة."
            }
        }

        // 8. Tap element by text (skip vague pronouns AND visual/color/position descriptions so vision handles them!)
        val tapMatch = Regex("^(?:اضغطي علي|اضغط علي|اضغطي|اضغط|دوسي علي|دوس علي|دوس|اكبس علي|اكبس|انقر علي|انقر|tap|click)\\s+(.+)$").find(p)
        if (tapMatch != null) {
            val target = tapMatch.groupValues[1].trim()
            val vagueSet = setOf(
                "هنا", "هن", "هون", "هذا", "هذه", "ذا", "ذي", "تلك", "ذلك", "هذيك", "هذاك",
                "عليه", "عليها", "عليهم", "فيها", "فيه", "اياها", "اياه", "ها", "ه",
                "الزر", "اللعبه", "التطبيق", "الفيديو", "القناه", "الرابط", "الايقونه", "الصوره",
                "الخيار", "المكان", "here", "it", "this", "that"
            )
            val isVisualDesc = Regex("(لون|احمر|اخضر|ازرق|اصفر|اسود|ابيض|بنفسج|برتقال|وردي|اول|ثاني|ثالث|رابع|اخير|فوق|تحت|يمين|يسار|وسط|صوره|ايقونه|شكل|اللي|تلك|هذ|عليه|عليها)").containsMatchIn(target)
            if (target.isNotEmpty() && !vagueSet.contains(target) && !isVisualDesc) {
                return if (a11y != null) {
                    val hit = runWithOverlayHidden(140L) { a11y.tapTextNow(target) }
                    if (hit != null) "تم الضغط على «$hit»." else null
                } else {
                    "فعّل «نواة — تحكم ذاتي» للضغط على عناصر الشاشة."
                }
            }
        }

        // 9. Type text (autonomous via Accessibility SET_TEXT + Clipboard/Paste + IME Enter)
        val typeMatch = Regex("^(?:اكتبي|اكتب|type)\\s+(.+)$").find(prompt.trim())
        if (typeMatch != null) {
            val txt = typeMatch.groupValues[1].trim()
            if (txt.isNotEmpty()) {
                return if (a11y != null && a11y.typeTextNow(txt, submit = false)) {
                    "تمت كتابة: $txt"
                } else {
                    "لم أجد خانة كتابة مفتوحة على الشاشة الحالية."
                }
            }
        }

        // 10. Settings & sub-pages
        if (p.contains("الاعدادات") || p.contains("الضبط") || p.contains("تسهيل الاستخدام") || p.contains("امكانيه الوصول") || p.contains("الواي فاي") || p.contains("البلوتوث") || p.contains("settings")) {
            collapseDrawer()
            return if (openSettingsDirect(p)) {
                "تم فتح الإعدادات المطلوبة."
            } else {
                "تعذر فتح الإعدادات."
            }
        }

        // 11. Smart Search — ALWAYS respect the currently open app (Play Store, YouTube, Browser, etc.)!
        // Never hijack "ابحثي عن اليوتيوب" inside Play Store by opening YouTube!
        val searchRegex = Regex("(?:ابحثي|ابحث|دوري|دورلي|دور|فتشي|فتش|search)(?:\\s+(?:لي|لنا))?(?:\\s+(?:في|على|علي)\\s+(?:اليوتيوب|يوتيوب|youtube|بلاي سطور|بلاي ستور|متجر بلاي|المتجر|جوجل|قوقل|google|المتصفح|متصفح|كروم|chrome|الويب))?(?:\\s+(?:عن|على|علي|for))?\\s+(.+)$")
        val hasSearchCue = p.contains("ابحث") || p.contains("دوري") || p.contains("دورلي") || p.contains("دور علي") ||
            p.contains("دور على") || p.contains("فتش") || p.startsWith("search")
        val searchMatch = if (hasSearchCue) searchRegex.find(p) else null
        if (searchMatch != null) {
            val rawQuery = searchMatch.groupValues[1].trim()
            val q = rawQuery
                .replace(Regex("\\s+(?:في|على|علي|بـ|ب)\\s*(?:اليوتيوب|يوتيوب|youtube|بلاي سطور|بلاي ستور|متجر بلاي|المتجر|جوجل|قوقل|google|المتصفح|متصفح|كروم|chrome|الويب)\\s*$"), "")
                .replace(Regex("^(?:عن|على|علي)\\s+"), "")
                .trim()
            val explicitInYoutube = Regex("(?:في|علي|على|بـ|ب|in)\\s*(?:اليوتيوب|يوتيوب|youtube)").containsMatchIn(p)
            val explicitInPlay = Regex("(?:في|علي|على|بـ|ب|in)\\s*(?:بلاي سطور|بلاي ستور|متجر بلاي|المتجر|بلاي|play store|play)").containsMatchIn(p)
            val explicitInBrowser = Regex("(?:في|علي|على|بـ|ب|in)\\s*(?:المتصفح|متصفح|كروم|chrome|جوجل|قوقل|google|الويب)").containsMatchIn(p)
            val curPkg = a11y?.getCurrentAppPackage().orEmpty()
            if (q.isNotEmpty()) {
                if (explicitInPlay || (curPkg == "com.android.vending" && !explicitInYoutube && !explicitInBrowser)) {
                    if (a11y != null) {
                        worker.execute {
                            if (!a11y.searchInScreenNow(q)) {
                                collapseDrawer()
                                val mUrl = "market://search?q=${URLEncoder.encode(q, "UTF-8")}"
                                openInSpecificApp("com.android.vending", mUrl)
                            }
                        }
                        return "جاري البحث عن «$q» داخل متجر بلاي..."
                    }
                    collapseDrawer()
                    val mUrl = "market://search?q=${URLEncoder.encode(q, "UTF-8")}"
                    return if (openInSpecificApp("com.android.vending", mUrl) || openBrowserDirect("https://play.google.com/store/search?q=${URLEncoder.encode(q, "UTF-8")}&c=apps")) {
                        "تم البحث عن «$q» في متجر بلاي."
                    } else "تعذر فتح متجر بلاي."
                }
                if (explicitInYoutube || (curPkg == "com.google.android.youtube" && !explicitInBrowser)) {
                    val ytUrl = "https://www.youtube.com/results?search_query=${URLEncoder.encode(q, "UTF-8")}"
                    if (a11y != null && curPkg == "com.google.android.youtube") {
                        worker.execute {
                            if (!a11y.searchInScreenNow(q)) {
                                collapseDrawer()
                                openInSpecificApp("com.google.android.youtube", ytUrl)
                            }
                        }
                        return "جاري البحث عن «$q» داخل يوتيوب..."
                    }
                    collapseDrawer()
                    if (openInSpecificApp("com.google.android.youtube", ytUrl)) {
                        return "تم فتح البحث عن «$q» داخل يوتيوب."
                    }
                    return if (openBrowserOnly(ytUrl)) "تم فتح البحث عن «$q» في يوتيوب." else "تعذر فتح يوتيوب."
                }
                if (explicitInBrowser || isBrowserPackage(curPkg)) {
                    val gUrl = "https://www.google.com/search?q=${URLEncoder.encode(q, "UTF-8")}"
                    if (a11y != null && isBrowserPackage(curPkg)) {
                        worker.execute {
                            if (!runWithOverlayHidden(120L) { a11y.searchInScreenNow(q) }) {
                                collapseDrawer()
                                openBrowserOnly(gUrl)
                            }
                        }
                        return "أبحث الآن عن «$q» داخل المتصفح..."
                    }
                    collapseDrawer()
                    return if (openBrowserOnly(gUrl)) {
                        "تم البحث عن «$q» في المتصفح."
                    } else {
                        "تعذر فتح المتصفح للبحث."
                    }
                }
                if (a11y != null && isRealActiveAppPackage(curPkg)) {
                    worker.execute { a11y.searchInScreenNow(q) }
                    return "جاري البحث عن «$q» داخل التطبيق الحالي..."
                }
                val url = "https://www.google.com/search?q=${URLEncoder.encode(q, "UTF-8")}"
                collapseDrawer()
                return if (openBrowserOnly(url)) {
                    "تم البحث عن «$q» في المتصفح."
                } else {
                    "تعذر فتح المتصفح للبحث."
                }
            }
        }

        // 12. Open browser ONLY (when no search query or specific website target was given)
        val bareBrowserOnly = (p.contains("المتصفح") || p.contains("متصفح") || p.contains("كروم") || p.contains("browser") || p.contains("open browser") || p.contains("open chrome")) &&
            !p.contains("موقع ") && !p.contains("ابحث") && !p.contains("دور") && !p.contains("فتش") &&
            p.split(" ").size <= 4
        if (bareBrowserOnly) {
            collapseDrawer()
            return if (tryLaunchSpecificBrowserFromPrompt(prompt) || openBrowserOnly("https://www.google.com")) {
                "تم فتح المتصفح المطلوب."
            } else {
                "تعذر العثور على متصفح على الهاتف."
            }
        }

        // 13. Play Store install/search
        val installMatch = Regex("^(?:ثبتي|ثبت|حملي|حمل|نزلي|نزل)(?:\\s+(?:لي|تطبيق|برنامج|لعبه))*\\s+(.+)$").find(p)
        if (installMatch != null) {
            val app = stripArabicTargetFiller(installMatch.groupValues[1].trim())
            if (app.isNotEmpty()) {
                collapseDrawer()
                return try {
                    val market = Intent(Intent.ACTION_VIEW, Uri.parse("market://search?q=${URLEncoder.encode(app, "UTF-8")}")).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(market)
                    "تم فتح متجر بلاي للبحث عن «$app»."
                } catch (_: Throwable) {
                    openBrowserDirect("https://play.google.com/store/search?q=${URLEncoder.encode(app, "UTF-8")}&c=apps")
                    "تم فتح صفحة «$app» على متجر بلاي."
                }
            }
        }

        // 14. Open URL directly
        val urlMatch = Regex("https?://\\S+").find(prompt.trim())
        if (urlMatch != null) {
            collapseDrawer()
            return if (openBrowserDirect(urlMatch.value)) {
                "تم فتح الرابط في المتصفح."
            } else {
                "تعذر فتح الرابط."
            }
        }

        // 15. Open ANY installed app OR website (handles "افتحي لي اليوتيوب", "موقع جيتهب", etc.)
        val openMatch = Regex("^(?:افتحي|افتح|شغلي|شغل|ادخلي|ادخل|وديني|روح|روحي|open|launch)(?:\\s+(?:لي|لنا|لك|علي|الى|تطبيق|برنامج|لعبه))*\\s+(.+)$").find(p)
        if (openMatch != null) {
            val rawTarget = stripArabicTargetFiller(openMatch.groupValues[1].trim())
            if (rawTarget.isNotEmpty()) {
                if (userExplicitlyWantsBrowser(prompt)) {
                    val siteUrl = resolveWebsiteUrl(rawTarget)
                    if (siteUrl != null) {
                        collapseDrawer()
                        return if (openBrowserOnly(siteUrl)) "تم فتح موقع «$rawTarget» في المتصفح." else "تعذر فتح المتصفح."
                    }
                }
                val launched = tryLaunchAnyApp(rawTarget)
                if (launched != null) {
                    collapseDrawer()
                    return "تم فتح «$launched»."
                }
                if (a11y != null) {
                    collapseDrawer()
                    val opened = runWithOverlayHidden(140L) { a11y.openAppVisuallyNow(rawTarget) }
                    if (opened != null) {
                        return "تم فتح «$opened»."
                    }
                }
                val siteFallback = resolveWebsiteUrl(rawTarget)
                if (siteFallback != null) {
                    collapseDrawer()
                    return if (openBrowserOnly(siteFallback)) "تم فتح «$rawTarget» في المتصفح." else "تعذر فتح المتصفح."
                }
            }
        }

        // 16. Bare app name / short nickname / website name WITHOUT needing "افتحي"
        // NEVER trigger this for in-app tap/toggle/button commands (e.g. "إضغطي فاتح", "داكن", "معاينة", etc.)!
        val words = p.split(" ").filter { it.isNotBlank() }
        val isButtonOrTapCommand = p.contains("اضغط") || p.contains("دوس") || p.contains("انقر") || p.contains("اكبس") ||
            p.contains("فاتح") || p.contains("داكن") || p.contains("مظهر") || p.contains("ليلي") || p.contains("نهاري") ||
            p.contains("زر") || p.contains("خيار") || p.contains("فيديو") || p.contains("مقطع") || p.contains("شورت") ||
            p.contains("ريل") || p.contains("حفظ") || p.contains("مسح") || p.contains("نسخ") || p.contains("ارسال") ||
            p.contains("معاينه") || p.contains("تشغيل") || p.contains("ايقاف") || p.contains("موافق") || p.contains("رجوع") ||
            p.contains("بدل") || p.contains("حول") || p.contains("فعل") || p.contains("عطل")
        val isGreetingOrQuestion = p.startsWith("سلام") || p.startsWith("اهلا") || p.startsWith("مرحبا") ||
            p.startsWith("كيف") || p.startsWith("شنو") || p.startsWith("وش") || p.startsWith("ايش") ||
            p.startsWith("لماذا") || p.startsWith("متى") || p.startsWith("وين") || p.startsWith("من ") ||
            p.contains("؟") || prompt.contains("?")
        if (!isButtonOrTapCommand && !isGreetingOrQuestion && words.size in 1..3 && p.length in 2..28) {
            val cleaned = stripArabicTargetFiller(p.replace(Regex("^(?:موقع|الموقع|صفحه|صفحة)\\s+"), "").trim())
            if (cleaned.isNotEmpty()) {
                if (userExplicitlyWantsBrowser(prompt)) {
                    val siteUrl = resolveWebsiteUrl(cleaned)
                    if (siteUrl != null) {
                        collapseDrawer()
                        return if (openBrowserOnly(siteUrl)) "تم فتح موقع «$cleaned» في المتصفح." else "تعذر فتح المتصفح."
                    }
                } else {
                    val launched = tryLaunchAnyApp(cleaned)
                    if (launched != null) {
                        collapseDrawer()
                        return "تم فتح «$launched»."
                    }
                    if (a11y != null) {
                        collapseDrawer()
                        val opened = runWithOverlayHidden(140L) { a11y.openAppVisuallyNow(cleaned) }
                        if (opened != null) {
                            return "تم فتح «$opened»."
                        }
                    }
                }
            }
        }

        return null
    }

    private fun openHomeFallback() {
        try {
            val home = Intent(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_HOME)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(home)
        } catch (_: Throwable) {}
    }

    private fun resolveWebsiteUrl(raw: String): String? {
        val q = normArabic(stripArabicTargetFiller(raw))
            .replace(Regex("^(?:موقع|الموقع|ويب|صفحه)\\s+"), "")
            .trim()
        if (q.isEmpty()) return null
        if (q.startsWith("http://") || q.startsWith("https://")) return q
        if (Regex("^[a-z0-9-]+\\.(com|net|org|io|app|dev|me|ai|co)(/.*)?$", RegexOption.IGNORE_CASE).matches(raw.trim())) {
            return "https://${raw.trim()}"
        }
        val sites = mapOf(
            "يوتيوب" to "https://www.youtube.com",
            "يوت" to "https://www.youtube.com",
            "yt" to "https://www.youtube.com",
            "youtube" to "https://www.youtube.com",
            "جوجل" to "https://www.google.com",
            "قوقل" to "https://www.google.com",
            "google" to "https://www.google.com",
            "جيتهب" to "https://github.com",
            "جيت هب" to "https://github.com",
            "جيت" to "https://github.com",
            "github" to "https://github.com",
            "انستقرام" to "https://www.instagram.com",
            "انستغرام" to "https://www.instagram.com",
            "انستا" to "https://www.instagram.com",
            "instagram" to "https://www.instagram.com",
            "فيسبوك" to "https://www.facebook.com",
            "فيس بوك" to "https://www.facebook.com",
            "فيس" to "https://www.facebook.com",
            "facebook" to "https://www.facebook.com",
            "تيك توك" to "https://www.tiktok.com",
            "تيكتوك" to "https://www.tiktok.com",
            "تيك" to "https://www.tiktok.com",
            "tiktok" to "https://www.tiktok.com",
            "تويتر" to "https://x.com",
            "اكس" to "https://x.com",
            "twitter" to "https://x.com",
            "x" to "https://x.com",
            "واتساب" to "https://web.whatsapp.com",
            "واتس" to "https://web.whatsapp.com",
            "whatsapp" to "https://web.whatsapp.com",
            "تيليجرام" to "https://web.telegram.org",
            "تليجرام" to "https://web.telegram.org",
            "تلي" to "https://web.telegram.org",
            "telegram" to "https://web.telegram.org",
            "ريديت" to "https://www.reddit.com",
            "reddit" to "https://www.reddit.com",
            "ويكيبيديا" to "https://ar.wikipedia.org",
            "wikipedia" to "https://www.wikipedia.org",
            "نتفلكس" to "https://www.netflix.com",
            "netflix" to "https://www.netflix.com",
            "chatgpt" to "https://chatgpt.com",
            "شات" to "https://chatgpt.com",
            "ترجمه" to "https://translate.google.com",
            "translate" to "https://translate.google.com",
            "جيميل" to "https://mail.google.com",
            "gmail" to "https://mail.google.com",
            "خرائط" to "https://maps.google.com",
            "maps" to "https://maps.google.com"
        )
        return sites[q]
    }

    private fun openInSpecificApp(pkg: String, url: String): Boolean {
        return try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                setPackage(pkg)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            if (intent.resolveActivity(packageManager) != null) {
                startActivity(intent)
                true
            } else {
                false
            }
        } catch (_: Throwable) {
            false
        }
    }

    /**
     * Forces the URL to open inside a real web browser (Chrome or default browser),
     * preventing Android App Links from hijacking back into a native app when the user asked for the website/browser.
     */
    private fun openBrowserOnly(url: String): Boolean {
        val target = Uri.parse(url)
        // 1. Respect the user's actual default system browser FIRST instead of hardcoding Chrome!
        try {
            val selectorIntent = Intent(Intent.ACTION_VIEW, Uri.parse("http://")).apply {
                addCategory(Intent.CATEGORY_BROWSABLE)
            }
            val viewIntent = Intent(Intent.ACTION_VIEW, target).apply {
                selector = selectorIntent
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            if (viewIntent.resolveActivity(packageManager) != null) {
                startActivity(viewIntent)
                return true
            }
        } catch (_: Throwable) {}
        // 2. Fallback across installed browsers
        val browserCandidates = listOf(
            "com.sec.android.app.sbrowser",
            "com.android.browser",
            "org.mozilla.firefox",
            "com.brave.browser",
            "com.opera.browser",
            "com.microsoft.emmx",
            "com.duckduckgo.mobile.android",
            "com.android.chrome"
        )
        for (pkg in browserCandidates) {
            try {
                val intent = Intent(Intent.ACTION_VIEW, target).apply {
                    setPackage(pkg)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                if (intent.resolveActivity(packageManager) != null) {
                    startActivity(intent)
                    return true
                }
            } catch (_: Throwable) {}
        }
        return openBrowserDirect(url)
    }

    private fun openBrowserDirect(url: String): Boolean {
        return try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
            true
        } catch (_: Throwable) {
            try {
                val chrome = packageManager.getLaunchIntentForPackage("com.android.chrome")
                if (chrome != null) {
                    chrome.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    startActivity(chrome)
                    true
                } else {
                    val cat = Intent(Intent.ACTION_MAIN).apply {
                        addCategory(Intent.CATEGORY_APP_BROWSER)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(cat)
                    true
                }
            } catch (_: Throwable) {
                false
            }
        }
    }

    private fun openSettingsDirect(sec: String): Boolean {
        val action = when {
            sec.contains("واي فاي") || sec.contains("wifi") || sec.contains("شبكه") || sec.contains("انترنت") -> Settings.ACTION_WIFI_SETTINGS
            sec.contains("بلوتوث") || sec.contains("bluetooth") -> Settings.ACTION_BLUETOOTH_SETTINGS
            sec.contains("شاشه") || sec.contains("اضاءه") || sec.contains("سطوع") || sec.contains("display") -> Settings.ACTION_DISPLAY_SETTINGS
            sec.contains("صوت") || sec.contains("نغمه") || sec.contains("sound") -> Settings.ACTION_SOUND_SETTINGS
            sec.contains("تطبيقات") || sec.contains("برامج") || sec.contains("apps") -> Settings.ACTION_APPLICATION_SETTINGS
            sec.contains("وصول") || sec.contains("تسهيل") || sec.contains("accessibility") -> Settings.ACTION_ACCESSIBILITY_SETTINGS
            sec.contains("بطاريه") || sec.contains("battery") -> Settings.ACTION_BATTERY_SAVER_SETTINGS
            else -> Settings.ACTION_SETTINGS
        }
        return try {
            startActivity(Intent(action).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) })
            true
        } catch (_: Throwable) {
            false
        }
    }

    private fun tryLaunchAnyApp(rawName: String): String? {
        val q = normArabic(stripArabicTargetFiller(rawName))
        val known = mapOf(
            "يوتيوب" to "com.google.android.youtube",
            "يوت" to "com.google.android.youtube",
            "يت" to "com.google.android.youtube",
            "yt" to "com.google.android.youtube",
            "youtube" to "com.google.android.youtube",
            "واتساب" to "com.whatsapp",
            "واتس" to "com.whatsapp",
            "وتس" to "com.whatsapp",
            "wa" to "com.whatsapp",
            "whatsapp" to "com.whatsapp",
            "تيليجرام" to "org.telegram.messenger",
            "تليجرام" to "org.telegram.messenger",
            "تلجرام" to "org.telegram.messenger",
            "تلج" to "org.telegram.messenger",
            "تلي" to "org.telegram.messenger",
            "tg" to "org.telegram.messenger",
            "telegram" to "org.telegram.messenger",
            "انستقرام" to "com.instagram.android",
            "انستغرام" to "com.instagram.android",
            "انستا" to "com.instagram.android",
            "انست" to "com.instagram.android",
            "ig" to "com.instagram.android",
            "instagram" to "com.instagram.android",
            "تيك توك" to "com.zhiliaoapp.musically",
            "تيكتوك" to "com.zhiliaoapp.musically",
            "تيك" to "com.zhiliaoapp.musically",
            "tt" to "com.zhiliaoapp.musically",
            "tiktok" to "com.zhiliaoapp.musically",
            "فيسبوك" to "com.facebook.katana",
            "فيس بوك" to "com.facebook.katana",
            "فيس" to "com.facebook.katana",
            "fb" to "com.facebook.katana",
            "facebook" to "com.facebook.katana",
            "ماسنجر" to "com.facebook.orca",
            "مسنجر" to "com.facebook.orca",
            "messenger" to "com.facebook.orca",
            "سناب" to "com.snapchat.android",
            "سناب شات" to "com.snapchat.android",
            "snapchat" to "com.snapchat.android",
            "تويتر" to "com.twitter.android",
            "اكس" to "com.twitter.android",
            "twitter" to "com.twitter.android",
            "x" to "com.twitter.android",
            "بلاي ستور" to "com.android.vending",
            "بلاي سطور" to "com.android.vending",
            "متجر بلاي" to "com.android.vending",
            "بلاي" to "com.android.vending",
            "متجر" to "com.android.vending",
            "المتجر" to "com.android.vending",
            "play store" to "com.android.vending",
            "playstore" to "com.android.vending",
            "كروم" to "com.android.chrome",
            "chrome" to "com.android.chrome",
            "خرائط" to "com.google.android.apps.maps",
            "ماب" to "com.google.android.apps.maps",
            "maps" to "com.google.android.apps.maps",
            "جيميل" to "com.google.android.gm",
            "ايميل" to "com.google.android.gm",
            "gmail" to "com.google.android.gm",
            "جوجل" to "com.google.android.googlequicksearchbox",
            "قوقل" to "com.google.android.googlequicksearchbox",
            "google" to "com.google.android.googlequicksearchbox",
            "كاب كات" to "com.lemon.lvoverseas",
            "كابكات" to "com.lemon.lvoverseas",
            "كاب" to "com.lemon.lvoverseas",
            "capcut" to "com.lemon.lvoverseas",
            "سبوتيفاي" to "com.spotify.music",
            "سبوت" to "com.spotify.music",
            "spotify" to "com.spotify.music",
            "نتفلكس" to "com.netflix.mediaclient",
            "netflix" to "com.netflix.mediaclient",
            "ديسكورد" to "com.discord",
            "دسك" to "com.discord",
            "discord" to "com.discord",
            "جيتهب" to "com.github.android",
            "جيت هب" to "com.github.android",
            "github" to "com.github.android",
            "شات" to "com.openai.chatgpt",
            "chatgpt" to "com.openai.chatgpt",
            "ببجي" to "com.tencent.ig",
            "pubg" to "com.tencent.ig",
            "فري فاير" to "com.dts.freefireth",
            "فري" to "com.dts.freefireth",
            "freefire" to "com.dts.freefireth",
            "روبلوكس" to "com.roblox.client",
            "روبل" to "com.roblox.client",
            "roblox" to "com.roblox.client",
            "ماين كرافت" to "com.mojang.minecraftpe",
            "ماينكرافت" to "com.mojang.minecraftpe",
            "ماين" to "com.mojang.minecraftpe",
            "minecraft" to "com.mojang.minecraftpe"
        )
        known[q]?.let { pkg ->
            val intent = packageManager.getLaunchIntentForPackage(pkg)
            if (intent != null) {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                startActivity(intent)
                return rawName
            }
        }
        val a11y = NawaAccessibilityService.instance
        if (a11y != null) {
            return a11y.launchAppByQuery(q)
        }
        val mainIntent = Intent(Intent.ACTION_MAIN, null).apply {
            addCategory(Intent.CATEGORY_LAUNCHER)
        }
        val apps = try { packageManager.queryIntentActivities(mainIntent, 0) } catch (_: Throwable) { emptyList() }
        val qNoSpace = q.replace(" ", "")
        var bestPkg: String? = null
        var bestLabel: String? = null
        var bestScore = 0
        for (ri in apps) {
            val label = try { ri.loadLabel(packageManager).toString() } catch (_: Throwable) { continue }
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
            val intent = packageManager.getLaunchIntentForPackage(bestPkg) ?: return null
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            startActivity(intent)
            return bestLabel ?: bestPkg
        }
        return null
    }

    override fun onDestroy() {
        super.onDestroy()
        NawaLiveScreenCapture.stop()
        NawaVisualCursor.hideNow()
        try {
            tts?.stop()
            tts?.shutdown()
        } catch (_: Throwable) {}
        tts = null
        try {
            speechRecognizer?.destroy()
        } catch (_: Throwable) {}
        speechRecognizer = null
        try {
            rootView?.let { windowManager.removeView(it) }
        } catch (_: Throwable) {}
        rootView = null
        worker.shutdownNow()
    }
}
