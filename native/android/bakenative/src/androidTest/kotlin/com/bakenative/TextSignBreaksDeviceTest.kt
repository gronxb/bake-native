package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.text.Layout
import android.text.SpannableString
import android.text.Spanned
import android.text.StaticLayout
import android.text.TextPaint
import android.text.style.MetricAffectingSpan
import kotlin.math.ceil
import kotlin.math.roundToInt
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/**
 * Chromium ends a line at a space whatever follows, also a sign: "and the / .tsrx" (#1012). Android follows UAX #14,
 * which keeps some signs with the word before the space. The expected lines are those of
 * tests/e2e/parity5/sign-break-probe.mjs on keep/1012-break-probe. The cases of `TextSignBreaksTest`, on the device's
 * text library: it decides where a line may end.
 */
class TextSignBreaksDeviceTest {
    @get:Rule val device = TextOnDevice()

    @Before
    fun parityFonts() {
        BakeTypefaceCache.registerFont("Bake Parity Sans", device.font("BakeParitySans-Regular.ttf"))
        BakeTypefaceCache.setDefaultFamily("Bake Parity Sans")
        BakeFontRegistry.replaceManifestFontFaces(
            listOf("BakeParitySans-Regular.ttf" to 0..0x7f, "BakeParityHebrew-Regular.ttf" to 0x590..0x5ff)
                .map { (file, range) ->
                    BakeFontFaceRule(
                        family = "Two Files", familyLower = "two files", weightMin = 400, weightMax = 400,
                        italic = false, unicodeRanges = listOf(range), file = device.font(file), assetPath = null,
                        assets = null, isVariable = false,
                    )
                },
        )
    }

    @After
    fun systemFont() {
        BakeFontRegistry.replaceManifestFontFaces(emptyList())
        BakeTypefaceCache.setDefaultFamily(null)
    }

    private fun view(text: String, width: Float, family: String, clamp: Int = 0, spacing: Float = 0f, rtl: Boolean = false): BakeText {
        val view = BakeText(device.context)
        val frame = ceil(width).toInt()
        view.applyText(
            str = text, argb = Color.BLACK, fontSizePx = SIZE, weight = 400, maxLines = clamp, textAlign = 0,
            textOverflow = if (clamp > 0) 1 else 0, letterSpacingPx = spacing, insetRightPx = frame - width,
            direction = if (rtl) 1 else 0,
        )
        view.applyTextExtras(family, FONT_SYNTHESIS_ALL, "")
        view.applyFrame(0, 0, frame, 400)
        view.drawBakeText(Canvas(Bitmap.createBitmap(frame, 400, Bitmap.Config.ARGB_8888)))
        return view
    }

    private fun measure(text: String, width: Float, family: String): Pair<Float, Float> {
        val density = device.context.resources.displayMetrics.density
        val measurer = BakeTextMeasurer(density)
        val packed = if (family.isEmpty()) {
            measurer.measure(text, SIZE / density, 400, 0, width / density)
        } else {
            measurer.measureStyled(family, text, SIZE / density, 400, false, 0, width / density, FONT_SYNTHESIS_ALL)
        }
        return Float.fromBits((packed ushr 32).toInt()) * density to Float.fromBits(packed.toInt())
    }

    /** The lines of [text] in a box with room for [first] and 2 px more. A sign with its space needs more. */
    private fun lines(text: String, first: String, family: String = "", rtl: Boolean = false): List<String> {
        val width = measure(first, -1f, family).first + 2f
        val layout = checkNotNull(view(text, width, family, rtl = rtl).staticLayout) { "\"$text\" is on one line" }
        device.say("\"$text\" in $width px: ${layout.lineCount} lines")
        val measured = measure(text, width, family).second / measure("H", -1f, family).second
        assertEquals("lines measured for \"$text\"", layout.lineCount, measured.roundToInt())
        return linesOf(layout)
    }

    private fun linesOf(layout: Layout) = (0 until layout.lineCount).map {
        withoutLineBreakMarks(layout.text, layout.getLineStart(it), layout.getLineEnd(it)).trim()
    }

    /** For each sign that gets other lines than Chromium: the sign and its lines. */
    private fun others(first: String, rest: String, family: String = "", rtl: Boolean = false): List<String> = SIGNS.mapNotNull { sign ->
        val got = lines("$first $sign$rest", first, family, rtl)
        if (got == listOf(first, "$sign$rest")) null else "$sign $got"
    }

    @Test
    fun theTextOfTheIssue() =
        assertEquals(listOf("mount and the", ".tsrx parts"), lines("mount and the .tsrx parts", "mount and the"))

    @Test
    fun anySignBeforeAWord() = assertEquals(emptyList<String>(), others("HH HHH", "HH"))

    @Test
    fun anySignBeforeADigit() = assertEquals(emptyList<String>(), others("HH HHH", "5"))

    @Test
    fun anySignOnItsOwn() = assertEquals(emptyList<String>(), others("HH HHH", ""))

    @Test
    fun anySignAfterADigit() = assertEquals(emptyList<String>(), others("HH 12", "HH"))

    @Test
    fun anySignInATextOfTwoFonts() =
        assertEquals(emptyList<String>(), others("HH \u05e9\u05dc\u05d5\u05dd", "HH", family = "Two Files"))

    @Test
    fun anySignAfterAKoreanWord() {
        assertEquals(emptyList<String>(), others("HH 한국어", ""))
        assertEquals(emptyList<String>(), others("HH 한국어", "5"))
        assertEquals(emptyList<String>(), others("HH 한국어", " 한"))
    }

    @Test
    fun anySignInAParagraphFromRightToLeft() {
        val word = "\u05e9\u05dc\u05d5\u05dd"
        assertEquals(emptyList<String>(), others("$word $word", word, family = "Two Files", rtl = true))
    }

    /** What the app and a screen reader get is the text of the app. */
    @Test
    fun theAddedCharactersStayInTheLayout() {
        val text = "HH HHH .HH"
        val view = view(text, measure("HH HHH", -1f, "").first + 2f, "")
        val layout = checkNotNull(view.staticLayout).text
        assertEquals("SETUP: added characters", 1, layout.indices.count { isLineBreakMark(layout, it) })
        assertEquals("the text of the view", text, view.textValue)
        assertEquals("the description", text, view.contentDescription.toString())
        val info = view.createAccessibilityNodeInfo()
        assertEquals("what a screen reader gets", text to text, info.text.toString() to info.contentDescription.toString())
        assertEquals("the lines in the dump", 2, view.drawnLines())
        val alone = view.paint.getRunAdvance(text, 0, text.length, 0, text.length, false, text.length)
        assertEquals("the measured width", alone, measure(text, -1f, "").first, 0.1f)
    }

    /** Guards: these lines are Chromium's already and have to stay. */
    @Test
    fun aSignDirectlyBehindAKoreanWordStaysWithItsLastLetter() {
        for (sign in listOf(".", ",", "!", "?", ":", ")")) {
            assertEquals(listOf("HH 한국", "어$sign 문"), lines("HH 한국어$sign 문", "HH 한국어"))
        }
    }

    @Test
    fun koreanWithoutASignKeepsItsLines() {
        assertEquals(listOf("HH 한국어", "문장"), lines("HH 한국어 문장", "HH 한국어"))
        assertEquals(listOf("HH 한국", "어문"), lines("HH 한국어문", "HH 한국"))
    }

    @Test
    fun aNoBreakSpaceStillKeepsTheSignWithItsWord() =
        assertEquals(listOf("HH", "HHH\u00A0.H"), lines("HH HHH\u00A0.H", "HH HHH"))

    /** The lines of [text] cut after [clamp] lines, in a box with 1 px more room than its last line [cut] needs. */
    private fun cutLines(text: String, cut: String, clamp: Int, spacing: Float): List<String> {
        val width = measure(cut, -1f, "").first + cut.length * spacing + 1f
        val layout = checkNotNull(view(text, width, "", clamp, spacing).staticLayout)
        return (0 until layout.lineCount).map {
            layout.text.substring(layout.getLineStart(it), layout.getLineEnd(it)).trimEnd()
        }
    }

    @Test
    fun aCutBeforeASignLosesNoMoreThanBeforeAWord() {
        val cut = "HH HHH\u2026"
        for (spacing in listOf(0f, 2f)) for (end in listOf("HHHHH", ".HHHH")) {
            assertEquals("$end, spacing $spacing", listOf("HH HHH", cut), cutLines("HH HHH HH HHH $end", cut, 2, spacing))
        }
    }

    @Test
    fun aCutBehindASignLosesNoLetter() {
        for (spacing in listOf(0f, 2f)) {
            assertEquals("spacing $spacing", listOf("H .H\u2026"), cutLines("H .H HHHHH", "H .H\u2026", 1, spacing))
        }
    }

    @Test
    fun aCutTextOfTwoFontsKeepsEachFontOnItsLetters() {
        // Room for the whole Hebrew word and the space behind it, but not for the next word. A `…` in the place of a
        // letter would have that letter's font. The width is a number: the measured width of a `…` depends on its font.
        val view = view("H .H \u05e9\u05dc\u05d5\u05dd HHHHHHHH", 264f, "Two Files", clamp = 1)
        val text = checkNotNull(view.staticLayout).text.toString()
        assertEquals("one line, cut: $text", 1 to '\u2026', view.staticLayout!!.lineCount to text.last())
        val hebrew = checkNotNull(view.layoutRuns)
            .map { text.substring(it.start.coerceAtMost(text.length), it.end.coerceAtMost(text.length)) }
            .filter { part -> part.any { it in '\u0590'..'\u05ff' } }
        assertEquals("the parts with Hebrew", listOf("\u05e9\u05dc\u05d5\u05dd"), hebrew)
    }

    @Test
    fun anAddedBreakTakesNoRoomBesideAHebrewWord() = assertAddedBreaksTakeNoRoom(spacing = 0f)

    @Test
    fun anAddedBreakTakesNoLetterSpacingBesideAHebrewWord() = assertAddedBreaksTakeNoRoom(spacing = 2f)

    /** The layout itself draws a left-to-right text with a Hebrew word. It has to look as without the added breaks. */
    private fun assertAddedBreaksTakeNoRoom(spacing: Float) {
        val text = "HH .HH \u05e9\u05dc\u05d5\u05dd .H"
        val view = view(text, 600f, "Two Files", spacing = spacing)
        assertEquals("SETUP: a device pixel is a CSS pixel, so Chromium's width fits", 1f, view.density)
        val added = checkNotNull(view.staticLayout)
        assertEquals("SETUP: added breaks", 2, marksIn(added))
        assertEquals("SETUP: lines", 1, added.lineCount)
        val withBreaks = inkColumns(view)

        val runs = checkNotNull(view.resolvedRuns)
        val own = BakeFontRegistry.toSpannable(text, runs)
        val plain = BakeTextLineBreaker.breakLines(
            if (spacing == 0f) own else inThePiecesOf(added.text, own), view.paint, view.layoutWidthPx, view.density, whole = true,
        )
        view.staticLayout = plain
        view.layoutRuns = runs
        val without = inkColumns(view)
        sayWhereTheyDiffer(view, added, plain, runs)
        assertSame("SETUP: the text without breaks was drawn", plain, view.staticLayout)
        assertEquals("columns with ink", without, withBreaks)

        // Both are measured now, with the paint at its size in device pixels. BakeTextMeasurer is no reference here: it
        // kerns the letters of a Hebrew word in reverse order, which makes this line 1.16 px too wide, on main too.
        assertEquals("the width of the line", plain.getLineWidth(0), added.getLineWidth(0), 0.5f)
        // The width in Chromium (hebrew-width-probe.mjs on keep/1012-break-probe), and the spacing for each character of
        // the app's own text.
        assertEquals("Chromium's width of the line", 283.83f + text.length * spacing, added.getLineWidth(0), 0.5f)
    }

    /** Notes each piece that Android gives to the canvas: its place, and where each of its letters starts on the screen. */
    private inner class PiecesCanvas(bitmap: Bitmap, private val name: String) : Canvas(bitmap) {
        private val values = FloatArray(9)

        private fun note(text: String, x: Float, rtl: Boolean, paint: Paint) {
            @Suppress("DEPRECATION")
            matrix.getValues(values)
            val toPx = values[Matrix.MSCALE_X]
            // A letter is drawn at a quarter of a device pixel, so the part behind the last quarter decides which one.
            val letters = text.indices.joinToString(" ") { at ->
                val place = values[Matrix.MTRANS_X] + (x + paint.getRunAdvance(text, 0, text.length, 0, text.length, rtl, at)) * toPx
                "%.4f".format(place)
            }
            val codes = text.map { "%04X".format(it.code) }.joinToString(" ")
            device.say("$name: piece $codes at $x, right to left $rtl, size ${paint.textSize} times $toPx, spacing ${paint.letterSpacing}, letters at $letters px")
        }

        override fun drawTextRun(
            text: CharArray, index: Int, count: Int, contextIndex: Int, contextCount: Int, x: Float, y: Float, isRtl: Boolean, paint: Paint,
        ) {
            note(String(text, index, count), x, isRtl, paint)
            super.drawTextRun(text, index, count, contextIndex, contextCount, x, y, isRtl, paint)
        }

        override fun drawTextRun(
            text: CharSequence, start: Int, end: Int, contextStart: Int, contextEnd: Int, x: Float, y: Float, isRtl: Boolean, paint: Paint,
        ) {
            note(text.substring(start, end), x, isRtl, paint)
            super.drawTextRun(text, start, end, contextStart, contextEnd, x, y, isRtl, paint)
        }
    }

    private fun marksIn(layout: Layout) = layout.text.indices.count { isLineBreakMark(layout.text, it) }

    /** For the log: each column that one of the two layouts draws otherwise, and each letter that stands elsewhere. */
    private fun sayWhereTheyDiffer(view: BakeText, added: StaticLayout, plain: StaticLayout, runs: List<BakeFontRun>) {
        fun strongest(name: String, layout: StaticLayout, layoutRuns: List<BakeFontRun>): List<Int> {
            view.staticLayout = layout
            view.layoutRuns = layoutRuns
            val bitmap = Bitmap.createBitmap(view.width, 100, Bitmap.Config.ARGB_8888)
            view.drawBakeText(PiecesCanvas(bitmap, name))
            return (0 until bitmap.width).map { x -> (0 until 100).maxOf { Color.alpha(bitmap.getPixel(x, it)) } }
        }
        val with = strongest("with the added breaks", added, BakeTextLineBreaker.lineRuns(view.textValue, added.text.toString(), runs))
        val without = strongest("without", plain, runs)
        with.indices.filter { with[it] != without[it] }.forEach {
            device.say("column $it: strongest alpha ${with[it]} with the added breaks, ${without[it]} without")
        }
        device.say("the same picture in the layout's own pixels: ${samePicture(added, plain)}")
        var at = 0
        for (letter in plain.text.indices) {
            while (added.text[at] != plain.text[letter]) at++
            val (there, here) = added.getPrimaryHorizontal(at) to plain.getPrimaryHorizontal(letter)
            device.say("letter $letter U+%04X: at $there with the added breaks, $here without, difference ${there - here}".format(plain.text[letter].code))
            at++
        }
    }

    /**
     * [plain] in the pieces that Android makes of [added], the same text with breaks that take no letter-spacing. Android
     * 9 starts each word at a whole pixel of the layout, counted from the start of its piece (`int x0 = mAdvance` in
     * minikin's Layout.cpp). So a letter in a longer piece stands up to a pixel of the layout further left, also where
     * nothing is added. In the same pieces only the added character itself is left to see.
     */
    private fun inThePiecesOf(added: CharSequence, plain: CharSequence): CharSequence {
        val out = SpannableString(plain)
        val starts = added.indices.filter { isLineBreakMark(added, it) }.mapIndexed { before, at -> at - before }
        for ((i, start) in starts.withIndex()) {
            out.setSpan(Piece(), start, starts.getOrElse(i + 1) { out.length }, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        return out
    }

    /** Changes nothing, but Android draws the text under it as a piece of its own. */
    private class Piece : MetricAffectingSpan() {
        override fun updateMeasureState(paint: TextPaint) = Unit

        override fun updateDrawState(paint: TextPaint) = Unit
    }

    /** What [layout] itself draws, without the host's own way to draw a line. */
    private fun samePicture(added: Layout, plain: Layout): Boolean {
        // In the layout's own pixels a letter is many times its size on the screen.
        val (width, height) = ceil(plain.getLineMax(0)).toInt() + 8 to plain.height
        fun picture(of: Layout?) = Bitmap.createBitmap(width, height, Bitmap.Config.ALPHA_8).also { of?.draw(Canvas(it)) }
        // At most two at a time: they are large.
        fun sameAs(of: Layout?, other: Bitmap): Boolean {
            val bitmap = picture(of)
            return bitmap.sameAs(other).also { bitmap.recycle() }
        }
        val without = picture(plain)
        assertFalse("SETUP: the picture has ink", sameAs(null, without))
        return sameAs(added, without).also { without.recycle() }
    }

    /** What the added character changes in a line of [family]: its width, its height or its picture. */
    private fun changedByTheMark(name: String, family: String, spacing: Float): List<String> = TEXTS.mapNotNull { text ->
        val view = view(text, 1000f, family, spacing = spacing)
        // As the host does it: without spacing the added character is no piece of its own.
        val broken = BakeTextLineBreaker.lineText(text, null)
        val source = if (spacing == 0f) broken else withoutSpacingAtBreaks(broken)
        val own = if (spacing == 0f) text else inThePiecesOf(broken, text)
        fun layout(of: CharSequence) =
            BakeTextLineBreaker.breakLines(of, view.paint, view.layoutWidthPx, view.density, whole = true)
        val (added, plain) = layout(source) to layout(own)
        assertTrue("SETUP: \"$text\" has added characters", marksIn(added) > 0)
        assertEquals("SETUP: lines of \"$text\"", 1 to 1, added.lineCount to plain.lineCount)
        val wider = added.getLineMax(0) - plain.getLineMax(0)
        val higher = (added.getLineBottom(0) - added.getLineTop(0)) - (plain.getLineBottom(0) - plain.getLineTop(0))
        val same = samePicture(added, plain)
        if (spacing != 0f) device.say("$name, \"$text\" without added breaks, in pieces and in one: same picture ${samePicture(plain, layout(text))}")
        device.say("$name, spacing $spacing, \"$text\": $wider wider, $higher higher, same picture: $same")
        if (wider == 0f && higher == 0 && same) null else "\"$text\": $wider wider, $higher higher, same picture: $same"
    }

    @Test
    fun theAddedCharacterChangesNothingInTheSystemFont() {
        BakeTypefaceCache.setDefaultFamily(null)
        assertEquals(emptyList<String>(), changedByTheMark("system font", "", 0f))
    }

    @Test
    fun theAddedCharacterChangesNothingInAFontWithoutAGlyphForIt() {
        // BakeParitySans-Regular.ttf has neither U+200B nor U+200C.
        assertEquals(emptyList<String>(), changedByTheMark("app font", "", 0f))
    }

    @Test
    fun theAddedCharacterGetsNoLetterSpacing() {
        assertEquals("app font", emptyList<String>(), changedByTheMark("app font", "", 2f))
        BakeTypefaceCache.setDefaultFamily(null)
        assertEquals("system font", emptyList<String>(), changedByTheMark("system font", "", 2f))
    }

    /**
     * Android ends a line before a dot of a URL, and Chromium keeps the URL whole. The lines stay as on `main`: a quote
     * gets no added character, which would hide the URL from Android 9.
     */
    @Test
    fun aUrlDirectlyBehindASign() {
        val url = "\"https://ab.cd/HH"
        val view = view("HH $url", measure("\"https://ab", -1f, "").first + 2f, "")
        val plain = BakeTextLineBreaker.breakLines("HH $url", view.paint, view.layoutWidthPx, view.density, whole = false)
        val added = checkNotNull(view.staticLayout)
        device.say("a URL behind a sign: ${linesOf(added)}, without the added character ${linesOf(plain)}")
        val found = listOf("HH", "\"https://ab", ".cd/HH")
        assertEquals("without the added character", found, linesOf(plain))
        assertEquals("as the app has it", found, linesOf(added))
    }

    private fun inkColumns(view: BakeText): List<Int> {
        val bitmap = Bitmap.createBitmap(view.width, 100, Bitmap.Config.ARGB_8888)
        view.drawBakeText(Canvas(bitmap))
        val columns = (0 until bitmap.width).filter { x -> (0 until 100).any { Color.alpha(bitmap.getPixel(x, it)) > 64 } }
        return listOf(columns.first(), columns.last(), columns.size)
    }

    @Test
    fun aStyledTextKeepsNoFontsOfTheTextBefore() {
        val text = "HH \u05e9\u05dc\u05d5\u05dd .HH"
        val view = view(text, measure("HH \u05e9\u05dc\u05d5\u05dd", -1f, "Two Files").first + 2f, "Two Files")
        assertNotNull(view.layoutRuns)
        view.styledText = SpannableString(text)
        view.layoutDirty = true
        view.directMeasuredWidthPx = -1
        view.drawBakeText(Canvas(Bitmap.createBitmap(view.width, 400, Bitmap.Config.ARGB_8888)))
        assertEquals(text, checkNotNull(view.staticLayout).text.toString())
        assertNull(view.layoutRuns)
    }

    private companion object {
        const val SIZE = 40f

        /** Signs after a space, between letters that fonts move closer to a sign. */
        val TEXTS = listOf("HH HHH .HH", "To Ya .AV", "of f /f", "HH , HH ) H")

        /** Every ASCII sign. */
        val SIGNS = (0x21..0x7e).map { it.toChar() }.filterNot { it.isLetterOrDigit() }.map { it.toString() }
    }
}
