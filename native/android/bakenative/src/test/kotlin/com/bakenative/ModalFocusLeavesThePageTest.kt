package com.bakenative

import android.os.IBinder
import android.os.Looper
import android.view.MotionEvent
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
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowWindowManagerGlobal
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter

/** Android also refuses to close the keyboard for a window without the focus. A test says when that is so. */
@Implements(InputMethodManager::class)
class ShadowKeyboardThatRefuses : ShadowKeyboardOfTheFocusedWindow() {
    @Implementation
    public override fun hideSoftInputFromWindow(windowToken: IBinder?, flags: Int): Boolean {
        if (!refuses) return super.hideSoftInputFromWindow(windowToken, flags)
        refused++
        return false
    }

    companion object {
        var refuses = false
        var refused = 0
    }
}

/**
 * A page of 300 x 240 px at (24, 100) in its window has a text field and opens a `Modal` with a button. The core gives
 * the focus to the button while it still is in the page, then the `Modal` goes to a window of its own.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    shadows = [ShadowRootWithLayers::class, ShadowKeyboardThatRefuses::class],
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
    private val modalField: BakeTextInput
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
            views.createView(MODAL_FIELD, HostNodeKind.TextInput, 0)
            views.insertChild(LAYER, MODAL_FIELD, 1)
            views.setFrame(MODAL_FIELD, 20f, 140f, 200f, 40f)
        }
        rest()
        field = views.lookup(FIELD) as BakeTextInput
        layer = views.lookup(LAYER)!!
        button = views.lookup(BUTTON)!!
        modalField = views.lookup(MODAL_FIELD) as BakeTextInput
        field.setFocusHandlers({ fieldEvents.add("focus") }, { fieldEvents.add("blur") })
        // Robolectric gives no window the focus, and Android opens no keyboard for a window without it.
        tellWindowFocus(root, true)
        assertTrue("SETUP: as after a tap", root.isInTouchMode)
    }

    @After
    fun reset() {
        ShadowKeyboardThatRefuses.refuses = false
        ShadowKeyboardThatRefuses.refused = 0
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

    private fun openModal(focus: Long? = BUTTON) {
        if (focus != null) views.setFocus(focus, true)
        ShadowRootWithLayers.layers = listOf(ShadowRootWithLayers.Layer(layer, true, 300f, 240f))
        root.syncOverlayAndScrollLock()
        assertNotSame("SETUP: the Modal has a window of its own", decor, button.rootView)
        if (focus != null) assertTrue("SETUP: its control has the focus", views.lookup(focus)!!.isFocused)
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

    /**
     * The field has the focus, and the keyboard is open or the user has closed it. A `Modal` opens, its control [focus]
     * takes the focus, or nothing does, and it closes.
     */
    private fun closedModalGivesTheFocusBack(keyboardIsOpen: Boolean, focus: Long?, inTheModal: () -> Unit = {}) {
        views.setFocus(FIELD, true)
        rest()
        assertTrue("SETUP: the keyboard is open", keyboardIsOpen())
        if (!keyboardIsOpen) closeKeyboard(field)
        assertTrue("SETUP: Back leaves the focus", field.isFocused)
        views.setFocus(FIELD, false)
        fieldEvents.clear()
        openModal(focus)
        assertEquals("SETUP: only a field needs the keyboard", focus == MODAL_FIELD, keyboardIsOpen())
        assertFalse("the page's field lost the focus", field.isFocused)
        inTheModal()
        if (focus != null) views.setFocus(focus, false)
        // What the core sends: `bake-core/tests/modal_keyboard.rs`.
        views.setFocus(FIELD, true, keyboard = keyboardIsOpen)
        ShadowRootWithLayers.layers = emptyList()
        root.syncOverlayAndScrollLock()
        tellWindowFocus(root, true)
        assertTrue("the field has the focus again", field.isFocused)
        assertEquals("what the app hears", listOf("focus"), fieldEvents)
    }

    private fun closeKeyboard(of: View) = keyboard.hideSoftInputFromWindow(of.windowToken, 0)

    private fun tap(view: View) {
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
            val event = MotionEvent.obtain(0L, 20L, action, view.width / 2f, view.height / 2f, 0)
            view.dispatchTouchEvent(event)
            event.recycle()
        }
        rest()
    }

    @Test
    fun aClosedKeyboardStaysClosedWhenTheFieldGetsTheFocusBack() {
        closedModalGivesTheFocusBack(keyboardIsOpen = false, focus = null)
        assertFalse("the user had closed it", keyboardIsOpen())
    }

    @Test
    fun anOpenKeyboardComesBackWithTheFocus() {
        closedModalGivesTheFocusBack(keyboardIsOpen = true, focus = null)
        assertTrue("it was open when the Modal opened", keyboardIsOpen())
    }

    @Test
    fun soItIsWhenTheModalHasAButton() {
        closedModalGivesTheFocusBack(keyboardIsOpen = false, focus = BUTTON)
        assertFalse("the user had closed it", keyboardIsOpen())
    }

    @Test
    fun anOpenKeyboardComesBackFromAButtonInTheModal() {
        closedModalGivesTheFocusBack(keyboardIsOpen = true, focus = BUTTON)
        assertTrue("it was open when the Modal opened", keyboardIsOpen())
    }

    @Test
    fun aFieldInTheModalHandsAnOpenKeyboardBack() {
        closedModalGivesTheFocusBack(keyboardIsOpen = true, focus = MODAL_FIELD)
        assertTrue("it was open when the Modal opened", keyboardIsOpen())
    }

    @Test
    fun soItIsWhenTheUserClosedItInTheModal() {
        closedModalGivesTheFocusBack(keyboardIsOpen = true, focus = MODAL_FIELD) { closeKeyboard(modalField) }
        assertTrue("it was open when the Modal opened", keyboardIsOpen())
    }

    @Test
    fun aKeyboardThatTheModalOpenedClosesWithItAndTheNextTapOpensIt() {
        closedModalGivesTheFocusBack(keyboardIsOpen = false, focus = MODAL_FIELD)
        assertFalse("the user had closed it", keyboardIsOpen())
        tap(field)
        assertTrue("a tap on the field that has the focus", keyboardIsOpen())
    }

    /** `ref.focus()` on the focused field, after Back and after a `Modal` that gave the focus back. */
    @Test
    fun theAppOpensTheKeyboardOfTheFocusedFieldAgain() {
        closedModalGivesTheFocusBack(keyboardIsOpen = false, focus = null)
        repeat(2) {
            views.showKeyboard(FIELD)
            rest()
            assertTrue("the app asked for it", keyboardIsOpen())
            closeKeyboard(field)
        }
        assertEquals("what the app hears", listOf("focus"), fieldEvents)
    }

    /** The core tells the host of a focus that a tap has brought already. The tap itself has asked for the keyboard. */
    @Test
    fun theEchoOfATapAsksForNoKeyboard() {
        assertTrue(field.requestFocus())
        views.setFocus(FIELD, true)
        rest()
        assertFalse("a second show", keyboardIsOpen())
    }

    /** The page's window has no focus yet, so the wish to close the keyboard still waits when the app asks for it. */
    @Test
    fun theLastWishForTheKeyboardCounts() {
        tellWindowFocus(root, false)
        ShadowKeyboardThatRefuses.refuses = true
        views.setFocus(FIELD, true, keyboard = false)
        rest()
        assertEquals("SETUP: the wish to close it waits", 1, ShadowKeyboardThatRefuses.refused)
        ShadowKeyboardThatRefuses.refuses = false
        views.showKeyboard(FIELD)
        assertFalse("SETUP: Android refuses it without the window's focus", keyboardIsOpen())
        // The window gets the focus before the app's wish has had its turn.
        ReflectionHelpers.setField(ReflectionHelpers.getField<Any>(root, "mAttachInfo"), "mHasWindowFocus", true)
        ReflectionHelpers.callInstanceMethod<Any>(
            root.viewTreeObserver, "dispatchOnWindowFocusChange", ClassParameter.from(Boolean::class.javaPrimitiveType!!, true),
        )
        rest()
        assertTrue("the app asked last", keyboardIsOpen())
    }

    private companion object {
        const val FIELD = 2L
        const val LAYER = 3L
        const val BUTTON = 4L
        const val MODAL_FIELD = 5L
    }
}
