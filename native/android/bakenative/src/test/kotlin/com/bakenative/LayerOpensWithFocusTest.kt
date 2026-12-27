package com.bakenative

import android.os.Looper
import android.view.View
import android.view.inputmethod.InputMethodManager
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import com.bakenative.batch.HostNodeKind
import java.time.Duration
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowInputMethodManager
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter

/** As Android: a window without the focus gets no keyboard. */
@Implements(InputMethodManager::class)
open class ShadowKeyboardOfTheFocusedWindow : ShadowInputMethodManager() {
    @Implementation
    public override fun showSoftInput(view: View, flags: Int): Boolean =
        view.hasWindowFocus() && super.showSoftInput(view, flags)
}

/**
 * The core gives a layer the focus in the commit that opens it. Android plays that while the layer still is in
 * the page, and only then the layer moves: `setFocus` first and `show` second, as `withDeferredListSync` does.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [34],
    shadows = [ShadowRootWithLayers::class, ShadowKeyboardOfTheFocusedWindow::class],
    instrumentedPackages = ["com.bakenative"],
)
class LayerOpensWithFocusTest {
    private val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
    private val decor = activity.window.decorView
    private val ime = shadowOf(activity.getSystemService(InputMethodManager::class.java))
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }
    private val views = root.host.batchRegistry
    private val layer: View
    private val field: BakeTextInput
    private val button: View
    private val focusEvents = ArrayList<String>()

    init {
        root.nativeHandle = 1L
        val page = FrameLayout(activity)
        page.addView(root, FrameLayout.LayoutParams(300, 240).apply { leftMargin = 24; topMargin = 100 })
        activity.setContentView(page)
        views.commit {
            views.createView(LAYER, HostNodeKind.Modal, 0)
            views.insertChild(1L, LAYER, 0)
            views.setFrame(LAYER, 0f, 0f, 300f, 240f)
            views.createView(FIELD, HostNodeKind.TextInput, 0)
            views.insertChild(LAYER, FIELD, 0)
            views.setFrame(FIELD, 20f, 20f, 200f, 40f)
            views.createView(BUTTON, HostNodeKind.View, 0)
            views.insertChild(LAYER, BUTTON, 1)
            views.setFrame(BUTTON, 20f, 80f, 200f, 40f)
        }
        rest()
        layer = views.lookup(LAYER)!!
        field = views.lookup(FIELD) as BakeTextInput
        button = views.lookup(BUTTON)!!
        field.setFocusHandlers({ focusEvents.add("focus") }, { focusEvents.add("blur") })
    }

    @After
    fun reset() {
        ShadowRootWithLayers.layers = emptyList()
        root.syncOverlayAndScrollLock()
        root.dismissSheetDialog(notifyJs = false)
        root.nativeHandle = 0L
        root.destroy()
    }

    private fun rest() = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(500))

    private fun focus(id: Long) {
        views.setFocus(id, true)
        assertTrue("focused in the page", views.lookup(id)!!.isFocused)
        assertSame(decor, layer.rootView)
    }

    private fun show(isModal: Boolean) {
        ShadowRootWithLayers.layers = listOf(ShadowRootWithLayers.Layer(layer, isModal, 300f, 240f))
        root.syncOverlayAndScrollLock()
    }

    /** The system gives the window of [view] the focus, some time after it opened. */
    private fun giveWindowFocus(view: View) {
        ReflectionHelpers.setField(ReflectionHelpers.getField<Any>(view, "mAttachInfo"), "mHasWindowFocus", true)
        ReflectionHelpers.callInstanceMethod<Any>(
            view.viewTreeObserver,
            "dispatchOnWindowFocusChange",
            ClassParameter.from(Boolean::class.javaPrimitiveType!!, true),
        )
        rest()
    }

    private fun assertTheFieldKeepsTheFocusAndGetsTheKeyboard() {
        rest()
        assertTrue("the field has the focus", field.isFocused)
        assertEquals("what the app hears", listOf("focus"), focusEvents)
        assertFalse("the keyboard before the window has the focus", ime.isSoftInputVisible)
        giveWindowFocus(field)
        assertTrue("the keyboard once the window has the focus", ime.isSoftInputVisible)
    }

    @Test
    fun aButtonKeepsTheFocusWhenItsModalOpens() {
        focus(BUTTON)
        show(isModal = true)
        rest()
        assertNotSame("in the modal's window", decor, button.rootView)
        assertTrue("the button has the focus", button.isFocused)
        assertTrue("until it loses it", button.isFocusableInTouchMode)
        views.setFocus(BUTTON, false)
        assertFalse(button.isFocused)
        assertFalse("a tap clicks again", button.isFocusableInTouchMode)
    }

    @Test
    fun aFieldKeepsTheFocusWhenItsModalOpens() {
        focus(FIELD)
        show(isModal = true)
        assertNotSame("in the modal's window", decor, field.rootView)
        assertTheFieldKeepsTheFocusAndGetsTheKeyboard()
    }

    /** An update in `onFocus` ends with a commit of its own, and that one moves the layer. */
    @Test
    fun aFieldKeepsTheFocusWhenItsModalMovesInTheFocusEvent() {
        field.setFocusHandlers(
            {
                focusEvents.add("focus")
                show(isModal = true)
            },
            { focusEvents.add("blur") },
        )
        views.setFocus(FIELD, true)
        assertNotSame("in the modal's window", decor, field.rootView)
        assertTheFieldKeepsTheFocusAndGetsTheKeyboard()
    }

    @Test
    fun aFieldKeepsTheFocusWhenItsSheetOpens() {
        focus(FIELD)
        root.presentOrUpdateSheetDialog(layer)
        assertNotSame("in the sheet's window", decor, field.rootView)
        assertTheFieldKeepsTheFocusAndGetsTheKeyboard()
    }

    @Test
    fun aFieldKeepsTheFocusWhenItsOverlayOpensAboveThePage() {
        focus(FIELD)
        show(isModal = false)
        assertSame("above the page", root.modalState.inlineContainer, layer.parent)
        assertTheFieldKeepsTheFocusAndGetsTheKeyboard()
    }

    @Test
    fun onlyALayerThatMovesIsAskedForItsFocus() {
        focus(BUTTON)
        val slot = ResolvedOverlaySlot()
        slot.set(layer, 0f, 0f, 300f, 240f, isModal = true, explicitLayer = true, trapFocus = true)
        val open = arrayListOf(slot)
        assertSame("it opens", button, root.focusThatMoves(open, 1, firstInWindow = 0))
        show(isModal = true)
        assertNull("it stays", root.focusThatMoves(open, 1, firstInWindow = 0))
        assertSame("it goes to the card", button, root.focusThatMoves(open, 1, firstInWindow = 1))
    }

    private companion object {
        const val LAYER = 2L
        const val FIELD = 5L
        const val BUTTON = 6L
    }
}
