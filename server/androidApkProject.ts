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
            android:foregroundServiceType="specialUse">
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
    android:canRetrieveWindowContent="true"
    android:description="@string/accessibility_service_description"
    android:notificationTimeout="120" />
`;

  const stringsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">نواة</string>
    <string name="accessibility_service_label">نواة — خريطة العناصر</string>
    <string name="accessibility_service_description">يسمح لنواة بقراءة خريطة عناصر الشاشة النصية وتنفيذ الأوامر الحرفية عبر أفعال إمكانية الوصول فقط عند طلبك المباشر، بدون تصوير الشاشة وبدون لمس عشوائي.</string>
    <string name="enable_accessibility_title">تفعيل خريطة العناصر لمرة واحدة</string>
    <string name="enable_accessibility_body">لتتمكن نواة في سكاي دايف من قراءة أسماء الأزرار والحقول وتنفيذ أمرك الحرفي فقط (بدون تصوير الشاشة)، فعّل خيار «نواة — خريطة العناصر» في إعدادات تسهيل الاستخدام.</string>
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
        return false
    }

    fun setVisionAlwaysOn(context: Context, enabled: Boolean) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_VISION_ALWAYS_ON, false)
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
        val screenHash = sha1Short("$resolvedPkg|\${fingerprintBuilder}")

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
                    ?: return resultFail("not_found", "لم أجد العنصر «\${ref.label}» ($targetId) حياً الآن — لم أنفّذ بديلاً.")
                val ok = performClickOnNodeOrAncestor(node, longClick = false)
                if (ok) {
                    resultOk("تم الضغط على «\${label.ifEmpty { ref.label }}» ($targetId).")
                } else {
                    resultFail("action_failed", "تعذّر تنفيذ الضغط على «\${ref.label}» ($targetId).")
                }
            }

            "LONG_PRESS_NODE" -> {
                val targetId = step.optString("targetId").trim().uppercase()
                val label = step.optString("label").trim()
                val ref = elementRefs[targetId]
                    ?: return resultFail("not_found", "العنصر $targetId لم يعد موجوداً في خريطة الشاشة.")
                val node = findLiveNodeForRef(ref)
                    ?: return resultFail("not_found", "لم أجد العنصر «\${ref.label}» ($targetId) حياً الآن — لم أنفّذ بديلاً.")
                val ok = performClickOnNodeOrAncestor(node, longClick = true)
                if (ok) {
                    resultOk("تم الضغط المطوّل على «\${label.ifEmpty { ref.label }}» ($targetId).")
                } else {
                    resultFail("action_failed", "تعذّر تنفيذ الضغط المطوّل على «\${ref.label}» ($targetId).")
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
                    resultOk("تمت كتابة «\${textToWrite.take(40)}» في $targetId.")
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
                val id = "E\${out.size + 1}"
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

  const readmeMd = `# تطبيق نواة الأصلي لأندرويد (Skydive v2 — خريطة العناصر والتنفيذ الحرفي)

يعتمد وضع سكاي دايف على نظامين جديدين بالكامل بدلاً من تصوير الشاشة ونظام النقر الإحداثي السابق:
1. **خريطة الشاشة الهيكلية (Screen-Map Index)**: يقرأ أسماء الأزرار والحقول والعناصر المرئية كنص منظم (E1, E2, ...) مباشرةً عبر تسهيل الاستخدام بدون أي لقطات شاشة أو MediaProjection.
2. **محرّك خطط الأوامر الحرفية (Literal Command Plan Executor)**: يحوّل أمر المستخدم الحرفي إلى خطة خطوة واحدة فقط ويتأكد منها برمجياً قبل تنفيذها عبر أفعال تسهيل الاستخدام الأصلية (ACTION_CLICK / ACTION_LONG_CLICK / ACTION_SET_TEXT / ACTION_SCROLL / performGlobalAction).
`;

  const overlayServiceKt = `package com.nawa.autoclick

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
            tts?.speak(text.take(180), TextToSpeech.QUEUE_FLUSH, null, "nawa_sd_\${System.currentTimeMillis()}")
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
                            "الخادم أعاد خطأ (\${respHttp.code}) — لم أنفّذ أي إجراء."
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
            setReplyAndSpeak("توقفت بأمان: \${t.message?.take(60) ?: "خطأ غير متوقع"}")
        } finally {
            updateBusyState(false)
        }
    }

    // --- On-Device Literal Command Engine (mirrors server/skydiveCommandEngine.ts) ---

    private fun normalizeText(raw: String): String {
        return raw.lowercase(Locale.ROOT)
            .replace(Regex("[\\\\u200B-\\\\u200F\\\\u202A-\\\\u202E\\\\u2066-\\\\u2069\\\\uFEFF\\\\u00A0]"), " ")
            .replace(Regex("[\\"'«»“”‘’]"), "")
            .replace(Regex("[أإآ]"), "ا")
            .replace("ة", "ه")
            .replace("ى", "ي")
            .replace(Regex("[\\\\u064B-\\\\u0652]"), "")
            .replace(Regex("[^\\\\p{L}\\\\p{N}\\\\s._:-]+"), " ")
            .replace(Regex("\\\\s+"), " ")
            .trim()
    }

    private fun stripLeadingDefinite(raw: String): String {
        return raw
            .replace(Regex("^(?:زر|ايقونه|خيار|قائمه|تبويب|عنصر|كلمه|رابط|تطبيق|برنامج|لعبه|الزر|الايقونه|الخيار|التطبيق|البرنامج|اللعبه)\\\\s+", RegexOption.IGNORE_CASE), "")
            .replace(Regex("^ال(?=\\\\S{2,})"), "")
            .trim()
    }

    private fun isNonActionOrNegated(rawPrompt: String): Boolean {
        val trimmed = rawPrompt.trim()
        val p = normalizeText(trimmed)
        if (p.isEmpty()) return true

        if (Regex("^(?:توقف|توقفي|قف|قفي|اقف|وقف|وقفي|خلاص|بس|الغاء|الغي|لا\\\\s+تعمل\\\\s+شيء|لا\\\\s+تسوي\\\\s+شي|stop|cancel|halt)$", RegexOption.IGNORE_CASE).matches(p)) {
            return true
        }
        if (Regex("^(?:لا|مش|مو|ما|بدون|ممنوع)\\\\s+(?:تضغط|تضغطي|تدوس|تدوسي|تنقر|تنقري|تكبس|تكبسي|تفتح|تفتحي|تشغل|تشغلي|تبحث|تبحثي|تدور|تدوري|تنزل|تنزلي|تطلع|تطلعي|تمرر|تمرري|تسحب|تسحبي|تكتب|تكتبي|ترسل|ترسلي|تحذف|تحذفي|تثبت|تثبتي|تحدث|تحدثي|تقفل|تقفلي|ترجع|ترجعي|تسوي|تعمل|تروح|تروحي)", RegexOption.IGNORE_CASE).containsMatchIn(p)) {
            return true
        }
        if (Regex("^(?:do\\\\s+not|don't|dont|never)\\\\s+(?:tap|click|press|open|launch|search|scroll|swipe|type|send|delete|install|update|lock)", RegexOption.IGNORE_CASE).containsMatchIn(trimmed)) {
            return true
        }
        val hasQuestion = trimmed.contains('؟') || trimmed.contains('?') ||
            Regex("^(?:ما\\\\s+هو|ما\\\\s+هي|ماذا|وش\\\\b|ايش|ليش|لماذا|كيف|هل\\\\s+|اشرح|وضح|what\\\\s+is|why\\\\s+|how\\\\s+|explain\\\\s+)", RegexOption.IGNORE_CASE).containsMatchIn(p)
        val hasImperative = Regex("(?:^|\\\\s)(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري|اكبس|اكبسي|افتح|افتحي|شغل|شغلي|انزل|انزلي|اطلع|اطلعي|مرر|مرري|اسحب|اسحبي|اكتب|اكتبي|ارجع|ارجعي|اقفل|اقفلي|tap|click|press|open|launch|scroll|swipe|type)(?:\\\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(p)
        return hasQuestion && !hasImperative
    }

    private fun splitExplicitClauses(rawPrompt: String): List<String> {
        val clean = rawPrompt.trim()
        if (clean.isEmpty()) return emptyList()
        val parts = clean
            .split(Regex("\\\\s+(?:ثم|وبعدين|وبعدها|بعد\\\\s+ذلك|بعدين|بعدها|then|and\\\\s+then|after\\\\s+that)\\\\s+", RegexOption.IGNORE_CASE))
            .map { it.trim() }
            .filter { it.isNotEmpty() }
        if (parts.size > 1) return parts

        val waParts = clean
            .split(Regex("\\\\s+و(?=(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري|اكبس|اكبسي|اكتب|اكتبي|افتح|افتحي|شغل|شغلي|انزل|انزلي|اطلع|اطلعي|مرر|مرري|اسحب|اسحبي|ارجع|ارجعي|اقفل|اقفلي)\\\\b)", RegexOption.IGNORE_CASE))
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
            Regex("^(?:رجوع|ارجع|ارجعي|للخلف|back|go\\\\s+back)$", RegexOption.IGNORE_CASE).matches(p) -> "back" to "أنفّذ الرجوع للخلف."
            Regex("^(?:الرئيسيه|الشاشه\\\\s+الرئيسيه|الهوم|home|go\\\\s+home)$", RegexOption.IGNORE_CASE).matches(p) -> "home" to "أنتقل إلى الشاشة الرئيسية."
            Regex("^(?:التطبيقات\\\\s+المفتوحه|الحديثه|المهام|recents)$", RegexOption.IGNORE_CASE).matches(p) -> "recents" to "أفتح التطبيقات المفتوحة."
            Regex("^(?:اقفل|اقفلي|قفل)\\\\s+(?:ال)?شاشه$|^lock\\\\s+screen$", RegexOption.IGNORE_CASE).matches(p) -> "lock" to "أقفل الشاشة الآن."
            Regex("^(?:(?:افتح|افتحي|open)\\\\s+)?(?:ال)?(?:اعدادات|ضبط|settings)$", RegexOption.IGNORE_CASE).matches(p) -> "settings" to "أفتح الإعدادات."
            Regex("^(?:(?:افتح|افتحي|open)\\\\s+)?(?:الضبط\\\\s+السريع|الاختصارات|quick\\\\s+settings)$", RegexOption.IGNORE_CASE).matches(p) -> "quick_settings" to "أفتح الضبط السريع."
            Regex("^(?:(?:افتح|افتحي|open)\\\\s+)?(?:درج\\\\s+التطبيقات|قائمه\\\\s+التطبيقات|كل\\\\s+التطبيقات|app\\\\s+drawer|all\\\\s+apps)$", RegexOption.IGNORE_CASE).matches(p) -> "app_drawer" to "أفتح قائمة التطبيقات."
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
            Regex("^(?:(?:انزل|انزلي|مرر|مرري|اسحب|اسحبي)\\\\s*(?:لي\\\\s*)?(?:للاسفل|الاسفل|اسفل|لتحت|تحت)|scroll\\\\s*down|تحت|للاسفل)$", RegexOption.IGNORE_CASE).matches(p) -> "down" to "أمرر للأسفل مرة واحدة."
            Regex("^(?:(?:اطلع|اطلعي|مرر|مرري|اسحب|اسحبي)\\\\s*(?:لي\\\\s*)?(?:للاعلى|الاعلى|اعلى|لفوق|فوق)|scroll\\\\s*up|فوق|للاعلى)$", RegexOption.IGNORE_CASE).matches(p) -> "up" to "أمرر للأعلى مرة واحدة."
            Regex("^(?:(?:مرر|مرري|اسحب|اسحبي|روح|روحي)\\\\s*(?:لي\\\\s*)?(?:لليمين|اليمين|يمين)|scroll\\\\s*right|لليمين|يمين)$", RegexOption.IGNORE_CASE).matches(p) -> "right" to "أمرر لليمين مرة واحدة."
            Regex("^(?:(?:مرر|مرري|اسحب|اسحبي|روح|روحي)\\\\s*(?:لي\\\\s*)?(?:لليسار|اليسار|يسار)|scroll\\\\s*left|لليسار|يسار)$", RegexOption.IGNORE_CASE).matches(p) -> "left" to "أمرر لليسار مرة واحدة."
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
        val typeMatch = Regex("^(?:اكتب|اكتبي|type)\\\\s+(.+)$", RegexOption.IGNORE_CASE).find(trimmed)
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
                    "أكتب «\${exactText.take(40)}».",
                    JSONObject().put("op", "SET_TEXT").put("targetId", tid).put("text", exactText),
                    emptyList()
                )
            }
            val names = editables.take(4).joinToString("، ") { it.optString("label").take(22) }
            return LocalCompileResult("ambiguous", "يوجد أكثر من حقل كتابة ($names) — حدد الحقل المطلوب.", null, emptyList())
        }

        // 4. Explicit long press
        val longPressMatch = Regex("^(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري)\\\\s+(?:ضغطا?\\\\s+)?(?:مطولا?|طويلا?|مطوّلا?)\\\\s+(?:على|علي)?\\\\s*(.+)$|^long\\\\s+press\\\\s+(?:on\\\\s+)?(.+)$", RegexOption.IGNORE_CASE).find(trimmed)
        if (longPressMatch != null) {
            val targetLabel = longPressMatch.groupValues[1].ifEmpty { longPressMatch.groupValues[2] }.trim()
            return resolveElementPress(targetLabel, elements, longPress = true)
        }

        // 5. Explicit press
        val pressMatch = Regex("^(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري|اكبس|اكبسي|كليك|tap|click|press)(?:\\\\s+(?:على|علي|on))?\\\\s+(.+)$", RegexOption.IGNORE_CASE).find(trimmed)
        if (pressMatch != null) {
            val targetLabel = pressMatch.groupValues[1].trim()
            return resolveElementPress(targetLabel, elements, longPress = false)
        }

        // 6. Explicit app launch (or on-screen element with exact label)
        val openMatch = Regex("^(?:افتح|افتحي|شغل|شغلي|open|launch)(?:\\\\s+(?:لي|تطبيق|برنامج|لعبه))?\\\\s+(.+)$", RegexOption.IGNORE_CASE).find(trimmed)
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
            val flagStr = if (flags.isNotEmpty()) "|\${flags.joinToString(",")}" else ""
            mapLines.append(e.optString("id"))
                .append(" [")
                .append(e.optString("kind"))
                .append(flagStr)
                .append("] ")
                .append(e.optString("label").take(60))
                .append("\\n")
        }
        val appsLines = StringBuilder()
        val appsLimit = installedApps.length().coerceAtMost(60)
        for (i in 0 until appsLimit) {
            val a = installedApps.getJSONObject(i)
            if (i > 0) appsLines.append(" | ")
            appsLines.append(a.optString("label")).append("=").append(a.optString("packageName"))
        }

        val plannerPrompt = buildString {
            append("أعد JSON فقط بدون أي نص أو شرح إضافي ولا تستدعِ أي أداة.\\n")
            append("ممنوع استخدام أي إحداثيات (x/y) وممنوع إضافة أي خطوة خارج أمر المستخدم الحرفي.\\n")
            append("أمر المستخدم: \\"").append(command.take(260)).append("\\"\\n")
            append("العناصر الظاهرة:\\n")
            if (mapLines.isNotEmpty()) append(mapLines.toString()) else append("(لا توجد عناصر)\\n")
            if (appsLines.isNotEmpty()) {
                append("التطبيقات المثبتة: ").append(appsLines.toString()).append("\\n")
            }
            append("أعد خطوة واحدة فقط من الصيغ:\\n")
            append("{\\"steps\\":[{\\"op\\":\\"PRESS_NODE\\",\\"targetId\\":\\"E#\\"}]}\\n")
            append("{\\"steps\\":[{\\"op\\":\\"LONG_PRESS_NODE\\",\\"targetId\\":\\"E#\\"}]}\\n")
            append("{\\"steps\\":[{\\"op\\":\\"SET_TEXT\\",\\"targetId\\":\\"E#\\",\\"text\\":\\"...\\"}]}\\n")
            append("{\\"steps\\":[{\\"op\\":\\"SCROLL_DIR\\",\\"direction\\":\\"down|up|left|right\\"}]}\\n")
            append("{\\"steps\\":[{\\"op\\":\\"OPEN_APP\\",\\"packageName\\":\\"pkg\\"}]}\\n")
            append("{\\"steps\\":[{\\"op\\":\\"SYSTEM_ACTION\\",\\"name\\":\\"back|home|recents|lock|settings|quick_settings|app_drawer\\"}]}\\n")
            append("أو إذا كان الأمر منفياً أو سؤالاً أو غير موجود: {\\"steps\\":[{\\"op\\":\\"NO_OP\\",\\"reason\\":\\"...\\"}]}")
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
            .replace(Regex("\`\`\`(?:json)?", RegexOption.IGNORE_CASE), "")
            .replace("\`\`\`", "")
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
        val allowsSys = Regex("(?:رجوع|ارجع|الرئيسيه|الهوم|المهام|الحديثه|اقفل|قفل|اعدادات|ضبط|درج|قائمه\\\\s+التطبيقات|back|home|recents|lock|settings)", RegexOption.IGNORE_CASE).containsMatchIn(p)
        val allowsLong = Regex("(?:مطول|طويل|مطوّل|long\\\\s+press)", RegexOption.IGNORE_CASE).containsMatchIn(p)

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
                        "أكتب «\${txt.take(40)}».",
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
    { path: 'app/src/main/java/com/nawa/autoclick/MainActivity.kt', content: mainActivityKt },
    { path: 'app/src/main/java/com/nawa/autoclick/NawaInputMethodService.kt', content: inputMethodServiceKt },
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
