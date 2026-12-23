package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.View
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowInstrumentation
import org.robolectric.util.ReflectionHelpers

/**
 * Which field has the focus after the focused one leaves the window, in touch mode (#550). `other` comes
 * first in the page, so it is the field that Android would pick.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [29, 34])
class FocusLeavesTest {
    // A window takes the touch mode when it is made.
    init {
        ShadowInstrumentation.getInstrumentation().setInTouchMode(true)
    }

    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val host = BakeViewHost(
        context = activity,
        onDispatchEvent = { _, _, _, _ -> },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )
    private val page = BakeView(activity).also {
        // The first view of the process reads the target of the app. Here that is 21, in our apps 36.
        ReflectionHelpers.setStaticField(View::class.java, "sAlwaysAssignFocus", false)
    }
    private val row = BakeView(activity)
    private val other = BakeTextInput(activity)
    private val field = BakeTextInput(activity)
    private val events = mutableListOf<String>()

    /** Android before target 28: another view gets the focus also in touch mode. */
    private fun alwaysAssigns(): Boolean = ReflectionHelpers.getStaticField(View::class.java, "sAlwaysAssignFocus")

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    @Before
    fun mount() {
        activity.setContentView(page)
        page.addView(other)
        page.addView(row)
        row.addView(field)
        idle()
        other.applyFrame(0, 0, 400, 80)
        row.applyFrame(0, 80, 400, 160)
        field.applyFrame(0, 0, 400, 80)
        assertTrue(page.isInTouchMode)
        assertEquals(false, alwaysAssigns())
        // Without this the tests would prove nothing: the other field can take the focus.
        assertTrue(other.requestFocus())
        other.clearFocus()
        other.setFocusHandlers({ events += "other focus" }, { events += "other blur" })
        field.setFocusHandlers({ events += "focus" }, { events += "blur" })
    }

    private fun leaves(change: () -> Unit) {
        assertTrue(field.requestFocus())
        host.batchRegistry.commit(change)
        idle()
        assertEquals(listOf("focus", "blur"), events)
        assertNull(page.rootView.findFocus())
    }

    @Test
    fun noOtherFieldTakesTheFocusWhenTheFieldIsRemoved() = leaves { host.removeChild(row, field) }

    /** The core sends the same call for a removed row and for `display: none`. */
    @Test
    fun noOtherFieldTakesTheFocusWhenTheRowIsRemovedOrHidden() = leaves { host.removeChild(page, row) }

    @Test
    fun noOtherFieldTakesTheFocusWhenAMovedRowThenLeaves() = leaves {
        host.insertChild(page, row, 0)
        host.removeChild(page, row)
    }

    @Test
    fun noFieldTakesTheFocusOfAButtonThatIsRemoved() {
        val button = BakeView(activity)
        row.addView(button)
        button.applyFrame(0, 0, 80, 40)
        host.setFocus(button, true)
        idle()
        assertTrue(button.isFocused)
        host.batchRegistry.commit { host.removeChild(page, row) }
        idle()
        assertEquals(emptyList<String>(), events)
    }

    /**
     * The cause of `focus 2 blur 2` on API 34: JavaScript answers the focus report with a focus command.
     * The command waits until the event is over (`AndroidBatchRegistry.command`), and by then the same
     * event has hidden the row. A view outside the window still takes the focus.
     */
    private fun tapAndHide(answer: Boolean) {
        field.setFocusHandlers(
            {
                events += "focus"
                if (events.size == 1) {
                    if (answer) host.batchRegistry.commit { host.batchRegistry.afterBatch { host.setFocus(field, true) } }
                    host.batchRegistry.commit { host.removeChild(page, row) }
                }
            },
            { events += "blur" },
        )
        assertTrue(field.requestFocus())
        idle()
    }

    @Test
    fun aFieldHiddenInItsFocusEventHearsOneFocusWithoutAnAnswer() {
        tapAndHide(answer = false)
        assertEquals(listOf("focus", "blur"), events)
    }

    @Test
    fun theAnswerToTheReportFocusesTheHiddenFieldAgain() {
        tapAndHide(answer = true)
        assertEquals(listOf("focus", "blur", "focus"), events)
        assertTrue(!field.isAttachedToWindow && field.isFocused)
    }
}
