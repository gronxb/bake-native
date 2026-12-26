package com.bakenative

import android.text.SpanWatcher
import android.text.Spannable
import android.text.SpannableStringBuilder
import android.text.Spanned
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** [BakeFieldFonts] on a text without a view: which parts get a span, and that a right one is not touched. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeFieldFontsTest {
    @get:Rule val core = CoreFontAnswers()
    @get:Rule val folder = TemporaryFolder()

    private val fonts = BakeFieldFonts()

    @Before
    fun openBundle() {
        val latin = repositoryFile("native/rust/crates/bake-text/corpus/fonts/face/BakeFace-Regular.ttf")
        BakeFontRegistry.replaceManifestFontFaces(
            listOf("Latin" to latin, "Korean" to smallKoreanFont(folder.newFile("korean.ttf"))).map { (family, file) ->
                BakeFontFaceRule(
                    family = family, familyLower = family.lowercase(), weightMin = 400, weightMax = 400, italic = false,
                    unicodeRanges = emptyList(), file = file, assetPath = null, assets = null, isVariable = false,
                )
            },
        )
        fonts.families("Latin,Korean", FONT_SYNTHESIS_ALL)
    }

    @After
    fun closeBundle() = BakeFontRegistry.replaceManifestFontFaces(emptyList())

    private fun spans(text: Spanned) = text.getSpans(0, text.length, BakeFieldFontSpan::class.java)
        .sortedBy { text.getSpanStart(it) }

    private fun parts(text: Spanned) = spans(text).map { text.substring(text.getSpanStart(it), text.getSpanEnd(it)) }

    /** Counts what the fonts do to the spans of the text. */
    private class Changes : SpanWatcher {
        var count = 0
        private fun saw(what: Any) { if (what is BakeFieldFontSpan) count++ }
        override fun onSpanAdded(text: Spannable, what: Any, start: Int, end: Int) = saw(what)
        override fun onSpanRemoved(text: Spannable, what: Any, start: Int, end: Int) = saw(what)
        override fun onSpanChanged(text: Spannable, what: Any, ostart: Int, oend: Int, nstart: Int, nend: Int) = saw(what)
    }

    private fun drawn(value: String) = SpannableStringBuilder(value).also { fonts.draw(it, 0, it.length) }

    private val changes = Changes()

    private fun SpannableStringBuilder.type(at: Int, removed: Int, put: String) {
        replace(at, at + removed, put)
        // The text itself moves the spans behind the change.
        changes.count = 0
        fonts.changed(at, removed, put.length)
        fonts.drawChanged(this)
    }

    @Test
    fun linesAreVisitedFromTheFirstTouchedOneToTheLast() {
        fun lines(text: String, from: Int, to: Int) =
            ArrayList<String>().also { found -> forEachLine(text, from, to) { a, b -> found.add(text.substring(a, b)) } }
        assertEquals(listOf("ab", "cd", "ef"), lines("ab\ncd\n\nef", 0, 9))
        assertEquals(listOf("cd"), lines("ab\ncd\n\nef", 4, 4))
        assertEquals("a line break belongs to both lines", listOf("ab", "cd"), lines("ab\ncd\n\nef", 2, 3))
        assertEquals(listOf("ef"), lines("ab\ncd\n\nef", 9, 9))
        assertEquals(emptyList<String>(), lines("", 0, 0))
    }

    @Test
    fun onlyThePartsInAnotherFontGetASpan() {
        assertEquals(emptyList<String>(), parts(drawn("HI HI")))
        assertEquals(listOf("국규", "국"), parts(drawn("HI 국규 I국")))
        assertEquals("not over a line break", listOf("국", "규"), parts(drawn("국\n규")))
    }

    @Test
    fun aKeyChangesNoSpanThatIsRight() {
        val text = drawn("국 HI\n규")
        val before = spans(text)
        text.setSpan(changes, 0, text.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
        text.type(4, 0, "H")
        assertEquals("a letter of the first font", 0, changes.count)
        fonts.draw(text, 0, text.length)
        assertEquals("the same text again", 0, changes.count)
        text.type(1, 0, "규")
        assertEquals(listOf("국규", "규"), parts(text))
        for ((old, new) in before.zip(spans(text))) assertSame("the spans are kept", old, new)
    }

    @Test
    fun aPartThatIsTakenOutLosesItsSpan() {
        val text = drawn("H국I")
        text.type(1, 1, "")
        assertEquals(emptyList<BakeFieldFontSpan>(), spans(text))
        text.type(0, 2, "국")
        text.type(0, 1, "H")
        assertEquals(emptyList<BakeFieldFontSpan>(), spans(text))
    }

    /** Two changes come before the fonts are drawn, as in a batch. The second one is before the first. */
    @Test
    fun severalChangesAreDrawnTogether() {
        val text = drawn("HI\nHI\nHI")
        text.replace(7, 8, "국")
        fonts.changed(7, 1, 1)
        text.replace(0, 1, "규규")
        fonts.changed(0, 1, 2)
        fonts.drawChanged(text)
        assertEquals(listOf("규규", "국"), parts(text))
    }

    @Test
    fun anUnchangedStyleIsNoChange() {
        assertTrue(fonts.style(700, false))
        assertEquals(false, fonts.style(700, false))
        assertEquals("the first family of the list", false, fonts.firstFamily("Latin"))
        assertEquals(false, fonts.families("Latin,Korean", FONT_SYNTHESIS_ALL))
        BakeTextLines.fontsChanged()
        assertTrue("the app has new fonts", fonts.style(700, false))
        assertTrue("another list", fonts.firstFamily("Korean"))
    }
}
