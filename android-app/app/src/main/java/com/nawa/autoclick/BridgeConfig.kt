package com.nawa.autoclick

import android.content.Context

object BridgeConfig {
    const val DEFAULT_NAWA_URL: String = "https://ais-pre-v4ewsjawkok76flygn7ae6-486542500684.europe-west2.run.app"
    private const val PREFS_NAME = "nawa_bridge_prefs"
    private const val KEY_SERVER_URL = "server_url"

    fun getServerUrl(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val saved = prefs.getString(KEY_SERVER_URL, null)?.trim()?.trimEnd('/')
        return if (!saved.isNullOrEmpty() && (saved.startsWith("http://") || saved.startsWith("https://"))) {
            saved
        } else {
            DEFAULT_NAWA_URL.trimEnd('/')
        }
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
}
