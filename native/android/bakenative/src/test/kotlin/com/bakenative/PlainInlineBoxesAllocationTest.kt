package com.bakenative

import android.app.Activity
import android.graphics.Canvas
import android.os.Build
import android.view.View
import com.bakenative.batch.BakeBatchSink
import com.bakenative.batch.BakeCommitBatchDecoder
import com.bakenative.batch.DecodedPaint
import com.bakenative.batch.DecodedTextRun
import com.bakenative.batch.DecodedTextRuns
import com.bakenative.batch.HostNodeKind
import com.bakenative.batch.RecordingBatchSink
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The bytes on the Java heap of an update that gives every box in a text another background, and of
 * the first commit of a text with such boxes. The limits are in PlainInlineBoxLimits.kt, and only they differ between the
 * two sides of the comparison: an update and a drawing may take no byte more than on `main`, and a box object that is
 * made may take [ADDED_TO_A_BOX] more.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PlainInlineBoxesAllocationTest {
    @get:Rule val core = CoreFontAnswers()

    @Volatile private var kept: Any? = null

    private val bean = allocationCounter()

    /** The lowest of five rounds of a warmed loop. */
    private fun bytesPerCall(call: (Int) -> Unit): Double {
        fun run(count: Int) {
            var i = 0
            while (i < count) {
                call(i and 1) // 0 and 1 are never new objects, as a larger Int in a lambda is.
                i++
            }
        }
        repeat(10) { run(200) }
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val start = bean.currentThreadAllocatedBytes
            run(100)
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - start)
        }
        return lowest / 100.0
    }

    @Test
    fun anUpdateOfEveryBox() {
        val boxes = PlainInlineBoxes()
        val canvas = Canvas()
        boxes.commit(0)
        val commit = bytesPerCall { boxes.commit(it) }
        val whole = bytesPerCall { boxes.commit(it); boxes.text.drawInlineBoxes(canvas) }
        val again = bytesPerCall { boxes.text.drawInlineBoxes(canvas) }
        val planted = bytesPerCall { boxes.commit(it); boxes.text.drawInlineBoxes(canvas); kept = Any() }
        assertEquals("SETUP: every box is prepared", PLAIN_BOXES, boxes.text.preparedInlineBoxes.size)
        assertTrue("SETUP: one object of 16 B must be seen, $whole B and $planted B", planted >= whole + 16)
        check("a commit", commit) { it.commit }
        check("a commit and its drawing", whole) { it.commitAndDrawing }
        check("a drawing without a change", again) { it.drawingAgain }
        assertEquals("above the limit", emptyList<String>(), above)
    }

    /** What a text pays once for its boxes, when it is mounted. */
    @Test
    fun theFirstCommitOfAText() {
        /** The lowest of 20 commits, each the first of its text, after some that only warm up. */
        fun lowest(text: () -> PlainInlineBoxes): Double {
            repeat(40) { text().commit(0) }
            return (0 until 20).minOf {
                val boxes = text()
                val start = bean.currentThreadAllocatedBytes
                boxes.commit(0)
                bean.currentThreadAllocatedBytes - start
            }.toDouble()
        }
        val app = PlainInlineBoxes().apply { commit(0) }
        val first = lowest { PlainInlineBoxes() }
        val later = lowest { app.apply { newText() } }
        assertTrue("SETUP: the boxes of the decoder must be seen, $first B and $later B", first >= later + PLAIN_BOXES * 16)
        check("the first commit of the first text", first, 2 * PLAIN_BOXES) { it.firstText }
        check("the first commit of a later text", later, PLAIN_BOXES) { it.laterText }
        assertEquals("above the limit, or not explained by the new fields", emptyList<String>(), above)
    }

    /**
     * A row of a `List` without `recycleItems` scrolls in: its content is mounted as new views in a page that is there
     * already, through the registry of the host.
     *
     * In the number: a new view and in it a new text; their place in the page and their frames; the text, in 3 runs;
     * 3 boxes, from the bytes of the commit to the objects that are drawn (`ensureInlineBoxCache`).
     * Not in it, so a real row costs more: the renderer and the core, the measuring of the text by the core, the pieces of
     * the text between the boxes, the drawing, and everything else a row has, such as an image or a handler.
     *
     * Robolectric makes objects of its own for each Android view, which would make the number too large. So the bytes of
     * two plain views of Android are taken off, their real ones too. What Robolectric makes for a paint is still in it.
     */
    @Test
    fun aRowThatScrollsIn() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val page = BakeScroll(activity).also(activity::setContentView)
        val host = BakeViewHost(
            context = activity,
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        ).also {
            it.rootViewProvider = { page }
            it.deferListSync = true
        }
        val views = host.batchRegistry
        val row = 2L
        val label = 3L
        val decoder = BakeCommitBatchDecoder(object : BakeBatchSink by RecordingBatchSink(mutableListOf()) {
            override fun applyPaint(view: Long, visual: DecodedPaint) = views.applyPaint(label, visual)
        })
        val boxes = plainBoxes(ROW_BOXES, 0xFF0050A0.toInt())
        val runs = DecodedTextRuns(runs = List(ROW_BOXES) { DecodedTextRun("Label $it ", weight = 400, fontSize = 14f) })
        val mount = {
            views.createView(row, HostNodeKind.View, 0)
            views.createView(label, HostNodeKind.Text, 0)
            views.insertChild(row, label, 0)
            decoder.decode(boxes, boxes.limit(), 0, 0, 0, 0, null)
            views.setText(label, runs)
            views.setFrame(row, 0f, 0f, 300f, 48f)
            views.setFrame(label, 0f, 0f, 300f, 20f)
            views.insertChild(1L, row, 0)
            (views.lookup(label) as BakeText).ensureInlineBoxCache()
        }

        fun lowest(before: () -> Unit, work: () -> Unit): Double {
            var bytes = Long.MAX_VALUE
            repeat(300) {
                val start = bean.currentThreadAllocatedBytes
                work()
                val made = bean.currentThreadAllocatedBytes - start
                if (it >= 200) bytes = minOf(bytes, made)
                before()
            }
            return bytes.toDouble()
        }
        val leave = {
            val text = views.lookup(label) as BakeText
            assertEquals("SETUP: every box is prepared", ROW_BOXES, text.preparedInlineBoxes.size)
            assertEquals("SETUP: the text has its runs", ROW_BOXES, text.inlineRuns.size)
            assertEquals("SETUP: the row is in the page", page, (views.lookup(row) as View).parent)
            views.removeChild(1L, row)
            views.removeChild(row, label)
            views.releaseView(label)
            views.releaseView(row)
        }
        val whole = lowest(leave) { views.commit(mount) }
        val planted = lowest(leave) { views.commit(mount); kept = Any() }
        val plain = lowest({}) { kept = View(activity); kept = View(activity) }
        println("BOXCOUNT API ${Build.VERSION.SDK_INT} for the record, a row's mount: $whole, two plain views: $plain")
        assertTrue("SETUP: one object of 16 B must be seen, $whole B and $planted B", planted >= whole + 16)
        assertTrue("SETUP: the row must cost more than two plain views, $whole B and $plain B", whole > plain)
        check("a row's mount, less two plain views", whole - plain, times = ROW_MOUNT_LIMIT) { it.rowMount }
        assertEquals("above the limit", emptyList<String>(), above)
    }

    private val above = mutableListOf<String>()

    /** An update has to be at the bytes of `main` or below. When box objects are made, the difference is exactly theirs. */
    private fun check(
        name: String, bytes: Double, made: Int = 0, times: Double = 1.0, ofMain: (PlainInlineBoxBytes) -> Double,
    ) {
        val api = Build.VERSION.SDK_INT
        println("BOXCOUNT API $api bytes of $name: $bytes")
        val main = MAIN_BYTES ?: return
        val limit = ofMain(main.getValue(api)) * times + made * ADDED_TO_A_BOX
        if (if (made > 0) bytes != limit else bytes > limit) above += "API $api, $name: $bytes B, expected $limit B"
    }

    private companion object {
        const val ROW_BOXES = 3
    }
}
