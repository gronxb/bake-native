package com.bakenative

import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Shader
import android.text.StaticLayout
import android.text.TextPaint
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import java.io.File
import java.nio.ByteBuffer
import kotlin.math.max

class BakeText(context: Context) : View(context), BakeFramedView {
    private companion object {
        // Without a shader, Skia varies the edge coverage of a glyph with the luminance of the color.
        // An alpha-only texel hides the color from that step and still takes it from the paint when it
        // draws, so one texel serves every text and every color.
        val evenCoverage = BitmapShader(
            Bitmap.createBitmap(1, 1, Bitmap.Config.ALPHA_8).apply { eraseColor(Color.BLACK) },
            Shader.TileMode.CLAMP,
            Shader.TileMode.CLAMP,
        )
    }

    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0

    internal val box = BakeBoxVisual()

    /** Each side's border width, px, when they differ (after `applyVisual`). */
    internal fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) {
        box.applyBorderWidths(top, right, bottom, left)
        invalidate()
    }

    internal var bgImgDrawer: BakeBackgroundImageDrawer? = null
    internal var effectsOverlay: BakeEffectsOverlay? = null
    internal var fontFamilies: List<String> = emptyList()
    private var fontFamilyCsv: String = ""
    internal var fontSynthesis: Int = FONT_SYNTHESIS_ALL
    internal var textShadows: List<BakeTextShadow> = emptyList()
    private var hasShadowInTextColor = false
    private var textShadowSpec: String = ""
    internal var fontVariantNumeric: Int = 0
    internal var underlineOffsetDp: Float = Float.NaN
    private var resolvedFamilyName: String? = null
    internal var resolvedRuns: List<BakeFontRun>? = null
    internal var shadowPaint: TextPaint? = null
    internal var runPaint: TextPaint? = null

    internal var bundleAssetPrefix: String? = null
    internal var bundleDir: File? = null

    internal val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        placeLettersExactly()
        shader = evenCoverage
        useLanguagesOf(context)
    }
    internal val decorationPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }

    var textValue: String = ""
        private set
    internal var maxLines: Int = 0
    internal var textAlign: Int = 0
    internal var textOverflow: Int = 0
    internal var textDirection: Int = 0
    internal var unbroken = false
        private set
    internal var lineHeightPx: Float = 0f
    internal var insetTopPx: Float = 0f
    internal var insetRightPx: Float = 0f
    internal var insetBottomPx: Float = 0f
    internal var insetLeftPx: Float = 0f
    internal var lastArgb: Int = 0
    internal var lastFontSizePx: Float = -1f
    internal var lastWeight: Int = -1
    internal var lastItalic: Boolean = false
    internal var lastTextDecoration: Int = -1
    internal var lastLetterSpacingPx: Float = Float.NaN
    private var hasAppliedText: Boolean = false
    internal val density: Float = context.resources.displayMetrics.density
    /** Its positions are in pixels of 1/64 device pixel for a text in one style, and in device pixels for `styledText`. */
    internal var staticLayout: StaticLayout? = null
    /** The fonts of `staticLayout`'s text at their offsets in it, when it has several. */
    internal var layoutRuns: List<BakeFontRun>? = null
    /** `staticLayout` is the start of one line that was too long. It stands at the start edge for every `text-align`. */
    internal var layoutCutAtLetter = false
    internal var styledText: CharSequence? = null
    /** `styledText` is not built: the text has inline paint and is drawn from `inlineRuns`. */
    internal var styledTextPending = false
    internal var layoutWidthPx: Int = -1
    internal var layoutDirty: Boolean = true
    internal var canUseDirectSingleLine: Boolean = false
    /** The width of the whole text on one line, in device pixels. Below 0 when it was not measured that way. */
    internal var measuredDirectW: Float = 0f
    internal var measuredLines: BakeTextLines? = null
    internal var directLine: Any? = null
    private var fontGeneration = BakeTextLines.fontGeneration
    internal var directMeasuredWidthPx: Int = -1
        set(value) {
            field = value
            if (value < 0) directLine = null
        }
    internal var explicitA11yLabel: String? = null
    internal var inlineProvider: InlineTextProvider? = null
    internal var inlineBoxes: List<BakeInlineBoxPaint> = emptyList()
    internal var inlineFragments: List<BakeInlineTextFragment> = emptyList()
    internal var inlineRuns: List<BakeInlineRun> = emptyList()
    internal var preparedInlineBoxes: List<PreparedInlineBox> = emptyList()
    internal var preparedInlineFragments: List<PreparedInlineFragment> = emptyList()
    internal val inlineCache = InlineCacheTracker()
    internal val hasInlinePaint: Boolean
        get() = inlineBoxes.isNotEmpty() || inlineFragments.isNotEmpty()

    /** View's own getter is public only from Android 10. */
    internal var hasAccessibilityDelegate = false
        private set

    override fun setAccessibilityDelegate(delegate: AccessibilityDelegate?) {
        super.setAccessibilityDelegate(delegate)
        hasAccessibilityDelegate = delegate != null
    }

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    }

    internal var visualOpacity: Float = 1f

    internal fun applyOpacity(opacity: Float) {
        val next = opacity.coerceIn(0f, 1f)
        if (visualOpacity != next) {
            visualOpacity = next
            // The drawing holds the opacity only while there is an effects overlay. Without one it is the view's `alpha`.
            if (effectsOverlay?.isActive == true) invalidate()
        }
        syncEffectsAlpha()
    }

    private fun syncEffectsAlpha() {
        val targetAlpha = if (effectsOverlay?.isActive == true && visualOpacity > 0f && visualOpacity < 1f) {
            1f
        } else {
            visualOpacity
        }
        if (alpha != targetAlpha) alpha = targetAlpha
    }

    internal fun applyEffectsBitmap(
        outsetLeftPx: Float,
        outsetTopPx: Float,
        outsetRightPx: Float,
        outsetBottomPx: Float,
        widthPx: Int,
        heightPx: Int,
        rgba: ByteBuffer,
    ) {
        val ov = effectsOverlay ?: BakeEffectsOverlay().also { effectsOverlay = it }
        ov.update(
            outsetLeftPx, outsetTopPx, outsetRightPx, outsetBottomPx,
            widthPx, heightPx, rgba,
        )
        if (elevation != 0f) elevation = 0f
        syncEffectsAlpha()
        invalidate()
        (parent as? View)?.invalidate()
    }

    internal fun clearEffectsBitmap() {
        val ov = effectsOverlay ?: return
        if (ov.clear()) {
            syncEffectsAlpha()
            invalidate()
            (parent as? View)?.invalidate()
        }
    }

    /** A content-only commit must preserve CSS extras cached by the native host. */
    internal fun applyRunFamily(family: String) {
        if (fontFamilies.size > 1 && fontFamilies.first() == family) return
        if (fontFamilyCsv != family) {
            applyTextExtras(family, fontSynthesis, textShadowSpec, fontVariantNumeric, underlineOffsetDp)
        }
    }

    internal fun applyTextExtras(
        fontFamilyCsv: String,
        fontSynthesis: Int,
        textShadowSpec: String,
        fontVariantNumeric: Int = 0,
        underlineOffsetDp: Float = Float.NaN,
    ) {
        val famChanged = this.fontFamilyCsv != fontFamilyCsv
        val synthChanged = this.fontSynthesis != fontSynthesis
        val shadowChanged = this.textShadowSpec != textShadowSpec
        val numericChanged = this.fontVariantNumeric != fontVariantNumeric
        val offsetChanged = this.underlineOffsetDp.toRawBits() != underlineOffsetDp.toRawBits() &&
            !(this.underlineOffsetDp.isNaN() && underlineOffsetDp.isNaN())
        if (!famChanged && !synthChanged && !shadowChanged && !numericChanged && !offsetChanged) return
        if (famChanged) {
            this.fontFamilyCsv = fontFamilyCsv
            this.fontFamilies = parseCssFamilyList(fontFamilyCsv)
        }
        if (synthChanged) {
            this.fontSynthesis = fontSynthesis
        }
        if (shadowChanged) {
            this.textShadowSpec = textShadowSpec
            this.textShadows = parseBakeTextShadows(textShadowSpec, density)
            hasShadowInTextColor = textShadows.any { it.followsText }
        }
        if (numericChanged) {
            this.fontVariantNumeric = fontVariantNumeric
            paint.fontFeatureSettings = fontFeatureSettingsForNumeric(fontVariantNumeric)
        }
        if (offsetChanged) {
            this.underlineOffsetDp = underlineOffsetDp
        }
        if (famChanged || synthChanged || numericChanged) {
            if (famChanged || synthChanged) refreshResolvedFont()
            layoutDirty = true
            directMeasuredWidthPx = -1
        }
        invalidateInlineTextCache()
        invalidate()
        if (shadowChanged || offsetChanged) (parent as? View)?.invalidate()
    }

    internal fun refreshFontIfNeeded() {
        if (fontGeneration == BakeTextLines.fontGeneration || styledText != null || styledTextPending) return
        refreshResolvedFont()
        layoutDirty = true
        directMeasuredWidthPx = -1
    }

    private fun refreshResolvedFont() {
        fontGeneration = BakeTextLines.fontGeneration
        val w = if (lastWeight > 0) lastWeight else 400
        val resolved = if (fontFamilies.isNotEmpty()) {
            BakeFontRegistry.resolve(fontFamilies, w, lastItalic, fontSynthesis, textValue)
        } else {
            null
        }
        if (resolved != null) {
            resolvedFamilyName = resolved.family
            resolvedRuns = resolved.runs
            paint.typeface = resolved.primaryTypeface
        } else {
            resolvedFamilyName = null
            resolvedRuns = null
            paint.typeface = BakeTypefaceCache.get(w, lastItalic, fontSynthesis)
        }
    }

    override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        info.className = "android.widget.TextView"
        if (textValue.isNotEmpty()) {
            info.text = textValue
            if (info.contentDescription.isNullOrEmpty()) {
                info.contentDescription = textValue
            }
        }
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        // The lines depend on the content width, which `ensureLayout` compares. The insets for this frame
        // come after it in the batch.
        val newW = max(0, r - l)
        val resized = (frameR - frameL) != newW || (frameB - frameT) != max(0, b - t)
        if (frameL == l && frameT == t && frameR == r && frameB == b && width == newW && height == max(0, b - t)) {
            return
        }
        val moved = frameL != l || frameT != t
        frameL = l
        frameT = t
        frameR = r
        frameB = b
        layout(l, t, r, b)
        if (resized) {
            box.invalidateGradient()
            invalidate()
        }
        BakeStickyHelper.reapplyPivot(this)
        if (moved) (parent as? View)?.invalidate()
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
        box.applyVisual(bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle, overflowClip)
        applyOpacity(opacity)
        if (elevation != elevationPx) elevation = elevationPx
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
        invalidate()
    }

    internal fun applyGradient(
        angleDeg: Float,
        stopCount: Int,
        c0: Int,
        c1: Int,
        c2: Int,
        c3: Int,
        s0: Float,
        s1: Float,
        s2: Float,
        s3: Float,
    ) {
        if (box.applyGradient(angleDeg, stopCount, c0, c1, c2, c3, s0, s1, s2, s3)) {
            invalidate()
        }
    }

    internal fun applyShadow(
        colorArgb: Int,
        offsetXPx: Float,
        offsetYPx: Float,
        radiusPx: Float,
        opacity: Float,
    ) {
        if (box.applyShadow(colorArgb, offsetXPx, offsetYPx, radiusPx, opacity)) {
            if (box.hasShadow && elevation != 0f) elevation = 0f
            invalidate()
            (parent as? View)?.invalidate()
        }
    }

    internal fun applyBackgroundImage(
        url: String,
        sizeMode: Int,
        repeatMode: Int,
        widthAuto: Boolean = true,
        heightAuto: Boolean = true,
        widthPct: Float = 0f,
        widthPx: Float = 0f,
        heightPct: Float = 0f,
        heightPx: Float = 0f,
        posXPct: Float = 0f,
        posXPx: Float = 0f,
        posYPct: Float = 0f,
        posYPx: Float = 0f,
        bundleAssetPrefix: String?,
        bundleDir: File?,
    ) {
        if (url.isEmpty() && bgImgDrawer == null) return
        val drawer = bgImgDrawer ?: BakeBackgroundImageDrawer().also { bgImgDrawer = it }
        drawer.apply(
            this, url, sizeMode, repeatMode, widthAuto, heightAuto,
            widthPct, widthPx, heightPct, heightPx, posXPct, posXPx, posYPct, posYPx,
            bundleAssetPrefix, bundleDir,
        ) { invalidate() }
    }

    fun applyText(
        str: String,
        argb: Int,
        fontSizePx: Float,
        weight: Int,
        maxLines: Int,
        textAlign: Int,
        italic: Boolean = false,
        textDecoration: Int = 0,
        textOverflow: Int = 0,
        direction: Int = 0,
        lineHeightPx: Float = 0f,
        letterSpacingPx: Float = 0f,
        insetTopPx: Float = 0f,
        insetRightPx: Float = 0f,
        insetBottomPx: Float = 0f,
        insetLeftPx: Float = 0f,
    ) {
        val textChanged = !hasAppliedText || textValue != str || styledText != null || styledTextPending
        styledText = null
        styledTextPending = false
        val fontChanged = !hasAppliedText ||
            lastFontSizePx != fontSizePx ||
            lastWeight != weight ||
            lastItalic != italic ||
            lastTextDecoration != textDecoration ||
            lastLetterSpacingPx != letterSpacingPx
        val layoutPropsChanged = !hasAppliedText ||
            this.maxLines != maxLines ||
            this.textAlign != textAlign ||
            this.textOverflow != textOverflow ||
            this.textDirection != direction ||
            this.lineHeightPx != lineHeightPx ||
            this.insetTopPx != insetTopPx ||
            this.insetRightPx != insetRightPx ||
            this.insetBottomPx != insetBottomPx ||
            this.insetLeftPx != insetLeftPx
        val colorChanged = !hasAppliedText || lastArgb != argb
        // After a new font the core sends equal values again.
        val fontsChanged = fontGeneration != BakeTextLines.fontGeneration
        if (!textChanged && !fontChanged && !layoutPropsChanged && !colorChanged && !fontsChanged) return

        val typefaceNeedsUpdate = !hasAppliedText || textChanged || fontsChanged || lastWeight != weight || lastItalic != italic
        hasAppliedText = true
        if (colorChanged) {
            lastArgb = argb
            paint.color = argb
        }
        if (textChanged) {
            textValue = str
            if (explicitA11yLabel.isNullOrEmpty() && !contentDescription.contentEquals(str)) {
                contentDescription = str
            }
        }
        if (fontChanged) {
            if (lastFontSizePx != fontSizePx) {
                lastFontSizePx = fontSizePx
                paint.textSize = fontSizePx
            }
            if (lastWeight != weight || lastItalic != italic) {
                lastWeight = weight
                lastItalic = italic
            }
            if (lastTextDecoration != textDecoration) {
                lastTextDecoration = textDecoration
            }
            // Paint stores tracking in em. Recompute it when the size changes, too.
            lastLetterSpacingPx = letterSpacingPx
            paint.letterSpacing = if (fontSizePx > 0f) letterSpacingPx / fontSizePx else 0f
        }
        if (typefaceNeedsUpdate) {
            refreshResolvedFont()
        }
        if (layoutPropsChanged) {
            this.maxLines = maxLines
            this.textAlign = textAlign
            // The core's fragments of a paragraph can stay the same when only the sign is another one.
            if (this.textOverflow != textOverflow) inlineCache.markTextDirty(hasInlinePaint)
            this.textOverflow = textOverflow
            this.textDirection = direction
            this.lineHeightPx = lineHeightPx
            this.insetTopPx = insetTopPx
            this.insetRightPx = insetRightPx
            this.insetBottomPx = insetBottomPx
            this.insetLeftPx = insetLeftPx
        }
        if (textChanged || fontChanged || layoutPropsChanged || fontsChanged) {
            layoutDirty = true
            directMeasuredWidthPx = -1
        }
        invalidate()
        if (colorChanged) invalidateShadowInTextColor()
    }

    /** A shadow in the color of the text can lie outside the box, where only the parent draws again. */
    internal fun invalidateShadowInTextColor() {
        if (hasShadowInTextColor) (parent as? View)?.invalidate()
    }

    /**
     * The insets of the text it has, in px. They are the ones [applyText] compares with. The lines stay:
     * drawing measures again only when the content width is another one.
     */
    internal fun applyTextInsets(topPx: Float, rightPx: Float, bottomPx: Float, leftPx: Float) {
        if (insetTopPx == topPx && insetRightPx == rightPx && insetBottomPx == bottomPx && insetLeftPx == leftPx) return
        insetTopPx = topPx
        insetRightPx = rightPx
        insetBottomPx = bottomPx
        insetLeftPx = leftPx
        invalidate()
    }

    /** Whether the core made the box for unbroken lines, with the text and the insets it has now. */
    internal fun applyUnbroken(value: Boolean) {
        if (unbroken == value) return
        unbroken = value
        layoutDirty = true
        directMeasuredWidthPx = -1
        invalidate()
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(max(0, frameR - frameL), max(0, frameB - frameT))
    }

    internal fun dumpFontFamily(): String = resolvedFamilyName ?: BakeTypefaceCache.currentDefaultFamily()

    /**
     * The lines of the layout this text was last drawn with, for the parity dump. Null when the text
     * changed or was not drawn since: the dump never makes a layout. As in the core's count, a box that
     * clips leaves out the lines of a mixed paragraph whose middle is below it. Null too for a text with
     * inline paint: a layout from before is not what is on screen. [drawsCoreLines] speaks for it.
     */
    internal fun drawnLines(): Int? {
        val widthUnits = BakeTextLineBreaker.widthUnits(contentWidthPx().toDouble())
        if (hasInlinePaint || textValue.isEmpty() || directMeasuredWidthPx != widthUnits) return null
        if (canUseDirectSingleLine) return 1
        val sl = staticLayout?.takeIf { !layoutDirty && layoutWidthPx == widthUnits } ?: return null
        if (styledText == null || !box.overflowClip) return sl.lineCount
        return (0 until sl.lineCount).count { insetTopPx + (sl.getLineTop(it) + sl.getLineBottom(it)) / 2f < height }
    }

    /** This text was last drawn from the pieces the core placed, so its lines are the core's. For the parity dump. */
    internal fun drawsCoreLines(): Boolean =
        hasInlinePaint && !inlineCache.textDirty && preparedInlineFragments.isNotEmpty()

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        followLanguages()
    }

    /** Outside the window it heard of no change, for example as a row that a list kept for later. */
    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        followLanguages()
    }

    private fun followLanguages() {
        if (!paint.useLanguagesOf(context)) return
        layoutDirty = true
        directMeasuredWidthPx = -1
        invalidateInlineTextCache()
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        drawBakeText(canvas)
    }
}
