package com.bakenative

import android.app.Activity
import android.app.Application
import android.os.Bundle
import android.os.Looper
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import android.widget.FrameLayout
import java.time.Duration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

/** A control and the platform widget inside it are one stop for a screen reader. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class BakeControlNodeTest {
    private val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val heard = mutableListOf<Pair<String, Any?>>()
    private val host = BakeViewHost(
        context = activity,
        onDispatchEvent = { _, type, number, text -> heard += type to if (type == "press") null else text ?: number },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )
    private val sent = mutableListOf<AccessibilityEvent>()
    private val parent = object : FrameLayout(activity) {
        override fun requestSendAccessibilityEvent(child: View, event: AccessibilityEvent): Boolean {
            sent += event
            return true
        }
    }

    /** What the core sends for a control: its kind, role, value and the class Android has for the role. */
    private class Case(val kind: Int, val role: Int, val value: String, val className: String, val clicks: Boolean)

    private val button = "android.widget.Button"
    private val cases = mapOf(
        "switch" to Case(BakeControlView.KIND_TOGGLE, 8, "", "android.widget.Switch", true),
        "checkbox" to Case(BakeControlView.KIND_CHECKBOX, 7, "on", "android.widget.CheckBox", true),
        "radio" to Case(BakeControlView.KIND_RADIO, 9, "on", "android.widget.RadioButton", true),
        "slider" to Case(BakeControlView.KIND_SLIDER, 10, "0.4", "android.widget.SeekBar", false),
        "select" to Case(BakeControlView.KIND_SELECT, 11, "dark", "android.widget.Spinner", true),
        "progress" to Case(BakeControlView.KIND_PROGRESS, 12, "0.3", "android.widget.ProgressBar", false),
        "meter" to Case(BakeControlView.KIND_METER, 46, "0.3", "android.widget.ProgressBar", false),
        "spinner" to Case(BakeControlView.KIND_SPINNER, 12, "", "android.widget.ProgressBar", false),
        "date" to Case(BakeControlView.KIND_DATE, 57, "2026-12-24", button, true),
        "time" to Case(BakeControlView.KIND_TIME, 58, "13:42", button, true),
        "datetime" to Case(BakeControlView.KIND_DATETIME, 59, "2026-12-24T13:42", button, true),
        "color" to Case(BakeControlView.KIND_COLOR, 60, "#123456", button, true),
    )

    private fun control(name: String, disabled: Boolean = false, pageText: String? = null): BakeControlView {
        val case = cases.getValue(name)
        val view = host.createControlView(case.kind)
        parent.removeAllViews()
        parent.addView(view)
        if (parent.parent == null) activity.setContentView(parent)
        view.setSliderRange(0.0, 1.0, 0.1)
        if (name == "select") {
            val options = """[{"value":"system","label":"System"},{"value":"dark","label":"Dark mode"}]"""
            host.setCustomPayload(view, 4, """{"options":$options,"value":"dark"}""")
        }
        host.setControl(view, case.kind, case.value, false, disabled, case.value.toDoubleOrNull() ?: 0.0)
        host.setHandlers(view, 101L, HANDLER_INPUT or HANDLER_CHANGE)
        say(view, name, pageText ?: case.value, disabled)
        view.applyFrame(0, 0, 200, 48)
        settle()
        heard.clear()
        sent.clear()
        return view
    }

    /** Android holds a state event back for 100 ms, and sends only the last one of that time. */
    private fun settle() = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(200))

    private fun say(view: View, name: String, value: String, disabled: Boolean = false) =
        host.setA11y(view, cases.getValue(name).role, 0, if (disabled) A11Y_DISABLED else 0, "Name", value, "id")

    /** The nodes of a view and of all that Android lists below it. */
    private fun nodes(view: View): List<AccessibilityNodeInfo> {
        val below = ArrayList<View>()
        if (view is ViewGroup) view.addChildrenForAccessibility(below)
        return listOf(node(view)) + below.flatMap { nodes(it) }
    }

    private fun node(view: View): AccessibilityNodeInfo = view.createAccessibilityNodeInfo()

    private fun setProgress(view: View, value: Float) = view.performAccessibilityAction(
        android.R.id.accessibilityActionSetProgress,
        Bundle().apply { putFloat(AccessibilityNodeInfo.ACTION_ARGUMENT_PROGRESS_VALUE, value) },
    )

    private fun numbers() =
        heard.map { (type, value) -> type to Math.round(value.toString().toDouble() * 1000) / 1000.0 }

    @Test
    fun everyControlIsOneNodeWithTheNameAndRoleOfThePage() {
        for ((name, case) in cases) {
            val node = nodes(control(name)).single()
            assertEquals(name, case.className, node.className.toString())
            assertEquals(name, "Name", node.contentDescription.toString())
            assertEquals(name, "id", node.viewIdResourceName)
            assertEquals(name, case.clicks, AccessibilityAction.ACTION_CLICK in node.actionList)
            assertTrue(name, node.isEnabled)
        }
    }

    @Test
    fun aClickReachesTheWidget() {
        for (name in listOf("switch", "checkbox", "radio")) {
            assertTrue(name, control(name).performAccessibilityAction(AccessibilityNodeInfo.ACTION_CLICK, null))
            assertEquals(name, listOf("press", "input", "change"), heard.map { it.first })
        }
        for (name in listOf("date", "time", "datetime", "color")) {
            ShadowDialog.reset()
            assertTrue(name, control(name).performAccessibilityAction(AccessibilityNodeInfo.ACTION_CLICK, null))
            assertTrue(name, ShadowDialog.getLatestDialog().isShowing)
            ShadowDialog.getLatestDialog().dismiss()
        }
        ShadowDialog.reset()
        assertTrue(control("select").performAccessibilityAction(AccessibilityNodeInfo.ACTION_CLICK, null))
        // The theme decides whether a select opens as a list below it or as a dialog.
        val list = shadowOf(activity.applicationContext as Application).latestPopupWindow
        assertTrue(list?.isShowing == true || ShadowDialog.getLatestDialog()?.isShowing == true)
    }

    @Test
    fun aDisabledControlSaysSoAndTakesNoAction() {
        for (name in cases.keys) {
            val view = control(name, disabled = true)
            assertFalse(name, node(view).isEnabled)
            assertFalse(name, view.performAccessibilityAction(AccessibilityNodeInfo.ACTION_CLICK, null))
            assertFalse(name, setProgress(view, 0.7f))
            assertFalse(name, view.performAccessibilityAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD, null))
            assertTrue(name, heard.isEmpty())
        }
    }

    @Test
    fun aSelectShowsItsLabelAndAPickerItsValue() {
        assertEquals("Dark mode", node(control("select")).text.toString())
        assertEquals("2026-12-24", node(control("date")).text.toString())
        assertEquals("#123456", node(control("color")).text.toString())
    }

    @Test
    fun aSliderHasTheRangeOfThePage() {
        val node = node(control("slider"))
        assertEquals(0f, node.rangeInfo.min, 0f)
        assertEquals(1f, node.rangeInfo.max, 0f)
        assertEquals(0.4f, node.rangeInfo.current, 1e-6f)
        assertTrue(AccessibilityAction.ACTION_SET_PROGRESS in node.actionList)
        assertTrue(AccessibilityAction.ACTION_SCROLL_FORWARD in node.actionList)
        assertTrue(AccessibilityAction.ACTION_SCROLL_BACKWARD in node.actionList)
    }

    @Test
    fun anActionOnASliderIsOneInputAndOneChange() {
        val view = control("slider")
        assertTrue(setProgress(view, 0.7f))
        assertEquals(listOf("input" to 0.7, "change" to 0.7), numbers())
        assertEquals(0.7f, node(view).rangeInfo.current, 1e-6f)
        heard.clear()
        assertFalse("the value it has", setProgress(view, 0.7f))
        assertFalse("no value", setProgress(view, Float.NaN))
        assertFalse(view.performAccessibilityAction(android.R.id.accessibilityActionSetProgress, null))
        assertTrue(heard.isEmpty())
        assertTrue(view.performAccessibilityAction(AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD, null))
        assertEquals(listOf("input" to 0.6, "change" to 0.6), numbers())
    }

    @Test
    fun aFingerAndAnActionTakeTheSameWayToThePage() {
        val view = control("slider")
        val bar = view.getChildAt(0)
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
            val touch = MotionEvent.obtain(0, 0, action, bar.width * 0.75f, bar.height / 2f, 0)
            view.dispatchTouchEvent(touch)
            touch.recycle()
        }
        val finger = heard.map { it.first }
        val value = numbers().last().second.toFloat()
        assertEquals(listOf("input", "change"), finger.distinct())
        val other = control("slider")
        assertTrue(setProgress(other, value))
        assertEquals(finger.distinct(), heard.map { it.first })
        assertEquals(value, numbers().last().second.toFloat(), 0f)
    }

    @Test
    fun theKeyboardFocusOfTheWidgetIsTheFocusOfTheNode() {
        for (name in cases.keys - setOf("progress", "meter", "spinner")) {
            val view = control(name)
            val widget = view.getChildAt(0)
            assertTrue(name, node(view).isFocusable)
            assertFalse(name, node(view).isFocused)
            widget.isFocusableInTouchMode = true
            assertTrue(name, widget.requestFocus())
            assertTrue(name, node(view).isFocused)
            // A service asks the view that has the focus, and gets the node of the control.
            assertEquals(name, "Name", node(widget).contentDescription.toString())
        }
    }

    @Test
    @Config(sdk = [34])
    fun theValueIsTheLiveOneOrTheTextOfThePage() {
        shadowOf(activity.getSystemService(AccessibilityManager::class.java)).setEnabled(true)
        val state = AccessibilityEvent.CONTENT_CHANGE_TYPE_STATE_DESCRIPTION
        val states = {
            settle()
            sent.count { it.contentChangeTypes == state }
        }
        val plain = control("slider")
        assertFalse("0.4" == node(plain).stateDescription?.toString())
        assertTrue(setProgress(plain, 0.7f))
        assertEquals(1, states())
        // The bar sent it. The node a service looks up from it is the control.
        for (event in sent) assertSame(plain, shadowOf(event).sourceRoot)

        val named = control("slider", pageText = "Quiet")
        assertEquals("Quiet", node(named).stateDescription.toString())
        assertTrue(setProgress(named, 0.7f))
        assertEquals("the page has not said the new text yet", 0, states())
        say(named, "slider", "Loud")
        assertEquals(1, states())
        assertEquals("Loud", node(named).stateDescription.toString())
        say(named, "slider", "Loud")
        assertEquals(1, states())
    }

    @Test
    @Config(sdk = [34])
    fun aSelectKeepsTheStateOfThePage() {
        val view = control("select")
        host.setA11y(view, 11, 0, A11Y_HAS_EXPANDED or A11Y_EXPANDED, "Name", "", "id")
        assertEquals("expanded", node(view).stateDescription.toString())
        assertNotNull(node(view).text)
    }

    @Test
    fun aMoveIsAWholeNumberOfStepsAndAtLeastOne() {
        fun move(min: Double, max: Double, step: Double, now: Double) =
            sliderRange(min, max, step, now).let { listOf(it.lower, it.raise) }
        assertEquals(listOf(45.0, 55.0), move(0.0, 100.0, 1.0, 50.0))
        assertEquals(listOf(45.0, 55.0), move(0.0, 100.0, 0.0, 50.0))
        assertEquals(listOf(40.0, 60.0), move(0.0, 100.0, 10.0, 50.0))
        assertEquals(listOf(-10.0, -8.0), move(-10.0, 10.0, 1.0, -9.0))
        // The ends, also where the last step is short of the maximum.
        assertNull(move(0.0, 100.0, 1.0, 0.0)[0])
        assertNull(move(0.0, 100.0, 1.0, 100.0)[1])
        assertNull(move(0.0, 10.0, 3.0, 9.0)[1])
    }
}
