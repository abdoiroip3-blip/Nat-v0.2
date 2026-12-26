package com.nawa.autoclick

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
                val b = wm.currentWindowMetrics.bounds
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
