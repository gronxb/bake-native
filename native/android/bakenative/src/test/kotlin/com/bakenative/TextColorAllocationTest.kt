package com.bakenative

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Color
import android.graphics.Paint
import android.view.View
import android.view.ViewGroup
import com.bakenative.batch.DecodedTextRun
import com.bakenative.batch.DecodedTextRuns
import com.bakenative.batch.HostNodeKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.Collections
import java.util.IdentityHashMap

/**
 * A transition of the text color commits a new color in each frame. That costs no allocation of ours and no bitmap, from
 * `commit` to the paint of the real view.
 * Robolectric allocates in Android's own methods, so the bytes are compared with the Android calls that the host makes
 * for that change, written out by hand on a view that has nothing of ours.
 *
 * Not in it: the decoder of the packed commit (BatchAllocationTest), JNI, the draw after the commit, and a text with
 * several runs. TextCoverageTest holds what the color looks like.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class TextColorAllocationTest {
    @Volatile private var kept: Any? = null
    private val bean = allocationCounter()

    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val page = BakeScroll(activity).also(activity::setContentView)
    private val host = BakeViewHost(
        context = activity,
        onDispatchEvent = { _, _, _, _ -> },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    ).also {
        it.rootViewProvider = { page }
        // Rust holds the document while it commits, so nothing is posted then.
        it.deferListSync = true
    }
    private val views = host.batchRegistry
    private val bare = object : View(activity) {}
    private lateinit var text: BakeText

    // Two seconds at 60 frames each second, every frame with a color of its own.
    private val colors = IntArray(120) { Color.rgb(it, it, 2 * it) }
    private val run = DecodedTextRun(text = "held", argb = Color.BLACK, weight = 400, fontSize = 14f)
    private val runs = DecodedTextRuns(runs = listOf(run))
    private val apply = { views.setText(VIEW, runs) }

    @Before
    fun createText() {
        views.commit {
            views.createView(VIEW, HostNodeKind.Text, 0)
            views.insertChild(1L, VIEW, 0)
        }
        text = views.lookup(VIEW) as BakeText
        (text.parent as ViewGroup).addView(bare)
        text.layout(0, 0, 100, 100)
        bare.layout(0, 0, 100, 100)
    }

    private fun commitFrame(frame: Int) {
        run.argb = colors[frame]
        views.commit(apply)
    }

    private fun bytes(oneObject: Boolean, change: (Int) -> Unit): Double {
        fun run(count: Int) {
            var i = 0
            while (i < count) {
                change(i % colors.size)
                if (oneObject) kept = Any()
                i++
            }
        }
        repeat(10) { run(10_000) }
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val start = bean.currentThreadAllocatedBytes
            run(FRAMES)
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - start)
        }
        return lowest / FRAMES.toDouble()
    }

    @Test
    fun aColorTransitionAddsNoAllocation() {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val android = bytes(oneObject = false) {
            paint.color = colors[it]
            bare.invalidate()
        }
        val ours = bytes(oneObject = false, change = ::commitFrame)
        val more = bytes(oneObject = true, change = ::commitFrame)
        val measured = "Android $android B, host $ours B, host and one object $more B"
        println("text color transition, $measured")
        assertEquals("SETUP: the last color reached the text", colors[(FRAMES - 1) % colors.size], text.paint.color)
        // Before the claim, so that a red line below never comes from a counter that sees nothing.
        assertTrue("SETUP: one object of 16 B in each commit must be seen, $measured", more >= ours + 16)
        assertTrue("Our code adds ${ours - android} B to one commit, $measured", ours <= android)
    }

    /** A box that moves by a part of a pixel in each frame, so that only the insets of its text are new. */
    @Test
    fun newInsetsAddNoAllocation() {
        val insets = floatArrayOf(1f, 2f)
        var turn = 0
        val inset = { views.setTextInsets(VIEW, insets[turn], 0f, 0f, 0f, unbroken = false) }
        fun commitInsets(frame: Int) {
            turn = frame and 1
            views.commit(inset)
        }
        val android = bytes(oneObject = false) { bare.invalidate() }
        val ours = bytes(oneObject = false, change = ::commitInsets)
        val more = bytes(oneObject = true, change = ::commitInsets)
        val measured = "Android $android B, host $ours B, host and one object $more B"
        println("text insets, $measured")
        assertEquals("SETUP: the last insets reached the text", 2f * host.density, text.insetTopPx, 0f)
        assertTrue("SETUP: one object of 16 B in each commit must be seen, $measured", more >= ours + 16)
        assertTrue("Our code adds ${ours - android} B to one commit, $measured", ours <= android)
    }

    @Test
    fun aColorTransitionMakesNoBitmap() {
        val bitmaps = Collections.newSetFromMap(IdentityHashMap<Bitmap, Boolean>())
        val bitmapOfShader = BitmapShader::class.java.getDeclaredField("mBitmap").apply { isAccessible = true }
        for (frame in colors.indices) {
            commitFrame(frame)
            assertEquals("SETUP: the color reached the text", colors[frame], text.paint.color)
            bitmaps += bitmapOfShader.get(text.paint.shader) as Bitmap
        }
        assertEquals("bitmaps for ${colors.size} colors", 1, bitmaps.size)
    }

    private companion object {
        const val VIEW = 2L
        const val FRAMES = 1_000
    }
}
