package com.bakenative

import android.os.Looper
import android.view.View
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import com.bakenative.batch.HostNodeKind
import java.time.Duration
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowWindowManagerGlobal
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter

/**
 * A page of 300 x 240 px at (24, 100) in its window has a text field and opens a `Modal` with a button. The core gives
 * the focus to the button while it still is in the page, then the `Modal` goes to a window of its own.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    shadows = [ShadowRootWithLayers::class, ShadowKeyboardOfTheFocusedWindow::class],
    instrumentedPackages = ["com.bakenative"],
)
class ModalFocusLeavesThePageTest {
    private val activity = run {
        inTouchMode()
        Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
    }
    private val decor = activity.window.decorView
    private val keyboard = activity.getSystemService(InputMethodManager::class.java)
    private val window = FrameLayout(activity)
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }
    private val views = root.host.batchRegistry
    private val layer: View
    private val field: BakeTextInput
    private val button: View
    private val fieldEvents = ArrayList<String>()

    init {
        root.nativeHandle = 1L
        window.addView(root, FrameLayout.LayoutParams(300, 240).apply { leftMargin = 24; topMargin = 100 })
        activity.setContentView(window)
        views.commit {
            views.createView(FIELD, HostNodeKind.TextInput, 0)
            views.insertChild(1L, FIELD, 0)
            views.setFrame(FIELD, 20f, 20f, 200f, 40f)
            views.createView(LAYER, HostNodeKind.Modal, 0)
            views.insertChild(1L, LAYER, 1)
            views.setFrame(LAYER, 0f, 0f, 300f, 240f)
            views.createView(BUTTON, HostNodeKind.View, 0)
            views.insertChild(LAYER, BUTTON, 0)
            views.setFrame(BUTTON, 20f, 80f, 200f, 40f)
        }
        rest()
        field = views.lookup(FIELD) as BakeTextInput
        layer = views.lookup(LAYER)!!
        button = views.lookup(BUTTON)!!
        field.setFocusHandlers({ fieldEvents.add("focus") }, { fieldEvents.add("blur") })
        // Robolectric gives no window the focus, and Android opens no keyboard for a window without it.
        tellWindowFocus(root, true)
        assertTrue("SETUP: as after a tap", root.isInTouchMode)
    }

    @After
    fun reset() {
        ShadowRootWithLayers.layers = emptyList()
        root.syncOverlayAndScrollLock()
        root.nativeHandle = 0L
        root.destroy()
    }

    /**
     * Robolectric starts out of touch mode, as after key input. The page then takes the focus that a view leaves behind,
     * and no field gets it. After a tap the page cannot take it. Only a window that opens later has this mode.
     */
    private fun inTouchMode() = ReflectionHelpers.callStaticMethod<Any?>(
        ShadowWindowManagerGlobal::class.java, "setInTouchMode",
        ClassParameter.from(Boolean::class.javaPrimitiveType!!, true),
    )

    private fun rest() = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(500))

    private fun keyboardIsOpen() = shadowOf(keyboard).isSoftInputVisible

    private fun tellWindowFocus(view: View, hasFocus: Boolean) {
        ReflectionHelpers.setField(ReflectionHelpers.getField<Any>(view, "mAttachInfo"), "mHasWindowFocus", hasFocus)
        ReflectionHelpers.callInstanceMethod<Any>(
            view.viewTreeObserver, "dispatchOnWindowFocusChange",
            ClassParameter.from(Boolean::class.javaPrimitiveType!!, hasFocus),
        )
        rest()
    }

    private fun openModal(focusesItsButton: Boolean = true) {
        if (focusesItsButton) views.setFocus(BUTTON, true)
        ShadowRootWithLayers.layers = listOf(ShadowRootWithLayers.Layer(layer, true, 300f, 240f))
        root.syncOverlayAndScrollLock()
        assertNotSame("SETUP: the Modal has a window of its own", decor, button.rootView)
        assertEquals("SETUP: its button has the focus", focusesItsButton, button.isFocused)
        tellWindowFocus(root, false)
        tellWindowFocus(button, true)
    }

    private fun closeModal() {
        views.setFocus(BUTTON, false)
        ShadowRootWithLayers.layers = emptyList()
        root.syncOverlayAndScrollLock()
        tellWindowFocus(root, true)
    }

    @Test
    fun aFieldThatNobodyTappedGetsNoFocusFromAModal() {
        openModal()
        assertFalse("the field shows a cursor", field.isFocused)
        assertEquals("what the app hears", emptyList<String>(), fieldEvents)
        closeModal()
        assertFalse("the Modal has closed", field.isFocused)
        assertEquals("what the app hears", emptyList<String>(), fieldEvents)
    }

    /** The window belongs to the host app, so its own fields are none of our business either. */
    @Test
    fun aFieldOfTheHostAppGetsNoFocusFromAModal() {
        val hostField = EditText(activity)
        window.addView(hostField, 0, FrameLayout.LayoutParams(300, 60))
        rest()
        openModal()
        assertFalse("the host app's field shows a cursor", hostField.isFocused)
        assertFalse("ours does", field.isFocused)
    }

    /** Nothing in the `Modal` has the focus, so no view that leaves the page can hand it to the field. */
    private fun closedModalGivesTheFocusBack(keyboardIsOpen: Boolean) {
        views.setFocus(FIELD, true)
        rest()
        assertTrue("SETUP: the keyboard is open", keyboardIsOpen())
        if (!keyboardIsOpen) keyboard.hideSoftInputFromWindow(field.windowToken, 0)
        assertTrue("SETUP: Back leaves the focus", field.isFocused)
        views.setFocus(FIELD, false)
        openModal(focusesItsButton = false)
        assertFalse("SETUP: the Modal has no field, so the keyboard is closed", keyboardIsOpen())
        assertFalse("SETUP: the field lost the focus", field.isFocused)
        views.setFocus(FIELD, true)
        ShadowRootWithLayers.layers = emptyList()
        root.syncOverlayAndScrollLock()
        tellWindowFocus(root, true)
        assertTrue("the field has the focus again", field.isFocused)
    }

    @Test
    fun aClosedKeyboardStaysClosedWhenTheFieldGetsTheFocusBack() {
        closedModalGivesTheFocusBack(keyboardIsOpen = false)
        assertFalse("the user had closed it", keyboardIsOpen())
    }

    @Test
    fun anOpenKeyboardComesBackWithTheFocus() {
        closedModalGivesTheFocusBack(keyboardIsOpen = true)
        assertTrue("it was open when the Modal opened", keyboardIsOpen())
    }

    private companion object {
        const val FIELD = 2L
        const val LAYER = 3L
        const val BUTTON = 4L
    }
}
