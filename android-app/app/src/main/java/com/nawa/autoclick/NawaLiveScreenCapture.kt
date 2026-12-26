package com.nawa.autoclick

import android.content.Context
import android.graphics.Bitmap
import android.graphics.PixelFormat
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
    @Volatile private var onStoppedCallback: (() -> Unit)? = null

    fun isActive(): Boolean = active && mediaProjection != null && virtualDisplay != null

    fun getLatestFrameSeq(): Long = frameSeq

    fun getLatestVisualHash(): Long = latestVisualHash

    fun getLatestFrameAgeMs(): Long {
        val ts = latestFrameTimeMs
        return if (ts <= 0L) Long.MAX_VALUE else (System.currentTimeMillis() - ts).coerceAtLeast(0L)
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

            val wm = appCtx.getSystemService(Context.WINDOW_SERVICE) as WindowManager
            val metrics = DisplayMetrics()
            @Suppress("DEPRECATION")
            wm.defaultDisplay.getRealMetrics(metrics)
            val realW = metrics.widthPixels.coerceAtLeast(360)
            val realH = metrics.heightPixels.coerceAtLeast(640)
            val density = metrics.densityDpi.coerceAtLeast(160)

            // Crisp up to 1080p scale for tiny corner Arabic/English buttons & video thumbnails
            val maxEdge = 1080f
            val scale = if (realW > maxEdge) maxEdge / realW.toFloat() else 1f
            val outW = ((realW * scale).toInt() / 2 * 2).coerceAtLeast(360)
            val outH = ((realH * scale).toInt() / 2 * 2).coerceAtLeast(640)
            captureWidth = outW
            captureHeight = outH

            val reader = ImageReader.newInstance(outW, outH, PixelFormat.RGBA_8888, 3)
            imageReader = reader

            projection.registerCallback(object : MediaProjection.Callback() {
                override fun onStop() {
                    stopInternal(notifyCaller = true)
                }
            }, handler)

            reader.setOnImageAvailableListener({ ir ->
                val img = try { ir.acquireLatestImage() } catch (_: Throwable) { null } ?: return@setOnImageAvailableListener
                try {
                    val planes = img.planes
                    if (planes.isEmpty()) return@setOnImageAvailableListener
                    val plane = planes[0]
                    val buffer = plane.buffer
                    val pixelStride = plane.pixelStride
                    val rowStride = plane.rowStride
                    val w = img.width
                    val h = img.height
                    if (w <= 0 || h <= 0 || pixelStride <= 0) return@setOnImageAvailableListener
                    val rowPadding = rowStride - pixelStride * w
                    val paddedW = w + (rowPadding / pixelStride).coerceAtLeast(0)
                    val fullBmp = Bitmap.createBitmap(paddedW, h, Bitmap.Config.ARGB_8888)
                    fullBmp.copyPixelsFromBuffer(buffer)
                    val cleanBmp = if (paddedW != w) {
                        val cropped = Bitmap.createBitmap(fullBmp, 0, 0, w, h)
                        fullBmp.recycle()
                        cropped
                    } else {
                        fullBmp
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

            val vd = projection.createVirtualDisplay(
                "NawaSkydiveLive",
                outW,
                outH,
                density,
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
     * Waits for a fresh live frame newer than `afterSeq` (or returns latest live frame if fresh enough)
     * and encodes it as a crisp JPEG Base64 string.
     */
    fun captureFreshFrameBase64(
        afterSeq: Long = -1L,
        maxW: Int = 1080,
        quality: Int = 85,
        timeoutMs: Long = 650L
    ): String? {
        if (!isActive()) return null
        val deadline = System.currentTimeMillis() + timeoutMs.coerceIn(120L, 2000L)
        var bmpCopy: Bitmap? = null
        var pickedSeq = -1L
        synchronized(frameLock) {
            while (isActive()) {
                val curBmp = latestBitmap
                val freshEnough = if (afterSeq >= 0L) {
                    frameSeq > afterSeq && curBmp != null
                } else {
                    curBmp != null && getLatestFrameAgeMs() < 900L
                }
                if (freshEnough && curBmp != null && !curBmp.isRecycled) {
                    bmpCopy = try { curBmp.copy(Bitmap.Config.ARGB_8888, false) } catch (_: Throwable) { null }
                    pickedSeq = frameSeq
                    break
                }
                val remaining = deadline - System.currentTimeMillis()
                if (remaining <= 0L) {
                    if (curBmp != null && !curBmp.isRecycled) {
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
            val now = System.currentTimeMillis()
            val cached = lastEncodedB64
            if (pickedSeq == lastEncodedSeq && cached != null && (now - lastEncodeMs) < 160L) {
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
            val out = ByteArrayOutputStream()
            scaled.compress(Bitmap.CompressFormat.JPEG, quality.coerceIn(60, 95), out)
            scaled.recycle()
            val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
            lastEncodedB64 = b64
            lastEncodedSeq = pickedSeq
            lastEncodeMs = now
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
        cb?.invoke()
    }
}
