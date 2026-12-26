package com.bakenative

import android.app.Activity
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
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

    private fun info() = AccessibilityNodeInfo.obtain().also { box.onInitializeAccessibilityNodeInfo(it) }

    private fun assertNoStop() {
        val info = info()
        assertFalse(info.isClickable)
        assertFalse(info.isFocusable)
        val stops = listOf(AccessibilityAction.ACTION_CLICK, AccessibilityAction.ACTION_FOCUS)
        assertEquals(emptyList<AccessibilityAction>(), info.actionList.filter { it in stops })
        assertEquals(listOf<View>(text, field), arrayListOf<View>().also { box.addChildrenForAccessibility(it) })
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
        host.setText(label, "Wifi", 0xFF000000.toInt(), 14f, 400, 1, 0)
        host.setHandlers(label, 102L, HANDLER_PRESS)
        host.setA11y(label, 3, 0, 0, "", "", "")
        val info = AccessibilityNodeInfo.obtain().also { label.onInitializeAccessibilityNodeInfo(it) }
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
        assertTrue(info().isClickable)
        assertTrue(info().actionList.contains(AccessibilityAction.ACTION_CLICK))
    }
}
