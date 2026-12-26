package com.nawa.autoclick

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
                val chunk = if (idx < parts.lastIndex) "${parts[idx]} " else parts[idx]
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
