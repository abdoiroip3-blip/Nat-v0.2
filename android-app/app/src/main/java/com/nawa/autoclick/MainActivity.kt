package com.nawa.autoclick

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.webkit.CookieManager
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.webkit.WebViewAssetLoader
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var onboardingOverlay: LinearLayout
    private lateinit var errorOverlay: LinearLayout
    private lateinit var errorDetailView: TextView
    private lateinit var serverUrlInput: EditText
    private lateinit var assetLoader: WebViewAssetLoader
    private val probeExecutor = Executors.newSingleThreadExecutor()
    private val updateHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private var skippedOnboarding = false
    private var isCheckingUpdate = false
    private var serverRetryCount = 0
    private val periodicUpdateCheck = object : Runnable {
        override fun run() {
            if (!isFinishing && !isDestroyed) {
                checkForLiveServerUpdate()
                updateHandler.postDelayed(this, 180_000L)
            }
        }
    }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        fileUploadCallback?.onReceiveValue(uris)
        fileUploadCallback = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        assetLoader = WebViewAssetLoader.Builder()
            .setDomain(ASSET_HOST)
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        val root = FrameLayout(this).apply { setBackgroundColor(Color.parseColor("#FFFFFF")) }
        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            if (!settings.userAgentString.orEmpty().contains("NawaAndroidAPK")) {
                settings.userAgentString = "${settings.userAgentString.orEmpty()} NawaAndroidAPK/1.0".trim()
            }
            val selfWebView = this
            CookieManager.getInstance().apply {
                setAcceptCookie(true)
                setAcceptThirdPartyCookies(selfWebView, true)
            }
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView?,
                    request: WebResourceRequest?
                ): WebResourceResponse? {
                    val uri = request?.url ?: return null
                    if (uri.host == ASSET_HOST) {
                        val path = uri.path ?: ""
                        if (path.startsWith("/api/")) {
                            return null
                        }
                        return assetLoader.shouldInterceptRequest(uri)
                    }
                    return null
                }

                override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                    super.onPageStarted(view, url, favicon)
                    if (::errorOverlay.isInitialized) {
                        errorOverlay.visibility = View.GONE
                    }
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    if (url != null && !url.contains(ASSET_HOST)) {
                        serverRetryCount = 0
                    }
                }

                override fun onReceivedHttpError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    errorResponse: WebResourceResponse?
                ) {
                    super.onReceivedHttpError(view, request, errorResponse)
                    if (request?.isForMainFrame == true && request.url.host != ASSET_HOST) {
                        val code = errorResponse?.statusCode ?: 0
                        if (code >= 400) {
                            handleTemporaryServerFailure()
                        }
                    }
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: WebResourceError?
                ) {
                    super.onReceivedError(view, request, error)
                    if (request?.isForMainFrame == true && request.url.host != ASSET_HOST) {
                        handleTemporaryServerFailure()
                    }
                }

                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val uri = request?.url ?: return false
                    val scheme = uri.scheme?.lowercase().orEmpty()
                    if (scheme == "nawa") {
                        return handleNawaDeepLink(uri)
                    }
                    val host = uri.host?.lowercase().orEmpty()
                    val serverHost = Uri.parse(BridgeConfig.getServerUrl(this@MainActivity)).host?.lowercase().orEmpty()
                    val stayInsideWebView =
                        scheme in listOf("http", "https") &&
                            (host == serverHost ||
                                host == ASSET_HOST ||
                                host.endsWith(".run.app") ||
                                host == "accounts.google.com" ||
                                host == "aistudio.google.com" ||
                                host.endsWith(".googleusercontent.com"))
                    return if (stayInsideWebView) {
                        false
                    } else {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, uri))
                        } catch (_: Throwable) {}
                        true
                    }
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    fileUploadCallback?.onReceiveValue(null)
                    fileUploadCallback = filePathCallback
                    return try {
                        val intent = fileChooserParams?.createIntent() ?: return false
                        fileChooserLauncher.launch(intent)
                        true
                    } catch (_: Throwable) {
                        fileUploadCallback = null
                        false
                    }
                }
                override fun onPermissionRequest(request: android.webkit.PermissionRequest?) {
                    runOnUiThread {
                        request?.let { it.grant(it.resources) }
                    }
                }
            }
        }
        webView.addJavascriptInterface(object {
            @android.webkit.JavascriptInterface
            fun isOverlayPermissionGranted(): Boolean {
                return Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this@MainActivity)
            }

            @android.webkit.JavascriptInterface
            fun openOverlayPermissionSettings() {
                runOnUiThread {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        val intent = Intent(
                            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                            Uri.parse("package:${packageName}")
                        )
                        startActivity(intent)
                    }
                }
            }

            @android.webkit.JavascriptInterface
            fun launchSkydiveOverlay(): Boolean {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this@MainActivity)) {
                    openOverlayPermissionSettings()
                    return false
                }
                runOnUiThread {
                    val svc = Intent(this@MainActivity, NawaOverlayService::class.java)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        try {
                            startForegroundService(svc)
                        } catch (_: Throwable) {
                            try {
                                startService(svc)
                            } catch (_: Throwable) {}
                        }
                    } else {
                        startService(svc)
                    }
                    moveTaskToBack(true)
                }
                return true
            }

            @android.webkit.JavascriptInterface
            fun stopSkydiveOverlay() {
                runOnUiThread {
                    stopService(Intent(this@MainActivity, NawaOverlayService::class.java))
                }
            }

            @android.webkit.JavascriptInterface
            fun minimizeApp() {
                runOnUiThread { moveTaskToBack(true) }
            }

            @android.webkit.JavascriptInterface
            fun getServerUrl(): String {
                return BridgeConfig.getServerUrl(this@MainActivity)
            }

            @android.webkit.JavascriptInterface
            fun setServerUrl(url: String) {
                val clean = url.trim().trimEnd('/')
                if (clean.startsWith("http://") || clean.startsWith("https://")) {
                    BridgeConfig.setServerUrl(this@MainActivity, clean)
                    runOnUiThread {
                        errorOverlay.visibility = View.GONE
                        webView.loadUrl(clean)
                    }
                }
            }

            @android.webkit.JavascriptInterface
            fun openBundledApp() {
                runOnUiThread {
                    errorOverlay.visibility = View.GONE
                    webView.loadUrl(BUNDLED_APP_URL)
                }
            }

            @android.webkit.JavascriptInterface
            fun showServerSettings() {
                reconnectToDefaultServer(forceReload = true)
            }

            @android.webkit.JavascriptInterface
            fun syncSkydiveContext(json: String) {
                try {
                    val obj = org.json.JSONObject(json)
                    obj.optJSONArray("memoryEntries")?.let {
                        BridgeConfig.setSkydiveMemoryJson(this@MainActivity, it.toString())
                    }
                    obj.optJSONArray("history")?.let {
                        BridgeConfig.setSkydiveHistoryJson(this@MainActivity, it.toString())
                    }
                } catch (_: Throwable) {}
            }

            @android.webkit.JavascriptInterface
            fun consumeSkydiveOutbox(): String {
                return BridgeConfig.consumeSkydiveOutboxJson(this@MainActivity)
            }

            @android.webkit.JavascriptInterface
            fun isNawaKeyboardEnabled(): Boolean {
                return try {
                    val imm = getSystemService(android.content.Context.INPUT_METHOD_SERVICE) as android.view.inputmethod.InputMethodManager
                    imm.enabledInputMethodList.any { it.packageName == packageName }
                } catch (_: Throwable) {
                    false
                }
            }

            @android.webkit.JavascriptInterface
            fun openKeyboardSettings() {
                runOnUiThread {
                    try {
                        startActivity(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS))
                    } catch (_: Throwable) {}
                }
            }

            @android.webkit.JavascriptInterface
            fun showKeyboardPicker() {
                runOnUiThread {
                    try {
                        val imm = getSystemService(android.content.Context.INPUT_METHOD_SERVICE) as android.view.inputmethod.InputMethodManager
                        imm.showInputMethodPicker()
                    } catch (_: Throwable) {}
                }
            }
        }, "NawaAndroid")
        root.addView(webView)

        errorOverlay = buildServerErrorOverlay()
        errorOverlay.visibility = View.GONE
        root.addView(errorOverlay)

        onboardingOverlay = buildOneTimePermissionOverlay()
        root.addView(onboardingOverlay)
        setContentView(root)

        launchNawaWithAutoFallback()
        refreshOverlayVisibility()
        handleNawaDeepLink(intent?.data)
        updateHandler.postDelayed(periodicUpdateCheck, 180_000L)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleNawaDeepLink(intent.data)
    }

    private fun startNativeOverlayService(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this@MainActivity)) {
            val permIntent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:${packageName}")
            )
            startActivity(permIntent)
            return false
        }
        runOnUiThread {
            val svc = Intent(this@MainActivity, NawaOverlayService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                try {
                    startForegroundService(svc)
                } catch (_: Throwable) {
                    try {
                        startService(svc)
                    } catch (_: Throwable) {}
                }
            } else {
                startService(svc)
            }
            moveTaskToBack(true)
        }
        return true
    }

    private fun handleNawaDeepLink(uri: Uri?): Boolean {
        if (uri == null || uri.scheme?.lowercase() != "nawa") return false
        val host = uri.host?.lowercase().orEmpty()
        val path = uri.path?.lowercase().orEmpty()
        return when {
            host == "skydive" && (path.isEmpty() || path == "/" || path.startsWith("/start")) -> {
                startNativeOverlayService()
                true
            }
            host == "skydive" && path.startsWith("/stop") -> {
                runOnUiThread { stopService(Intent(this@MainActivity, NawaOverlayService::class.java)) }
                true
            }
            host == "skydive" && path.startsWith("/permission") -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    runOnUiThread {
                        startActivity(
                            Intent(
                                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                                Uri.parse("package:${packageName}")
                            )
                        )
                    }
                }
                true
            }
            host == "server-settings" -> {
                reconnectToDefaultServer(forceReload = true)
                true
            }
            else -> false
        }
    }

    private fun reconnectToDefaultServer(forceReload: Boolean = false) {
        val autoUrl = BridgeConfig.resetServerUrlToDefault(this)
        serverRetryCount = 0
        runOnUiThread {
            if (!isFinishing && !isDestroyed && ::webView.isInitialized) {
                errorOverlay.visibility = View.GONE
                if (forceReload) {
                    try { webView.clearCache(true) } catch (_: Throwable) {}
                    webView.loadUrl(autoUrl)
                }
            }
        }
        checkForLiveServerUpdate()
    }

    private fun handleTemporaryServerFailure() {
        val serverUrl = BridgeConfig.getServerUrl(this)
        runOnUiThread {
            if (isFinishing || isDestroyed || !::webView.isInitialized) return@runOnUiThread
            errorOverlay.visibility = View.GONE
            if (serverRetryCount < 1) {
                serverRetryCount += 1
                updateHandler.postDelayed({
                    if (!isFinishing && !isDestroyed && ::webView.isInitialized) {
                        webView.loadUrl(serverUrl)
                    }
                }, 2200L)
            } else {
                webView.loadUrl(BUNDLED_APP_URL)
            }
        }
    }

    private fun forceRefreshWebViewForUpdate(serverUrl: String) {
        runOnUiThread {
            if (isFinishing || isDestroyed || !::webView.isInitialized) return@runOnUiThread
            errorOverlay.visibility = View.GONE
            try { webView.clearCache(true) } catch (_: Throwable) {}
            try {
                // Refresh Service Worker & HTTP caches without touching localStorage / IndexedDB memory
                val js = "(function(){try{if(window.caches&&caches.keys){caches.keys().then(function(ks){ks.forEach(function(k){if(k.indexOf('nawa-cdn-runtime')===-1){caches.delete(k).catch(function(){});}});}).catch(function(){});}if(navigator.serviceWorker&&navigator.serviceWorker.getRegistrations){navigator.serviceWorker.getRegistrations().then(function(rs){rs.forEach(function(r){r.update().catch(function(){});});}).catch(function(){});}}catch(e){}})();"
                webView.evaluateJavascript(js, null)
            } catch (_: Throwable) {}
            webView.loadUrl(serverUrl)
        }
    }

    private fun launchNawaWithAutoFallback() {
        val serverUrl = BridgeConfig.getServerUrl(this)
        serverRetryCount = 0
        // Load the permanent live Nawa server directly — zero "connect to server" prompt!
        runOnUiThread {
            if (!isFinishing && !isDestroyed && ::webView.isInitialized) {
                errorOverlay.visibility = View.GONE
                webView.loadUrl(serverUrl)
            }
        }
        checkForLiveServerUpdate()
    }

    private fun checkForLiveServerUpdate() {
        if (isCheckingUpdate) return
        val serverUrl = BridgeConfig.getServerUrl(this)
        isCheckingUpdate = true
        probeExecutor.execute {
            try {
                val info = fetchServerInfo(serverUrl)
                val pageSig = fetchPageVersionSignature(serverUrl)
                val isLive = info != null || pageSig != null
                if (!isLive) return@execute

                val buildId = info?.optString("serverBuildId", "")?.trim().orEmpty()
                val remoteSig = listOf(buildId, pageSig.orEmpty())
                    .filter { it.isNotEmpty() }
                    .joinToString("|")
                val prevSig = BridgeConfig.getLastBuildId(this).trim()
                val onBundledFallback = try {
                    val curUrlRef = java.util.concurrent.atomic.AtomicReference("")
                    val latch = java.util.concurrent.CountDownLatch(1)
                    runOnUiThread {
                        if (::webView.isInitialized) {
                            curUrlRef.set(webView.url.orEmpty())
                        }
                        latch.countDown()
                    }
                    latch.await(1, java.util.concurrent.TimeUnit.SECONDS)
                    curUrlRef.get().contains(ASSET_HOST)
                } catch (_: Throwable) {
                    false
                }

                if (remoteSig.isNotEmpty() && prevSig.isNotEmpty() && remoteSig != prevSig) {
                    BridgeConfig.setLastBuildId(this, remoteSig)
                    serverRetryCount = 0
                    forceRefreshWebViewForUpdate(serverUrl)
                } else {
                    if (remoteSig.isNotEmpty() && prevSig.isEmpty()) {
                        BridgeConfig.setLastBuildId(this, remoteSig)
                    }
                    if (onBundledFallback) {
                        serverRetryCount = 0
                        runOnUiThread {
                            if (!isFinishing && !isDestroyed && ::webView.isInitialized) {
                                errorOverlay.visibility = View.GONE
                                webView.loadUrl(serverUrl)
                            }
                        }
                    }
                }
            } finally {
                isCheckingUpdate = false
            }
        }
    }

    private fun fetchPageVersionSignature(baseUrl: String): String? {
        return try {
            val conn = (URL("${baseUrl.trimEnd('/')}/").openConnection() as HttpURLConnection).apply {
                requestMethod = "HEAD"
                connectTimeout = 5000
                readTimeout = 5000
                useCaches = false
                setRequestProperty("Cache-Control", "no-cache")
                instanceFollowRedirects = false
            }
            try {
                if (conn.responseCode in 200..399) {
                    val etag = conn.getHeaderField("ETag")?.trim().orEmpty()
                    val lastMod = conn.getHeaderField("Last-Modified")?.trim().orEmpty()
                    val sig = "$etag|$lastMod".trim('|')
                    if (sig.isNotEmpty()) sig else null
                } else {
                    null
                }
            } finally {
                conn.disconnect()
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun fetchServerInfo(baseUrl: String): org.json.JSONObject? {
        return try {
            val conn = (URL("${baseUrl.trimEnd('/')}/api/android-app/info").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 5000
                readTimeout = 5000
                useCaches = false
                setRequestProperty("Cache-Control", "no-cache")
                instanceFollowRedirects = false
            }
            try {
                if (conn.responseCode in 200..299) {
                    val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                    org.json.JSONObject(body)
                } else {
                    null
                }
            } finally {
                conn.disconnect()
            }
        } catch (_: Throwable) {
            null
        }
    }

    override fun onDestroy() {
        updateHandler.removeCallbacks(periodicUpdateCheck)
        probeExecutor.shutdownNow()
        super.onDestroy()
    }

    override fun onResume() {
        super.onResume()
        refreshOverlayVisibility()
        checkForLiveServerUpdate()
        if (::webView.isInitialized) {
            webView.postDelayed({
                try {
                    webView.evaluateJavascript("window.dispatchEvent(new Event('nawa-skydive-sync'));", null)
                } catch (_: Throwable) {}
            }, 250L)
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (webView.canGoBack()) {
            webView.goBack()
        } else {
            super.onBackPressed()
        }
    }

    private fun refreshOverlayVisibility() {
        val enabled = isNawaAccessibilityEnabled()
        onboardingOverlay.visibility = if (enabled || skippedOnboarding) View.GONE else View.VISIBLE
    }

    private fun isNawaAccessibilityEnabled(): Boolean {
        val expected = "${packageName}/${NawaAccessibilityService::class.java.canonicalName}"
        val setting = Settings.Secure.getString(
            contentResolver,
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
        ) ?: return false
        val splitter = TextUtils.SimpleStringSplitter(':')
        splitter.setString(setting)
        while (splitter.hasNext()) {
            if (splitter.next().equals(expected, ignoreCase = true)) return true
        }
        return false
    }

    private fun buildServerErrorOverlay(): LinearLayout {
        val pad = (22 * resources.displayMetrics.density).toInt()
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#0F172A"))
            setPadding(pad, pad, pad, pad)
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )

            addView(TextView(this@MainActivity).apply {
                text = "تغيير رابط خادم نواة"
                setTextColor(Color.WHITE)
                textSize = 20f
                gravity = Gravity.CENTER
                setPadding(0, 0, 0, pad / 2)
            })

            errorDetailView = TextView(this@MainActivity).apply {
                text = ""
                setTextColor(Color.parseColor("#CBD5E1"))
                textSize = 13f
                gravity = Gravity.CENTER
                setPadding(0, 0, 0, pad)
            }
            addView(errorDetailView)

            serverUrlInput = EditText(this@MainActivity).apply {
                hint = "الصق رابط نواة المنشور هنا (https://...)"
                setHintTextColor(Color.parseColor("#94A3B8"))
                setTextColor(Color.WHITE)
                setBackgroundColor(Color.parseColor("#1E293B"))
                textSize = 13f
                setSingleLine(true)
                setPadding(pad / 2, pad / 2, pad / 2, pad / 2)
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = pad / 2 }
            }
            addView(serverUrlInput)

            addView(Button(this@MainActivity).apply {
                text = "حفظ الرابط وفتح نواة"
                setOnClickListener {
                    val candidate = serverUrlInput.text?.toString()?.trim()?.trimEnd('/').orEmpty()
                    if (candidate.startsWith("http://") || candidate.startsWith("https://")) {
                        BridgeConfig.setServerUrl(this@MainActivity, candidate)
                        errorOverlay.visibility = View.GONE
                        webView.loadUrl(candidate)
                    } else {
                        errorDetailView.text = "الرجاء إدخال رابط صحيح يبدأ بـ https://"
                    }
                }
            })

            addView(Button(this@MainActivity).apply {
                text = "استخدام الخادم التلقائي الدائم"
                setOnClickListener {
                    val autoUrl = BridgeConfig.resetServerUrlToDefault(this@MainActivity)
                    serverUrlInput.setText(autoUrl)
                    errorOverlay.visibility = View.GONE
                    try { webView.clearCache(true) } catch (_: Throwable) {}
                    webView.loadUrl(autoUrl)
                }
            })

            addView(Button(this@MainActivity).apply {
                text = "فتح النسخة المدمجة مباشرة"
                setBackgroundColor(Color.TRANSPARENT)
                setTextColor(Color.parseColor("#94A3B8"))
                setOnClickListener {
                    errorOverlay.visibility = View.GONE
                    webView.loadUrl(BUNDLED_APP_URL)
                }
            })
        }
    }

    private fun buildOneTimePermissionOverlay(): LinearLayout {
        val pad = (24 * resources.displayMetrics.density).toInt()
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#F0090C10"))
            setPadding(pad, pad, pad, pad)
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )

            addView(TextView(this@MainActivity).apply {
                text = getString(R.string.enable_accessibility_title)
                setTextColor(Color.WHITE)
                textSize = 20f
                gravity = Gravity.CENTER
                setPadding(0, 0, 0, pad / 2)
            })
            addView(TextView(this@MainActivity).apply {
                text = getString(R.string.enable_accessibility_body)
                setTextColor(Color.parseColor("#CBD5E1"))
                textSize = 14f
                gravity = Gravity.CENTER
                setPadding(0, 0, 0, pad)
            })
            addView(Button(this@MainActivity).apply {
                text = getString(R.string.open_accessibility_settings)
                setOnClickListener {
                    startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                }
            })
            addView(Button(this@MainActivity).apply {
                text = "تفعيل الظهور فوق التطبيقات (سكاي دايف)"
                setOnClickListener {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        startActivity(
                            Intent(
                                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                                Uri.parse("package:${packageName}")
                            )
                        )
                    }
                }
            })
            addView(Button(this@MainActivity).apply {
                text = getString(R.string.continue_to_nawa)
                setBackgroundColor(Color.TRANSPARENT)
                setTextColor(Color.parseColor("#94A3B8"))
                setOnClickListener {
                    skippedOnboarding = true
                    refreshOverlayVisibility()
                }
            })
        }
    }

    companion object {
        private const val ASSET_HOST = "appassets.androidplatform.net"
        private const val BUNDLED_APP_URL = "https://appassets.androidplatform.net/index.html"
    }
}
