package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.util.ReflectionHelpers.ClassParameter

/**
 * The texts of the pages `text-label-remount` and `text-wrapped-remount` of benchmarks/text-mount, and of a row of its lists.
 * Each text is new, so it is measured and drawn for the first time.
 */
internal enum class CountedText(val fontDp: Float, val lineDp: Float, val boxDp: Float, val heightDp: Float) {
    LABEL(10f, 14f, 185f, 14f), WRAPPED(10f, 14f, 185f, 56f), ROW(15f, 20f, 280f, 96f);

    /** `textOf` and `remountedText` of page/rows.ts. */
    fun text(at: Int): String = if (this == LABEL) {
        "${word(at * 2)} ${word(at * 2 + 1)}"
    } else {
        (listOf("R" + at.toString().padStart(4, '0')) + List(4 + at % 6) { word(at * 9 + it) }).joinToString(" ")
    }

    private companion object {
        val SYLLABLES = "bdgkmnpsvz".flatMap { c -> "ae".map { "$c$it" } }

        fun word(k: Int): String {
            var rest = ((k.toLong() * 7919) % 160_000).toInt()
            val letters = StringBuilder()
            repeat(4) {
                letters.append(SYLLABLES[rest % 20])
                rest /= 20
            }
            return letters.append(listOf("", "n", "ns")[k % 3]).toString()
        }
    }
}

/** One text of a page: the core's questions about it, and its view with its first drawing. */
internal class TextOnAPage(
    private val host: BakeViewHost,
    private val kind: CountedText,
    at: Int,
    val text: String = kind.text(at),
    private val maxLines: Int = 0,
) {
    private val words = text.split(' ')
    private val widthPx = Math.round(kind.boxDp * host.density)
    private val heightPx = Math.round(kind.heightDp * host.density)
    val view = host.createViewImpl(VIEW_KIND_TEXT) as BakeText
    val pixels: Bitmap = Bitmap.createBitmap(widthPx, heightPx, Bitmap.Config.ARGB_8888)

    /** Each word alone, then the text in its box. Both sides have the same core, so it asks both for the same. */
    fun measure() {
        for (i in words.indices) host.measureText(words[i], kind.fontDp, 400, 1, Float.POSITIVE_INFINITY)
        host.measureText(text, kind.fontDp, 400, maxLines, kind.boxDp)
    }

    fun mount() {
        view.applyText(
            str = text, argb = 0xFF111111.toInt(), fontSizePx = kind.fontDp * host.density, weight = 400, maxLines = maxLines,
            textAlign = 0, lineHeightPx = kind.lineDp * host.density,
        )
        view.applyFrame(0, 0, widthPx, heightPx)
    }

    fun draw(canvas: Canvas) = view.drawBakeText(canvas)
}

internal fun countedHost() = BakeViewHost(
    context = RuntimeEnvironment.getApplication(),
    onDispatchEvent = { _, _, _, _ -> },
    onFireTimer = {},
    onFireRaf = { _, _ -> },
    onResolveFetch = { _, _, _, _, _ -> },
)

/**
 * Counts the text layouts that are built, by their builders. `build` cannot be counted: Android uses builders again, and one that
 * another test class left has no shadow of this class.
 */
@Implements(StaticLayout.Builder::class)
class ShadowCountedLayouts {
    companion object {
        var built = 0

        /** The letters in them. */
        var letters = 0

        @JvmStatic
        @Implementation
        fun obtain(source: CharSequence, start: Int, end: Int, paint: TextPaint, width: Int): StaticLayout.Builder {
            built++
            letters += end - start
            return Shadow.directlyOn<StaticLayout.Builder, StaticLayout.Builder>(
                StaticLayout.Builder::class.java,
                "obtain",
                ClassParameter.from(CharSequence::class.java, source),
                ClassParameter.from(Int::class.javaPrimitiveType, start),
                ClassParameter.from(Int::class.javaPrimitiveType, end),
                ClassParameter.from(TextPaint::class.java, paint),
                ClassParameter.from(Int::class.javaPrimitiveType, width),
            )
        }
    }
}

/** Counts `Layout.getDesiredWidth`, which measures a text with a paint of its own. */
@Implements(Layout::class)
class ShadowCountedWidths {
    companion object {
        var asked = 0

        /** The letters in them. */
        var letters = 0

        @JvmStatic
        @Implementation
        fun getDesiredWidth(source: CharSequence, paint: TextPaint): Float {
            asked++
            letters += source.length
            return Shadow.directlyOn<Float, Layout>(
                Layout::class.java,
                "getDesiredWidth",
                ClassParameter.from(CharSequence::class.java, source),
                ClassParameter.from(TextPaint::class.java, paint),
            )
        }
    }
}

/** What our code asks of Android for texts. Calls that Android makes itself are not in it. */
internal class Asked {
    /** Widths of a text. `ShadowCountedWidths` comes on top, and on Android 10 and later a shaped line: `BakeTextLines.shapeCount`. */
    var widths = 0

    /** Changes and font metrics of a paint. Each is one native call. */
    var paint = 0

    /** Calls of the canvas, those that draw text and all others. */
    var texts = 0
    var canvas = 0
}

internal class CountingPaint(from: TextPaint, private val asked: Asked) : TextPaint(from) {
    init {
        // `Paint(from)` has them, but only as native state.
        typeface = from.typeface
    }

    @Suppress("USELESS_ELVIS", "SENSELESS_COMPARISON") // The super constructor calls the setters before `asked` is there.
    private fun changed() {
        if (asked != null) asked.paint++
    }

    override fun setTextSize(size: Float) { changed(); super.setTextSize(size) }
    override fun setTypeface(face: Typeface?): Typeface? { changed(); return super.setTypeface(face) }
    override fun setFontFeatureSettings(settings: String?) { changed(); super.setFontFeatureSettings(settings) }
    override fun setLetterSpacing(spacing: Float) { changed(); super.setLetterSpacing(spacing) }
    override fun getFontMetrics(metrics: FontMetrics?): Float { changed(); return super.getFontMetrics(metrics) }

    override fun getRunAdvance(
        text: CharSequence, start: Int, end: Int, contextStart: Int, contextEnd: Int, isRtl: Boolean, offset: Int,
    ): Float {
        asked.widths++
        return super.getRunAdvance(text, start, end, contextStart, contextEnd, isRtl, offset)
    }

    override fun measureText(text: String, start: Int, end: Int): Float {
        asked.widths++
        return super.measureText(text, start, end)
    }
}

internal class CountingCanvas(pixels: Bitmap, private val asked: Asked) : Canvas(pixels) {
    override fun save(): Int { asked.canvas++; return super.save() }
    override fun restore() { asked.canvas++; super.restore() }
    override fun restoreToCount(count: Int) { asked.canvas++; super.restoreToCount(count) }
    override fun translate(dx: Float, dy: Float) { asked.canvas++; super.translate(dx, dy) }
    override fun scale(sx: Float, sy: Float) { asked.canvas++; super.scale(sx, sy) }
    override fun clipRect(left: Float, top: Float, right: Float, bottom: Float): Boolean {
        asked.canvas++
        return super.clipRect(left, top, right, bottom)
    }
    override fun drawRect(left: Float, top: Float, right: Float, bottom: Float, paint: Paint) {
        asked.canvas++
        super.drawRect(left, top, right, bottom, paint)
    }
    override fun drawText(text: String, x: Float, y: Float, paint: Paint) {
        asked.texts++
        super.drawText(text, x, y, paint)
    }
    override fun drawText(text: CharSequence, start: Int, end: Int, x: Float, y: Float, paint: Paint) {
        asked.texts++
        super.drawText(text, start, end, x, y, paint)
    }
    override fun drawTextRun(
        text: android.graphics.text.MeasuredText, start: Int, end: Int, contextStart: Int, contextEnd: Int,
        x: Float, y: Float, isRtl: Boolean, paint: Paint,
    ) {
        asked.texts++
        super.drawTextRun(text, start, end, contextStart, contextEnd, x, y, isRtl, paint)
    }
}

/** Puts a counting paint in the place of the one in the field `paint` of [owner]. */
internal fun countPaintOf(owner: Any, asked: Asked) {
    val field = owner.javaClass.getDeclaredField("paint").apply { isAccessible = true }
    field.set(owner, CountingPaint(field.get(owner) as TextPaint, asked))
}
