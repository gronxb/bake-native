package com.bakenative

import android.app.Activity
import android.content.Context
import android.widget.FrameLayout
import com.bakenative.batch.HostNodeKind
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * One commit that moves or resizes one native view costs no allocation of ours, from `commit` to the layout of the widget.
 * Robolectric allocates in Android's own methods, so the Android calls that no such commit can do without are measured in the
 * same way, on a view that has nothing of ours, as in [KeyedMoveAllocationTest]. So an allocation of ours is on one side only.
 *
 * Not in it: the decoder of the packed commit (BatchAllocationTest), JNI, what the root does after a commit, a commit that
 * changes anything but a frame, and the frame after it (NativeChildIdleAllocationTest).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class NativeChildCommitAllocationTest {
    private enum class Setter { ANDROID, HOST, HOST_AND_ONE_OBJECT }

    /**
     * Lays its widget out as a native view has to, and does nothing else. The host asks twice whether the view is in the
     * window: before it lays the view out, and before the view lays its widget out. In Robolectric each question makes
     * 40 bytes (`ShadowView.isAttachedToWindow`), on a device none, so the questions belong to both sides.
     */
    private class BareView(context: Context) : FrameLayout(context) {
        val widget = GrowingWidget(context).also(::addView)

        override fun requestLayout() = Unit

        override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
            if (!isAttachedToWindow) return
            widget.measure(
                MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
            )
            widget.layout(0, 0, width, height)
        }
    }

    @Volatile private var kept: Any? = null
    private val bean = allocationCounter()

    private fun bytesPerCommit(resizes: Boolean, setter: Setter): Double {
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
        lateinit var widget: GrowingWidget
        val bare = if (setter == Setter.ANDROID) BareView(activity).also { page.addView(it); widget = it.widget } else null
        if (bare == null) {
            BakeNativeCustomViewRegistry.register(object : NativeView<GrowingWidget> {
                override fun definition() = ViewDefinition<GrowingWidget> {
                    Name(NAME)
                    View { context -> GrowingWidget(context).also { widget = it } }
                }
            })
            views.commit {
                views.createView(BOX, HostNodeKind.Custom, BakeNativeCustomViewRegistry.typeIdFor(NAME))
                views.insertChild(1L, BOX, 0)
            }
        }
        var x = 0f
        var size = 0f
        val apply = { views.setFrame(BOX, x, 0f, size, size) }
        fun set(count: Int) {
            var i = 0
            while (i < count) {
                val odd = i and 1
                x = if (resizes) 0f else 20f * odd
                size = if (resizes) 100f + 20f * odd else 100f
                if (bare == null) views.commit(apply)
                else if (bare.isAttachedToWindow) bare.layout(x.toInt(), 0, (x + size).toInt(), size.toInt())
                if (setter == Setter.HOST_AND_ONE_OBJECT) kept = Any()
                i++
            }
        }
        repeat(10) { set(10_000) }
        val layouts = widget.layouts
        var lowest = Long.MAX_VALUE
        repeat(ROUNDS) {
            val start = bean.currentThreadAllocatedBytes
            set(COUNT)
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - start)
        }
        val box = widget.parent as FrameLayout
        assertTrue("in the window", box.isAttachedToWindow)
        assertEquals("the last frame", if (resizes) "0 120" else "20 100", "${box.left} ${widget.width}")
        assertEquals("layouts of the widget", if (resizes) ROUNDS * COUNT else 0, widget.layouts - layouts)
        return lowest / COUNT.toDouble()
    }

    private fun check(resizes: Boolean) {
        val android = bytesPerCommit(resizes, Setter.ANDROID)
        val ours = bytesPerCommit(resizes, Setter.HOST)
        val more = bytesPerCommit(resizes, Setter.HOST_AND_ONE_OBJECT)
        val measured = "resizes=$resizes: Android $android B, host $ours B, host and one object $more B"
        println("native view, one commit, $measured")
        assertTrue("Our code adds ${ours - android} B to one commit, $measured", ours <= android)
        assertTrue("One object of 16 B in each commit must be seen, $measured", more >= ours + 16)
    }

    @Test
    fun aCommitThatMovesANativeViewAddsNoAllocation() = check(resizes = false)

    @Test
    fun aCommitThatResizesANativeViewAddsNoAllocation() = check(resizes = true)

    @After
    fun tearDown() {
        BakeNativeCustomViewRegistry.unregister(NAME)
    }

    private companion object {
        const val NAME = "CommitAllocationWidget"
        const val BOX = 2L
        const val ROUNDS = 5
        const val COUNT = 1_000
    }
}
