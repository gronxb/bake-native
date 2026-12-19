package com.bakenative

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Canvas
import android.text.TextUtils
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.CheckBox
import android.widget.CompoundButton
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.RadioButton
import android.widget.SeekBar
import android.widget.Spinner
import android.widget.Switch
import android.widget.TextView
import org.json.JSONObject
import kotlin.math.max

class BakeSwitchView(context: Context) : Switch(context), BakeFramedView {
    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0
    private var suppressChange = false

    fun applySwitch(checked: Boolean, disabled: Boolean) {
        isEnabled = !disabled
        if (isChecked != checked) {
            suppressChange = true
            isChecked = checked
            suppressChange = false
        }
    }

    fun setToggleHandler(listener: ((Boolean) -> Unit)?) {
        if (listener == null) {
            setOnCheckedChangeListener(null)
        } else {
            setOnCheckedChangeListener { _, isNowChecked ->
                if (!suppressChange) listener(isNowChecked)
            }
        }
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        if (frameL == l && frameT == t && frameR == r && frameB == b && width == (r - l) && height == (b - t)) return
        frameL = l; frameT = t; frameR = r; frameB = b
        measure(
            MeasureSpec.makeMeasureSpec(max(0, r - l), MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(max(0, b - t), MeasureSpec.EXACTLY),
        )
        layout(l, t, r, b)
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        if (alpha != opacity) alpha = opacity
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
    }
}

/**
 * Polymorphic native Android control container for `VIEW_KIND_CONTROL`:
 * Switch (`Toggle`), CheckBox (`Checkbox`), SeekBar (`Slider`), Spinner (`Select`/`Picker`),
 * indeterminate ProgressBar (`ActivityIndicator`), and horizontal ProgressBar (`Progress`/`Meter`).
 */
class BakeControlView(context: Context) : FrameLayout(context), BakeFramedView {
    private val boxBackground = BakeBoxDrawable()

    /** Each side's border width, px, when they differ (after `applyVisual`). */
    internal fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) =
        boxBackground.applyBorderWidths(top, right, bottom, left)

    companion object {
        const val KIND_NONE = 0
        const val KIND_TOGGLE = 1
        const val KIND_CHECKBOX = 2
        const val KIND_SLIDER = 3
        const val KIND_SELECT = 4
        const val KIND_PROGRESS = 5
        const val KIND_SPINNER = 6
        const val KIND_METER = 7
        const val KIND_RADIO = 12

        /** Whether a control at CSS `opacity` is invisible (drawn through nothing, not alpha 0). */
        internal fun drawsNothingAt(opacity: Float): Boolean = opacity < 0.01f
    }

    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0
    private var activeKind = -1
    private var childControl: View? = null
    private var suppressEvents = false
    private var controlApplyGeneration = 0

    /** Live checked state of the inner CompoundButton (`CheckBox`/`RadioButton`/`Switch`), if any. */
    internal val isControlChecked: Boolean?
        get() = (childControl as? CompoundButton)?.isChecked

    private var sliderMin = 0.0
    private var sliderMax = 100.0
    private var sliderStep = 0.0
    private var selectValues = ArrayList<String>()
    private var selectLabels = ArrayList<String>()
    private var pendingSelectValue: String? = null

    /**
     * A select whose box is the author's (`appearance: none` or author paint) shows the label the
     * core sends as text over the author's box; the platform spinner stays, invisible, for the
     * picker on tap. `null` for any other control.
     */
    internal var authorLabel: BakeText? = null
        private set

    /** The spinner's CSS `color` (RN ActivityIndicator `color`), kept for a spinner made after it arrives. */
    private var spinnerArgb = 0

    /** Tints the spinner in its CSS `color`, which the core sends as a text meta with no text. */
    internal fun applySpinnerColor(argb: Int) {
        spinnerArgb = argb
        val bar = childControl as? ProgressBar ?: return
        if (!bar.isIndeterminate) return
        bar.indeterminateTintList = if (argb ushr 24 == 0) null else ColorStateList.valueOf(argb)
    }

    private var onControlPressListener: ((Boolean) -> Boolean)? = null
    private var onToggleInputListener: ((Boolean) -> Unit)? = null
    private var onToggleListener: ((Boolean) -> Unit)? = null
    private var onSliderInputListener: ((Double) -> Unit)? = null
    private var onSliderChangeListener: ((Double) -> Unit)? = null
    private var onSelectChangeListener: ((Int, String) -> Unit)? = null
    private var outerHasPress = false
    private var outerGenericPress: (() -> Unit)? = null

    internal fun setControlPressHandler(listener: ((Boolean) -> Boolean)?) {
        onControlPressListener = listener
    }

    internal fun setToggleInputHandler(listener: ((Boolean) -> Unit)?) {
        onToggleInputListener = listener
    }

    fun setToggleHandler(listener: ((Boolean) -> Unit)?) {
        onToggleListener = listener
    }

    internal fun bindOuterClick(hasPress: Boolean, onGenericPress: (() -> Unit)?) {
        outerHasPress = hasPress
        outerGenericPress = onGenericPress
        syncOuterClickable()
    }

    private fun syncOuterClickable() {
        val checkable = activeKind == KIND_CHECKBOX || activeKind == KIND_RADIO
        if (checkable || outerHasPress) {
            isClickable = true
            setOnClickListener {
                if (!isEnabled) return@setOnClickListener
                val c = childControl
                if (c is CheckBox || c is RadioButton) {
                    c.performClick()
                } else if (outerHasPress) {
                    outerGenericPress?.invoke()
                }
            }
        } else {
            setOnClickListener(null)
            isClickable = false
        }
    }

    private fun dispatchCheckableActivation(wasChecked: Boolean, kind: Int, revert: () -> Unit) {
        val plan = BakeControlLogic.planCheckableActivation(kind, wasChecked, disabled = !isEnabled) ?: return
        val genBefore = controlApplyGeneration
        val allowed = onControlPressListener?.invoke(plan.nextChecked) ?: true
        if (!allowed) {
            if (plan.stateChanged && controlApplyGeneration == genBefore) {
                suppressEvents = true
                try {
                    revert()
                } finally {
                    suppressEvents = false
                }
            }
            return
        }
        if (plan.stateChanged) {
            onToggleInputListener?.invoke(plan.nextChecked)
            onToggleListener?.invoke(plan.nextChecked)
        }
    }

    fun setSliderHandlers(onInput: ((Double) -> Unit)?, onChange: ((Double) -> Unit)?) {
        onSliderInputListener = onInput
        onSliderChangeListener = onChange
    }

    fun setSelectHandler(listener: ((Int, String) -> Unit)?) {
        onSelectChangeListener = listener
    }

    internal fun setSliderRange(min: Double, max: Double, step: Double) {
        if (min.isFinite()) sliderMin = min
        if (max.isFinite()) sliderMax = max
        sliderStep = if (step.isFinite() && step > 0.0) step else 0.0
    }

    fun applyControl(
        controlKind: Int,
        value: String,
        checked: Boolean,
        disabled: Boolean,
        numericValue: Double,
    ) {
        val kind = if (controlKind == KIND_NONE && activeKind >= 0) activeKind else controlKind
        controlApplyGeneration++
        ensureChildForKind(kind)
        isEnabled = !disabled
        val c = childControl ?: return
        c.isEnabled = !disabled
        suppressEvents = true
        try {
            when (c) {
                is Switch -> if (c.isChecked != checked) c.isChecked = checked
                is CheckBox -> if (c.isChecked != checked) c.isChecked = checked
                is RadioButton -> if (c.isChecked != checked) c.isChecked = checked
                is SeekBar -> {
                    val v = numericValue.takeIf { it.isFinite() } ?: value.toDoubleOrNull() ?: 0.0
                    if (v > sliderMax) sliderMax = v
                    if (v < sliderMin) sliderMin = v
                    val prog = BakeControlLogic.sliderValueToProgress(v, sliderMin, sliderMax)
                    if (c.progress != prog) c.progress = prog
                }
                is Spinner -> {
                    pendingSelectValue = value
                    val idx = selectValues.indexOf(value)
                    if (idx >= 0 && c.selectedItemPosition != idx) {
                        c.setSelection(idx, false)
                    }
                }
                is ProgressBar -> {
                    if (!c.isIndeterminate) {
                        c.progress = BakeControlLogic.normalizeProgressFraction(numericValue, value)
                    }
                }
            }
        } finally {
            suppressEvents = false
        }
        layoutChildNow()
    }

    fun applySelectPayload(payloadJson: String, authorAppearance: Boolean = false) {
        if (!payloadJson.startsWith("{")) return
        try {
            val obj = JSONObject(payloadJson)
            if (obj.has("options")) {
                ensureChildForKind(KIND_SELECT)
                setAuthorAppearance(authorAppearance)
                val parsed = BakeControlLogic.parseSelectPayload(obj, pendingSelectValue)
                selectValues.clear()
                selectLabels.clear()
                selectValues.addAll(parsed.values)
                selectLabels.addAll(parsed.labels)
                val spinner = childControl as? Spinner ?: return
                suppressEvents = true
                val adapter = object : ArrayAdapter<String>(
                    context,
                    android.R.layout.simple_spinner_item,
                    selectLabels,
                ) {
                    override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                        val v = super.getView(position, convertView, parent)
                        if (v is TextView) {
                            v.isSingleLine = true
                            v.ellipsize = TextUtils.TruncateAt.END
                            v.gravity = Gravity.CENTER_VERTICAL
                            v.setPadding(v.paddingLeft, 0, v.paddingRight, 0)
                            v.includeFontPadding = false
                        }
                        return v
                    }
                }
                adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
                spinner.adapter = adapter
                if (parsed.selectedIndex < selectValues.size) spinner.setSelection(parsed.selectedIndex, false)
                suppressEvents = false
                spinner.forceLayout()
                layoutChildNow()
            } else if (obj.has("min") || obj.has("max") || obj.has("step") || (activeKind == KIND_SLIDER && obj.has("value"))) {
                ensureChildForKind(KIND_SLIDER)
                val parsed = BakeControlLogic.parseSliderPayload(obj, sliderMin, sliderMax, sliderStep)
                sliderMin = parsed.min
                sliderMax = parsed.max
                sliderStep = parsed.step
                val sb = childControl as? SeekBar
                val v = parsed.value
                if (sb != null && v != null) {
                    val prog = BakeControlLogic.sliderValueToProgress(v, sliderMin, sliderMax)
                    suppressEvents = true
                    if (sb.progress != prog) sb.progress = prog
                    suppressEvents = false
                }
                layoutChildNow()
            }
        } catch (_: Throwable) {
        }
    }

    private fun setAuthorAppearance(author: Boolean) {
        val spinner = childControl as? Spinner ?: return
        if (author == (authorLabel != null)) return
        if (author) {
            spinner.alpha = 0f
            authorLabel = BakeText(context).also {
                it.isClickable = false
                it.isFocusable = false
                it.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                addView(it, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
            }
        } else {
            spinner.alpha = 1f
            authorLabel?.let { removeView(it) }
            authorLabel = null
        }
        layoutChildNow()
    }

    private fun ensureChildForKind(kind: Int) {
        val effectiveKind = if (kind == KIND_NONE) KIND_TOGGLE else kind
        if (activeKind == effectiveKind && childControl != null) return
        activeKind = effectiveKind
        removeAllViews()
        authorLabel = null
        val created: View = when (effectiveKind) {
            KIND_CHECKBOX -> object : CheckBox(context) {
                override fun performClick(): Boolean {
                    if (!isEnabled || !this@BakeControlView.isEnabled) return false
                    val wasChecked = isChecked
                    val handled = super.performClick()
                    if (!suppressEvents) {
                        dispatchCheckableActivation(wasChecked, KIND_CHECKBOX) { isChecked = wasChecked }
                    }
                    return handled
                }
            }.apply {
                minimumWidth = 0
                minimumHeight = 0
                setPadding(0, 0, 0, 0)
                gravity = Gravity.CENTER
            }
            KIND_RADIO -> object : RadioButton(context) {
                override fun performClick(): Boolean {
                    if (!isEnabled || !this@BakeControlView.isEnabled) return false
                    val wasChecked = isChecked
                    val handled = super.performClick()
                    if (!suppressEvents) {
                        dispatchCheckableActivation(wasChecked, KIND_RADIO) { isChecked = wasChecked }
                    }
                    return handled
                }
            }.apply {
                minimumWidth = 0
                minimumHeight = 0
                setPadding(0, 0, 0, 0)
                gravity = Gravity.CENTER
            }
            KIND_SLIDER -> SeekBar(context).apply {
                max = 1000
                setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                    override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                        if (!suppressEvents && fromUser) {
                            val v = BakeControlLogic.progressToSliderValue(progress, sliderMin, sliderMax, sliderStep)
                            onSliderInputListener?.invoke(v)
                        }
                    }
                    override fun onStartTrackingTouch(sb: SeekBar?) {}
                    override fun onStopTrackingTouch(sb: SeekBar?) {
                        if (!suppressEvents && sb != null) {
                            val v = BakeControlLogic.progressToSliderValue(sb.progress, sliderMin, sliderMax, sliderStep)
                            onSliderChangeListener?.invoke(v)
                        }
                    }
                })
            }
            KIND_SELECT -> object : Spinner(context) {
                // The picker normally defers selection to a parent layout pass. Bake
                // positions children directly, so commit it even when the CSS frame is unchanged.
                override fun setSelection(position: Int) = super.setSelection(position, false)
            }.apply {
                onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
                    override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                        if (!suppressEvents && position in selectValues.indices) {
                            onSelectChangeListener?.invoke(position, selectValues[position])
                        }
                    }
                    override fun onNothingSelected(parent: AdapterView<*>?) {}
                }
            }
            KIND_PROGRESS, KIND_METER -> ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal).apply {
                isIndeterminate = false
                max = 1000
            }
            KIND_SPINNER -> ProgressBar(context).apply {
                isIndeterminate = true
                if (spinnerArgb ushr 24 != 0) indeterminateTintList = ColorStateList.valueOf(spinnerArgb)
            }
            else -> Switch(context).apply {
                setOnCheckedChangeListener { _, isChecked ->
                    if (!suppressEvents && isEnabled && this@BakeControlView.isEnabled) {
                        dispatchCheckableActivation(wasChecked = !isChecked, kind = KIND_TOGGLE) {
                            this.isChecked = !isChecked
                        }
                    }
                }
            }
        }
        childControl = created
        addView(created, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT, Gravity.CENTER))
        syncOuterClickable()
    }

    private fun layoutChildNow() {
        val w = max(0, frameR - frameL)
        val h = max(0, frameB - frameT)
        if (w <= 0 || h <= 0) return
        val c = childControl
        if (c is CheckBox || c is RadioButton) {
            measure(
                MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY),
            )
            layout(frameL, frameT, frameR, frameB)
            val unspec = MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
            c.measure(unspec, unspec)
            val natW = c.measuredWidth.coerceAtLeast(1)
            val natH = c.measuredHeight.coerceAtLeast(1)
            val cx = (w - natW) / 2
            val cy = (h - natH) / 2
            c.layout(cx, cy, cx + natW, cy + natH)
            val scale = BakeControlLogic.computeCheckboxScale(w, h, natW, natH)
            c.pivotX = natW / 2f
            c.pivotY = natH / 2f
            c.scaleX = scale
            c.scaleY = scale
            authorLabel?.applyFrame(0, 0, w, h)
            return
        }
        c?.forceLayout()
        measure(
            MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY),
        )
        layout(frameL, frameT, frameR, frameB)
        authorLabel?.applyFrame(0, 0, w, h)
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        val changed = frameL != l || frameT != t || frameR != r || frameB != b ||
            width != (r - l) || height != (b - t)
        frameL = l; frameT = t; frameR = r; frameB = b
        if (changed) {
            layoutChildNow()
        }
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        applyBoxBackground(boxBackground, bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle)
        applyOpacity(opacity)
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
    }

    internal fun applyOpacity(opacity: Float) {
        // `opacity: 0` hides a control from sight only: Chromium still hit-tests it and exposes it
        // to accessibility (a transparent <select> laid over a drawn field opens the platform's
        // menu). Android drops a view at alpha 0 from accessibility (`View.isVisibleToUser`), so
        // the control keeps alpha 1 and draws nothing instead, as the UIKit host masks it.
        val hidden = drawsNothingAt(opacity)
        if (drawsNothing != hidden) {
            drawsNothing = hidden
            invalidate()
        }
        val a = if (hidden) 1f else opacity
        if (alpha != a) alpha = a
    }

    /** `opacity: 0`: the control is laid out, pressable and accessible, and draws nothing. */
    internal var drawsNothing = false
        private set

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        if (BakePointerPassThrough.isPassThrough(this) && ev.actionMasked == MotionEvent.ACTION_DOWN) {
            return false
        }
        return super.dispatchTouchEvent(ev)
    }

    override fun draw(canvas: Canvas) {
        if (!drawsNothing) super.draw(canvas)
    }

    override fun dispatchDraw(canvas: Canvas) {
        if (!drawsNothing) super.dispatchDraw(canvas)
    }
}
