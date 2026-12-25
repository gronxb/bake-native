package com.bakenative

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.nio.ByteBuffer
import kotlin.math.abs
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private const val LATIN = "HI "
private const val KOREAN = "국규"
private const val SIZE = 80f

/** A copy of a font of the repository whose em has [unitsPerEm] units. */
internal fun fontCopy(asset: String, to: File, unitsPerEm: Int): File {
    val bytes = InstrumentationRegistry.getInstrumentation().context.assets.open(asset).use { it.readBytes() }
    val font = ByteBuffer.wrap(bytes)
    val head = (0 until font.getShort(4)).map { 12 + 16 * it }.first { String(bytes, it, 4) == "head" }
    font.putShort(font.getInt(head + 8) + 18, unitsPerEm.toShort())
    checkNotNull(to.parentFile).mkdirs()
    return to.apply { writeBytes(bytes) }
}

/**
 * `font-family: A, B`: each character takes the first family of the list that has it (CSS Fonts 4, "cluster matching").
 *
 * The Korean font of the repository comes from Noto Sans KR, as the system's own does, so both give a Korean character
 * the same width. The test makes copies with a larger em, whose characters are smaller. So the width of a character
 * tells which file it came from.
 */
class SecondFontFamilyDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val folder = File(instrumentation.targetContext.cacheDir, "second-family")
    private val measurer = BakeTextMeasurer(1f)

    // A family keeps its place in the process after its files are gone, so every test has names of its own.
    private val turn = turns++
    private val latin = "Latin $turn"
    private val korean = "Korean $turn"
    private val other = "Other $turn"
    private val latinFile by lazy { file("fonts/face/BakeFace-Regular.ttf", "latin", 2048) }
    private val koreanFile by lazy { file("fonts/BakeCorpusSans-Regular.ttf", "korean", 4096) }
    private val otherFile by lazy { file("fonts/BakeCorpusSans-Regular.ttf", "other", 3072) }

    private fun file(asset: String, name: String, unitsPerEm: Int) = fontCopy(asset, File(folder, "$name-$turn.ttf"), unitsPerEm)

    /** As a root does with the fonts in the manifest of its bundle, in that order. */
    private fun open(vararg fonts: Pair<String, File>, ranges: Map<File, String> = emptyMap()) {
        // The entries `bake build` writes: `css` is the body of the `@font-face` rule.
        val entries = fonts.map { (family, file) ->
            val range = ranges[file]?.let { "; unicode-range: $it" }.orEmpty()
            JSONObject()
                .put("family", family).put("weight", "400").put("style", "normal")
                .put("sources", JSONArray().put(JSONObject().put("url", file.name)))
                .put("css", "font-family: '$family'; src: url(${file.name})$range")
        }
        val rules = parseManifestFontEntries(JSONObject().put("fonts", JSONArray(entries)).toString()).map {
            BakeFontFaceRule(
                family = it.family, familyLower = it.familyLower, weightMin = it.weightMin, weightMax = it.weightMax,
                italic = it.italic, unicodeRanges = it.unicodeRanges, file = File(folder, it.candidateUrls.single()),
                assetPath = null, assets = null, isVariable = it.isVariable,
            )
        }
        assertEquals("SETUP: rules", fonts.size, rules.size)
        for (rule in rules) BakeTypefaceCache.registerFont(rule.family, rule.file!!)
        BakeFontRegistry.replaceManifestFontFaces(rules)
    }

    private fun paint(typeface: Typeface) = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG)
        .apply { textSize = SIZE; this.typeface = typeface }

    private fun width(typeface: Typeface, text: String) = paint(typeface).measureText(text)

    private val sources by lazy {
        mapOf(
            "latin" to Typeface.createFromFile(latinFile),
            "korean" to Typeface.createFromFile(koreanFile),
            "other" to Typeface.createFromFile(otherFile),
            "system" to Typeface.DEFAULT,
        )
    }

    /** The file that a character of this width comes from. */
    private fun source(character: String, advance: Float, of: Set<String>): String =
        of.singleOrNull { abs(width(sources.getValue(it), character) - advance) < 1f } ?: "unknown ($advance px)"

    /** The height of what [draw] draws, right of [from]. */
    private fun inkHeight(from: Float, draw: (Canvas) -> Unit): Int {
        val bitmap = Bitmap.createBitmap(800, 400, Bitmap.Config.ARGB_8888)
        draw(Canvas(bitmap).apply { translate(0f, 100f) })
        val rows = (0 until 400).filter { y -> (from.toInt() until 800).any { x -> Color.alpha(bitmap.getPixel(x, y)) > 64 } }
        return if (rows.isEmpty()) 0 else rows.last() - rows.first() + 1
    }

    /** The same for a text with the style [families]. */
    private fun inkHeight(families: String, text: String, from: Float): Int {
        var height = 0
        instrumentation.runOnMainSync {
            val view = BakeText(instrumentation.targetContext)
            view.applyText(text, Color.BLACK, SIZE, 400, 0, 0)
            view.applyTextExtras(families, FONT_SYNTHESIS_ALL, "")
            view.layout(0, 0, 800, 200)
            height = inkHeight(from) { view.drawBakeText(it) }
        }
        return height
    }

    /** Measures and draws one line in both scripts. */
    private fun checkLine(families: String) {
        val text = LATIN + KOREAN
        val advances = measurer.runAdvances(families, text, SIZE, 400, false, false, 0).copyOf(text.length)
        val koreanSources = setOf("korean", "other", "system")
        val measured = KOREAN.indices.map { source(KOREAN[it].toString(), advances[LATIN.length + it], koreanSources) }
        assertEquals("the Latin letters are measured with", "latin", source("H", advances[0], setOf("latin", "korean", "other")))
        assertEquals("the Korean characters are measured with", listOf("korean", "korean"), measured)
        val alone = inkHeight(0f) { it.drawText(KOREAN, 0f, SIZE, paint(sources.getValue("korean"))) }
        val drawn = inkHeight(families, text, width(sources.getValue("latin"), LATIN))
        assertTrue("the Korean characters are drawn $drawn px high, their own font draws them $alone px high", abs(drawn - alone) <= 2)
    }

    @Before
    fun theFilesAreToldApart() {
        val widths = listOf("korean", "other", "system").map { width(sources.getValue(it), "국") }
        assertTrue("SETUP: $widths", widths.indices.all { a -> (0 until a).all { b -> abs(widths[a] - widths[b]) > 5f } })
    }

    @After
    fun reset() {
        folder.deleteRecursively()
        BakeFontRegistry.replaceManifestFontFaces(emptyList())
        // The first call drops the families whose files are gone.
        BakeTypefaceCache.setDefaultFamily("none $turn")
        BakeTypefaceCache.setDefaultFamily(null)
    }

    /** The control: the Korean font works, and its characters are drawn smaller than the system's. */
    @Test
    fun theKoreanFontAlone() {
        open(latin to latinFile, korean to koreanFile)
        val advance = measurer.runAdvances(korean, KOREAN, SIZE, 400, false, false, 0)[0]
        assertEquals("korean", source("국", advance, setOf("korean", "other", "system")))
        val own = inkHeight(korean, KOREAN, 0f)
        val system = inkHeight("sans-serif", KOREAN, 0f)
        assertTrue("own $own px, system $system px", own > 0 && system - own > 10)
    }

    @Test
    fun theKoreanFontNamedSecond() {
        open(latin to latinFile, korean to koreanFile)
        checkLine("$latin, $korean")
    }

    /** The other font comes first in the bundle and has the characters too, but the style does not name it. */
    @Test
    fun theKoreanFontNamedSecondAfterAnUnnamedOneInTheBundle() {
        open(other to otherFile, latin to latinFile, korean to koreanFile)
        checkLine("$latin, $korean")
    }

    /** The generic family is one font. Android's fallback fonts, which have the characters too, come after the list. */
    @Test
    fun theKoreanFontNamedAfterAGenericFamily() {
        open(other to otherFile, latin to latinFile, korean to koreanFile)
        checkLine("$latin, sans-serif, $korean")
    }

    @Test
    fun theFontOfAGenericFamilyIsFound() {
        val families = mapOf("sans-serif" to Typeface.SANS_SERIF, "serif" to Typeface.SERIF, "monospace" to Typeface.MONOSPACE)
        for ((family, typeface) in families) {
            val glyphs = BakeSystemFonts.glyphs(family, typeface)
            assertEquals("$family: a, é, 국", listOf(true, true, false), listOf('a', 'é', '국').map { glyphs?.has(it.code) })
        }
    }

    @Test
    fun theKoreanFontNamedSecondIsTheDefaultFontOfTheApp() {
        BakeTypefaceCache.setDefaultFamily(korean)
        open(latin to latinFile, korean to koreanFile)
        checkLine("$latin, $korean")
    }

    /** The app calls `registerFont` for the Korean font, and no `@font-face` rule has its name (#1009). */
    @Test
    fun theKoreanFontNamedSecondIsOnlyRegistered() {
        open(latin to latinFile)
        BakeNativeRootView.registerFont(korean, koreanFile)
        checkLine("$latin, $korean")
    }

    /** From Android 10 the first registered font is also the first fallback, so it must not be the named one. */
    @Test
    fun theKoreanFontNamedSecondIsRegisteredAfterAnUnnamedOne() {
        open(latin to latinFile)
        BakeNativeRootView.registerFont(other, otherFile)
        BakeNativeRootView.registerFont(korean, koreanFile)
        checkLine("$latin, $korean")
    }

    @Test
    fun bothFontsAreOnlyRegistered() {
        BakeNativeRootView.registerFont(other, otherFile)
        BakeNativeRootView.registerFont(latin, latinFile)
        BakeNativeRootView.registerFont(korean, koreanFile)
        checkLine("$latin, $korean")
    }

    /**
     * The text stands in a box that does not stretch it: right under the root, which lays out as a block, it would be
     * as wide as the page. It is on screen in the system's font first, in a root that is smaller than the window and not at its corner.
     */
    @Test
    fun aFontRegisteredLateReachesTheTextOnScreen() {
        val activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        val dp = activity.resources.displayMetrics.density
        lateinit var root: BakeNativeRootView
        fun text(view: View): BakeText? = view as? BakeText
            ?: (view as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { text(g.getChildAt(it)) } }
        /** Every view under the root with its place, for a failure in the setup. */
        fun tree(view: View, depth: Int = 0): String = "\n" + "  ".repeat(depth) +
            "${view.javaClass.simpleName} ${view.left},${view.top} ${view.width}x${view.height}" +
            ((view as? ViewGroup)?.let { g -> (0 until g.childCount).joinToString("") { tree(g.getChildAt(it), depth + 1) } } ?: "")
        fun shownWidth(): Int {
            SystemClock.sleep(300)
            instrumentation.waitForIdleSync()
            var width = 0
            instrumentation.runOnMainSync { width = checkNotNull(text(root)) { "SETUP: no text" }.width }
            return width
        }
        try {
            BakeNativeRootView.registerFont(latin, latinFile)
            instrumentation.runOnMainSync {
                root = BakeNativeRootView(activity)
                val place = FrameLayout.LayoutParams((280 * dp).toInt(), (160 * dp).toInt())
                place.leftMargin = (24 * dp).toInt()
                place.topMargin = (120 * dp).toInt()
                activity.setContentView(FrameLayout(activity).apply { addView(root, place) })
                root.loadBundle(
                    null,
                    """
                    var box = __bn.create(0), line = __bn.create(1);
                    var read = __bn.stylesheet('.box { align-items: flex-start; } .line { font-size: 40px; font-family: "$latin", "$korean"; }', 'app.css');
                    if (!read) throw new Error('SETUP: the style sheet was refused');
                    __bn.className(box, 'box');
                    __bn.className(line, 'line');
                    __bn.text(line, '$KOREAN');
                    __bn.insert(box, line, null);
                    __bn.insert(__bn.root(), box, null);
                    __bn.commit();
                    """.trimIndent().toByteArray(),
                    280f, 160f,
                )
                root.hydrate()
            }
            fun expected(source: String) = width(sources.getValue(source), KOREAN) * 40 * dp / SIZE
            val before = shownWidth()
            assertTrue(
                "SETUP: $before px, ${expected("system")} px in the system's font${tree(root)}",
                abs(before - expected("system")) < 3f,
            )
            instrumentation.runOnMainSync { BakeNativeRootView.registerFont(korean, koreanFile) }
            val after = shownWidth()
            assertTrue("$after px, in its own font ${expected("korean")} px", abs(after - expected("korean")) < 3f)
        } finally {
            instrumentation.runOnMainSync { activity.finish() }
        }
    }

    /** What an app can write today: both files under one family name, each with its own `unicode-range`. */
    private fun openOneFamily() {
        // The last declared rule gives the line its height, so the Latin file comes last.
        open(
            korean to koreanFile, korean to latinFile,
            ranges = mapOf(koreanFile to "U+1100-11FF, U+3130-318F, U+AC00-D7A3", latinFile to "U+0-24F"),
        )
    }

    @Test
    fun oneFamilyWithAUnicodeRangeForEachFile() {
        openOneFamily()
        checkLine(korean)
    }

    @Test
    fun oneFamilyWithAUnicodeRangeForEachFileIsTheDefaultFontOfTheApp() {
        BakeTypefaceCache.setDefaultFamily(korean)
        openOneFamily()
        checkLine(korean)
    }

    private companion object {
        var turns = 0
    }
}
