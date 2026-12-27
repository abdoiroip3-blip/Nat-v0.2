package com.nawa.autoclick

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
