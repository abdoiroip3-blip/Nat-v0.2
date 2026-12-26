package com.nawa.autoclick

import android.content.Context

object BridgeConfig {
    const val DEFAULT_NAWA_URL: String = "https://ais-pre-v4ewsjawkok76flygn7ae6-486542500684.europe-west2.run.app"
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
            lower.contains("ais-pre-nfft5q33d26gnenmwaqxym-117938212701")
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
