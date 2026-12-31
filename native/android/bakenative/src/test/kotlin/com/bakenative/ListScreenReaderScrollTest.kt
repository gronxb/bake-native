package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import java.time.Duration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * A screen reader scrolls a list or a scroll view through its accessibility node. A role changes what the node says the
 * view is, not what the view can do.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 34], qualifiers = "w800dp-h1200dp-mdpi")
class ListScreenReaderScrollTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }

    private fun pass(ms: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms))

    private fun list(horizontal: Boolean = false): BakeRecyclerList {
        activity.setContentView(root, ViewGroup.LayoutParams(500, 700))
        pass(50)
        root.pageScrollView.applyFrame(0, 0, 500, 700)
        val list = BakeRecyclerList(activity)
        root.pageScrollView.addView(list)
        for (index in 0 until 40) {
            val row = BakeView(activity)
            if (horizontal) row.applyFrame(0, 0, 60, 700) else row.applyFrame(0, 0, 500, 60)
            list.registerSlotDeferred(index, row)
        }
        list.queueListConfig(2000, 60f, horizontal)
        list.applyFrameDeferred(0, 0, 500, 700)
        list.flushPendingUpdates()
        pass(50)
        return list
    }

    private fun scroll(horizontal: Boolean): BakeScroll {
        activity.setContentView(root, ViewGroup.LayoutParams(500, 700))
        pass(50)
        root.pageScrollView.applyFrame(0, 0, 500, 700)
        val scroll = BakeScroll(activity)
        root.pageScrollView.addView(scroll)
        scroll.applyFrame(0, 0, 500, 700)
        val content = BakeView(activity)
        scroll.addView(content)
        if (horizontal) content.applyFrame(0, 0, 5000, 700) else content.applyFrame(0, 0, 500, 5000)
        return scroll
    }

    private fun giveRole(view: View) = root.host.setA11y(view, LIST_ROLE, 0, 0, "Rows", "", "")

    private fun assertSaysItScrolls(view: View) {
        val info = view.createAccessibilityNodeInfo()
        assertTrue("the node says that it scrolls", info.isScrollable)
        val offers = AccessibilityAction.ACTION_SCROLL_FORWARD in info.actionList
        assertTrue("it offers to scroll on: ${info.actionList}", offers)
    }

    private fun assertScrollsOn(view: View) {
        val done = view.performAccessibilityAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD, null)
        pass(2000)
        val moved = view.canScrollVertically(-1) || view.canScrollHorizontally(-1)
        assertTrue("the view scrolls on: answer $done, moved $moved", done && moved)
    }

    @Test
    fun aListWithoutARoleSaysItScrolls() = assertSaysItScrolls(list())

    @Test
    fun aListWithoutARoleScrollsOn() = assertScrollsOn(list())

    @Test
    fun aListWithARoleSaysItScrolls() = assertSaysItScrolls(list().also(::giveRole))

    @Test
    fun aListWithARoleScrollsOn() = assertScrollsOn(list().also(::giveRole))

    @Test
    fun aHorizontalListWithARoleSaysItScrollsAndScrollsOn() {
        val list = list(horizontal = true).also(::giveRole)
        assertSaysItScrolls(list)
        assertScrollsOn(list)
    }

    @Test
    fun aRoleGivenTwiceKeepsTheScrolling() {
        val list = list()
        giveRole(list)
        giveRole(list)
        assertSaysItScrolls(list)
        assertScrollsOn(list)
    }

    @Test
    fun aListWithARoleStillSaysItsRoleAndName() {
        val info = list().also(::giveRole).createAccessibilityNodeInfo()
        assertEquals("android.widget.ListView", info.className)
        assertEquals("Rows", info.contentDescription)
    }

    @Test
    fun aVerticalScrollViewWithARoleSaysItScrollsAndScrollsOn() {
        val scroll = scroll(horizontal = false).also(::giveRole)
        assertSaysItScrolls(scroll)
        assertScrollsOn(scroll)
    }

    @Test
    fun aHorizontalScrollViewWithARoleSaysItScrollsAndScrollsOn() {
        val scroll = scroll(horizontal = true).also(::giveRole)
        assertSaysItScrolls(scroll)
        assertScrollsOn(scroll)
    }

    private companion object {
        /** `list` in the core's role numbers, "android.widget.ListView" on Android. */
        const val LIST_ROLE = 13
    }
}
