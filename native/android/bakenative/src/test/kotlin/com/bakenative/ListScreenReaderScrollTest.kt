package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import java.time.Duration
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** A screen reader scrolls a list through its accessibility node, with a role and without one. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 34], qualifiers = "w800dp-h1200dp-mdpi")
class ListScreenReaderScrollTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }

    private fun pass(ms: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms))

    private fun list(): BakeRecyclerList {
        activity.setContentView(root, ViewGroup.LayoutParams(500, 700))
        pass(50)
        root.pageScrollView.applyFrame(0, 0, 500, 700)
        val list = BakeRecyclerList(activity)
        root.pageScrollView.addView(list)
        for (index in 0 until 40) {
            val row = BakeView(activity)
            row.applyFrame(0, 0, 500, 60)
            list.registerSlotDeferred(index, row)
        }
        list.queueListConfig(2000, 60f, false)
        list.applyFrameDeferred(0, 0, 500, 700)
        list.flushPendingUpdates()
        pass(50)
        return list
    }

    private fun giveRole(list: BakeRecyclerList) = root.host.setA11y(list, LIST_ROLE, 0, 0, "Rows", "", "")

    private fun assertSaysItScrolls(list: BakeRecyclerList) {
        val info = list.createAccessibilityNodeInfo()
        assertTrue("the node says that it scrolls", info.isScrollable)
        val offers = AccessibilityAction.ACTION_SCROLL_FORWARD in info.actionList
        assertTrue("it offers to scroll on: ${info.actionList}", offers)
    }

    private fun assertScrollsOn(list: BakeRecyclerList) {
        val done = list.performAccessibilityAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD, null)
        pass(2000)
        val offset = list.computeVerticalScrollOffset()
        assertTrue("the list scrolls on: answer $done, offset $offset", done && offset > 0)
    }

    @Test
    fun aListWithoutARoleSaysItScrolls() = assertSaysItScrolls(list())

    @Test
    fun aListWithoutARoleScrollsOn() = assertScrollsOn(list())

    @Test
    fun aListWithARoleSaysItScrolls() = assertSaysItScrolls(list().also(::giveRole))

    @Test
    fun aListWithARoleScrollsOn() = assertScrollsOn(list().also(::giveRole))

    private companion object {
        /** `list` in the core's role numbers, "android.widget.ListView" on Android. */
        const val LIST_ROLE = 13
    }
}
