package com.bakenative

import android.app.Activity
import android.app.Dialog
import android.widget.EditText
import android.widget.FrameLayout
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** `KeyboardController.dismiss()` is for the field that the user types in. Each window keeps a focused field of its own. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class BakeKeyboardDismissTest {
    private val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val root = try {
        BakeNativeRootView.skipNativeInitForTest = true
        BakeNativeRootView(activity)
    } finally {
        BakeNativeRootView.skipNativeInitForTest = false
    }
    private val pageField = EditText(activity)

    private fun focusedPage() {
        activity.setContentView(root)
        root.pageScrollView.addView(pageField)
        root.layout(0, 0, 400, 800)
        pageField.layout(0, 0, 400, 80)
        assertTrue(pageField.requestFocus())
    }

    /** A window above the page, with a focused field. The page's field keeps its focus below it. */
    private fun focusedFieldAbove(use: (Dialog, FrameLayout) -> Unit): EditText {
        val field = EditText(activity)
        val container = FrameLayout(activity).apply { addView(field, FrameLayout.LayoutParams(200, 60)) }
        val dialog = Dialog(activity).apply { setContentView(container); show() }
        use(dialog, container)
        assertTrue(field.requestFocus())
        assertTrue("the page's field is still focused in its own window", pageField.isFocused)
        return field
    }

    @Test
    fun aFieldOfThePageIsDismissed() {
        focusedPage()
        root.handleKeyboardModuleCallTyped("dismiss")
        assertFalse(pageField.isFocused)
    }

    @Test
    fun aFieldInAModalIsDismissedAndNotTheOneBelowIt() {
        focusedPage()
        val field = focusedFieldAbove { dialog, container ->
            root.modalState.dialog = dialog
            root.modalState.container = container
        }
        root.handleKeyboardModuleCallTyped("dismiss")
        assertFalse("the field in the modal", field.isFocused)
        assertTrue("the field of the page", pageField.isFocused)
    }
}
