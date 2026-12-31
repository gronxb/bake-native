package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.View
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * A key such as Enter ends touch mode. Android then gives the focus that a view loses to the first focusable
 * view of the window: here [hostField], a text field of the host app above our root.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeFocusAfterKeyInputTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val hostField = EditText(activity)
    private val field = BakeTextInput(activity)
    private val root: BakeNativeRootView
    private val main = shadowOf(Looper.getMainLooper())
    private val ime = shadowOf(activity.getSystemService(InputMethodManager::class.java))

    init {
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        val window = FrameLayout(activity)
        activity.setContentView(window)
        window.addView(hostField)
        window.addView(root)
        root.pageScrollView.addView(field)
        window.layout(0, 0, 400, 880)
        hostField.layout(0, 0, 400, 80)
        root.layout(0, 80, 400, 880)
        field.layout(0, 0, 400, 80)
        root.host.setFocus(field, true)
        main.idle()
        assertTrue(field.isFocused)
        assertTrue(ime.isSoftInputVisible)
        // Robolectric cannot send key input, so the window's attach info leaves touch mode directly.
        val attachInfo = View::class.java.getDeclaredField("mAttachInfo").apply { isAccessible = true }.get(root)
        attachInfo.javaClass.getDeclaredField("mInTouchMode").apply { isAccessible = true }.setBoolean(attachInfo, false)
        assertFalse(root.isInTouchMode)
    }

    private fun assertThePageHasTheFocusAndTheKeyboardIsClosed() {
        main.idle()
        assertFalse(field.isFocused)
        assertFalse(hostField.isFocused)
        assertTrue(root.isFocused)
        assertFalse(ime.isSoftInputVisible)
    }

    /** What the core sends for `display: none`: the view leaves before its frame becomes empty. */
    @Test
    fun hidingTheFocusedField() {
        root.host.batchRegistry.commit {
            root.host.removeChild(root.pageScrollView, field)
            root.host.setFrame(field, 0f, 0f, 0f, 0f)
        }
        assertThePageHasTheFocusAndTheKeyboardIsClosed()
    }

    @Test
    fun blurringTheFocusedField() {
        root.host.setFocus(field, false)
        assertThePageHasTheFocusAndTheKeyboardIsClosed()
    }

    @Test
    fun dismissingTheKeyboard() {
        root.handleKeyboardModuleCallTyped("dismiss")
        assertThePageHasTheFocusAndTheKeyboardIsClosed()
    }

    /** The host app can make our root not focusable. Its first field must not get the focus instead. */
    @Test
    fun blurringInAPageThatCannotTakeTheFocus() {
        root.isFocusable = false
        root.host.setFocus(field, false)
        main.idle()
        assertFalse(field.isFocused)
        assertFalse(hostField.isFocused)
        assertFalse(ime.isSoftInputVisible)
    }

    /** A blur that comes late must not take the focus from the view that has it now. */
    @Test
    fun aLateBlurOfAnotherField() {
        assertTrue(hostField.requestFocus())
        root.host.setFocus(field, false)
        main.idle()
        assertTrue(hostField.isFocused)
    }
}
