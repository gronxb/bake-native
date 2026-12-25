package com.bakenative

import android.app.Activity
import android.content.Context
import android.view.ViewGroup
import com.bakenative.batch.DecodedPaint
import com.bakenative.batch.HostNodeKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * An opacity between 0 and 1 costs no allocation of ours: not when it is written, not in a commit, and not in the
 * answers a box gives while Android draws it. An opacity animation takes this path in each frame.
 * Robolectric allocates in Android's own methods, so the same Android calls are measured on a view that has nothing
 * of ours, in the same parent. An allocation of ours is therefore on one side only.
 *
 * Not in it: the decoder of the packed commit (BatchAllocationTest), JNI, `BakeView.draw` itself, a box with an effects
 * bitmap, and the other kinds of view.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class OpacityAllocationTest {
    private enum class Side { ANDROID, HOST, HOST_AND_ONE_OBJECT }

    private enum class Row { DIRECT, COMMIT, SAME_VALUE }

    /** Android's part of an opacity. A box that is not clipped blends its group itself, a clipped one leaves it to Android. */
    private class BareBox(context: Context, private val clipped: Boolean) : ViewGroup(context) {
        var group = OPAQUE
            private set

        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) = Unit

        override fun onSetAlpha(alpha: Int): Boolean {
            val asked = if (alpha == OPAQUE) (this.alpha * transitionAlpha * 255f).toInt() else alpha
            val next = if (clipped) OPAQUE else asked
            if (group != next) {
                group = next
                invalidate()
            }
            return next != OPAQUE
        }

        fun answerDraw() {
            if (!clipped) onSetAlpha(OPAQUE)
            onSetAlpha((alpha * 255).toInt())
        }
    }

    /**
     * The questions Android asks a box whose drawing it records: `View.setDisplayListProperties` sends the opacity.
     * `View.draw` sends 255 before it, only to a box that handles its opacity itself.
     */
    private class AskedBox(context: Context) : BakeView(context) {
        fun answerDraw() {
            if (!box.overflowClip) onSetAlpha(OPAQUE)
            onSetAlpha((alpha * 255).toInt())
        }
    }

    @Volatile private var kept: Any? = null
    private val bean = allocationCounter()

    private fun clip(box: BakeView, clipped: Boolean) = box.applyVisual(
        bgArgb = 0, rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
        borderWidthPx = 0f, borderArgb = 0, opacity = 1f, overflowClip = clipped, elevationPx = 0f,
    )

    /** The bytes of one [turn]; the lowest of some rounds counts. */
    private fun bytes(side: Side, turn: (Int) -> Unit): Double {
        fun run(count: Int) {
            var i = 0
            while (i < count) {
                turn(i and 1)
                if (side == Side.HOST_AND_ONE_OBJECT) kept = Any()
                i++
            }
        }
        repeat(10) { run(10_000) }
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val start = bean.currentThreadAllocatedBytes
            run(1_000)
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - start)
        }
        return lowest / 1000.0
    }

    private fun bytesPerWrite(row: Row, clipped: Boolean, side: Side): Double {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val page = BakeScroll(activity)
        activity.setContentView(page)
        val host = BakeViewHost(
            context = activity,
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        )
        host.rootViewProvider = { page }
        // Rust holds the document while it commits, so nothing is posted then.
        host.deferListSync = true
        val views = host.batchRegistry
        views.commit {
            views.createView(BOX, HostNodeKind.View, 0)
            views.insertChild(1L, BOX, 0)
        }
        val ours = views.lookup(BOX) as BakeView
        clip(ours, clipped)
        val bare = BareBox(activity, clipped)
        (ours.parent as ViewGroup).addView(bare)
        ours.layout(0, 0, 100, 100)
        bare.layout(0, 0, 100, 100)

        val values = if (row == Row.SAME_VALUE) floatArrayOf(0.5f, 0.5f) else floatArrayOf(0.25f, 0.75f)
        val paint = DecodedPaint(propertiesOnly = true)
        val apply = { views.applyPaint(BOX, paint) }
        val bytes = bytes(side) { odd ->
            val opacity = values[odd]
            if (side == Side.ANDROID) {
                bare.alpha = opacity
            } else if (row == Row.COMMIT) {
                paint.opacity = opacity
                views.commit(apply)
            } else {
                host.setOpacityDirect(BOX, opacity)
            }
        }
        val written = if (side == Side.ANDROID) bare else ours
        assertTrue("in the window", written.isAttachedToWindow)
        assertEquals("the last opacity", values[1], written.alpha, 0f)
        val group = if (side == Side.ANDROID) bare.group else ours.groupAlpha
        assertEquals("who blends the group", if (clipped) OPAQUE else (values[1] * 255).toInt(), group)
        return bytes
    }

    private fun bytesPerDraw(clipped: Boolean, side: Side): Double {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val bare = BareBox(activity, clipped).apply { alpha = 0.5f }
        val ours = AskedBox(activity).also { clip(it, clipped) }.apply { alpha = 0.5f }
        val bytes = bytes(side) { if (side == Side.ANDROID) bare.answerDraw() else ours.answerDraw() }
        val group = if (clipped) OPAQUE else 127
        assertEquals("the group stays as it is", "$group $group", "${bare.group} ${ours.groupAlpha}")
        return bytes
    }

    private fun check(name: String, measure: (Side) -> Double) {
        val android = measure(Side.ANDROID)
        val ours = measure(Side.HOST)
        val more = measure(Side.HOST_AND_ONE_OBJECT)
        val measured = "$name: Android $android B, host $ours B, host and one object $more B"
        println("opacity, $measured")
        // First, so that a red line below never comes from a counter that sees nothing.
        assertTrue("SETUP: one object of 16 B in each turn must be seen, $measured", more >= ours + 16)
        assertTrue("Our code adds ${ours - android} B to one opacity, $measured", ours <= android)
    }

    private fun checkWrite(row: Row, clipped: Boolean) =
        check("$row, clipped=$clipped") { side -> bytesPerWrite(row, clipped, side) }

    private fun checkDraw(clipped: Boolean) = check("DRAW, clipped=$clipped") { side -> bytesPerDraw(clipped, side) }

    @Test fun aDirectWriteAddsNoAllocation() = checkWrite(Row.DIRECT, clipped = false)

    @Test fun aDirectWriteToAClippedBoxAddsNoAllocation() = checkWrite(Row.DIRECT, clipped = true)

    @Test fun aCommitAddsNoAllocation() = checkWrite(Row.COMMIT, clipped = false)

    @Test fun aCommitToAClippedBoxAddsNoAllocation() = checkWrite(Row.COMMIT, clipped = true)

    @Test fun theSameValueAgainAddsNoAllocation() = checkWrite(Row.SAME_VALUE, clipped = false)

    @Test fun theSameValueAgainOnAClippedBoxAddsNoAllocation() = checkWrite(Row.SAME_VALUE, clipped = true)

    @Test fun theAnswersToADrawAddNoAllocation() = checkDraw(clipped = false)

    @Test fun theAnswerToADrawOfAClippedBoxAddsNoAllocation() = checkDraw(clipped = true)

    private companion object {
        const val BOX = 2L
        const val OPAQUE = 255
    }
}
