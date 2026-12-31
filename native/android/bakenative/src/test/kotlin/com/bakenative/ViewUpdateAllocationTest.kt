package com.bakenative

import android.app.Activity
import android.content.Context
import android.graphics.Matrix
import android.view.ViewGroup
import com.bakenative.batch.DecodedTransform2D
import com.bakenative.batch.HostNodeKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * One commit that changes the transform of one view costs no allocation of ours, from `commit` to the calls on the real
 * view. A transform animation takes the same path in each frame.
 * Robolectric allocates in Android's own methods, so each row also measures the Android calls that the host makes for that
 * change, written out by hand on a view that has nothing of ours. An allocation of ours is therefore on one side only.
 *
 * Not in it: the decoder of the packed commit (BatchAllocationTest), JNI, the draw after the commit, and an Android 9
 * device that cannot draw a skew.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class ViewUpdateAllocationTest {
    private class BareView(context: Context) : ViewGroup(context) {
        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) = Unit
    }

    /** Both sides of one row. Each gets 0 and 1 in turn. */
    private class Row(val android: (Int) -> Unit, val host: (Int) -> Unit, val read: () -> Any?, val expected: Any?)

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
    private lateinit var bare: BareView

    private fun createView() {
        views.commit {
            views.createView(VIEW, HostNodeKind.View, 0)
            views.insertChild(1L, VIEW, 0)
        }
        val ours = checkNotNull(views.lookup(VIEW))
        bare = BareView(activity)
        (ours.parent as ViewGroup).addView(bare)
        ours.layout(0, 0, 100, 100)
        bare.layout(0, 0, 100, 100)
    }

    private fun bytes(turn: (Int) -> Unit, oneObject: Boolean): Double {
        fun run(count: Int) {
            var i = 0
            while (i < count) {
                turn(i and 1)
                if (oneObject) kept = Any()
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

    private fun check(name: String, row: Row) {
        val android = bytes(row.android, oneObject = false)
        val ours = bytes(row.host, oneObject = false)
        val more = bytes(row.host, oneObject = true)
        val measured = "$name: Android $android B, host $ours B, host and one object $more B"
        println("view update, $measured")
        assertEquals("SETUP: the last change reached the view", row.expected, row.read())
        // Before the claim, so that a red line below never comes from a counter that sees nothing.
        assertTrue("SETUP: one object of 16 B in each commit must be seen, $measured", more >= ours + 16)
        assertTrue("Our code adds ${ours - android} B to one commit, $measured", ours <= android)
    }

    @Test
    fun aMoveByTransformAddsNoAllocation() {
        createView()
        val moves = floatArrayOf(10f, 20f)
        val transform = DecodedTransform2D(a = 1f, d = 1f)
        val apply = { views.setTransform(VIEW, transform, 50f, 50f) }
        check(
            "move",
            Row(
                android = { bare.translationX = moves[it] },
                host = {
                    transform.tx = moves[it]
                    views.commit(apply)
                },
                read = { checkNotNull(views.lookup(VIEW)).translationX },
                expected = 20f * host.density,
            ),
        )
    }

    /** A scale and a turn about the middle of the box, which the host takes apart into Android's own properties. */
    @Test
    fun aScaledTurnAddsNoAllocation() {
        createView()
        val transform = DecodedTransform2D()
        val apply = { views.setTransform(VIEW, transform, 50f, 50f) }
        val scales = floatArrayOf(2f, 3f)
        check(
            "scaled turn",
            Row(
                android = {
                    bare.scaleX = scales[it]
                    bare.scaleY = scales[it]
                    bare.rotation = 90f - 180f * it
                },
                host = {
                    // matrix(0, s, -s, 0) is a quarter turn with the scale s. A negative s turns it the other way.
                    val s = if (it == 0) scales[0] else -scales[1]
                    transform.b = s
                    transform.c = -s
                    views.commit(apply)
                },
                read = { checkNotNull(views.lookup(VIEW)).run { "$scaleX $scaleY $rotation" } },
                expected = "3.0 3.0 -90.0",
            ),
        )
    }

    @Test
    fun aSkewAddsNoAllocation() {
        createView()
        val skews = floatArrayOf(0.25f, 0.5f)
        val transform = DecodedTransform2D(a = 1f, d = 1f)
        val apply = { views.setTransform(VIEW, transform, 0f, 0f) }
        val matrix = Matrix()
        val values = floatArrayOf(1f, 0f, 0f, 0f, 1f, 0f, 0f, 0f, 1f)
        val read = FloatArray(9)
        check(
            "skew",
            Row(
                android = {
                    values[Matrix.MSKEW_X] = skews[it]
                    matrix.setValues(values)
                    bare.setAnimationMatrix(matrix)
                },
                host = {
                    transform.c = skews[it]
                    views.commit(apply)
                },
                read = {
                    BakeStickyHelper.activeAnimationMatrix(checkNotNull(views.lookup(VIEW)))?.getValues(read)
                    read[Matrix.MSKEW_X]
                },
                expected = 0.5f,
            ),
        )
    }

    private companion object {
        const val VIEW = 2L
    }
}
