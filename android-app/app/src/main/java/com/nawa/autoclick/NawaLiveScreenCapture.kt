package com.nawa.autoclick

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
            val boxRegex = Regex("\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]")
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
     * Waits for a fresh live frame newer than `afterSeq` (or returns latest live frame if fresh enough)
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
