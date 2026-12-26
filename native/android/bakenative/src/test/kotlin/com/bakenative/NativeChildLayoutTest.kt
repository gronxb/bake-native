package com.bakenative

import android.content.pm.ApplicationInfo
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import com.bakenative.batch.HostNodeKind
import java.lang.ref.WeakReference
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLog

/**
 * A native view that asks for a new layout is measured and laid out once, at the size the engine gave
 * it, before the next frame of its own window is drawn. The page and the host's views are not involved.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "xhdpi",
    shadows = [ShadowRootWithViews::class],
    instrumentedPackages = ["com.bakenative"],
)
class NativeChildLayoutTest : NativeChildTest() {
    @get:Rule val coreListGoals = CoreListGoals()

    private fun showAtRest() {
        show(210f, 130f)
        widget.startCounting()
        ShadowRootWithViews.commits = 0
    }

    private fun assertSeen(expected: String) = assertEquals(expected, widget.seen())

    @Test
    fun severalRequestsInOneFrameCostOneLayout() {
        showAtRest()
        for (height in listOf(60, 70, 80)) widget.grow(height)
        rest()
        assertSeen("400 x 200, child 80, measures 1, layouts 1")
    }

    @Test
    fun aRequestIsAnsweredWhileAViewOnTheWayHoldsOne() {
        showAtRest()
        for (height in listOf(80, 120)) {
            root.forceLayout()
            widget.startCounting()
            widget.grow(height)
            rest()
            assertSeen("400 x 200, child $height, measures 1, layouts 1")
        }
    }

    @Test
    fun aRequestPostedFromItsOwnLayoutIsAnsweredOnceInTheNextFrame() {
        showAtRest()
        widget.duringLayout = {
            widget.duringLayout = null
            widget.post { widget.grow(120) }
        }
        widget.grow(80)
        runPreDraw()
        assertSeen("400 x 200, child 80, measures 1, layouts 1")
        rest()
        assertSeen("400 x 200, child 120, measures 2, layouts 2")
    }

    @Test
    fun aViewThatAsksInEveryFrameCostsOnlyItsOwnLayout() {
        var siblingMeasures = 0
        val sibling = object : View(activity) {
            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                siblingMeasures++
                super.onMeasure(widthMeasureSpec, heightMeasureSpec)
            }
        }
        create()
        attach(sibling)
        load()
        rest()
        var frames = 0
        var rootLayouts = 0
        root.viewTreeObserver.addOnPreDrawListener { frames++; true }
        root.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> rootLayouts++ }
        val place = listOf(root.left, root.top, root.width, root.height, box.left, box.top, box.width, box.height)
        widget.startCounting()
        ShadowRootWithViews.commits = 0
        siblingMeasures = 0
        var left = 5
        widget.duringLayout = { if (--left > 0) widget.post { widget.grow(widget.childHeight + 10) } }
        widget.grow(50)
        rest()
        assertSeen("400 x 200, child 90, measures 5, layouts 5")
        assertTrue("one layout for each frame at most: $frames frames", frames >= 5)
        assertEquals("commits of the engine", 0, ShadowRootWithViews.commits)
        assertEquals("layouts of the root", 0, rootLayouts)
        assertEquals("measures of a view of the host", 0, siblingMeasures)
        assertEquals(
            "places of the root and the box",
            place,
            listOf(root.left, root.top, root.width, root.height, box.left, box.top, box.width, box.height),
        )
    }

    @Test
    fun aRequestWithoutAWindowIsAnsweredAfterTheNextAttach() {
        showAtRest()
        val waiting = box
        val parent = detach(waiting)
        widget.grow(80)
        rest()
        assertSeen("400 x 200, child 40, measures 0, layouts 0")
        parent.addView(waiting)
        rest()
        assertSeen("400 x 200, child 80, measures 1, layouts 1")
    }

    @Test
    fun aRequestInAHiddenPageIsAnsweredBeforeTheFirstFrameThatShowsIt() {
        for (hidden in listOf(View.GONE, View.INVISIBLE)) {
            create()
            attach()
            load()
            rest()
            val slot = root.parent as View
            slot.visibility = hidden
            rest()
            widget.grow(80)
            slot.visibility = View.VISIBLE
            runPreDraw()
            assertEquals("hidden $hidden", 80, widget.child.height)
            rest()
            root.nativeHandle = 0L
            root.destroy()
        }
    }

    @Test
    fun aHiddenBoxIsRightInTheFirstFrameThatShowsIt() {
        showAtRest()
        box.visibility = View.GONE
        rest()
        widget.grow(80)
        rest()
        box.visibility = View.VISIBLE
        runPreDraw()
        assertEquals(80, widget.child.height)
    }

    @Test
    fun aRequestInAModalIsAnsweredThere() {
        create(::createHolder)
        attach()
        load()
        rest()
        openModal()
        rest()
        for (height in listOf(80, 120)) {
            widget.startCounting()
            widget.grow(height)
            rest()
            assertSeen("400 x 200, child $height, measures 1, layouts 1")
        }
        (root.parent as View).visibility = View.GONE
        rest()
        widget.startCounting()
        widget.grow(140)
        rest()
        assertSeen("400 x 200, child 140, measures 1, layouts 1")
    }

    @Test
    fun aViewThatChangesItsWindowWhileItWaitsIsServedOnceInTheNewOne() {
        create(::createHolder)
        attach()
        load()
        rest()
        widget.grow(60)
        rest()
        widget.startCounting()
        widget.grow(80)
        openModal()
        runPreDraw()
        assertSeen("400 x 200, child 60, measures 0, layouts 0")
        rest()
        assertSeen("400 x 200, child 80, measures 1, layouts 1")
        widget.grow(120)
        runPreDraw()
        assertEquals("the old window does not serve it", 80, widget.child.height)
        rest()
        assertEquals(120, widget.child.height)
    }

    @Test
    fun aRowOfAListIsLaidOutAlone() {
        val rows = mutableListOf<GrowingWidget>()
        create {
            views.createView(LIST, HostNodeKind.List, 0)
            views.insertChild(1L, LIST, 0)
            val list = views.lookup(LIST) as BakeRecyclerList
            root.host.setListConfig(list, 20, 50f, false)
            for (index in 0..2) {
                views.createView(10L + index, HostNodeKind.Custom, typeId)
                rows += widget
                views.insertChild(LIST, 10L + index, index)
                views.setFrame(10L + index, 0f, 0f, 200f, 50f)
            }
            views.setFrame(LIST, 0f, 0f, 200f, 100f)
        }
        attach()
        load()
        rest()
        val row = rows.first { it.isAttachedToWindow }
        for (height in listOf(60, 70)) {
            rows.forEach { it.startCounting() }
            row.grow(height)
            rest()
            assertEquals("400 x 100, child $height, measures 1, layouts 1", row.seen())
            assertEquals("measures of the other rows", 0, rows.filter { it !== row }.sumOf { it.measures })
        }
    }

    @Test
    fun aViewThatIsRemovedWhileItWaitsIsNotLaidOutOrKept() {
        create {
            createBox()
            views.createView(OTHER, HostNodeKind.Custom, typeId)
            views.insertChild(1L, OTHER, 1)
            views.setFrame(OTHER, 0f, 100f, 200f, 30f)
        }
        attach()
        load()
        rest()
        val other = widget
        var removed: GrowingWidget? = box.getChildAt(0) as GrowingWidget
        other.startCounting()
        removed!!.startCounting()
        removed.grow(80)
        views.commit {
            views.removeChild(1L, BOX)
            views.releaseView(BOX)
        }
        rest()
        assertEquals("the removed view", 0, removed.measures)
        assertEquals("the view that stays", 0, other.measures)
        val kept = WeakReference(removed)
        removed = null
        for (attempt in 1..20) {
            if (kept.get() == null) break
            System.gc()
            Thread.sleep(20)
        }
        assertNull("the removed view is kept alive", kept.get())
    }

    @Test
    fun aRequestWithoutASizeIsPartOfTheFirstLayout() {
        create {
            views.createView(BOX, HostNodeKind.Custom, typeId)
            views.insertChild(1L, BOX, 0)
        }
        attach()
        load()
        rest()
        widget.startCounting()
        widget.grow(80)
        rest()
        assertSeen("0 x 0, child 0, measures 0, layouts 0")
        views.commit { views.setFrame(BOX, 0f, 0f, 200f, 100f) }
        rest()
        assertSeen("400 x 200, child 80, measures 1, layouts 1")
    }

    @Test
    fun aNewFrameOfTheEngineAnswersTheRequest() {
        showAtRest()
        widget.grow(80)
        views.commit { views.setFrame(BOX, 0f, 0f, 150f, 60f) }
        rest()
        assertSeen("300 x 120, child 80, measures 1, layouts 1")
    }

    /** Code of the app can close the root from the layout that its own request asked for (#890). */
    @Test
    fun aViewThatClosesTheRootInItsLayoutIsNotLaidOutAgain() {
        showAtRest()
        widget.duringLayout = {
            widget.duringLayout = null
            root.destroy()
            widget.grow(120)
        }
        widget.grow(80)
        rest()
        assertEquals("the root is closed", 0L, root.nativeHandle)
        assertSeen("400 x 200, child 80, measures 1, layouts 1")
    }

    /** The root reads the insets again right before a frame, and the page can answer with a commit. */
    @Test
    fun aCommitRightBeforeTheFrameIsInThatFrame() {
        for (engineFirst in listOf(true, false)) {
            create()
            attach()
            var newFrame = false
            val engine = ViewTreeObserver.OnPreDrawListener {
                if (newFrame) views.commit { views.setFrame(BOX, 0f, 0f, 150f, 60f) }
                newFrame = false
                true
            }
            if (engineFirst) root.viewTreeObserver.addOnPreDrawListener(engine)
            load()
            rest()
            widget.grow(60)
            rest()
            if (!engineFirst) root.viewTreeObserver.addOnPreDrawListener(engine)
            widget.grow(80)
            newFrame = true
            runPreDraw()
            val sizes = listOf(widget.width, widget.height, widget.child.height)
            assertEquals("engine first: $engineFirst", listOf(300, 120, 80), sizes)
            rest()
            root.viewTreeObserver.removeOnPreDrawListener(engine)
            root.nativeHandle = 0L
            root.destroy()
        }
    }

    @Test
    fun aViewWithoutASizeIsNamedOnce() {
        val info = activity.applicationInfo
        val flags = info.flags
        info.flags = flags or ApplicationInfo.FLAG_DEBUGGABLE
        try {
            create {
                views.createView(BOX, HostNodeKind.Custom, typeId)
                views.insertChild(1L, BOX, 0)
            }
            attach()
            load()
            rest()
            val unsized = box
            detach(unsized).addView(unsized)
            rest()
            val warnings = ShadowLog.getLogsForTag("BakeNative")
            assertEquals(1, warnings.count { it.msg.contains("The native view $NAME is 0 x 0 px") })
        } finally {
            info.flags = flags
        }
    }

    /** Not the whole root: that one is destroyed when it leaves its window. */
    private fun detach(view: View) = (view.parent as ViewGroup).also { it.removeView(view) }

    private fun createHolder() {
        views.createView(HOLDER, HostNodeKind.View, 0)
        views.insertChild(1L, HOLDER, 0)
        views.setFrame(HOLDER, 0f, 0f, 200f, 100f)
        views.createView(BOX, HostNodeKind.Custom, typeId)
        views.insertChild(HOLDER, BOX, 0)
        views.setFrame(BOX, 0f, 0f, 200f, 100f)
    }

    private fun openModal() {
        ShadowRootWithModal.show(root, views.lookup(HOLDER)!!)
        assertNotSame("the modal has a window of its own", activity.window.decorView, widget.rootView)
    }
}
