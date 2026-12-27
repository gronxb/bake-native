package com.bakenative.batch

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.text.StaticLayout
import android.text.TextPaint
import com.bakenative.BakeInlineTextFragment
import com.bakenative.BakeText
import com.bakenative.BakeView
import com.bakenative.BakeViewHost
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.util.ReflectionHelpers.ClassParameter

/**
 * Counts the text layouts. Android uses a builder again, and one that another test class left has no shadow of ours: so
 * this counts where a builder is asked for, which needs no object.
 */
@Implements(StaticLayout.Builder::class)
class ShadowBuiltLayouts {
    companion object {
        var built = 0

        @JvmStatic
        @Implementation
        fun obtain(source: CharSequence, start: Int, end: Int, paint: TextPaint, width: Int): StaticLayout.Builder {
            built++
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

/** How many layouts a commit makes that changes only the color of the last run, with the drawing after it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], shadows = [ShadowBuiltLayouts::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextColorLayoutTest {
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
    private val canvas = Canvas(Bitmap.createBitmap(800, 200, Bitmap.Config.ARGB_8888))
    private var lastId = 1L

    /** The core sends the paint first. */
    private fun layoutsOfAColorChange(words: List<String>, inlinePaint: Boolean): Int {
        val id = ++lastId
        registry.commit {
            registry.createView(id, HostNodeKind.Text, 0)
            registry.setFrame(id, 0f, 0f, 240f, 96f)
        }
        val text = host.resolveView(id) as BakeText
        fun show(last: Int) {
            registry.commit {
                if (inlinePaint) {
                    val pieces = words.withIndex().mapTo(ArrayList()) { (i, word) ->
                        BakeInlineTextFragment(i * 60f, 0f, 50f, 24f, i, false, false, 17f, 15f, 4f, 0, word.length, 0)
                    }
                    registry.applyPaint(id, DecodedPaint(opacity = 1f, inlineFragments = pieces))
                }
                val runs = words.withIndex().map { (i, word) ->
                    DecodedTextRun(word, "", if (i == words.lastIndex) last else Color.BLACK, 400, fontSize = 16f, lineHeight = 24f)
                }
                registry.setText(id, DecodedTextRuns(runs = runs))
            }
            text.draw(canvas)
        }
        show(Color.RED)
        ShadowBuiltLayouts.built = 0
        show(Color.BLUE)
        return ShadowBuiltLayouts.built
    }

    @Test
    fun aColorChangeMakesALayoutOnlyForATextOfSeveralRunsThatTheLayoutDraws() {
        val long = "one text that is much longer than its box and stands on several lines"
        val texts = listOf(listOf("Hello"), listOf(long), listOf("Hel", "lo"), listOf("H", "el", "lo"))
        val counts = listOf(false, true).map { inlinePaint -> texts.map { layoutsOfAColorChange(it, inlinePaint) } }
        assertEquals("[without inline paint, with it]", listOf(listOf(0, 0, 1, 1), listOf(0, 0, 0, 0)), counts)
    }
}
