import zlib from 'node:zlib';
import type { Express, Request, Response } from 'express';

export interface ProjectFileEntry {
  path: string;
  content: string;
}

function sanitizeBaseUrl(raw: string): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'http://localhost:3000';
    }
    return parsed.origin;
  } catch {
    return 'http://localhost:3000';
  }
}

function escapeKotlinString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/[\r\n]/g, '');
}

function computeCrc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Pure zero-dependency ZIP archive builder (UTF-8 filenames, DEFLATE compression).
 */
export function buildZipBuffer(files: ProjectFileEntry[]): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.path.replace(/^\/+/, ''), 'utf8');
    const dataBuf = Buffer.from(file.content, 'utf8');
    const compressedBuf = zlib.deflateRawSync(dataBuf);
    const crc = computeCrc32(dataBuf);

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // general purpose bit flag (UTF-8)
    localHeader.writeUInt16LE(8, 8); // compression method (DEFLATE)
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0x5421, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressedBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra length

    localChunks.push(localHeader, nameBuf, compressedBuf);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8
    centralHeader.writeUInt16LE(8, 10); // DEFLATE
    centralHeader.writeUInt16LE(0, 12); // mod time
    centralHeader.writeUInt16LE(0x5421, 14); // mod date
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressedBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra length
    centralHeader.writeUInt16LE(0, 32); // file comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42);

    centralChunks.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressedBuf.length;
  }

  const centralSize = centralChunks.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // central dir disk
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localChunks, ...centralChunks, eocd]);
}

/**
 * Generates a complete native Android (Kotlin + AccessibilityService + WebView) project
 * pre-wired directly to Nawa's `/api/android-bridge/*` endpoints — zero Termux/ADB/Shizuku needed.
 */
export const DEFAULT_PUBLISHED_NAWA_URL =
  'https://living-ai-chat-assistant-908614330037.europe-west2.run.app';
const SERVER_BUILD_ID = new Date().toISOString();

function resolvePreferredServerUrl(rawBaseUrl: string): string {
  const sanitized = sanitizeBaseUrl(rawBaseUrl);
  const lower = sanitized.toLowerCase();
  if (
    !sanitized ||
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('ais-dev-') ||
    lower.includes('ais-pre-')
  ) {
    return DEFAULT_PUBLISHED_NAWA_URL;
  }
  return sanitized;
}

export function buildAndroidApkProjectFiles(rawBaseUrl: string): ProjectFileEntry[] {
  const baseUrl = resolvePreferredServerUrl(rawBaseUrl);
  const ktUrl = escapeKotlinString(baseUrl);

  const settingsGradle = `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "NawaAndroid"
include(":app")
`;

  const rootBuildGradle = `plugins {
    id("com.android.application") version "8.5.2" apply false
    id("org.jetbrains.kotlin.android") version "1.9.24" apply false
}
`;

  const gradleProps = `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.nonTransitiveRClass=true
kotlin.code.style=official
`;

  const appBuildGradle = `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.nawa.autoclick"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.nawa.autoclick"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.webkit:webkit:1.11.0")
}
`;

  const proguardRules = `# Keep bridge serialization classes if minification is later enabled
-keep class com.nawa.autoclick.** { *; }
`;

  const manifestXml = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:tools="http://schemas.android.com/tools">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_SPECIAL_USE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION" />
    <uses-permission android:name="android.permission.RECORD_AUDIO" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission
        android:name="android.permission.QUERY_ALL_PACKAGES"
        tools:ignore="QueryAllPackagesPermission" />

    <application
        android:allowBackup="false"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:theme="@style/Theme.Nawa"
        android:usesCleartextTraffic="true">

        <activity
            android:name=".MainActivity"
            android:configChanges="orientation|screenSize|keyboardHidden"
            android:exported="true"
            android:launchMode="singleTask">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="nawa" />
            </intent-filter>
        </activity>

        <activity
            android:name=".ScreenCapturePermissionActivity"
            android:excludeFromRecents="true"
            android:exported="false"
            android:theme="@android:style/Theme.Translucent.NoTitleBar" />

        <service
            android:name=".NawaAccessibilityService"
            android:exported="true"
            android:label="@string/accessibility_service_label"
            android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE">
            <intent-filter>
                <action android:name="android.accessibilityservice.AccessibilityService" />
            </intent-filter>
            <meta-data
                android:name="android.accessibilityservice"
                android:resource="@xml/nawa_accessibility_config" />
        </service>

        <service
            android:name=".NawaOverlayService"
            android:exported="false"
            android:foregroundServiceType="specialUse|mediaProjection">
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="Floating voice and text assistant overlay requested by the user." />
        </service>

        <service
            android:name=".NawaInputMethodService"
            android:exported="true"
            android:label="@string/ime_service_label"
            android:permission="android.permission.BIND_INPUT_METHOD">
            <intent-filter>
                <action android:name="android.view.InputMethod" />
            </intent-filter>
            <meta-data
                android:name="android.view.im"
                android:resource="@xml/nawa_ime_method" />
        </service>
    </application>
</manifest>
`;

  const accessibilityConfigXml = `<?xml version="1.0" encoding="utf-8"?>
<accessibility-service xmlns:android="http://schemas.android.com/apk/res/android"
    android:accessibilityEventTypes="typeWindowStateChanged|typeWindowContentChanged"
    android:accessibilityFeedbackType="feedbackGeneric"
    android:accessibilityFlags="flagDefault|flagReportViewIds|flagRetrieveInteractiveWindows|flagIncludeNotImportantViews"
    android:canPerformGestures="true"
    android:canRetrieveWindowContent="true"
    android:canTakeScreenshot="true"
    android:description="@string/accessibility_service_description"
    android:notificationTimeout="120" />
`;

  const stringsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">نواة</string>
    <string name="accessibility_service_label">نواة — تحكم ذاتي</string>
    <string name="accessibility_service_description">يسمح لنواة بقراءة عناصر الشاشة وتنفيذ الضغط والتمرير والكتابة والتنقل في التطبيقات الخارجية تلقائياً عند طلبك فقط، دون الحاجة إلى Termux أو ADB أو Shizuku.</string>
    <string name="enable_accessibility_title">تفعيل صلاحية نواة لمرة واحدة</string>
    <string name="enable_accessibility_body">لتتمكن نواة من تحديث أو تثبيت أو إلغاء تثبيت التطبيقات والتحكم بالتطبيقات والألعاب الخارجية بنفسها، فعّل خيار «نواة — تحكم ذاتي» مرة واحدة فقط في إعدادات تسهيل الاستخدام.</string>
    <string name="open_accessibility_settings">فتح الإعدادات لتفعيلها</string>
    <string name="continue_to_nawa">المتابعة إلى نواة الآن</string>
    <string name="ime_service_label">لوحة مفاتيح نواة</string>
</resources>
`;

  const themesXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.Nawa" parent="Theme.Material3.DayNight.NoActionBar">
        <item name="android:statusBarColor">#090C10</item>
        <item name="android:navigationBarColor">#090C10</item>
    </style>
</resources>
`;

  const bridgeConfigKt = `package com.nawa.autoclick

import android.content.Context

object BridgeConfig {
    const val DEFAULT_NAWA_URL: String = "${ktUrl}"
    private const val PREFS_NAME = "nawa_bridge_prefs"
    private const val KEY_SERVER_URL = "server_url"
    private const val KEY_LAST_BUILD_ID = "last_server_build_id"
    private const val KEY_SKYDIVE_MEMORY = "skydive_memory_json"
    private const val KEY_SKYDIVE_HISTORY = "skydive_history_json"
    private const val KEY_SKYDIVE_OUTBOX = "skydive_outbox_json"
    private const val KEY_VISION_ALWAYS_ON = "nawa_vision_always_on"

    private fun isStalePreviewOrLocalUrl(url: String): Boolean {
        val lower = url.lowercase()
        return lower.contains("localhost") ||
            lower.contains("127.0.0.1") ||
            lower.contains("ais-dev-") ||
            lower.contains("ais-pre-")
    }

    fun getVisionAlwaysOn(context: Context): Boolean {
        return true
    }

    fun setVisionAlwaysOn(context: Context, enabled: Boolean) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_VISION_ALWAYS_ON, true)
            .apply()
    }

    fun getServerUrl(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val saved = prefs.getString(KEY_SERVER_URL, null)?.trim()?.trimEnd('/')
        if (saved.isNullOrEmpty() ||
            !(saved.startsWith("http://") || saved.startsWith("https://")) ||
            isStalePreviewOrLocalUrl(saved)
        ) {
            val defaultClean = DEFAULT_NAWA_URL.trimEnd('/')
            if (saved != defaultClean) {
                prefs.edit().putString(KEY_SERVER_URL, defaultClean).apply()
            }
            return defaultClean
        }
        return saved
    }

    fun setServerUrl(context: Context, url: String) {
        val clean = url.trim().trimEnd('/')
        if (clean.startsWith("http://") || clean.startsWith("https://")) {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_SERVER_URL, clean)
                .apply()
        }
    }

    fun resetServerUrlToDefault(context: Context): String {
        val clean = DEFAULT_NAWA_URL.trimEnd('/')
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_SERVER_URL, clean)
            .apply()
        return clean
    }

    fun getLastBuildId(context: Context): String {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_LAST_BUILD_ID, "") ?: ""
    }

    fun setLastBuildId(context: Context, buildId: String) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_LAST_BUILD_ID, buildId.trim().take(120))
            .apply()
    }

    fun getSkydiveMemoryJson(context: Context): String {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_SKYDIVE_MEMORY, "[]") ?: "[]"
    }

    fun setSkydiveMemoryJson(context: Context, json: String) {
        if (json.isBlank()) return
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_SKYDIVE_MEMORY, json.take(120_000))
            .apply()
    }

    fun getSkydiveHistoryJson(context: Context): String {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_SKYDIVE_HISTORY, "[]") ?: "[]"
    }

    fun setSkydiveHistoryJson(context: Context, json: String) {
        if (json.isBlank()) return
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_SKYDIVE_HISTORY, json.take(40_000))
            .apply()
    }

    @Synchronized
    fun appendSkydiveOutboxMessage(
        context: Context,
        id: String,
        role: String,
        text: String,
        timestamp: Long = System.currentTimeMillis()
    ) {
        if (text.isBlank()) return
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val arr = try {
            org.json.JSONArray(prefs.getString(KEY_SKYDIVE_OUTBOX, "[]") ?: "[]")
        } catch (_: Throwable) {
            org.json.JSONArray()
        }
        val item = org.json.JSONObject()
            .put("id", id)
            .put("role", if (role == "user") "user" else "model")
            .put("text", text.take(4000))
            .put("timestamp", timestamp)
        arr.put(item)
        val trimmed = org.json.JSONArray()
        val start = (arr.length() - 60).coerceAtLeast(0)
        for (i in start until arr.length()) {
            trimmed.put(arr.get(i))
        }
        prefs.edit().putString(KEY_SKYDIVE_OUTBOX, trimmed.toString()).apply()
    }

    @Synchronized
    fun consumeSkydiveOutboxJson(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_SKYDIVE_OUTBOX, "[]") ?: "[]"
        if (raw != "[]" && raw.isNotBlank()) {
            prefs.edit().putString(KEY_SKYDIVE_OUTBOX, "[]").apply()
        }
        return raw
    }
}
`;

  const accessibilityServiceKt = `package com.nawa.autoclick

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
                        resultMsg = if (clicked) "tapped_text: \${hit.fourth}" else "tap_text failed: $target"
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
                    resultMsg = "waited \${ms}ms"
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
        val displayLabel = if (label.isNotBlank() && label != "ضغط مطوّل") "ضغط مطوّل: \${label.take(20)}" else "ضغط مطوّل..."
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
            .replace(Regex("^(?:تطبيق|برنامج|لعبه|اللعبه|التطبيق|البرنامج)\\\\s+"), "")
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
            .replace(Regex("^(?:تطبيق|برنامج|لعبه|اللعبه|التطبيق|البرنامج|متصفح)\\\\s+"), "")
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
            NawaVisualCursor.showStatus(this, "أفحص مجلد «\${folder.label.take(18)}»...", 900L)
            if (!tryClickNodeOrTap(folder.node, folder.cx, folder.cy, "مجلد \${folder.label.take(16)}")) continue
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
            .replace(Regex("^(?:تطبيق|برنامج|لعبه|اللعبه|التطبيق|البرنامج)\\\\s+"), "")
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
                val coordsKey = "\${trigger.cx.toInt() / 24}_\${trigger.cy.toInt() / 24}"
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
                val shortLabel = if (submit) "أبحث عن: \${text.take(20)}" else "أكتب: \${text.take(20)}"
                NawaVisualCursor.showTap(this, boxX, boxY, shortLabel, 540L)
            }
            target.performAction(AccessibilityNodeInfo.ACTION_CLICK)
            target.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
            sleepQuietly(320)
        } else {
            NawaVisualCursor.showStatus(this, if (submit) "أبحث عن: \${text.take(20)}" else "أكتب: \${text.take(20)}", 1200L)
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
                NawaVisualCursor.showTyping(this, boxX, boxY, "⌨️ \${text.take(22)}")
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
                    val meta = normArabic("\${node.text?.toString().orEmpty()} \${node.contentDescription?.toString().orEmpty()} $hint \${node.viewIdResourceName.orEmpty()}")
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
        val displayLabel = if (label.isNotBlank()) "أضغط على: \${label.take(22)}" else "ضغط"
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
            .replace(Regex("^(?:علي|على|زر|الزر|مفتاح|تبويب|علامه|كلمه|نص|ايقونه|ايقونة|مربع|خانه|خانة|خيار)\\\\s+"), "")
            .replace(Regex("^ال(?=\\\\S{2,})"), "")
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
            .replace(Regex("[\\u200B-\\u200F\\u202A-\\u202E\\u2066-\\u2069\\uFEFF\\u00A0]"), " ")
            .replace(Regex("[\\"'«»“”‘’]"), "")
            .replace(Regex("[أإآ]"), "ا")
            .replace("ة", "ه")
            .replace("ى", "ي")
            .replace(Regex("[\\u064B-\\u0652]"), "")
            .replace(Regex("\\\\s+"), " ")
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
                    val dedupKey = "\${text.take(24)}|\${desc.take(24)}|\${cx / 12}|\${cy / 12}"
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
                            .put("bounds", "[\${rect.left},\${rect.top}][\${rect.right},\${rect.bottom}]")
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
`;

  const mainActivityKt = `package com.nawa.autoclick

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
                settings.userAgentString = "\${settings.userAgentString.orEmpty()} NawaAndroidAPK/1.0".trim()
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
                            Uri.parse("package:\${packageName}")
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
                Uri.parse("package:\${packageName}")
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
                                Uri.parse("package:\${packageName}")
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
            val conn = (URL("\${baseUrl.trimEnd('/')}/").openConnection() as HttpURLConnection).apply {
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
                    val sig = "\$etag|\$lastMod".trim('|')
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
            val conn = (URL("\${baseUrl.trimEnd('/')}/api/android-app/info").openConnection() as HttpURLConnection).apply {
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
        val expected = "\${packageName}/\${NawaAccessibilityService::class.java.canonicalName}"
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
                                Uri.parse("package:\${packageName}")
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
`;

  const githubWorkflowYml = `name: Build Nawa Android APK

on:
  push:
    branches: [ main, master ]
  workflow_dispatch:

jobs:
  build-apk:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Set up JDK 17
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '17'

      - name: Set up Gradle 8.7
        uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: '8.7'

      - name: Build Debug APK
        run: gradle assembleDebug --no-daemon

      - name: Upload APK artifact
        uses: actions/upload-artifact@v4
        with:
          name: Nawa-Android-AutoClick-APK
          path: app/build/outputs/apk/debug/app-debug.apk
`;

  const readmeMd = `# تطبيق نواة الأصلي لأندرويد (Accessibility Auto-Click APK)

هذا مشروع أندرويد جاهز وكامل (Kotlin + WebView + \`AccessibilityService\`) مرتبط مباشرة بخادم نواة على:
\`${baseUrl}\`

**لا يحتاج Termux ولا ADB ولا Shizuku نهائياً.**

## ماذا يفعل التطبيق؟
- يفتح **نواة** بملء الشاشة مباشرة داخل تطبيق أندرويد أصلي.
- يزوّد **نواة وحدها** بخدمة \`AccessibilityService\` حقيقية لتقرأ الشاشة، وتلتقط لقطات شاشة (أندرويد 11+)، وتضغط على الأزرار بنصّها العربي أو الإنجليزي (\`tap_text\`)، وتضغط بالإحداثيات (\`tap\`/\`double_tap\`/\`long_press\`)، وتسحب/تمرر (\`swipe\`/\`scroll_down\`/\`scroll_up\`)، وتكتب العربية مباشرة (\`ACTION_SET_TEXT\`)، وتفتح التطبيقات وروابط المتجر (\`market://\`) وإلغاء التثبيت ومعلومات التطبيق.

## أسهل طريقة لبناء ملف APK بدون كمبيوتر (عبر GitHub Actions)
1. فك ضغط الملف وارفع محتوياته إلى مستودع خاص على GitHub.
2. افتح تبويب **Actions** ثم شغّل **Build Nawa Android APK**.
3. بعد انتهاء البناء بدقيقتين حمّل ملف \`app-debug.apk\` من **Artifacts** وثبّته على هاتفك.

## طريقة Android Studio (إن كان لديك كمبيوتر)
1. افتح المجلد في **Android Studio**.
2. اختر **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
3. ثبّت الـ APK على هاتفك.

## التشغيل (موافقة واحدة فقط يفرضها نظام أندرويد)
1. افتح تطبيق **نواة**.
2. اضغط **فتح الإعدادات لتفعيلها** وفعّل خيار **نواة — تحكم ذاتي** مرة واحدة فقط.
3. ارجع للتطبيق واطلب من نواة تحديث/تثبيت/إلغاء تثبيت أي تطبيق من بلاي ستور أو التحكم بأي تطبيق أو موقع أو لعبة!
`;

  const overlayServiceKt = `package com.nawa.autoclick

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
            .replace(Regex("[*_\`#~]+"), "")
            .replace(Regex("\\\\s+"), " ")
            .trim()
            .take(280)
        if (clean.isEmpty()) return
        try {
            tts?.speak(clean, TextToSpeech.QUEUE_FLUSH, null, "nawa_sky_\${System.currentTimeMillis()}")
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
            append(" الجهاز: \${Build.MODEL ?: "Android"}.")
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
                        .replace("[[SPLIT_MSG]]", "\\n")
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
        val compact = text.replace("\\n", " ").trim().take(28)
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
        // Instant zero-risk system navigation only (NEVER hijack tap/search/settings commands with fuzzy local matching!)
        val p = normArabic(cmd)
        val a11y = NawaAccessibilityService.instance
        val instantNavReply = when {
            p == "رجوع" || p == "ارجع" || p == "ارجعي" || p == "للخلف" || p == "back" ->
                if (a11y != null && a11y.performGlobalActionByKey(4)) "تم الرجوع للخلف." else null
            p == "الشاشه الرئيسيه" || p == "الرئيسيه" || p == "الهوم" || p == "home" -> {
                collapseDrawer()
                if (a11y != null && a11y.performGlobalActionByKey(3)) "تم الانتقال للشاشة الرئيسية."
                else { openHomeFallback(); "تم الانتقال للشاشة الرئيسية." }
            }
            p == "اقفل الشاشه" || p == "اقفلي الشاشه" || p == "lock screen" ->
                if (a11y != null && a11y.lockScreenNow()) "تم قفل الشاشة." else null
            p == "التطبيقات المفتوحه" || p == "المهام" || p == "recents" ->
                if (a11y != null && a11y.performGlobalActionByKey(187)) "تم فتح التطبيقات الحديثة." else null
            else -> null
        }
        if (instantNavReply != null) {
            appendHistoryTurn(cmd, instantNavReply)
            mainHandler.post {
                userBubbleView?.text = cmd
                userBubbleView?.visibility = View.VISIBLE
                replyView?.text = instantNavReply
                scrollReplyToBottom()
            }
            return
        }
        sendPromptToNawa(cmd)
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
            .replace(Regex("[\\u200B-\\u200F\\u202A-\\u202E\\u2066-\\u2069\\uFEFF\\u00A0]"), " ")
            .replace(Regex("[\\"'«»“”‘’]"), "")
            .replace(Regex("[أإآ]"), "ا")
            .replace("ة", "ه")
            .replace("ى", "ي")
            .replace(Regex("[\\u064B-\\u0652]"), "")
            .replace(Regex("\\\\s+"), " ")
            .trim()
    }

    private fun stripArabicTargetFiller(raw: String): String {
        return raw
            .replace(Regex("^(?:لي|لنا|لك|علي|الى|إلى|لـ|ل|في|على|هذا|هذه|ذا|هذي)\\\\s+"), "")
            .replace(Regex("^(?:تطبيق|برنامج|لعبه|اللعبه|التطبيق|البرنامج)\\\\s+"), "")
            .replace(Regex("^ال(?=\\\\S{2,})"), "")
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
            updateLiveStatus("↻ تم التوجيه: \${clean.take(18)}")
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
            Regex("\\\\b[a-z0-9-]+\\\\.(com|net|org|io|app|dev|me|ai|co)\\\\b", RegexOption.IGNORE_CASE).containsMatchIn(rawPrompt)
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
        val hasConnector = Regex("(?:\\\\s(?:ثم|بعدين|بعدها|وبعدين|وبعدها|بعد ذلك)\\\\s|\\\\sو(?:اضغط|اضغطي|اكتب|اكتبي|ابحث|ابحثي|دوس|دوسي|شغل|شغلي|افتح|افتحي|مرر|مرري|اسحب|اسحبي|انزل|انزلي|اطلع|اطلعي|اختار|اختاري|ادخل|ادخلي|ارسل|ارسلي|فعل|فعلي|بدل|بدلي)|\\\\b(?:then|and then|and tap|and click|and type|and search|and press|and open|and scroll|after that)\\\\b)", RegexOption.IGNORE_CASE).containsMatchIn(p)
        if (hasConnector) return ""
        val isMultiOnly = Regex("(?:^|\\\\s)(?:حدث|تحديث|ثبت|تثبيت|الغاء\\\\s*تثبيت|حمل|العب|ارسل|اطلب|اشتر|install|update|uninstall|send\\\\s+message)(?:\\\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(p)
        if (isMultiOnly) return ""
        val hasSearchVerb = Regex("(?:^|\\\\s)(?:ابحث|ابحثي|دور|دوري|دورلي|فتش|فتشي|search)(?:\\\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(p)
        val justTapSearchIcon = Regex("(?:اضغط|اضغطي|افتح|افتحي|دوس|دوسي|انقر|انقري|اكبس|اكبسي)\\\\s+(?:على\\\\s+|علي\\\\s+)?(?:زر\\\\s+|ايقونه\\\\s+|علامه\\\\s+)?(?:ال)?بحث").containsMatchIn(p)
        if (hasSearchVerb && !justTapSearchIcon) return ""
        if (Regex("(?:^|\\\\s)نزل\\\\s+(?:تطبيق|لعبه|البرنامج|برنامج|ملف)").containsMatchIn(p)) return ""
        val matched = mutableListOf<String>()
        if (Regex("(?:^|\\\\s)(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري|اكبس|اكبسي|كليك|اختار|اختاري|فعل|فعلي|بدل|بدلي|حول|حولي|عطل|عطلي|طق|طقي|tap|click|press)(?:\\\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(p)) matched.add("tap")
        if (Regex("(?:^|\\\\s)(?:افتح|افتحي|وديني|روح|روحي|ادخل|ادخلي|open|launch)(?:\\\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(p)) matched.add("open")
        if (Regex("(?:^|\\\\s)(?:شغل|شغلي|play)(?:\\\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(p)) matched.add("tap_or_open")
        if (Regex("(?:^|\\\\s)(?:انزل|انزلي|اطلع|اطلعي|مرر|مرري|اسحب|اسحبي|scroll|swipe)(?:\\\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(p)) matched.add("scroll")
        if (Regex("(?:^|\\\\s)(?:ارجع|ارجعي|رجوع|للخلف|الرئيسيه|الهوم|اقفل|back|home|lock)(?:\\\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(p)) matched.add("nav")
        if (Regex("(?:^|\\\\s)(?:اكتب|اكتبي|type)(?:\\\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(p)) matched.add("type")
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
            Regex("\\\\sو(?:اضغط|اضغطي|اكتب|اكتبي|ابحث|ابحثي|دوس|دوسي|شغل|شغلي|افتح|افتحي|مرر|مرري|اسحب|اسحبي|انزل|انزلي|اطلع|اطلعي|اختار|اختاري|ادخل|ادخلي|ارسل|ارسلي)").containsMatchIn(p) ||
            Regex("\\\\b(then|and then|and tap|and click|and type|and search|and press|and open)\\\\b", RegexOption.IGNORE_CASE).containsMatchIn(rawPrompt)
        if (hasConnector) return true
        // Single requests mentioning BOTH an app and an in-app verb (e.g. "في يوتيوب اضغطي على البحث")
        val hasActionVerb = p.contains("اضغط") || p.contains("دوس") || p.contains("اكتب") ||
            p.contains("ابحث") || p.contains("دور") || p.contains("فتش") ||
            p.contains("انقر") || p.contains("اكبس") || p.contains("شغل")
        val isSearchAction = p.contains("ابحث") || p.contains("دور") || p.contains("فتش") ||
            Regex("\\\\bsearch\\\\b", RegexOption.IGNORE_CASE).containsMatchIn(rawPrompt)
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
                        executedLog.add("LIVE_USER_STEER at step $step: \\"$steer\\"")
                        updateLiveStatus("↻ أعدّل: \${steer.take(18)}")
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
                        val reqConn = (URL("\${baseUrl}\${endpointPath}").openConnection() as HttpURLConnection).apply {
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
                            updateLiveStatus("⚠ أعد نشر الخادم...")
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
                        // HARD CLIENT-SIDE SINGLE-ACTION LOCK:
                        // When the user did NOT give a multi-step command, execute AT MOST 1 action!
                        val actionCountToRun = if (!multiStepHint) 1 else deviceActions.length()
                        val singleActionIdx = if (!multiStepHint && deviceActions.length() > 1) {
                            val preferred = (0 until deviceActions.length()).firstOrNull { idx ->
                                val a = deviceActions.optJSONObject(idx)?.optString("action", "").orEmpty().trim().lowercase()
                                a !in setOf("status", "read_screen", "screenshot", "wait", "scroll_down", "scroll_up", "scroll_left", "scroll_right")
                            }
                            preferred ?: 0
                        } else {
                            0
                        }
                        for (i in 0 until actionCountToRun) {
                            if (cancelLoop.get() || pendingSteerPrompt != null) break
                            val actualIdx = if (!multiStepHint) singleActionIdx else i
                            val act = deviceActions.optJSONObject(actualIdx) ?: continue
                            val actName = act.optString("action", "")
                            val actLower = actName.trim().lowercase()
                            val isReadOnlyAct = actLower == "status" || actLower == "read_screen" || actLower == "screenshot" || actLower == "wait"
                            val targetPreview = act.optString("text", act.optString("packageName", "")).take(32)
                            val xBucket = if (act.has("xNorm")) (Math.round(act.optDouble("xNorm", 0.0) / 20.0) * 20L).toString() else ""
                            val yBucket = if (act.has("yNorm")) (Math.round(act.optDouble("yNorm", 0.0) / 20.0) * 20L).toString() else ""
                            val pkgSig = act.optString("packageName", "").trim().lowercase()
                            val urlSig = act.optString("url", "").trim().lowercase()
                            val actSig = "$actLower|\${targetPreview.trim().lowercase()}|$pkgSig|$urlSig|$xBucket,$yBucket"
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
                    // NO loose local exact_node_rescue or direct hijacking!
                    // If the vision server didn't find a confident target, stay still instead of tapping a random wrong button.

                    val stepReply = json.optString("reply", if (stepExecutedCount > 0) "تم التنفيذ." else "")
                        .replace("[[SPLIT_MSG]]", "\\n")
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
                    // HARD SINGLE-COMMAND STOP: never loop into step 2/3 and do random extra actions
                    // when the user only asked for one action!
                    if (!multiStepHint && !stepNeedsSearchSubmit && (anyActionExecutedOverall || serverDone || stepExecutedCount == 0)) {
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
                    val canVisualRetry = multiStepHint && step < maxSteps && visualRetriesUsed < 1 && stepExecutedCount == 0 && !cancelLoop.get() &&
                        !anyActionExecutedOverall &&
                        executedLog.any {
                            it.contains("search(") || it.contains("text(")
                        }
                    if (canVisualRetry) {
                        visualRetriesUsed += 1
                    }
                    if (stepExecutedCount == 0 && !canVisualRetry) break
                    // Stop cleanly the moment the server says the task is DONE!
                    if (serverDone && !stepNeedsSearchSubmit && !canVisualRetry && !(multiStepHint && step == 1 && stepChangedApp)) break
                    val pureScrollOnly = (npCheck.contains("انزل") || npCheck.contains("مرر") || npCheck.contains("اسحب") || npCheck.contains("اطلع") || npCheck.contains("لليمين") || npCheck.contains("لليسار")) &&
                        !npCheck.contains("اضغط") && !npCheck.contains("دوس") && !npCheck.contains("انقر") && !npCheck.contains("اكبس") && !npCheck.contains("ابحث") && !npCheck.contains("افتح") && !npCheck.contains("شغل")
                    val shouldContinueAfterScroll = multiStepHint && stepDidScroll && !pureScrollOnly && !serverDone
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
        val hasLeaveVerb = Regex("(?:افتحي|افتح|شغلي|شغل|ادخلي|ادخل|وديني|روح|روحي|انتقلي|انتقل|حطي|حط|اظهري|اظهر|وريني|طلعي|طلع|ثبتي|ثبت|حملي|حمل|نزلي|نزل|حدثي|حدث|الغاء تثبيت|احذفي|احذف|الاعدادات|اعدادات|الضبط|درج التطبيقات|قائمه التطبيقات|الشاشه الرئيسيه|الرئيسيه|المتصفح|متصفح|كروم|فايرفوكس|الويب|رابط|https?://|\\\\bopen\\\\b|\\\\blaunch\\\\b|\\\\binstall\\\\b|\\\\buninstall\\\\b|\\\\bsettings\\\\b|\\\\bbrowser\\\\b|\\\\bchrome\\\\b|\\\\bhome\\\\b|\\\\bswitch\\\\b)").containsMatchIn(p)
        if (!hasLeaveVerb) return false
        val isInAppOpen = Regex("(?:افتحي?|افتح|شغلي?|شغل)\\\\s+(?:ال)?(?:ملف|فيديو|مقطع|صوره|قائمه|خيار|زر|تبويب|اعداد|التعليقات|الوصف|اول|ثاني|ثالث|هذا|هذه)").containsMatchIn(p)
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
            val conn = (URL("\${baseUrl}/api/skydive/refine-tap").openConnection() as HttpURLConnection).apply {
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
                if (lx in 0.0..1.0 && ly in 0.0..1.0 && (lx < 1.0 || ly < 1.0)) {
                    lx *= 1000.0
                    ly *= 1000.0
                }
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
                            NawaVisualCursor.showStatus(this, "أفتح \${targetName.take(20)}...", 1100L)
                            collapseDrawer()
                            startActivity(directIntent)
                            return true
                        }
                    }
                    // 2. Smart installed-app alias/label lookup
                    if (targetName.isNotEmpty()) {
                        val launched = tryLaunchAnyApp(targetName)
                        if (launched != null) {
                            NawaVisualCursor.showStatus(this, "أفتح \${launched.take(20)}...", 1100L)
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
                            NawaVisualCursor.showStatus(this, "أفتح \${launched.take(20)}...", 1100L)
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
                                val marketUrl = "market://search?q=\${URLEncoder.encode(q, "UTF-8")}"
                                openInSpecificApp("com.android.vending", marketUrl) || openBrowserDirect("https://play.google.com/store/search?q=\${URLEncoder.encode(q, "UTF-8")}&c=apps")
                            }
                        } else if (explicitInYoutube || (curPkg == "com.google.android.youtube" && !explicitInBrowser)) {
                            if (a11y != null) {
                                runWithOverlayHidden(140L) { a11y.searchInScreenNow(q) }
                            } else {
                                collapseDrawer()
                                val ytUrl = "https://www.youtube.com/results?search_query=\${URLEncoder.encode(q, "UTF-8")}"
                                openInSpecificApp("com.google.android.youtube", ytUrl) || openBrowserOnly(ytUrl)
                            }
                        } else if (explicitInBrowser || isBrowserPackage(curPkg)) {
                            if (a11y != null) {
                                runWithOverlayHidden(140L) { a11y.searchInScreenNow(q) }
                            } else {
                                collapseDrawer()
                                val gUrl = "https://www.google.com/search?q=\${URLEncoder.encode(q, "UTF-8")}"
                                openBrowserOnly(gUrl)
                            }
                        } else if (a11y != null && isRealActiveAppPackage(curPkg)) {
                            runWithOverlayHidden(140L) { a11y.searchInScreenNow(q) }
                        } else {
                            collapseDrawer()
                            val gUrl = "https://www.google.com/search?q=\${URLEncoder.encode(q, "UTF-8")}"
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
        if (Regex("(?:انزل|انزلي|اسحب|اسحبي|مرر|مرري)\\\\s*(?:لي\\\\s*)?(?:للاسفل|الاسفل|اسفل|لتحت|تحت)|scroll\\\\s*down").containsMatchIn(p)) {
            return if (a11y != null) {
                worker.execute { runWithOverlayHidden(120L) { a11y.scrollDirectionNow("down") } }
                "تم التمرير للأسفل."
            } else {
                "فعّل «نواة — تحكم ذاتي» للتمرير على الشاشة."
            }
        }
        if (Regex("(?:اطلع|اطلعي|اسحب|اسحبي|مرر|مرري)\\\\s*(?:لي\\\\s*)?(?:للاعلى|الاعلى|اعلى|لفوق|فوق)|scroll\\\\s*up").containsMatchIn(p)) {
            return if (a11y != null) {
                worker.execute { runWithOverlayHidden(120L) { a11y.scrollDirectionNow("up") } }
                "تم التمرير للأعلى."
            } else {
                "فعّل «نواة — تحكم ذاتي» للتمرير على الشاشة."
            }
        }
        if (Regex("(?:اسحب|اسحبي|مرر|مرري|روح|روحي)\\\\s*(?:لي\\\\s*)?(?:لليمين|اليمين|يمين)|scroll\\\\s*right").containsMatchIn(p)) {
            return if (a11y != null) {
                worker.execute { runWithOverlayHidden(120L) { a11y.scrollDirectionNow("right") } }
                "تم التمرير لليمين."
            } else {
                "فعّل «نواة — تحكم ذاتي» للتمرير على الشاشة."
            }
        }
        if (Regex("(?:اسحب|اسحبي|مرر|مرري|روح|روحي)\\\\s*(?:لي\\\\s*)?(?:لليسار|اليسار|يسار)|scroll\\\\s*left").containsMatchIn(p)) {
            return if (a11y != null) {
                worker.execute { runWithOverlayHidden(120L) { a11y.scrollDirectionNow("left") } }
                "تم التمرير لليسار."
            } else {
                "فعّل «نواة — تحكم ذاتي» للتمرير على الشاشة."
            }
        }

        // 8. Tap element by text (skip vague pronouns AND visual/color/position descriptions so vision handles them!)
        val tapMatch = Regex("^(?:اضغطي علي|اضغط علي|اضغطي|اضغط|دوسي علي|دوس علي|دوس|اكبس علي|اكبس|انقر علي|انقر|tap|click)\\\\s+(.+)$").find(p)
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
        val typeMatch = Regex("^(?:اكتبي|اكتب|type)\\\\s+(.+)$").find(prompt.trim())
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
        val searchRegex = Regex("(?:ابحثي|ابحث|دوري|دورلي|دور|فتشي|فتش|search)(?:\\\\s+(?:لي|لنا))?(?:\\\\s+(?:في|على|علي)\\\\s+(?:اليوتيوب|يوتيوب|youtube|بلاي سطور|بلاي ستور|متجر بلاي|المتجر|جوجل|قوقل|google|المتصفح|متصفح|كروم|chrome|الويب))?(?:\\\\s+(?:عن|على|علي|for))?\\\\s+(.+)$")
        val hasSearchCue = p.contains("ابحث") || p.contains("دوري") || p.contains("دورلي") || p.contains("دور علي") ||
            p.contains("دور على") || p.contains("فتش") || p.startsWith("search")
        val searchMatch = if (hasSearchCue) searchRegex.find(p) else null
        if (searchMatch != null) {
            val rawQuery = searchMatch.groupValues[1].trim()
            val q = rawQuery
                .replace(Regex("\\\\s+(?:في|على|علي|بـ|ب)\\\\s*(?:اليوتيوب|يوتيوب|youtube|بلاي سطور|بلاي ستور|متجر بلاي|المتجر|جوجل|قوقل|google|المتصفح|متصفح|كروم|chrome|الويب)\\\\s*$"), "")
                .replace(Regex("^(?:عن|على|علي)\\\\s+"), "")
                .trim()
            val explicitInYoutube = Regex("(?:في|علي|على|بـ|ب|in)\\\\s*(?:اليوتيوب|يوتيوب|youtube)").containsMatchIn(p)
            val explicitInPlay = Regex("(?:في|علي|على|بـ|ب|in)\\\\s*(?:بلاي سطور|بلاي ستور|متجر بلاي|المتجر|بلاي|play store|play)").containsMatchIn(p)
            val explicitInBrowser = Regex("(?:في|علي|على|بـ|ب|in)\\\\s*(?:المتصفح|متصفح|كروم|chrome|جوجل|قوقل|google|الويب)").containsMatchIn(p)
            val curPkg = a11y?.getCurrentAppPackage().orEmpty()
            if (q.isNotEmpty()) {
                if (explicitInPlay || (curPkg == "com.android.vending" && !explicitInYoutube && !explicitInBrowser)) {
                    if (a11y != null) {
                        worker.execute {
                            if (!a11y.searchInScreenNow(q)) {
                                collapseDrawer()
                                val mUrl = "market://search?q=\${URLEncoder.encode(q, "UTF-8")}"
                                openInSpecificApp("com.android.vending", mUrl)
                            }
                        }
                        return "جاري البحث عن «$q» داخل متجر بلاي..."
                    }
                    collapseDrawer()
                    val mUrl = "market://search?q=\${URLEncoder.encode(q, "UTF-8")}"
                    return if (openInSpecificApp("com.android.vending", mUrl) || openBrowserDirect("https://play.google.com/store/search?q=\${URLEncoder.encode(q, "UTF-8")}&c=apps")) {
                        "تم البحث عن «$q» في متجر بلاي."
                    } else "تعذر فتح متجر بلاي."
                }
                if (explicitInYoutube || (curPkg == "com.google.android.youtube" && !explicitInBrowser)) {
                    val ytUrl = "https://www.youtube.com/results?search_query=\${URLEncoder.encode(q, "UTF-8")}"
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
                    val gUrl = "https://www.google.com/search?q=\${URLEncoder.encode(q, "UTF-8")}"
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
                val url = "https://www.google.com/search?q=\${URLEncoder.encode(q, "UTF-8")}"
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
        val installMatch = Regex("^(?:ثبتي|ثبت|حملي|حمل|نزلي|نزل)(?:\\\\s+(?:لي|تطبيق|برنامج|لعبه))*\\\\s+(.+)$").find(p)
        if (installMatch != null) {
            val app = stripArabicTargetFiller(installMatch.groupValues[1].trim())
            if (app.isNotEmpty()) {
                collapseDrawer()
                return try {
                    val market = Intent(Intent.ACTION_VIEW, Uri.parse("market://search?q=\${URLEncoder.encode(app, "UTF-8")}")).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(market)
                    "تم فتح متجر بلاي للبحث عن «$app»."
                } catch (_: Throwable) {
                    openBrowserDirect("https://play.google.com/store/search?q=\${URLEncoder.encode(app, "UTF-8")}&c=apps")
                    "تم فتح صفحة «$app» على متجر بلاي."
                }
            }
        }

        // 14. Open URL directly
        val urlMatch = Regex("https?://\\\\S+").find(prompt.trim())
        if (urlMatch != null) {
            collapseDrawer()
            return if (openBrowserDirect(urlMatch.value)) {
                "تم فتح الرابط في المتصفح."
            } else {
                "تعذر فتح الرابط."
            }
        }

        // 15. Open ANY installed app OR website (handles "افتحي لي اليوتيوب", "موقع جيتهب", etc.)
        val openMatch = Regex("^(?:افتحي|افتح|شغلي|شغل|ادخلي|ادخل|وديني|روح|روحي|open|launch)(?:\\\\s+(?:لي|لنا|لك|علي|الى|تطبيق|برنامج|لعبه))*\\\\s+(.+)$").find(p)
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
            val cleaned = stripArabicTargetFiller(p.replace(Regex("^(?:موقع|الموقع|صفحه|صفحة)\\\\s+"), "").trim())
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
            .replace(Regex("^(?:موقع|الموقع|ويب|صفحه)\\\\s+"), "")
            .trim()
        if (q.isEmpty()) return null
        if (q.startsWith("http://") || q.startsWith("https://")) return q
        if (Regex("^[a-z0-9-]+\\\\.(com|net|org|io|app|dev|me|ai|co)(/.*)?$", RegexOption.IGNORE_CASE).matches(raw.trim())) {
            return "https://\${raw.trim()}"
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
`;

  const liveScreenCaptureKt = `package com.nawa.autoclick

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RectF
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Handler
import android.os.HandlerThread
import android.util.Base64
import android.util.DisplayMetrics
import android.view.WindowManager
import org.json.JSONArray
import java.io.ByteArrayOutputStream
import kotlin.math.abs

/**
 * Continuous live screen capture engine powered by MediaProjection + VirtualDisplay + ImageReader.
 * Streams real live frames (even during live video playback, YouTube, TikTok, games, and WebViews)
 * with ZERO AccessibilityService.takeScreenshot() rate limits and perceptual pixel change detection.
 */
object NawaLiveScreenCapture {

    @Volatile private var active = false
    @Volatile private var mediaProjection: MediaProjection? = null
    @Volatile private var virtualDisplay: VirtualDisplay? = null
    @Volatile private var imageReader: ImageReader? = null
    @Volatile private var handlerThread: HandlerThread? = null
    @Volatile private var bgHandler: Handler? = null

    private val frameLock = Object()
    @Volatile private var frameSeq: Long = 0L
    @Volatile private var latestFrameTimeMs: Long = 0L
    @Volatile private var latestVisualHash: Long = 0L
    @Volatile private var latestBitmap: Bitmap? = null
    @Volatile private var captureWidth: Int = 720
    @Volatile private var captureHeight: Int = 1280
    @Volatile private var lastEncodeMs: Long = 0L
    @Volatile private var lastEncodedB64: String? = null
    @Volatile private var lastEncodedSeq: Long = -1L
    @Volatile private var currentRealW: Int = 0
    @Volatile private var currentRealH: Int = 0
    @Volatile private var currentBaseDensity: Int = 320
    @Volatile private var onStoppedCallback: (() -> Unit)? = null

    private val cleanZoomLock = Object()
    @Volatile private var latestCleanForZoom: Bitmap? = null

    data class ZoomCropResult(
        val base64: String,
        val xMinNorm: Double,
        val yMinNorm: Double,
        val xMaxNorm: Double,
        val yMaxNorm: Double
    )

    fun saveCleanFrameForZoom(src: Bitmap) {
        if (src.isRecycled || src.width <= 0 || src.height <= 0) return
        try {
            val maxEdge = 1280
            val copy = if (src.width > maxEdge || src.height > maxEdge) {
                val scale = maxEdge.toFloat() / maxOf(src.width, src.height).toFloat()
                val nw = (src.width * scale).toInt().coerceAtLeast(1)
                val nh = (src.height * scale).toInt().coerceAtLeast(1)
                Bitmap.createScaledBitmap(src, nw, nh, true)
            } else {
                src.copy(Bitmap.Config.ARGB_8888, false)
            }
            val old: Bitmap?
            synchronized(cleanZoomLock) {
                old = latestCleanForZoom
                latestCleanForZoom = copy
            }
            if (old != null && old !== copy && !old.isRecycled) {
                try { old.recycle() } catch (_: Throwable) {}
            }
        } catch (_: Throwable) {}
    }

    /**
     * Crops a tight patch around (centerXNorm, centerYNorm) in 0..1000 space from the latest clean
     * unannotated screenshot, magnifies it up to ~960px (2.4x–3.2x zoom), and draws an ultra-fine
     * 0..1000 ruler along the top/left edges so the server refiner hits small icons dead-center.
     */
    fun createZoomCropForTap(
        centerXNorm: Double,
        centerYNorm: Double,
        halfNormW: Double = 195.0,
        halfNormH: Double = 115.0,
        outMaxW: Int = 960
    ): ZoomCropResult? {
        var patch: Bitmap? = null
        var xMinNorm = 0.0
        var yMinNorm = 0.0
        var xMaxNorm = 1000.0
        var yMaxNorm = 1000.0

        val extractFrom = fun(src: Bitmap): Boolean {
            if (src.isRecycled || src.width < 100 || src.height < 100) return false
            val bw = src.width
            val bh = src.height
            val winW = ((halfNormW * 2.0) / 1000.0 * bw).toInt().coerceIn(96, bw)
            val winH = ((halfNormH * 2.0) / 1000.0 * bh).toInt().coerceIn(72, bh)
            val cx = ((centerXNorm.coerceIn(0.0, 1000.0) / 1000.0) * bw).toInt()
            val cy = ((centerYNorm.coerceIn(0.0, 1000.0) / 1000.0) * bh).toInt()
            val left = (cx - winW / 2).coerceIn(0, (bw - winW).coerceAtLeast(0))
            val top = (cy - winH / 2).coerceIn(0, (bh - winH).coerceAtLeast(0))
            patch = try { Bitmap.createBitmap(src, left, top, winW, winH) } catch (_: Throwable) { null }
            if (patch == null) return false
            xMinNorm = (left.toDouble() / bw.toDouble()) * 1000.0
            yMinNorm = (top.toDouble() / bh.toDouble()) * 1000.0
            xMaxNorm = ((left + winW).toDouble() / bw.toDouble()) * 1000.0
            yMaxNorm = ((top + winH).toDouble() / bh.toDouble()) * 1000.0
            return true
        }

        val okClean = synchronized(cleanZoomLock) {
            val bmp = latestCleanForZoom
            if (bmp != null) extractFrom(bmp) else false
        }
        if (!okClean) {
            val okLive = synchronized(frameLock) {
                val bmp = latestBitmap
                if (bmp != null) extractFrom(bmp) else false
            }
            if (!okLive) return null
        }

        val rawPatch = patch ?: return null
        var scaled: Bitmap? = null
        var mutable: Bitmap? = null
        return try {
            val scaleUp = minOf(
                outMaxW.toFloat() / rawPatch.width.toFloat(),
                960f / rawPatch.height.toFloat()
            ).coerceIn(1f, 4.0f)
            val outW = (rawPatch.width * scaleUp).toInt().coerceAtLeast(rawPatch.width)
            val outH = (rawPatch.height * scaleUp).toInt().coerceAtLeast(rawPatch.height)
            val s = Bitmap.createScaledBitmap(rawPatch, outW, outH, true)
            scaled = s
            if (s !== rawPatch) rawPatch.recycle()
            val m = s.copy(Bitmap.Config.ARGB_8888, true) ?: return null
            mutable = m
            if (m !== s) s.recycle()

            val canvas = Canvas(m)
            val w = m.width.toFloat()
            val h = m.height.toFloat()
            val hairPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.argb(46, 45, 212, 191)
                strokeWidth = 1.1f
                pathEffect = DashPathEffect(floatArrayOf(6f, 10f), 0f)
            }
            val midPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.argb(72, 45, 212, 191)
                strokeWidth = 1.5f
                pathEffect = DashPathEffect(floatArrayOf(8f, 8f), 0f)
            }
            val tickPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.argb(220, 45, 212, 191)
                strokeWidth = 1.6f
            }
            val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.argb(95, 15, 23, 42)
            }
            val txtPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.argb(215, 94, 234, 212)
                textSize = (w * 0.017f).coerceIn(11f, 15f)
                isFakeBoldText = true
                textAlign = Paint.Align.CENTER
            }
            val guides = intArrayOf(250, 500, 750)
            for (g in guides) {
                val p = if (g == 500) midPaint else hairPaint
                val gx = w * (g / 1000f)
                val gy = h * (g / 1000f)
                canvas.drawLine(gx, 0f, gx, h, p)
                canvas.drawLine(0f, gy, w, gy, p)
            }
            val txtFm = txtPaint.fontMetrics
            val yTextOff = -(txtFm.ascent + txtFm.descent) / 2f
            val ticks = intArrayOf(100, 200, 300, 400, 500, 600, 700, 800, 900)
            for (tv in ticks) {
                val fx = w * (tv / 1000f)
                val fy = h * (tv / 1000f)
                canvas.drawLine(fx, 0f, fx, 6f, tickPaint)
                canvas.drawLine(0f, fy, 6f, fy, tickPaint)
                canvas.drawLine(w - 6f, fy, w, fy, tickPaint)
                if (tv % 200 == 0) {
                    val tw = 26f
                    val th = 13f
                    canvas.drawRect(fx - tw / 2f, 0f, fx + tw / 2f, th, bgPaint)
                    canvas.drawText(tv.toString(), fx, th / 2f + yTextOff, txtPaint)
                    val lw = 28f
                    val lh = 13f
                    canvas.drawRect(0f, fy - lh / 2f, lw, fy + lh / 2f, bgPaint)
                    canvas.drawText(tv.toString(), lw / 2f, fy + yTextOff, txtPaint)
                    canvas.drawRect(w - lw, fy - lh / 2f, w, fy + lh / 2f, bgPaint)
                    canvas.drawText(tv.toString(), w - lw / 2f, fy + yTextOff, txtPaint)
                }
            }
            val out = ByteArrayOutputStream()
            m.compress(Bitmap.CompressFormat.JPEG, 88, out)
            val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
            ZoomCropResult(b64, xMinNorm, yMinNorm, xMaxNorm, yMaxNorm)
        } catch (_: Throwable) {
            null
        } finally {
            try { val m = mutable; if (m != null && !m.isRecycled) m.recycle() } catch (_: Throwable) {}
            try { val s = scaled; if (s != null && !s.isRecycled && s !== mutable) s.recycle() } catch (_: Throwable) {}
            try { if (!rawPatch.isRecycled && rawPatch !== scaled && rawPatch !== mutable) rawPatch.recycle() } catch (_: Throwable) {}
        }
    }

    fun isActive(): Boolean = active && mediaProjection != null && virtualDisplay != null

    fun getLatestFrameSeq(): Long = frameSeq

    fun getLatestVisualHash(): Long = latestVisualHash

    fun getLatestFrameAgeMs(): Long {
        val ts = latestFrameTimeMs
        return if (ts <= 0L) Long.MAX_VALUE else (System.currentTimeMillis() - ts).coerceAtLeast(0L)
    }

    private fun resolveFullDisplayBounds(context: Context): Triple<Int, Int, Int> {
        val appCtx = context.applicationContext
        val wm = appCtx.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val baseDensity = appCtx.resources.displayMetrics.densityDpi.coerceAtLeast(160)
        return if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
            val b = wm.maximumWindowMetrics.bounds
            Triple(b.width().coerceAtLeast(1), b.height().coerceAtLeast(1), baseDensity)
        } else {
            val metrics = DisplayMetrics()
            @Suppress("DEPRECATION")
            wm.defaultDisplay.getRealMetrics(metrics)
            Triple(metrics.widthPixels.coerceAtLeast(1), metrics.heightPixels.coerceAtLeast(1), metrics.densityDpi.coerceAtLeast(160))
        }
    }

    private fun attachImageListener(reader: ImageReader) {
        val handler = bgHandler ?: return
        reader.setOnImageAvailableListener({ ir ->
            val img = try { ir.acquireLatestImage() } catch (_: Throwable) { null } ?: return@setOnImageAvailableListener
            try {
                val planes = img.planes
                if (planes.isEmpty()) return@setOnImageAvailableListener
                val plane = planes[0]
                val buffer = plane.buffer
                buffer.rewind()
                val pixelStride = plane.pixelStride
                val rowStride = plane.rowStride
                val w = img.width
                val h = img.height
                if (w <= 0 || h <= 0 || pixelStride <= 0) return@setOnImageAvailableListener
                val rowPadding = rowStride - pixelStride * w
                val cleanBmp = if (rowPadding >= 0 && rowPadding % pixelStride == 0) {
                    val paddedW = w + (rowPadding / pixelStride)
                    val fullBmp = Bitmap.createBitmap(paddedW, h, Bitmap.Config.ARGB_8888)
                    fullBmp.copyPixelsFromBuffer(buffer)
                    if (paddedW != w) {
                        val cropped = Bitmap.createBitmap(fullBmp, 0, 0, w, h)
                        fullBmp.recycle()
                        cropped
                    } else {
                        fullBmp
                    }
                } else {
                    // Safe row-by-row copy when GPU pads rows to a non-multiple of pixelStride
                    val dst = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                    val rowBytes = ByteArray(w * pixelStride)
                    val outPixels = IntArray(w * h)
                    for (y in 0 until h) {
                        buffer.position(y * rowStride)
                        buffer.get(rowBytes, 0, rowBytes.size)
                        var off = 0
                        val rowBase = y * w
                        for (x in 0 until w) {
                            val r = rowBytes[off].toInt() and 0xFF
                            val g = rowBytes[off + 1].toInt() and 0xFF
                            val b = rowBytes[off + 2].toInt() and 0xFF
                            val a = rowBytes[off + 3].toInt() and 0xFF
                            outPixels[rowBase + x] = (a shl 24) or (r shl 16) or (g shl 8) or b
                            off += pixelStride
                        }
                    }
                    dst.setPixels(outPixels, 0, w, 0, 0, w, h)
                    dst
                }
                if (!isFrameVisuallyValid(cleanBmp)) {
                    cleanBmp.recycle()
                    return@setOnImageAvailableListener
                }
                val vHash = computeLumaHash(cleanBmp)
                val oldBmp: Bitmap?
                synchronized(frameLock) {
                    oldBmp = latestBitmap
                    latestBitmap = cleanBmp
                    latestVisualHash = vHash
                    latestFrameTimeMs = System.currentTimeMillis()
                    frameSeq++
                    frameLock.notifyAll()
                }
                oldBmp?.recycle()
            } catch (_: Throwable) {
                // Skip malformed frame safely during rotation/surface transition
            } finally {
                try { img.close() } catch (_: Throwable) {}
            }
        }, handler)
    }

    private fun isFrameVisuallyValid(bmp: Bitmap): Boolean {
        if (bmp.isRecycled || bmp.width < 64 || bmp.height < 64) return false
        return try {
            val cols = 12
            val rows = 16
            var nonZero = 0
            var minLuma = 255
            var maxLuma = 0
            for (r in 0 until rows) {
                val py = ((r + 0.5f) * bmp.height / rows).toInt().coerceIn(0, bmp.height - 1)
                for (c in 0 until cols) {
                    val px = ((c + 0.5f) * bmp.width / cols).toInt().coerceIn(0, bmp.width - 1)
                    val p = bmp.getPixel(px, py)
                    val a = (p ushr 24) and 0xFF
                    val red = (p shr 16) and 0xFF
                    val green = (p shr 8) and 0xFF
                    val blue = p and 0xFF
                    val luma = (red * 3 + green * 6 + blue) / 10
                    if (a > 16 && (red > 4 || green > 4 || blue > 4)) nonZero++
                    if (luma < minLuma) minLuma = luma
                    if (luma > maxLuma) maxLuma = luma
                }
            }
            // Reject completely black, transparent, or single-app frozen solid frames
            nonZero >= 4 && (maxLuma - minLuma) >= 6
        } catch (_: Throwable) {
            false
        }
    }

    @Synchronized
    private fun ensureDisplayMatchesCurrentSize(context: Context?) {
        if (context == null || !isActive()) return
        val vd = virtualDisplay ?: return
        val (realW, realH, baseDensity) = resolveFullDisplayBounds(context)
        if (realW == currentRealW && realH == currentRealH) return
        try {
            val maxEdge = 1080f
            val scale = if (realW > maxEdge) maxEdge / realW.toFloat() else 1f
            val outW = ((realW * scale).toInt() / 2 * 2).coerceAtLeast(320)
            val outH = ((realH * scale).toInt() / 2 * 2).coerceAtLeast(320)
            val scaledDensity = (baseDensity * scale).toInt().coerceAtLeast(120)
            val newReader = ImageReader.newInstance(outW, outH, PixelFormat.RGBA_8888, 3)
            attachImageListener(newReader)
            vd.resize(outW, outH, scaledDensity)
            vd.setSurface(newReader.surface)
            val oldReader = imageReader
            imageReader = newReader
            try { oldReader?.setOnImageAvailableListener(null, null) } catch (_: Throwable) {}
            try { oldReader?.close() } catch (_: Throwable) {}
            currentRealW = realW
            currentRealH = realH
            currentBaseDensity = baseDensity
            captureWidth = outW
            captureHeight = outH
            synchronized(frameLock) {
                try { latestBitmap?.recycle() } catch (_: Throwable) {}
                latestBitmap = null
                latestFrameTimeMs = 0L
                latestVisualHash = 0L
                lastEncodedB64 = null
                lastEncodedSeq = -1L
            }
        } catch (_: Throwable) {}
    }

    fun start(
        context: Context,
        resultCode: Int,
        data: android.content.Intent,
        onStopped: (() -> Unit)? = null
    ): Boolean {
        stop()
        return try {
            onStoppedCallback = onStopped
            val appCtx = context.applicationContext
            val mgr = appCtx.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            val projection = mgr.getMediaProjection(resultCode, data) ?: return false

            val thread = HandlerThread("nawa-live-screen").apply { start() }
            val handler = Handler(thread.looper)
            handlerThread = thread
            bgHandler = handler

            val (realW, realH, baseDensity) = resolveFullDisplayBounds(appCtx)
            currentRealW = realW
            currentRealH = realH
            currentBaseDensity = baseDensity

            // Crisp up to 1080p scale for tiny corner Arabic/English buttons & video thumbnails
            val maxEdge = 1080f
            val scale = if (realW > maxEdge) maxEdge / realW.toFloat() else 1f
            val outW = ((realW * scale).toInt() / 2 * 2).coerceAtLeast(320)
            val outH = ((realH * scale).toInt() / 2 * 2).coerceAtLeast(320)
            val scaledDensity = (baseDensity * scale).toInt().coerceAtLeast(120)
            captureWidth = outW
            captureHeight = outH

            val reader = ImageReader.newInstance(outW, outH, PixelFormat.RGBA_8888, 3)
            imageReader = reader

            projection.registerCallback(object : MediaProjection.Callback() {
                override fun onStop() {
                    stopInternal(notifyCaller = true)
                }
            }, handler)

            attachImageListener(reader)

            val vd = projection.createVirtualDisplay(
                "NawaSkydiveLive",
                outW,
                outH,
                scaledDensity,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                reader.surface,
                null,
                handler
            )
            mediaProjection = projection
            virtualDisplay = vd
            active = true
            true
        } catch (_: Throwable) {
            stopInternal(notifyCaller = false)
            false
        }
    }

    /**
     * Skydive Vision Annotator: draws a clean semi-transparent 0..1000 coordinate ruler on the edges
     * plus crisp Set-of-Mark (#N) numbered bounding boxes over key interactive accessibility nodes.
     * Only ever modifies the copy sent to the AI model; the user's real screen stays 100% untouched.
     */
    fun annotateBitmapForVision(
        src: Bitmap,
        nodes: JSONArray? = null,
        screenWidth: Int = 0,
        screenHeight: Int = 0
    ): Bitmap {
        val out = try { src.copy(Bitmap.Config.ARGB_8888, true) } catch (_: Throwable) { null } ?: return src
        val w = out.width.toFloat()
        val h = out.height.toFloat()
        val canvas = Canvas(out)

        // 1. Ultra-clean 0..1000 coordinate ruler on TOP (X) plus BOTH LEFT & RIGHT edges (Y)
        // with true fontMetrics vertical centering so tall 20:9 buttons never drift above/below!
        val dashedPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(24, 45, 212, 191)
            strokeWidth = 1.0f
            pathEffect = DashPathEffect(floatArrayOf(8f, 12f), 0f)
        }
        val midDashedPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(46, 45, 212, 191)
            strokeWidth = 1.3f
            pathEffect = DashPathEffect(floatArrayOf(10f, 10f), 0f)
        }
        val tickBgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(145, 15, 23, 42)
        }
        val tickTxtPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(235, 94, 234, 212)
            textSize = (w * 0.018f).coerceIn(11f, 18f)
            isFakeBoldText = true
            textAlign = Paint.Align.CENTER
        }
        val tickFm = tickTxtPaint.fontMetrics
        val tickYOff = -(tickFm.ascent + tickFm.descent) / 2f
        val tw = (w * 0.038f).coerceIn(28f, 40f)
        val th = (w * 0.020f).coerceIn(15f, 22f)
        for (tv in intArrayOf(100, 200, 300, 400, 500, 600, 700, 800, 900)) {
            val fx = w * (tv / 1000f)
            val fy = h * (tv / 1000f)
            val lineP = if (tv == 500) midDashedPaint else dashedPaint
            canvas.drawLine(fx, 0f, fx, h, lineP)
            canvas.drawLine(0f, fy, w, fy, lineP)
            canvas.drawRect(fx - tw / 2f, 0f, fx + tw / 2f, th, tickBgPaint)
            canvas.drawText(tv.toString(), fx, th / 2f + tickYOff, tickTxtPaint)
            canvas.drawRect(0f, fy - th / 2f, tw, fy + th / 2f, tickBgPaint)
            canvas.drawText(tv.toString(), tw / 2f, fy + tickYOff, tickTxtPaint)
            canvas.drawRect(w - tw, fy - th / 2f, w, fy + th / 2f, tickBgPaint)
            canvas.drawText(tv.toString(), w - tw / 2f, fy + tickYOff, tickTxtPaint)
        }

        // 2. Non-obstructing Set-of-Mark (#N) boxes for key interactive controls (matches screenSnapshot.nodes order!)
        val aspectOk = if (screenWidth > 0 && screenHeight > 0 && h > 0f) {
            val bmpRatio = w / h
            val snapRatio = screenWidth.toFloat() / screenHeight.toFloat()
            kotlin.math.abs(bmpRatio - snapRatio) < 0.08f
        } else false
        if (nodes != null && nodes.length() > 0 && screenWidth > 0 && screenHeight > 0 && aspectOk) {
            val sx = w / screenWidth.toFloat()
            val sy = h / screenHeight.toFloat()
            val boxRegex = Regex("\\\\[(\\\\d+),(\\\\d+)\\\\]\\\\[(\\\\d+),(\\\\d+)\\\\]")
            val placedBadges = mutableListOf<RectF>()
            val boxPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE
                strokeWidth = (w * 0.0020f).coerceIn(1.4f, 2.2f)
            }
            val badgeBgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.FILL
            }
            val badgeTxtPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.WHITE
                textSize = (w * 0.017f).coerceIn(11f, 17f)
                isFakeBoldText = true
                textAlign = Paint.Align.CENTER
            }
            val badgeFm = badgeTxtPaint.fontMetrics
            val badgeYOff = -(badgeFm.ascent + badgeFm.descent) / 2f
            var drawnCount = 0
            for (i in 0 until nodes.length()) {
                if (drawnCount >= 28) break
                val n = nodes.optJSONObject(i) ?: continue
                val clickable = n.optBoolean("clickable", false)
                val editable = n.optBoolean("editable", false)
                val longClickable = n.optBoolean("longClickable", false)
                val role = n.optString("role", "")
                if (!clickable && !editable && !longClickable && role != "search_box" && role != "card_or_video") {
                    continue
                }
                val order = n.optInt("order", i + 1)
                val boundsStr = n.optString("bounds", "")
                val m = boxRegex.find(boundsStr) ?: continue
                val left = (m.groupValues[1].toFloat() * sx).coerceIn(0f, w)
                val top = (m.groupValues[2].toFloat() * sy).coerceIn(0f, h)
                val right = (m.groupValues[3].toFloat() * sx).coerceIn(0f, w)
                val bottom = (m.groupValues[4].toFloat() * sy).coerceIn(0f, h)
                val bw = right - left
                val bh = bottom - top
                // Skip tiny icons so badges never hide short button text ("OK", "EN", "داكن", search icon)
                if (bw < 34f || bh < 28f || (bw > w * 0.96f && bh > h * 0.85f)) continue

                val label = order.toString()
                val padX = (w * 0.006f).coerceIn(4f, 8f)
                val badgeW = (badgeTxtPaint.measureText(label) + padX * 2f).coerceAtLeast(18f)
                val badgeH = (badgeTxtPaint.textSize + 5f).coerceAtLeast(15f)
                // Tuck compact badge inside top-left corner of medium/large controls so stacked rows never obscure the button above!
                val bx = (if (bw >= badgeW + 6f) left + 2f else left).coerceIn(0f, (w - badgeW).coerceAtLeast(0f))
                val by = (if (bh >= badgeH + 6f) top + 2f else (if (top - badgeH >= th + 2f) top - badgeH else top)).coerceIn(0f, (h - badgeH).coerceAtLeast(0f))
                val badgeRect = RectF(bx, by, bx + badgeW, by + badgeH)
                if (placedBadges.any { RectF.intersects(it, badgeRect) }) continue
                placedBadges.add(badgeRect)

                val strokeCol = when {
                    editable || role == "search_box" -> Color.argb(185, 245, 158, 11)
                    role == "card_or_video" -> Color.argb(145, 16, 185, 129)
                    else -> Color.argb(150, 6, 182, 212)
                }
                val bgCol = when {
                    editable || role == "search_box" -> Color.argb(190, 180, 83, 9)
                    role == "card_or_video" -> Color.argb(175, 4, 120, 87)
                    else -> Color.argb(175, 14, 116, 144)
                }
                boxPaint.color = strokeCol
                badgeBgPaint.color = bgCol
                canvas.drawRoundRect(RectF(left, top, right, bottom), 5f, 5f, boxPaint)
                canvas.drawRoundRect(badgeRect, 4f, 4f, badgeBgPaint)
                canvas.drawText(label, badgeRect.centerX(), badgeRect.centerY() + badgeYOff, badgeTxtPaint)
                drawnCount++
            }
        }
        return out
    }

    /**
     * Waits for a fresh live frame newer than \`afterSeq\` (or returns latest live frame if fresh enough)
     * and encodes it as a crisp JPEG Base64 string (optionally annotated with 0..1000 ruler + #N SoM tags).
     */
    fun captureFreshFrameBase64(
        afterSeq: Long = -1L,
        maxW: Int = 1080,
        quality: Int = 85,
        timeoutMs: Long = 650L,
        nodesJson: JSONArray? = null,
        screenW: Int = 0,
        screenH: Int = 0,
        drawOverlay: Boolean = false,
        context: Context? = null
    ): String? {
        if (!isActive()) return null
        ensureDisplayMatchesCurrentSize(context)
        val deadline = System.currentTimeMillis() + timeoutMs.coerceIn(120L, 2000L)
        var bmpCopy: Bitmap? = null
        var pickedSeq = -1L
        synchronized(frameLock) {
            while (isActive()) {
                val curBmp = latestBitmap
                val ageMs = getLatestFrameAgeMs()
                val freshEnough = if (afterSeq >= 0L) {
                    frameSeq > afterSeq && curBmp != null && ageMs < 3500L
                } else {
                    curBmp != null && ageMs < 1200L
                }
                if (freshEnough && curBmp != null && !curBmp.isRecycled) {
                    bmpCopy = try { curBmp.copy(Bitmap.Config.ARGB_8888, false) } catch (_: Throwable) { null }
                    pickedSeq = frameSeq
                    break
                }
                val remaining = deadline - System.currentTimeMillis()
                if (remaining <= 0L) {
                    // NEVER accept ancient/stale frames older than 3.5s from a previous app!
                    if (curBmp != null && !curBmp.isRecycled && ageMs < 3500L) {
                        bmpCopy = try { curBmp.copy(Bitmap.Config.ARGB_8888, false) } catch (_: Throwable) { null }
                        pickedSeq = frameSeq
                    }
                    break
                }
                try { frameLock.wait(remaining.coerceAtMost(120L)) } catch (_: Throwable) { break }
            }
        }
        val raw = bmpCopy ?: return null
        return try {
            if (!isFrameVisuallyValid(raw)) {
                raw.recycle()
                return null
            }
            if (screenW > 0 && screenH > 0 && raw.height > 0) {
                val bmpRatio = raw.width.toFloat() / raw.height.toFloat()
                val snapRatio = screenW.toFloat() / screenH.toFloat()
                if (abs(bmpRatio - snapRatio) > 0.08f) {
                    raw.recycle()
                    return null
                }
            }
            val now = System.currentTimeMillis()
            val cached = lastEncodedB64
            if (!drawOverlay && pickedSeq == lastEncodedSeq && cached != null && (now - lastEncodeMs) < 160L) {
                raw.recycle()
                return cached
            }
            val scaled = if (raw.width > maxW && maxW >= 240) {
                val targetH = ((raw.height.toFloat() / raw.width.toFloat()) * maxW).toInt().coerceAtLeast(1)
                val s = Bitmap.createScaledBitmap(raw, maxW, targetH, true)
                raw.recycle()
                s
            } else {
                raw
            }
            // Always save clean copy for zoomed sub-pixel tap refinement
            saveCleanFrameForZoom(scaled)
            val finalBmp = if (drawOverlay) {
                val annotated = annotateBitmapForVision(scaled, nodesJson, screenW, screenH)
                if (annotated !== scaled) scaled.recycle()
                annotated
            } else {
                scaled
            }
            val out = ByteArrayOutputStream()
            finalBmp.compress(Bitmap.CompressFormat.JPEG, quality.coerceIn(60, 95), out)
            finalBmp.recycle()
            val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
            if (!drawOverlay) {
                lastEncodedB64 = b64
                lastEncodedSeq = pickedSeq
                lastEncodeMs = now
            }
            b64
        } catch (_: Throwable) {
            try { if (!raw.isRecycled) raw.recycle() } catch (_: Throwable) {}
            null
        }
    }

    /**
     * Watches the live frame stream directly to confirm pixel-level change after a tap/scroll/play action.
     * Works even inside live videos, games, WebViews, and animations where Accessibility nodes do not change!
     */
    fun waitForVisualChange(beforeHash: Long, timeoutMs: Long = 900L): Boolean {
        if (!isActive() || beforeHash == 0L) return false
        val deadline = System.currentTimeMillis() + timeoutMs.coerceIn(180L, 2500L)
        while (isActive() && System.currentTimeMillis() < deadline) {
            val diff = java.lang.Long.bitCount(latestVisualHash xor beforeHash)
            if (diff >= 5) return true
            try { Thread.sleep(80L) } catch (_: Throwable) { break }
        }
        return java.lang.Long.bitCount(latestVisualHash xor beforeHash) >= 5
    }

    fun hasVisualHashChanged(beforeHash: Long, afterHash: Long): Boolean {
        if (beforeHash == 0L || afterHash == 0L) return false
        return java.lang.Long.bitCount(beforeHash xor afterHash) >= 5
    }

    /**
     * Fast 64-bit dHash perceptual luma fingerprint (9x8 downsampled grayscale grid).
     */
    private fun computeLumaHash(bmp: Bitmap): Long {
        return try {
            val tiny = Bitmap.createScaledBitmap(bmp, 9, 8, false)
            var hash = 0L
            var bit = 0
            for (y in 0 until 8) {
                for (x in 0 until 8) {
                    val p1 = tiny.getPixel(x, y)
                    val p2 = tiny.getPixel(x + 1, y)
                    val l1 = ((p1 shr 16) and 0xFF) * 3 + ((p1 shr 8) and 0xFF) * 6 + (p1 and 0xFF)
                    val l2 = ((p2 shr 16) and 0xFF) * 3 + ((p2 shr 8) and 0xFF) * 6 + (p2 and 0xFF)
                    if (abs(l1 - l2) > 4 && l1 > l2) {
                        hash = hash or (1L shl bit)
                    }
                    bit++
                }
            }
            tiny.recycle()
            hash
        } catch (_: Throwable) {
            0L
        }
    }

    fun stop() {
        stopInternal(notifyCaller = false)
    }

    private fun stopInternal(notifyCaller: Boolean) {
        active = false
        val cb = if (notifyCaller) onStoppedCallback else null
        onStoppedCallback = null
        try { virtualDisplay?.release() } catch (_: Throwable) {}
        virtualDisplay = null
        try { imageReader?.setOnImageAvailableListener(null, null) } catch (_: Throwable) {}
        try { imageReader?.close() } catch (_: Throwable) {}
        imageReader = null
        try { mediaProjection?.stop() } catch (_: Throwable) {}
        mediaProjection = null
        try { handlerThread?.quitSafely() } catch (_: Throwable) {}
        handlerThread = null
        bgHandler = null
        synchronized(frameLock) {
            try { latestBitmap?.recycle() } catch (_: Throwable) {}
            latestBitmap = null
            latestVisualHash = 0L
            latestFrameTimeMs = 0L
            lastEncodedB64 = null
            lastEncodedSeq = -1L
            frameLock.notifyAll()
        }
        synchronized(cleanZoomLock) {
            try { latestCleanForZoom?.recycle() } catch (_: Throwable) {}
            latestCleanForZoom = null
        }
        cb?.invoke()
    }
}
`;

  const screenCapturePermissionActivityKt = `package com.nawa.autoclick

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle

/**
 * Translucent zero-flicker helper Activity so NawaOverlayService can request
 * MediaProjection live screen streaming consent smoothly on Android 10–14+.
 */
class ScreenCapturePermissionActivity : Activity() {

    private var requested = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) {
            requested = savedInstanceState.getBoolean("requested", false)
        }
        if (!requested) {
            requested = true
            try {
                val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
                val captureIntent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    // Android 14+: default consent dialog to ENTIRE SCREEN instead of "Share a single app"!
                    mgr.createScreenCaptureIntent(
                        android.media.projection.MediaProjectionConfig.createConfigForDefaultDisplay()
                    )
                } else {
                    mgr.createScreenCaptureIntent()
                }
                @Suppress("DEPRECATION")
                startActivityForResult(captureIntent, REQ_CAPTURE)
            } catch (_: Throwable) {
                notifyDenied()
                finish()
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean("requested", requested)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_CAPTURE && resultCode == RESULT_OK && data != null) {
            val svc = Intent(this, NawaOverlayService::class.java).apply {
                action = NawaOverlayService.ACTION_START_LIVE_PROJECTION
                putExtra(NawaOverlayService.EXTRA_PROJECTION_CODE, resultCode)
                putExtra(NawaOverlayService.EXTRA_PROJECTION_DATA, data)
            }
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(svc)
                } else {
                    startService(svc)
                }
            } catch (_: Throwable) {
                try { startService(svc) } catch (_: Throwable) {}
            }
        } else {
            notifyDenied()
        }
        finish()
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
    }

    private fun notifyDenied() {
        try {
            val svc = Intent(this, NawaOverlayService::class.java).apply {
                action = NawaOverlayService.ACTION_LIVE_PROJECTION_DENIED
            }
            startService(svc)
        } catch (_: Throwable) {}
    }

    companion object {
        private const val REQ_CAPTURE = 7104
    }
}
`;

  const imeMethodXml = `<?xml version="1.0" encoding="utf-8"?>
<input-method xmlns:android="http://schemas.android.com/apk/res/android"
    android:settingsActivity="com.nawa.autoclick.MainActivity">
    <subtype
        android:label="العربية / English — نواة"
        android:imeSubtypeLocale="ar"
        android:imeSubtypeMode="keyboard" />
</input-method>
`;

  const visualCursorKt = `package com.nawa.autoclick

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RectF
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.hypot
import kotlin.math.pow

/**
 * Full-screen non-touchable animated cursor overlay inspired by Skydive.
 * - Pre-attached via warmUp() and toggled via setTemporarilyHidden() (NO detach/re-attach lag!)
 *   so the VERY FIRST tap renders immediately from frame 1.
 * - Uses a SystemClock.uptimeMillis() + postOnAnimation loop instead of ValueAnimator so
 *   animations stay 100% visible even if Android animation scale is 0x or battery saver is ON.
 * - Adjusts drawing by getLocationOnScreen() for exact pixel alignment with dispatchGesture.
 */
object NawaVisualCursor {

    private val mainHandler = Handler(Looper.getMainLooper())
    private var attachedWm: WindowManager? = null
    private var cursorView: CursorOverlayView? = null
    private var attachedUsingA11y: Boolean = false
    private var lastX: Float = -1f
    private var lastY: Float = -1f
    private var lastReadyLabel: String = ""
    private val idleClearRunnable = Runnable {
        cursorView?.clearToIdle()
    }

    private fun resolveRealSize(context: Context): Pair<Int, Int> {
        val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val b = wm.maximumWindowMetrics.bounds
                Pair(b.width().coerceAtLeast(1), b.height().coerceAtLeast(1))
            } else {
                val dm = android.util.DisplayMetrics()
                @Suppress("DEPRECATION")
                wm.defaultDisplay.getRealMetrics(dm)
                Pair(dm.widthPixels.coerceAtLeast(1), dm.heightPixels.coerceAtLeast(1))
            }
        } catch (_: Throwable) {
            val dm = context.resources.displayMetrics
            Pair(dm.widthPixels.coerceAtLeast(1), dm.heightPixels.coerceAtLeast(1))
        }
    }

    private fun buildCandidateHosts(fallbackContext: Context): List<Triple<Context, WindowManager, Int>> {
        val list = mutableListOf<Triple<Context, WindowManager, Int>>()
        val a11y = NawaAccessibilityService.instance
        if (a11y != null) {
            val wm = a11y.getSystemService(Context.WINDOW_SERVICE) as WindowManager
            list.add(Triple(a11y, wm, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY))
        }
        val appCtx = fallbackContext.applicationContext
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(appCtx)) {
            val wm = appCtx.getSystemService(Context.WINDOW_SERVICE) as WindowManager
            val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            } else {
                @Suppress("DEPRECATION")
                WindowManager.LayoutParams.TYPE_PHONE
            }
            list.add(Triple(appCtx, wm, type))
        }
        return list
    }

    private fun ensureAttached(context: Context): CursorOverlayView? {
        val hosts = buildCandidateHosts(context)
        if (hosts.isEmpty()) return null

        val primaryWantA11y = hosts[0].third == WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
        val existing = cursorView
        if (existing != null && existing.isAttachedToWindow && attachedUsingA11y == primaryWantA11y) {
            existing.visibility = View.VISIBLE
            return existing
        }
        if (existing != null && existing.isAttachedToWindow && hosts.any { (it.third == WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY) == attachedUsingA11y }) {
            existing.visibility = View.VISIBLE
            return existing
        }
        if (existing != null) {
            detachView()
        }

        val flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN

        for ((hostCtx, wm, winType) in hosts) {
            val lp = WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                winType,
                flags,
                PixelFormat.TRANSLUCENT
            ).apply {
                gravity = Gravity.TOP or Gravity.START
                alpha = 1f
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                }
            }
            val view = CursorOverlayView(hostCtx)
            try {
                wm.addView(view, lp)
                attachedWm = wm
                cursorView = view
                attachedUsingA11y = winType == WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
                return view
            } catch (_: Throwable) {
                // Automatically try the next overlay host (e.g. TYPE_APPLICATION_OVERLAY)
            }
        }
        cursorView = null
        attachedWm = null
        return null
    }

    /**
     * Pre-attaches the cursor surface in INVISIBLE idle mode (mode=0) so Tap #1 renders
     * immediately from frame 1 WITHOUT leaving any pointer visible when Nawa is idle.
     */
    fun warmUp(context: Context) {
        mainHandler.post {
            val view = ensureAttached(context) ?: return@post
            view.visibility = View.VISIBLE
            view.clearToIdle()
        }
    }

    /**
     * Kept for API compatibility: pre-warms silently without showing a resting pointer when idle.
     */
    fun showReady(context: Context, label: String = "") {
        lastReadyLabel = label.take(36)
        warmUp(context)
    }

    /**
     * Immediately hides the cursor graphics while keeping the surface attached for instant next tap.
     */
    fun clearNow(delayMs: Long = 0L) {
        mainHandler.post {
            mainHandler.removeCallbacks(idleClearRunnable)
            if (delayMs > 0L) {
                mainHandler.postDelayed(idleClearRunnable, delayMs)
            } else {
                cursorView?.clearToIdle()
            }
        }
    }

    /**
     * Briefly shows Nawa's cursor pulsing near the active input box while typing char-by-char/word-by-word.
     */
    fun showTyping(context: Context, x: Float, y: Float, label: String) {
        val (rw, rh) = resolveRealSize(context)
        val tx = if (x >= 0f) x else rw * 0.5f
        val ty = if (y >= 0f) y else rh * 0.35f
        lastX = tx
        lastY = ty
        mainHandler.post {
            val view = ensureAttached(context) ?: return@post
            view.visibility = View.VISIBLE
            view.showBadgeOnly(tx, ty, label)
            scheduleIdleClear(1400L)
        }
    }

    /**
     * Hides/shows the cursor visually for screenshots WITHOUT detaching the WindowManager surface.
     */
    fun setTemporarilyHidden(hidden: Boolean) {
        mainHandler.post {
            val v = cursorView ?: return@post
            if (hidden) {
                v.visibility = View.INVISIBLE
            } else {
                v.visibility = View.VISIBLE
                v.invalidate()
            }
        }
    }

    private fun scheduleIdleClear(delayMs: Long = 3200L) {
        mainHandler.removeCallbacks(idleClearRunnable)
        mainHandler.postDelayed(idleClearRunnable, delayMs)
    }

    private fun detachView() {
        val v = cursorView ?: return
        v.stopLoops()
        val wm = attachedWm
        cursorView = null
        attachedWm = null
        try {
            wm?.removeView(v)
        } catch (_: Throwable) {}
    }

    /**
     * Smoothly glides the bold Skydive pointer to (x, y), waits for the first rendered frame so
     * Tap #1 is never missed during surface allocation, flashes an unmistakable target lock +
     * dual expanding ripples, and pauses on the worker thread so every press is watched live.
     */
    fun showTap(context: Context, x: Float, y: Float, label: String = "", waitBeforeTapMs: Long = 760L) {
        val (rw, rh) = resolveRealSize(context)
        val startX = if (lastX >= 0f) lastX else rw * 0.5f
        val startY = if (lastY >= 0f) lastY else rh * 0.72f
        lastX = x
        lastY = y
        val firstFrameLatch = CountDownLatch(1)
        mainHandler.post {
            val view = ensureAttached(context)
            if (view == null) {
                firstFrameLatch.countDown()
                return@post
            }
            view.visibility = View.VISIBLE
            view.animateToTap(startX, startY, x, y, label, waitBeforeTapMs.coerceIn(320L, 1200L), firstFrameLatch)
            scheduleIdleClear(1800L)
        }
        if (Looper.myLooper() != Looper.getMainLooper()) {
            try {
                firstFrameLatch.await(260L, TimeUnit.MILLISECONDS)
            } catch (_: Throwable) {}
            if (waitBeforeTapMs > 0L) {
                try {
                    Thread.sleep(waitBeforeTapMs.coerceIn(320L, 1150L))
                } catch (_: Throwable) {}
            }
        }
    }

    /**
     * Smoothly glides to (x, y) and animates a filling circular hold arc so the user clearly
     * watches every long press in real time.
     */
    fun showLongPress(
        context: Context,
        x: Float,
        y: Float,
        label: String = "ضغط مطوّل",
        holdMs: Long = 780L
    ) {
        val (rw, rh) = resolveRealSize(context)
        val startX = if (lastX >= 0f) lastX else rw * 0.5f
        val startY = if (lastY >= 0f) lastY else rh * 0.72f
        lastX = x
        lastY = y
        val safeHold = holdMs.coerceIn(500L, 3000L)
        val firstFrameLatch = CountDownLatch(1)
        mainHandler.post {
            val view = ensureAttached(context)
            if (view == null) {
                firstFrameLatch.countDown()
                return@post
            }
            view.visibility = View.VISIBLE
            view.animateLongPress(startX, startY, x, y, label, safeHold, firstFrameLatch)
            scheduleIdleClear(safeHold + 2400L)
        }
        if (Looper.myLooper() != Looper.getMainLooper()) {
            try {
                firstFrameLatch.await(260L, TimeUnit.MILLISECONDS)
            } catch (_: Throwable) {}
            try {
                // Wait only for the glide-in so the actual gesture hold overlaps with the filling ring!
                Thread.sleep(360L)
            } catch (_: Throwable) {}
        }
    }

    /**
     * Animates a bright swipe trail from (x1, y1) to (x2, y2).
     */
    fun showSwipe(
        context: Context,
        x1: Float,
        y1: Float,
        x2: Float,
        y2: Float,
        label: String = "",
        durationMs: Long = 540L
    ) {
        lastX = x2
        lastY = y2
        val firstFrameLatch = CountDownLatch(1)
        mainHandler.post {
            val view = ensureAttached(context)
            if (view == null) {
                firstFrameLatch.countDown()
                return@post
            }
            view.visibility = View.VISIBLE
            view.animateSwipe(x1, y1, x2, y2, label, durationMs.coerceIn(280L, 1200L), firstFrameLatch)
            scheduleIdleClear(1400L)
        }
        if (Looper.myLooper() != Looper.getMainLooper()) {
            try {
                firstFrameLatch.await(220L, TimeUnit.MILLISECONDS)
            } catch (_: Throwable) {}
            try {
                Thread.sleep(400L)
            } catch (_: Throwable) {}
        }
    }

    /**
     * Displays a floating status badge near the cursor so every step is visibly narrated on screen.
     */
    fun showStatus(context: Context, label: String, holdMs: Long = 2600L) {
        val (rw, rh) = resolveRealSize(context)
        val cx = if (lastX >= 0f) lastX else rw * 0.5f
        val cy = if (lastY >= 0f) lastY else rh * 0.28f
        mainHandler.post {
            val view = ensureAttached(context) ?: return@post
            view.visibility = View.VISIBLE
            view.showBadgeOnly(cx, cy, label)
            scheduleIdleClear(holdMs.coerceIn(900L, 2600L))
        }
    }

    /**
     * Completely detaches the cursor window (call only on service stop/destroy or user cancel).
     */
    fun hideNow() {
        mainHandler.post {
            mainHandler.removeCallbacks(idleClearRunnable)
            detachView()
        }
    }

    private class CursorOverlayView(context: Context) : View(context) {
        private val density = context.resources.displayMetrics.density
        private fun dp(v: Float): Float = v * density
        private val locOnScreen = IntArray(2)

        private var curX = -100f
        private var curY = -100f
        private var mode = 0 // 0=idle (hidden), 1=tap, 2=swipe, 3=badge, 4=long_press, 5=resting pointer
        private var animStartMs = 0L
        private var moveDurMs = 460L
        private var rippleStartMs = 0L
        private var rippleDurMs = 950L
        private var holdStartMs = 0L
        private var holdDurMs = 780L
        private var holdProgress = 0f
        private var startX = 0f
        private var startY = 0f
        private var targetX = 0f
        private var targetY = 0f
        private var rippleRadius = 0f
        private var rippleAlpha = 0
        private var ripple2Radius = 0f
        private var ripple2Alpha = 0
        private var flashAlpha = 0
        private var labelText = ""
        private var looping = false
        private var pendingFrameLatch: CountDownLatch? = null
        private val pointerPath = Path()

        private val frameRunnable = object : Runnable {
            override fun run() {
                if (!looping || !isAttachedToWindow) {
                    looping = false
                    return
                }
                val now = SystemClock.uptimeMillis()
                var keepGoing = false

                if (mode == 1) {
                    val moveT = ((now - animStartMs).toFloat() / moveDurMs.coerceAtLeast(1L)).coerceIn(0f, 1f)
                    val eased = easeOutCubic(moveT)
                    curX = startX + (targetX - startX) * eased
                    curY = startY + (targetY - startY) * eased
                    if (moveT < 1f) keepGoing = true

                    if (now >= rippleStartMs) {
                        val rt = ((now - rippleStartMs).toFloat() / rippleDurMs.coerceAtLeast(1L)).coerceIn(0f, 1f)
                        rippleRadius = dp(16f) + dp(68f) * easeOutCubic(rt)
                        rippleAlpha = ((1f - rt) * 255f).toInt().coerceIn(0, 255)
                        val rt2 = ((rt - 0.2f) / 0.8f).coerceIn(0f, 1f)
                        ripple2Radius = dp(12f) + dp(46f) * easeOutCubic(rt2)
                        ripple2Alpha = if (rt > 0.2f) ((1f - rt2) * 245f).toInt().coerceIn(0, 245) else 0
                        flashAlpha = if (rt < 0.72f) ((1f - rt / 0.72f) * 210f).toInt().coerceIn(0, 210) else 0
                        if (rt < 1f) keepGoing = true
                    } else {
                        keepGoing = true
                    }
                } else if (mode == 2) {
                    val swT = ((now - animStartMs).toFloat() / moveDurMs.coerceAtLeast(1L)).coerceIn(0f, 1f)
                    val eased = easeOutCubic(swT)
                    curX = startX + (targetX - startX) * eased
                    curY = startY + (targetY - startY) * eased
                    if (swT < 1f) keepGoing = true
                } else if (mode == 4) {
                    val moveT = ((now - animStartMs).toFloat() / moveDurMs.coerceAtLeast(1L)).coerceIn(0f, 1f)
                    val eased = easeOutCubic(moveT)
                    curX = startX + (targetX - startX) * eased
                    curY = startY + (targetY - startY) * eased
                    if (moveT < 1f) keepGoing = true

                    if (now >= holdStartMs) {
                        holdProgress = ((now - holdStartMs).toFloat() / holdDurMs.coerceAtLeast(1L)).coerceIn(0f, 1f)
                        flashAlpha = (90f + 95f * holdProgress).toInt().coerceIn(0, 200)
                        if (holdProgress < 1f) keepGoing = true
                    } else {
                        holdProgress = 0f
                        keepGoing = true
                    }
                }

                invalidate()
                if (keepGoing) {
                    postOnAnimation(this)
                } else {
                    looping = false
                }
            }
        }

        private fun easeOutCubic(t: Float): Float = 1f - (1f - t).pow(3f)

        fun stopLoops() {
            looping = false
            removeCallbacks(frameRunnable)
            pendingFrameLatch?.countDown()
            pendingFrameLatch = null
        }

        fun clearToIdle() {
            stopLoops()
            mode = 0
            curX = -100f
            curY = -100f
            rippleAlpha = 0
            ripple2Alpha = 0
            flashAlpha = 0
            holdProgress = 0f
            labelText = ""
            invalidate()
        }

        fun showResting(x: Float, y: Float) {
            if (x < 0f || y < 0f) {
                clearToIdle()
                return
            }
            stopLoops()
            mode = 5
            curX = x
            curY = y
            rippleAlpha = 0
            ripple2Alpha = 0
            flashAlpha = 0
            holdProgress = 0f
            labelText = ""
            invalidate()
        }

        private fun startLoop() {
            removeCallbacks(frameRunnable)
            looping = true
            postOnAnimation(frameRunnable)
        }

        private val glowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#9914B8A6")
            style = Paint.Style.FILL
        }
        private val flashPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#FFFF453A")
            style = Paint.Style.FILL
        }
        private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#FF2DD4BF")
            style = Paint.Style.STROKE
            strokeWidth = dp(4.5f)
        }
        private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            style = Paint.Style.FILL
        }
        private val dotBorderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#FF0F766E")
            style = Paint.Style.STROKE
            strokeWidth = dp(3.5f)
        }
        private val arrowFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#FF14B8A6")
            style = Paint.Style.FILL
        }
        private val arrowStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            style = Paint.Style.STROKE
            strokeWidth = dp(2.4f)
            strokeJoin = Paint.Join.ROUND
        }
        private val ripplePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#FF5EEAD4")
            style = Paint.Style.STROKE
            strokeWidth = dp(4.5f)
        }
        private val trailPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#EE2DD4BF")
            style = Paint.Style.STROKE
            strokeWidth = dp(7.5f)
            strokeCap = Paint.Cap.ROUND
        }
        private val badgeBgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#F50F172A")
            style = Paint.Style.FILL
        }
        private val badgeStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#FF2DD4BF")
            style = Paint.Style.STROKE
            strokeWidth = dp(2.2f)
        }
        private val holdArcPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#FFF59E0B")
            style = Paint.Style.STROKE
            strokeWidth = dp(6f)
            strokeCap = Paint.Cap.ROUND
        }
        private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            textSize = dp(13.5f)
            isFakeBoldText = true
            textAlign = Paint.Align.CENTER
        }

        fun animateToTap(
            sx: Float,
            sy: Float,
            tx: Float,
            ty: Float,
            label: String,
            durMs: Long,
            frameLatch: CountDownLatch
        ) {
            pendingFrameLatch?.countDown()
            pendingFrameLatch = frameLatch
            mode = 1
            startX = sx
            startY = sy
            targetX = tx
            targetY = ty
            curX = sx
            curY = sy
            rippleRadius = 0f
            rippleAlpha = 0
            ripple2Radius = 0f
            ripple2Alpha = 0
            flashAlpha = 0
            labelText = label.take(40)
            val dist = hypot((tx - sx).toDouble(), (ty - sy).toDouble()).toFloat()
            moveDurMs = if (dist < dp(12f)) 140L else (durMs * 0.62f).toLong().coerceIn(220L, 620L)
            animStartMs = SystemClock.uptimeMillis()
            rippleStartMs = animStartMs + (moveDurMs * 0.72f).toLong()
            rippleDurMs = 950L
            invalidate()
            startLoop()
        }

        fun animateSwipe(
            x1: Float,
            y1: Float,
            x2: Float,
            y2: Float,
            label: String,
            durMs: Long,
            frameLatch: CountDownLatch
        ) {
            pendingFrameLatch?.countDown()
            pendingFrameLatch = frameLatch
            mode = 2
            startX = x1
            startY = y1
            targetX = x2
            targetY = y2
            curX = x1
            curY = y1
            rippleAlpha = 0
            ripple2Alpha = 0
            flashAlpha = 0
            labelText = label.take(40)
            moveDurMs = durMs
            animStartMs = SystemClock.uptimeMillis()
            invalidate()
            startLoop()
        }

        fun animateLongPress(
            sx: Float,
            sy: Float,
            tx: Float,
            ty: Float,
            label: String,
            holdMs: Long,
            frameLatch: CountDownLatch
        ) {
            pendingFrameLatch?.countDown()
            pendingFrameLatch = frameLatch
            mode = 4
            startX = sx
            startY = sy
            targetX = tx
            targetY = ty
            curX = sx
            curY = sy
            rippleAlpha = 0
            ripple2Alpha = 0
            flashAlpha = 0
            holdProgress = 0f
            labelText = label.take(40)
            val dist = hypot((tx - sx).toDouble(), (ty - sy).toDouble()).toFloat()
            moveDurMs = if (dist < dp(12f)) 120L else 320L
            animStartMs = SystemClock.uptimeMillis()
            holdStartMs = animStartMs + moveDurMs
            holdDurMs = holdMs
            invalidate()
            startLoop()
        }

        fun showBadgeOnly(x: Float, y: Float, label: String) {
            stopLoops()
            mode = 3
            curX = x
            curY = y
            rippleAlpha = 0
            ripple2Alpha = 0
            flashAlpha = 0
            holdProgress = 0f
            labelText = label.take(44)
            invalidate()
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            if (mode == 0 || curX < 0f || curY < 0f) return

            // Release worker latch the moment the first frame actually draws!
            pendingFrameLatch?.let {
                it.countDown()
                pendingFrameLatch = null
            }

            getLocationOnScreen(locOnScreen)
            val ox = locOnScreen[0].toFloat()
            val oy = locOnScreen[1].toFloat()
            val drawX = curX - ox
            val drawY = curY - oy

            if (mode == 2) {
                canvas.drawLine(startX - ox, startY - oy, drawX, drawY, trailPaint)
            }

            if (flashAlpha > 0) {
                flashPaint.alpha = flashAlpha
                canvas.drawCircle(drawX, drawY, dp(30f), flashPaint)
            }
            if (rippleAlpha > 0 && rippleRadius > 0f) {
                ripplePaint.alpha = rippleAlpha
                canvas.drawCircle(drawX, drawY, rippleRadius, ripplePaint)
            }
            if (ripple2Alpha > 0 && ripple2Radius > 0f) {
                ripplePaint.alpha = ripple2Alpha
                canvas.drawCircle(drawX, drawY, ripple2Radius, ripplePaint)
            }
            if (mode == 4 && holdProgress > 0f) {
                val r = dp(34f)
                val arcRect = RectF(drawX - r, drawY - r, drawX + r, drawY + r)
                canvas.drawArc(arcRect, -90f, 360f * holdProgress, false, holdArcPaint)
            }

            // Bold Skydive-style target ring + glow + center dot + pointer arrow (softer when resting in mode=5)
            val isResting = mode == 5
            glowPaint.alpha = if (isResting) 82 else 153
            ringPaint.alpha = if (isResting) 190 else 255
            arrowFillPaint.alpha = if (isResting) 215 else 255
            canvas.drawCircle(drawX, drawY, dp(if (isResting) 21f else 28f), glowPaint)
            canvas.drawCircle(drawX, drawY, dp(if (isResting) 15f else 20f), ringPaint)
            canvas.drawCircle(drawX, drawY, dp(if (isResting) 7f else 9.5f), dotPaint)
            canvas.drawCircle(drawX, drawY, dp(if (isResting) 7f else 9.5f), dotBorderPaint)

            pointerPath.reset()
            pointerPath.moveTo(drawX + dp(4f), drawY + dp(4f))
            pointerPath.lineTo(drawX + dp(28f), drawY + dp(19f))
            pointerPath.lineTo(drawX + dp(17f), drawY + dp(21f))
            pointerPath.lineTo(drawX + dp(15f), drawY + dp(32f))
            pointerPath.close()
            canvas.drawPath(pointerPath, arrowFillPaint)
            canvas.drawPath(pointerPath, arrowStrokePaint)

            if (labelText.isNotBlank()) {
                val tw = labelPaint.measureText(labelText)
                val padX = dp(14f)
                val boxW = tw + padX * 2f
                val boxH = dp(33f)
                val viewW = width.toFloat().coerceAtLeast(boxW + dp(16f))
                val cx = drawX.coerceIn(boxW / 2f + dp(8f), viewW - boxW / 2f - dp(8f))
                val topY = if (drawY > dp(105f)) drawY - dp(72f) else drawY + dp(42f)
                val rect = RectF(cx - boxW / 2f, topY, cx + boxW / 2f, topY + boxH)
                canvas.drawRoundRect(rect, dp(16.5f), dp(16.5f), badgeBgPaint)
                canvas.drawRoundRect(rect, dp(16.5f), dp(16.5f), badgeStrokePaint)
                val textY = rect.centerY() - (labelPaint.descent() + labelPaint.ascent()) / 2f
                canvas.drawText(labelText, rect.centerX(), textY, labelPaint)
            }
        }
    }
}
`;

  const inputMethodServiceKt = `package com.nawa.autoclick

import android.content.Context
import android.inputmethodservice.InputMethodService
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.graphics.Color
import android.graphics.drawable.GradientDrawable

/**
 * Lightweight native Android keyboard (InputMethodService) for Nawa.
 * Allows Nawa to type arbitrary Arabic/English text and trigger Search/Enter
 * reliably inside ANY app (YouTube, Chrome, WhatsApp, WebViews, games, etc.)
 * while giving the user one-tap switching back to their normal keyboard.
 */
class NawaInputMethodService : InputMethodService() {

    override fun onCreate() {
        super.onCreate()
        instance = this
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    private var searchButton: Button? = null
    private val resetSearchColorRunnable = Runnable {
        searchButton?.background = makeRoundedBg("#1D4ED8", 10)
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun makeRoundedBg(bgHex: String, radiusDp: Int): GradientDrawable {
        return GradientDrawable().apply {
            setColor(Color.parseColor(bgHex))
            cornerRadius = dp(radiusDp).toFloat()
        }
    }

    override fun onCreateInputView(): View {
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0F172A"))
            setPadding(dp(10), dp(8), dp(10), dp(10))
        }

        val title = TextView(this).apply {
            text = "لوحة نواة الذاتية — للكتابة والضغط على زر البحث تلقائياً"
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 11f
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(6))
        }

        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }

        val switchBtn = makeBtn("تبديل", "#0F766E", 0.9f, "تبديل لوحة المفاتيح") {
            val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
            imm.showInputMethodPicker()
        }
        val searchBtn = makeBtn("🔍 بحث", "#1D4ED8", 1.5f, "بحث") {
            pressSearchKey()
        }
        searchBtn.textSize = 13f
        searchBtn.setTypeface(searchBtn.typeface, android.graphics.Typeface.BOLD)
        searchButton = searchBtn

        val delBtn = makeBtn("⌫", "#334155", 0.65f, "مسح") {
            currentInputConnection?.deleteSurroundingText(1, 0)
        }
        val hideBtn = makeBtn("إخفاء", "#1E293B", 0.8f, "إخفاء لوحة نواة") {
            requestHideSelf(0)
        }

        row.addView(switchBtn)
        row.addView(searchBtn)
        row.addView(delBtn)
        row.addView(hideBtn)

        bar.addView(title)
        bar.addView(row)
        return bar
    }

    private fun makeBtn(
        label: String,
        bgHex: String,
        weight: Float,
        a11yDesc: String,
        onClick: () -> Unit
    ): Button {
        return Button(this).apply {
            text = label
            contentDescription = a11yDesc
            textSize = 11f
            isAllCaps = false
            setTextColor(Color.WHITE)
            background = makeRoundedBg(bgHex, 10)
            setPadding(dp(6), dp(4), dp(6), dp(4))
            layoutParams = LinearLayout.LayoutParams(0, dp(42), weight).apply {
                setMargins(dp(3), 0, dp(3), 0)
            }
            setOnClickListener { onClick() }
        }
    }

    private fun highlightSearchPulse() {
        val btn = searchButton ?: return
        btn.post {
            btn.removeCallbacks(resetSearchColorRunnable)
            btn.background = makeRoundedBg("#14B8A6", 10)
            btn.postDelayed(resetSearchColorRunnable, 420L)
        }
    }

    fun commitTextAndMaybeSubmit(text: String, submit: Boolean): Boolean {
        val ic = currentInputConnection ?: return false
        val clean = text
        if (clean.isEmpty()) return false
        val useWords = clean.length > 36
        var anyOk = false
        if (useWords) {
            val parts = clean.split(" ")
            for (idx in parts.indices) {
                val chunk = if (idx < parts.lastIndex) "\${parts[idx]} " else parts[idx]
                if (ic.commitText(chunk, 1)) anyOk = true
                try { Thread.sleep(135L) } catch (_: Throwable) {}
            }
        } else {
            var i = 0
            val perCharMs = (1900L / clean.length.coerceAtLeast(1)).coerceIn(48L, 88L)
            while (i < clean.length) {
                val cp = clean.codePointAt(i)
                val step = Character.charCount(cp)
                val ch = clean.substring(i, i + step)
                if (ic.commitText(ch, 1)) anyOk = true
                i += step
                try { Thread.sleep(perCharMs) } catch (_: Throwable) {}
            }
        }
        if (anyOk && submit) {
            try { Thread.sleep(360L) } catch (_: Throwable) {}
            pressSearchKey()
        }
        return anyOk
    }

    /**
     * Triggers the magnifying-glass Search IME action directly (with GO/SEND/DONE/ENTER fallback).
     */
    fun pressSearchKey(): Boolean {
        val ic = currentInputConnection ?: return false
        highlightSearchPulse()
        val imeAction = currentInputEditorInfo?.imeOptions?.and(EditorInfo.IME_MASK_ACTION)
            ?: EditorInfo.IME_ACTION_UNSPECIFIED
        val performed = if (imeAction == EditorInfo.IME_ACTION_SEARCH) {
            ic.performEditorAction(EditorInfo.IME_ACTION_SEARCH)
        } else {
            ic.performEditorAction(EditorInfo.IME_ACTION_SEARCH) ||
                when (imeAction) {
                    EditorInfo.IME_ACTION_GO,
                    EditorInfo.IME_ACTION_SEND,
                    EditorInfo.IME_ACTION_DONE,
                    EditorInfo.IME_ACTION_NEXT -> ic.performEditorAction(imeAction)
                    else -> ic.performEditorAction(EditorInfo.IME_ACTION_GO)
                }
        }
        if (!performed) {
            ic.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER))
            ic.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ENTER))
        }
        return true
    }

    fun pressEnterOrSearch(): Boolean {
        return pressSearchKey()
    }

    companion object {
        @Volatile
        var instance: NawaInputMethodService? = null
    }
}
`;

  return [
    { path: 'settings.gradle.kts', content: settingsGradle },
    { path: 'build.gradle.kts', content: rootBuildGradle },
    { path: 'gradle.properties', content: gradleProps },
    { path: 'app/build.gradle.kts', content: appBuildGradle },
    { path: 'app/proguard-rules.pro', content: proguardRules },
    { path: 'app/src/main/AndroidManifest.xml', content: manifestXml },
    { path: 'app/src/main/res/xml/nawa_accessibility_config.xml', content: accessibilityConfigXml },
    { path: 'app/src/main/res/values/strings.xml', content: stringsXml },
    { path: 'app/src/main/res/values/themes.xml', content: themesXml },
    { path: 'app/src/main/java/com/nawa/autoclick/BridgeConfig.kt', content: bridgeConfigKt },
    { path: 'app/src/main/java/com/nawa/autoclick/NawaAccessibilityService.kt', content: accessibilityServiceKt },
    { path: 'app/src/main/java/com/nawa/autoclick/NawaOverlayService.kt', content: overlayServiceKt },
    { path: 'app/src/main/java/com/nawa/autoclick/NawaLiveScreenCapture.kt', content: liveScreenCaptureKt },
    { path: 'app/src/main/java/com/nawa/autoclick/ScreenCapturePermissionActivity.kt', content: screenCapturePermissionActivityKt },
    { path: 'app/src/main/java/com/nawa/autoclick/MainActivity.kt', content: mainActivityKt },
    { path: 'app/src/main/java/com/nawa/autoclick/NawaInputMethodService.kt', content: inputMethodServiceKt },
    { path: 'app/src/main/java/com/nawa/autoclick/NawaVisualCursor.kt', content: visualCursorKt },
    { path: 'app/src/main/res/xml/nawa_ime_method.xml', content: imeMethodXml },
    { path: '.github/workflows/build-apk.yml', content: githubWorkflowYml },
    { path: 'README.md', content: readmeMd },
  ];
}

function getRequestBaseUrl(req: Request): string {
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000');
  const safeHost = rawHost.replace(/[^a-zA-Z0-9.:-]/g, '');
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim() === 'http' ? 'http' : 'https';
  return `${proto}://${safeHost}`;
}

export function registerAndroidApkProjectRoutes(app: Express): void {
  app.get('/api/android-app/info', (req: Request, res: Response) => {
    const baseUrl = resolvePreferredServerUrl(getRequestBaseUrl(req));
    const files = buildAndroidApkProjectFiles(baseUrl);
    res.json({
      ok: true,
      serverUrl: baseUrl,
      serverBuildId: SERVER_BUILD_ID,
      downloadZipUrl: '/api/android-app/nawa-android-apk-project.zip',
      fileCount: files.length,
      files: files.map((f) => f.path),
      requiresTermux: false,
      requiresAdb: false,
      requiresShizuku: false,
      oneTimeSetup: 'فعّل «نواة — تحكم ذاتي» مرة واحدة فقط في إعدادات تسهيل الاستخدام بعد تثبيت الـ APK.',
    });
  });

  app.get('/api/android-app/nawa-android-apk-project.zip', (req: Request, res: Response) => {
    const baseUrl = getRequestBaseUrl(req);
    const files = buildAndroidApkProjectFiles(baseUrl);
    const zipBuf = buildZipBuffer(files);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Length', String(zipBuf.length));
    res.setHeader('Content-Disposition', 'attachment; filename="nawa-android-apk-project.zip"');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(zipBuf);
  });

  app.get('/api/android-app/file', (req: Request, res: Response) => {
    const reqPath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
    const baseUrl = getRequestBaseUrl(req);
    const files = buildAndroidApkProjectFiles(baseUrl);
    const found = files.find((f) => f.path === reqPath);
    if (!found) {
      res.status(404).json({ ok: false, error: 'الملف غير موجود داخل مشروع أندرويد.' });
      return;
    }
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(found.content);
  });
}
