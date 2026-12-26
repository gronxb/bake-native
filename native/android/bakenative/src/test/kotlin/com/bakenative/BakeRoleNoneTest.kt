package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * `<Pressable accessible={false}>` around a text and a field: a box with the role `none` that hears a press. The core
 * does not call it clickable, so TalkBack must not stop on it. What is in it stays in the tree, and a finger presses it.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeRoleNoneTest {
    private val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val events = mutableListOf<String>()
    private val host = BakeViewHost(
        context = activity,
        onDispatchEvent = { _, type, _, _ -> events += type },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )
    private val text = BakeText(activity).also { it.contentDescription = "Name" }
    private val field = BakeText(activity).also { it.contentDescription = "Display name" }
    private val box = BakeView(activity).also {
        it.addView(text)
        it.addView(field)
        host.setHandlers(it, 101L, HANDLER_PRESS)
    }

    /** Holds the focus, as the root of a page does. */
    private val page = FrameLayout(activity).also {
        it.isFocusableInTouchMode = true
        it.addView(box)
        activity.setContentView(it)
        it.requestFocus()
    }

    /**
     * The node a screen reader gets. Android leaves clickable, focusable and the actions out of the node of a view
     * without a window, and lists no children of it: such a view would pass every "no stop" below.
     */
    private fun info(view: View): AccessibilityNodeInfo {
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(view.isAttachedToWindow)
        assertFalse(view.isFocused)
        return view.createAccessibilityNodeInfo()
    }

    private fun assertNoStop() {
        val info = info(box)
        assertFalse(info.isClickable)
        assertFalse(info.isFocusable)
        val stops = listOf(AccessibilityAction.ACTION_CLICK, AccessibilityAction.ACTION_FOCUS)
        assertEquals(emptyList<AccessibilityAction>(), info.actionList.filter { it in stops })
        // Android orders them by position, and both are at 0,0.
        assertEquals(setOf<View>(text, field), arrayListOf<View>().also { box.addChildrenForAccessibility(it) }.toSet())
        assertTrue(box.performClick())
        assertEquals(listOf("press"), events)
    }

    /** The core tells the host nothing about a box that has nothing to say. */
    @Test
    fun aBoxTheCoreSaysNothingAboutIsNoStop() = assertNoStop()

    @Test
    fun aBoxWithATestIdIsNoStop() {
        host.setA11y(box, 0, 0, 0, "", "", "name-row")
        assertNoStop()
    }

    /** `<Text onPress>` that labels a control: the press is the control's, the words stay. */
    @Test
    fun aLabelThatPressesItsControlIsTextWithoutAnAction() {
        val label = BakeText(activity)
        page.addView(label)
        host.setText(label, "Wifi", 0xFF000000.toInt(), 14f, 400, 1, 0)
        host.setHandlers(label, 102L, HANDLER_PRESS)
        host.setA11y(label, 3, 0, 0, "", "", "")
        val info = info(label)
        assertEquals("Wifi", info.text.toString())
        assertEquals("android.widget.TextView", info.className)
        assertFalse(info.isClickable)
        assertFalse(info.isFocusable)
        assertFalse(info.actionList.contains(AccessibilityAction.ACTION_CLICK))
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_YES, label.importantForAccessibility)
        assertTrue(label.performClick())
        assertEquals(listOf("press"), events)
    }

    @Test
    fun aBoxTheCoreCallsClickableIsAStop() {
        host.setA11y(box, 1, 0, A11Y_CLICKABLE, "Name", "", "")
        assertTrue(info(box).isClickable)
        assertTrue(info(box).isFocusable)
        assertTrue(info(box).actionList.contains(AccessibilityAction.ACTION_CLICK))
    }
}
