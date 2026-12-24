package com.bakenative.batch

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import com.bakenative.BakeInlineTextFragment
import com.bakenative.BakeText
import com.bakenative.BakeTypefaceCache
import com.bakenative.BakeView
import com.bakenative.BakeViewHost
import com.bakenative.CoreFontAnswers
import com.bakenative.FONT_SYNTHESIS_ALL
import com.bakenative.FONT_SYNTHESIS_STYLE
import com.bakenative.FONT_SYNTHESIS_WEIGHT
import com.bakenative.parityFontFile
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val NONE = 0

/**
 * CSS Fonts 4, `font-synthesis`, in a text of several runs. The font has one regular file. Each run brings its own
 * value; the view's value, which plain text uses, stays at the initial one here.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RunFontSynthesisTest {
    @get:Rule val core = CoreFontAnswers()

    private val root = BakeView(RuntimeEnvironment.getApplication())
    private val host = BakeViewHost(
        context = root.context,
        onDispatchEvent = { _, _, _, _ -> },
        onSetScrollOffset = { _, _, _ -> },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
        onNativeCommit = {},
    ).also { it.rootViewProvider = { root } }
    private val registry = host.batchRegistry
    private var lastId = 1L

    @Before
    fun oneRegularFile() {
        BakeTypefaceCache.registerFont("Runs regular only", parityFontFile("Sans"))
        BakeTypefaceCache.setDefaultFamily("Runs regular only")
    }

    @After
    fun noDefaultFont() = BakeTypefaceCache.setDefaultFamily(null)

    private inner class Shown(private val weight: Int, private val italic: Int) {
        private val id = ++lastId
        val view: BakeText

        init {
            registry.commit {
                registry.createView(id, HostNodeKind.Text, 0)
                registry.setFrame(id, 0f, 0f, 400f, 24f)
            }
            view = host.resolveView(id) as BakeText
        }

        fun send(synthesis: Int = FONT_SYNTHESIS_ALL, second: String = "commit to", first: Int = synthesis) = apply {
            registry.setText(
                id,
                DecodedTextRuns(
                    runs = arrayListOf(
                        run("We ", if (first == synthesis) 400 else weight, 0, first),
                        run(second, weight, italic, synthesis),
                    ),
                ),
            )
        }

        /** Draws the two runs as pieces, as next to an inline box. */
        fun pieces(second: Int) = apply {
            val lengths = listOf(3, second)
            registry.applyPaint(
                id,
                DecodedPaint(
                    opacity = 1f,
                    inlineFragments = lengths.withIndex().mapTo(ArrayList()) { (i, length) ->
                        BakeInlineTextFragment(i * 60f, 0f, 150f, 24f, i, false, false, 17f, 15f, 4f, 0, length, 0)
                    },
                ),
            )
        }

        private fun run(text: String, weight: Int, italic: Int, synthesis: Int) =
            DecodedTextRun(text, "", Color.BLACK, weight, italic, fontSize = 16f, lineHeight = 24f, synthesis = synthesis)

        fun pixels(): List<Int> {
            val bitmap = Bitmap.createBitmap(500, 80, Bitmap.Config.ARGB_8888)
            view.draw(Canvas(bitmap))
            return IntArray(500 * 80).also { bitmap.getPixels(it, 0, 500, 0, 0, 500, 80) }.toList()
        }
    }

    private val plain by lazy { Shown(400, 0).send().pixels() }

    @Test
    fun aRunIsSlantedOnlyWhenItsValueAllowsIt() {
        assertNotEquals("the initial value", plain, Shown(400, 1).send().pixels())
        assertNotEquals("style", plain, Shown(400, 1).send(FONT_SYNTHESIS_STYLE).pixels())
        assertEquals("none", plain, Shown(400, 1).send(NONE).pixels())
        assertEquals("weight", plain, Shown(400, 1).send(FONT_SYNTHESIS_WEIGHT).pixels())
    }

    @Test
    fun aRunIsBoldOnlyWhenItsValueAllowsIt() {
        assertNotEquals("the initial value", plain, Shown(700, 0).send().pixels())
        assertNotEquals("weight", plain, Shown(700, 0).send(FONT_SYNTHESIS_WEIGHT).pixels())
        assertEquals("none", plain, Shown(700, 0).send(NONE).pixels())
        assertEquals("style", plain, Shown(700, 0).send(FONT_SYNTHESIS_STYLE).pixels())
    }

    /** Both runs are bold. Only the one that forbids it is drawn from the regular file. */
    @Test
    fun eachRunFollowsItsOwnValue() {
        val both = Shown(700, 0).send(FONT_SYNTHESIS_ALL, first = NONE).pixels()
        val swapped = Shown(700, 0).send(NONE, first = FONT_SYNTHESIS_ALL).pixels()
        assertEquals("the first run forbids it", Shown(700, 0).send().pixels(), both)
        assertNotEquals("the second run forbids it", both, swapped)
        assertNotEquals("the first run still allows it", plain, swapped)
    }

    @Test
    fun aPieceNextToAnInlineBoxFollowsTheValueOfItsRun() {
        fun pieces(italic: Int, synthesis: Int) = Shown(400, italic).pieces(9).send(synthesis).pixels()
        val upright = pieces(0, FONT_SYNTHESIS_ALL)
        assertNotEquals("allowed", upright, pieces(1, FONT_SYNTHESIS_ALL))
        assertEquals("none", upright, pieces(1, NONE))
    }

    /** The core sends the runs again when only the value changed. */
    @Test
    fun aChangeOfTheValueAloneDrawsAgain() {
        for (inPieces in listOf(false, true)) {
            fun shown(italic: Int) = Shown(400, italic).apply { if (inPieces) pieces(9) }
            val shown = shown(1).send()
            val slanted = shown.pixels()
            shadowOf(shown.view).clearWasInvalidated()
            assertTrue("in pieces: $inPieces", shadowOf(shown.send(NONE).view).wasInvalidated())
            assertEquals("changed to none, in pieces: $inPieces", shown(0).send().pixels(), shown.pixels())
            assertEquals("changed back, in pieces: $inPieces", slanted, shown.send().pixels())
        }
    }
}
