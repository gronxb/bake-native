package com.bakenative

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.drawable.GradientDrawable
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.Layout
import android.text.Spanned
import android.text.TextWatcher
import android.text.method.KeyListener
import android.text.method.PasswordTransformationMethod
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.widget.EditText
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.roundToInt

open class BakeTextInput(context: Context, multiline: Boolean = false) : EditText(context), BakeFramedView {
    /** The CSS box with `background-clip: padding-box` or unequal border sides (the shared painter). */
    private val boxBackground = BakeBoxDrawable()

    /** Each side's border width, px, when they differ (after `applyVisual`): drawn as a ring. */
    internal fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) {
        boxBackground.applyBorderWidths(top, right, bottom, left)
        if (boxBackground.box.hasDrawableContent) background = boxBackground
    }

    /** The core names the color of every placeholder; 0 is transparent. */
    internal fun applyPlaceholderColor(argb: Int) {
        if (currentHintTextColor != argb) setHintTextColor(argb)
    }

    internal fun applyFontVariantNumeric(bits: Int) {
        val next = fontFeatureSettingsForNumeric(bits)
        if (fontFeatureSettings != next) {
            fontFeatureSettings = next
        }
    }

    internal fun applyTextStyle(
        argb: Int,
        fontSizePx: Float,
        weight: Int,
        italic: Boolean,
        textAlign: Int,
        insetTopPx: Float,
        insetRightPx: Float,
        insetBottomPx: Float,
        insetLeftPx: Float,
        lineHeightPx: Float = 0f,
        direction: Int = 0,
    ) {
        setTextColor(argb)
        isCursorVisible = !isReadOnly && Color.alpha(argb) != 0
        if (fontSizePx > 0f) setTextSize(TypedValue.COMPLEX_UNIT_PX, fontSizePx)
        val otherFonts = fonts.style(weight, italic)
        // 0 is the start of the CSS direction and 2 its end. `Gravity.START` follows the language of the screen instead.
        val hGrav = when {
            textAlign == 1 -> Gravity.CENTER_HORIZONTAL
            // The `right` or `end` and the `left` or `start` of older JavaScript, where they can be either side: they stay where they were.
            textAlign == 4 -> Gravity.END
            textAlign == 5 -> Gravity.START
            (textAlign == 2) != (direction == 1) -> Gravity.RIGHT
            else -> Gravity.LEFT
        }
        gravity = (if (isMultiline) Gravity.TOP else Gravity.CENTER_VERTICAL) or hGrav
        includeFontPadding = false
        insets.set(insetLeftPx.roundToInt(), insetTopPx.roundToInt(), insetRightPx.roundToInt(), insetBottomPx.roundToInt())
        cssLineHeight = lineHeightPx.roundToInt()
        if (otherFonts) applyFonts() else placeLines()
    }

    /** The core sends the first family with the style, see [BakeText.applyRunFamily]. */
    internal fun applyRunFamily(family: String) {
        if (fonts.firstFamily(family)) applyFonts()
    }

    internal fun applyFontFamily(families: String, fontSynthesis: Int) {
        if (fonts.families(families, fontSynthesis)) applyFonts()
    }

    private fun applyFonts() {
        typeface = fonts.typeface
        placeLines()
        text?.let { fonts.draw(it, 0, it.length) }
        // Android lays a hint out by itself, so it needs the fonts too.
        val drawn = fonts.drawn(hint?.toString() ?: return)
        if (drawn is Spanned || hint is Spanned) hint = drawn
    }

    /** The fonts of the value and of the placeholder. */
    private val fonts = BakeFieldFonts()

    /**
     * The lines of a field with several are their CSS line-height apart; 0 is `normal`, the font's own. Android adds
     * the space of a line below its text, and none below the last line. The padding moves the text to the middle of
     * its line, and gives the last line its space.
     */
    private fun placeLines() {
        var space = 0
        var above = 0
        val setsLineHeight = isMultiline && cssLineHeight > 0
        if (setsLineHeight) {
            // The lines of a layout leave out the font's own line gap, which `getFontMetricsInt` returns.
            paint.getFontMetricsInt(fontMetrics)
            val textHeight = fontMetrics.descent - fontMetrics.ascent
            space = cssLineHeight - textHeight
            above = BakeTextInputLogic.halfLeading(cssLineHeight, textHeight)
        }
        fonts.measureLine(paint)
        // `setLineHeight` keeps an old spacing when the new height is the font's own.
        setLineSpacing(space.toFloat(), 1f)
        // A character from another font must not make its line higher.
        isFallbackLineSpacing = !setsLineHeight
        setPadding(
            insets.left.coerceAtLeast(0),
            (insets.top + above).coerceAtLeast(0),
            insets.right.coerceAtLeast(0),
            (insets.bottom + space - above).coerceAtLeast(0),
        )
    }

    /** The insets of the content box from the core, px. */
    private val insets = Rect(16, 8, 16, 8)
    private var cssLineHeight = 0
    private val fontMetrics = Paint.FontMetricsInt()

    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0
    private var suppressWatcher = false

    /** An edit, a key or the focus asks once for the caret; nothing else moves the text under the user. */
    private var revealsCaret = false
    private var asksPage = false
    private var showsStart = false
    private val caretRect = Rect()
    internal var lastCommittedValue = ""
    internal var isMultiline = multiline
    private var traits = BakeTextInputTraits(isMultiline = multiline)
    private var isReadOnly = false
    private var savedKeyListener: KeyListener? = null

    internal var currentEdit: SoftTextEdit? = null
    internal var dispatchKeyDownEdit: SoftTextEdit? = null
    internal var composingSent = false
    internal var lastMarkedText = ""
    internal var lastInputSig: Pair<String, String?>? = null
    internal var submitPending = false

    @set:JvmName("assignSoftEditDispatcher")
    internal var softEditDispatcher: ((type: String, payload: Double, extra: Any?) -> Int)? = null
    internal var onTextChangedListener: ((String) -> Unit)? = null
    internal var onChangeListener: ((String) -> Unit)? = null
    private var onFocusListener: (() -> Unit)? = null
    private var onBlurListener: (() -> Unit)? = null
    /** Counts what was asked of the keyboard for this field (see [showKeyboardSoon]). */
    internal var keyboardWishes = 0
    internal var onKeyDownListener: ((Map<String, Any?>) -> Unit)? = null
    internal var onSubmitListener: ((String) -> Unit)? = null

    init {
        // Before the first layout. The placeholder is drawn with the same paint.
        paint.placeLettersExactly()
        layoutParams = ViewGroup.LayoutParams(0, 0)
        background = null
        placeLines()
        if (multiline) {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
            isSingleLine = false
            imeOptions = EditorInfo.IME_ACTION_UNSPECIFIED
            gravity = Gravity.TOP or Gravity.START
        } else {
            inputType = InputType.TYPE_CLASS_TEXT
            isSingleLine = true
            imeOptions = EditorInfo.IME_ACTION_DONE
            gravity = Gravity.CENTER_VERTICAL or Gravity.START
        }
        addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) =
                fonts.changed(start, before, count)
            override fun afterTextChanged(s: Editable?) {
                if (s != null) fonts.drawChanged(s)
                if (suppressWatcher) return
                revealsCaret = true
                handleAfterTextChanged(s)
            }
        })
        setOnFocusChangeListener { _, hasFocus ->
            if (hasFocus) {
                lastInputSig = (text?.toString() ?: "") to composingText(text)
                onFocusListener?.invoke()
            } else {
                if (composingSent) {
                    composingSent = false
                    emitCompositionEnd(lastMarkedText)
                }
                val cur = text?.toString() ?: ""
                if (cur != lastCommittedValue) {
                    lastCommittedValue = cur
                    onChangeListener?.invoke(cur)
                }
                onBlurListener?.invoke()
            }
        }
        setOnEditorActionListener { _, actionId, event ->
            handleEditorAction(actionId, event)
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        return dispatchSoftKeyEvent(event) { super.dispatchKeyEvent(it) }
    }

    override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? {
        val ic = super.onCreateInputConnection(outAttrs) ?: return null
        return createSoftInputConnection(ic, outAttrs)
    }

    internal fun setSoftEditDispatcher(dispatcher: ((type: String, payload: Double, extra: Any?) -> Int)?) {
        softEditDispatcher = dispatcher
    }

    internal fun setKeyDownHandler(listener: ((Map<String, Any?>) -> Unit)?) {
        onKeyDownListener = listener
    }

    fun setInputHandler(listener: ((String) -> Unit)?) {
        onTextChangedListener = listener
    }

    fun setChangeHandler(listener: ((String) -> Unit)?) {
        onChangeListener = listener
    }

    fun setFocusHandlers(onFocus: (() -> Unit)?, onBlur: (() -> Unit)?) {
        onFocusListener = onFocus
        onBlurListener = onBlur
    }

    fun setSubmitHandler(listener: ((String) -> Unit)?) {
        onSubmitListener = listener
    }

    /** The lines of the value's layout, for the parity dump. Null for a placeholder: Android keeps its layout private. */
    internal fun drawnLines(): Int? = if (text.isNullOrEmpty()) null else layout?.lineCount

    fun applyPlaceholder(placeholder: String) {
        if (hint?.toString() != placeholder) {
            hint = fonts.drawn(placeholder)
        }
    }

    fun applySecureTextEntry(secure: Boolean) {
        if (traits.isSecure == secure) return
        traits = traits.copy(isSecure = secure)
        applyEffectiveInputType()
        setSelection(text?.length ?: 0)
    }

    private fun applyEffectiveInputType() {
        val flags = BakeTextInputLogic.computeEffectiveInputFlags(traits)
        suppressWatcher = true
        try {
            setRawInputType(flags.rawInputType)
            showSoftInputOnFocus = flags.showSoftInputOnFocus
            transformationMethod = if (traits.isSecure) PasswordTransformationMethod.getInstance() else null
            imeOptions = flags.imeOptions
            val hint = flags.autofillHint
            if (hint != null) {
                setAutofillHints(hint)
                importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_YES
            } else {
                importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_AUTO
            }
        } finally {
            suppressWatcher = false
        }
    }

    fun applyPayload(json: String) {
        val patch = BakeTextInputLogic.parseTextInputPayload(json, traits) ?: return
        if (patch.hasPlaceholder) applyPlaceholder(patch.placeholder)
        if (patch.traitsChanged) {
            traits = patch.traits
            applyEffectiveInputType()
        }
        if (patch.hasMaxLength) {
            filters = if (patch.maxLength > 0) arrayOf(InputFilter.LengthFilter(patch.maxLength)) else emptyArray()
        }
        if (patch.hasReadOnly) applyReadOnly(patch.readOnly)
        if (patch.hasDisabled) isEnabled = !patch.disabled
        if (patch.hasValue) {
            applyControlValue(patch.value, !isEnabled)
        } else if (patch.hasDefaultValue && (text?.isEmpty() != false) && lastCommittedValue.isEmpty()) {
            applyControlValue(patch.defaultValue, !isEnabled)
        }
    }

    internal fun applyEditMode(multiline: Boolean, readOnly: Boolean) {
        if (multiline != isMultiline) {
            isMultiline = multiline
            isSingleLine = !multiline
            gravity = (gravity and Gravity.VERTICAL_GRAVITY_MASK.inv()) or
                (if (multiline) Gravity.TOP else Gravity.CENTER_VERTICAL)
            traits = traits.copy(isMultiline = multiline)
            applyEffectiveInputType()
            placeLines()
        }
        applyReadOnly(readOnly)
    }

    private fun applyReadOnly(readOnly: Boolean) {
        if (readOnly == isReadOnly) return
        isReadOnly = readOnly
        if (readOnly) {
            if (keyListener != null) savedKeyListener = keyListener
            keyListener = null
            isCursorVisible = false
        } else {
            if (savedKeyListener != null) keyListener = savedKeyListener
            isCursorVisible = Color.alpha(currentTextColor) != 0
        }
    }

    fun applyControlValue(value: String, disabled: Boolean) {
        isEnabled = !disabled
        if (text?.toString() != value) {
            suppressWatcher = true
            try {
                // Mutate the Editable in place instead of calling setText(): EditText.setText()
                // invokes InputMethodManager.restartInput(), which tears down the active
                // InputConnection mid-keystroke when JS updates a controlled value inside
                // onKeyDown, causing the IME's following ACTION_UP key event to be dropped.
                val editable = text
                if (editable.isNullOrEmpty()) showsStart = true
                // Android tells the keyboard about a change when the caret moves or a batch edit ends. A value
                // that leaves the caret in place needs the batch, or the keyboard goes on with a syllable that
                // the field no longer has.
                val endsComposition = editable != null && BaseInputConnection.getComposingSpanStart(editable) >= 0
                if (endsComposition) beginBatchEdit()
                try {
                    if (editable != null) {
                        BaseInputConnection.removeComposingSpans(editable)
                        editable.replace(0, editable.length, value)
                    } else {
                        setText(value)
                    }
                    setSelection(value.length)
                } finally {
                    if (endsComposition) endBatchEdit()
                }
                lastCommittedValue = value
                lastInputSig = value to null
                composingSent = false
                lastMarkedText = ""
            } finally {
                suppressWatcher = false
            }
        }
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        val w = max(0, r - l)
        val h = max(0, b - t)
        if (frameL == l && frameT == t && frameR == r && frameB == b && width == w && height == h && layout != null) return
        frameL = l; frameT = t; frameR = r; frameB = b
        val lp = layoutParams
        if (lp == null) {
            layoutParams = ViewGroup.LayoutParams(w, h)
        } else if (lp.width != w || lp.height != h) {
            lp.width = w
            lp.height = h
        }
        // The keyboard can take height from the field: a caret that is in view stays in view.
        val keepsCaret = isMultiline && isFocused && h in 1 until height && layout?.let(::showsCaretLine) == true
        measure(
            MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY),
        )
        layout(l, t, r, b)
        if (keepsCaret) layout?.let { showLine(it, it.getLineForOffset(selectionEnd)) }
    }

    /**
     * The core places a field with [applyFrame] before its style and its value, and no parent lays it out again.
     * The request that these leave open would stop every scroll in [bringPointIntoView], so it ends here.
     */
    private fun settleLayout() {
        if (!isLayoutRequested || width <= 0 || height <= 0) return
        measure(
            MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
        )
        layout(left, top, right, bottom)
    }

    override fun onPreDraw(): Boolean {
        settleLayout()
        return super.onPreDraw()
    }

    override fun onSelectionChanged(selStart: Int, selEnd: Int) {
        super.onSelectionChanged(selStart, selEnd)
        if (!suppressWatcher) revealsCaret = true
    }

    /** A tap puts the caret under the finger and moves no text, as in Chromium: the next tap hits what the user saw. */
    override fun onTouchEvent(event: MotionEvent): Boolean {
        // Only a field with the focus can wait to show its caret; what it asked for before is over.
        val asked = isFocused && revealsCaret
        val handled = super.onTouchEvent(event)
        if (event.actionMasked != MotionEvent.ACTION_MOVE) revealsCaret = asked
        return handled
    }

    override fun onFocusChanged(focused: Boolean, direction: Int, previouslyFocusedRect: Rect?) {
        super.onFocusChanged(focused, direction, previouslyFocusedRect)
        revealsCaret = focused
        // A new measure makes TextView call onPreDraw, after the touch that gave the focus has placed the caret.
        forceLayout()
        // Up to Android 13 the end of a word's classification asks also a removed field for the focus, and then uses
        // the selection's controller. A layout outside of the window drops that. The next frame in a window has it.
        if (isAttachedToWindow) settleLayout()
    }

    /** Scrolls as Chromium does: to the caret when asked, a line without the focus to its start, else it stays. */
    override fun bringPointIntoView(offset: Int): Boolean {
        asksPage = isFocused && revealsCaret
        val moved = showPoint(offset)
        asksPage = false
        return moved
    }

    /**
     * The field's own scroll asks the page to follow, but only for the caret that the user moved: after another size or
     * value the page stays where the user has it. An accessibility service asks with [immediate].
     */
    override fun requestRectangleOnScreen(rectangle: Rect?, immediate: Boolean): Boolean {
        if (!immediate && !asksPage) return false
        // The caret's line and the padding can be higher than the field. A field that is visible moves nothing.
        rectangle?.intersect(scrollX, scrollY, scrollX + width, scrollY + height)
        return super.requestRectangleOnScreen(rectangle, immediate)
    }

    private fun showPoint(offset: Int): Boolean {
        val content = layout
        if (suppressWatcher || content == null || isLayoutRequested || width <= 0 || height <= 0) return false
        val reveals = isFocused && revealsCaret
        if (reveals) {
            revealsCaret = false
            showsStart = false
        }
        if (isMultiline) {
            if (!reveals) return moveTo(scrollX, BakeTextInputLogic.keepScroll(scrollY, 0, content.height, viewHeight))
            // As TextView does, but it scrolls half a line too far.
            val line = content.getLineForOffset(offset)
            val moved = showLine(content, line)
            val x = compoundPaddingLeft + content.getPrimaryHorizontal(offset).toInt()
            caretRect.set(x - 2, content.getLineTop(line), x + 2, content.getLineBottom(line))
            caretRect.offset(0, extendedPaddingTop)
            return requestRectangleOnScreen(caretRect) || moved
        }
        if (reveals) return super.bringPointIntoView(offset)
        val view = width - compoundPaddingLeft - compoundPaddingRight
        val start = floor(content.getLineLeft(0)).toInt()
        val end = ceil(content.getLineRight(0)).toInt()
        if (!isFocused || showsStart || end - start <= view) {
            showsStart = false
            return super.bringPointIntoView(0)
        }
        return moveTo(BakeTextInputLogic.keepScroll(scrollX, start, end, view), scrollY)
    }

    private val viewHeight get() = height - extendedPaddingTop - extendedPaddingBottom

    private fun showLine(content: Layout, line: Int): Boolean {
        val kept = BakeTextInputLogic.keepScroll(scrollY, 0, content.height, viewHeight)
        val y = BakeTextInputLogic.revealScroll(kept, content.getLineTop(line), content.getLineBottom(line), viewHeight)
        return moveTo(scrollX, y)
    }

    private fun showsCaretLine(content: Layout): Boolean {
        val line = content.getLineForOffset(selectionEnd)
        return content.getLineBottom(line) > scrollY && content.getLineTop(line) < scrollY + viewHeight
    }

    private fun moveTo(x: Int, y: Int): Boolean {
        if (x == scrollX && y == scrollY) return false
        scrollTo(x, y)
        return true
    }

    override fun onDraw(canvas: Canvas) {
        if (width <= 0 || height <= 0) return
        if (layout == null) {
            measure(
                MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
            )
        }
        if (layout == null) return
        super.onDraw(canvas)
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
        when (BakeTextInputLogic.resolveBorderVisualMode(bgArgb, borderWidthPx, borderArgb, borderStyle)) {
            BakeInputBorderVisualMode.NONE -> {
                background = null
            }
            BakeInputBorderVisualMode.BOX_DRAWABLE -> {
                boxBackground.apply(bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle)
                background = boxBackground
            }
            BakeInputBorderVisualMode.GRADIENT_DRAWABLE -> {
                val hasStroke = BakeTextInputLogic.hasVisibleBorderStroke(borderWidthPx, borderArgb, borderStyle)
                val radii = floatArrayOf(rTL, rTL, rTR, rTR, rBR, rBR, rBL, rBL)
                boxBackground.apply(bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle)
                background = GradientDrawable().apply {
                    setColor(bgArgb)
                    cornerRadii = radii
                    if (hasStroke) setStroke(borderWidthPx.roundToInt().coerceAtLeast(1), borderArgb)
                }
            }
        }
        if (alpha != opacity) alpha = opacity
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
    }
}

class BakeTextArea(context: Context) : BakeTextInput(context, multiline = true)
