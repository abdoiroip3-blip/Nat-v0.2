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
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private var skippedOnboarding = false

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

                override fun onReceivedHttpError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    errorResponse: WebResourceResponse?
                ) {
                    super.onReceivedHttpError(view, request, errorResponse)
                    if (request?.isForMainFrame == true && request.url.host != ASSET_HOST) {
                        val code = errorResponse?.statusCode ?: 0
                        if (code >= 400) {
                            runOnUiThread {
                                webView.loadUrl(BUNDLED_APP_URL)
                            }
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
                        runOnUiThread {
                            webView.loadUrl(BUNDLED_APP_URL)
                        }
                    }
                }

                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val uri = request?.url ?: return false
                    val scheme = uri.scheme?.lowercase().orEmpty()
                    val serverHost = Uri.parse(BridgeConfig.getServerUrl(this@MainActivity)).host
                    return if (
                        scheme in listOf("http", "https") &&
                        (uri.host == serverHost || uri.host == ASSET_HOST)
                    ) {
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
    }

    private fun launchNawaWithAutoFallback() {
        val serverUrl = BridgeConfig.getServerUrl(this)
        probeExecutor.execute {
            val isLive = probeServerUrl(serverUrl)
            runOnUiThread {
                if (!isFinishing && !isDestroyed) {
                    webView.loadUrl(if (isLive) serverUrl else BUNDLED_APP_URL)
                }
            }
        }
    }

    private fun probeServerUrl(baseUrl: String): Boolean {
        return try {
            val conn = (URL("${baseUrl.trimEnd('/')}/api/android-app/info").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 2500
                readTimeout = 2500
                instanceFollowRedirects = false
            }
            try {
                conn.responseCode in 200..299
            } finally {
                conn.disconnect()
            }
        } catch (_: Throwable) {
            false
        }
    }

    override fun onDestroy() {
        probeExecutor.shutdownNow()
        super.onDestroy()
    }

    override fun onResume() {
        super.onResume()
        refreshOverlayVisibility()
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
