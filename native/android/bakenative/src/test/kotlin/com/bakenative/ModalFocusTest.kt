package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.MotionEvent
import android.view.View
import android.view.ViewTreeObserver
import android.view.inputmethod.InputMethodManager
import android.widget.FrameLayout
import com.bakenative.batch.HostNodeKind
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowInputMethodManager
import org.robolectric.shadows.ShadowViewRootImpl
import org.robolectric.shadows.ShadowViewGroup

/** The part of the core these tests need: which modals are open, and which events reached the app. */
internal object ModalCore {
    val open = mutableListOf<View>()
    val events = mutableListOf<String>()
    var js: (() -> Unit)? = null

    fun reset() {
        open.clear()
        events.clear()
        js = null
    }
}

/** Stands in for the JNI library; every other external function returns 0, false or null. */
@Implements(BakeNativeRootView::class, isInAndroidSdk = false)
class ShadowModalRoot : ShadowViewGroup() {
    @Implementation
    fun nativeHasModal(handle: Long): Boolean = ModalCore.open.isNotEmpty()

    @Implementation
    fun nativeTopModalView(handle: Long): View? = ModalCore.open.lastOrNull()

    @Implementation
    fun nativeOverlayCount(handle: Long): Int = ModalCore.open.size

    @Implementation
    fun nativeOverlayViewAt(handle: Long, index: Int, outMeta: FloatArray): View? {
        // x, y, width, height (dp), modal, explicit layer, traps focus
        floatArrayOf(0f, 0f, 200f, 200f, 1f, 0f, 1f).copyInto(outMeta)
        return ModalCore.open.getOrNull(index)
    }

    @Implementation
    fun nativeDispatchEvent(handle: Long, nodePtr: Long, type: String, payload: Double, extra: Any?): Boolean {
        ModalCore.events.add("$type ${nodePtr / NODE}")
        return false
    }

    @Implementation
    fun nativeDispatchHostEvent(handle: Long, name: String, payload: Any?) {
        if (name == "test:js") ModalCore.js?.invoke()
    }
}

private const val NODE = 0x1000L
private const val PAGE = 1L
private const val OPENER = 2L
private const val PAGE_FIELD = 3L
private const val MODAL = 10L
private const val CONFIRM = 11L
private const val CANCEL = 12L
private const val FIELD = 13L
private const val SECOND_MODAL = 20L
private const val SECOND_CONFIRM = 21L

/**
 * The core owns the focus and says so in the commit that opens or closes a modal. The modal's view
 * then moves into its dialog's window, and a view that moves loses its Android focus.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "xhdpi",
    shadows = [ShadowModalRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
class ModalFocusTest {
    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    private val activity = controller.get()
    private lateinit var root: BakeNativeRootView
    private val batch get() = root.host.batchRegistry

    /** The root is offset and smaller than the window. The page holds a button and a text field. */
    @Before
    fun mount() {
        ModalCore.reset()
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        root.hermesStarted = true
        activity.setContentView(FrameLayout(activity).apply {
            addView(root, FrameLayout.LayoutParams(600, 900).apply { leftMargin = 40; topMargin = 160 })
        })
        idle()
        js {
            button(OPENER, PAGE, 0)
            field(PAGE_FIELD, PAGE, 1)
        }
        js { batch.setFocus(OPENER, true) }
        assertTrue(view(OPENER).isFocused)
        ModalCore.events.clear()
    }

    @After
    fun tearDown() {
        ModalCore.reset()
        root.nativeHandle = 0L
        root.destroy()
        controller.pause().stop().destroy()
    }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    private fun view(id: Long): View = batch.lookup(id)!!

    /** JS runs inside a JNI call and commits one batch, as React does on a tap. */
    private fun turn(commit: () -> Unit) {
        ModalCore.js = { batch.commit(commit) }
        root.host.onDispatchHostEvent("test:js", null)
    }

    private fun js(commit: () -> Unit) {
        turn(commit)
        idle()
    }

    private fun add(id: Long, kind: HostNodeKind, parent: Long, index: Int, mask: Int) {
        batch.createView(id, kind, 0)
        batch.setFrame(id, 0f, index * 50f, 100f, 40f)
        batch.setHandlers(id, id * NODE, mask)
        batch.insertChild(parent, id, index)
    }

    private fun button(id: Long, parent: Long, index: Int) =
        add(id, HostNodeKind.View, parent, index, HANDLER_PRESS)

    private fun field(id: Long, parent: Long, index: Int) =
        add(id, HostNodeKind.TextInput, parent, index, HANDLER_FOCUS or HANDLER_BLUR or HANDLER_CHANGE)

    /** What the core sends when a modal opens: the modal, then blur and focus, in one commit. */
    private fun openModal(modal: Long, from: Long, to: Long, content: () -> Unit) = turn {
        batch.createView(modal, HostNodeKind.Modal, 0)
        batch.setFrame(modal, 0f, 0f, 200f, 200f)
        batch.insertChild(PAGE, modal, 2)
        content()
        batch.setFocus(from, false)
        batch.setFocus(to, true)
        ModalCore.open.add(view(modal))
    }

    private fun openConfirm() = openModal(MODAL, OPENER, CONFIRM) {
        button(CONFIRM, MODAL, 0)
        button(CANCEL, MODAL, 1)
    }

    private fun closeTopModal(from: Long, to: Long) = turn {
        ModalCore.open.removeAt(ModalCore.open.size - 1)
        batch.setFocus(from, false)
        batch.setFocus(to, true)
    }

    private fun dialogDecor(): View = root.modalState.dialog!!.window!!.decorView

    private fun assertFocusedInDialog(id: Long) {
        assertSame("the modal is in its dialog", dialogDecor(), view(id).rootView)
        assertTrue("view $id has the input focus", view(id).isFocused)
        assertSame(view(id), dialogDecor().findFocus())
        // What TalkBack reads.
        val node = view(id).createAccessibilityNodeInfo()
        assertTrue(node.isFocused)
    }

    private fun tap(id: Long) {
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
            val event = MotionEvent.obtain(100, 110, action, 10f, 10f, 0)
            try { view(id).dispatchTouchEvent(event) } finally { event.recycle() }
        }
        idle()
    }

    /** Robolectric gives a dialog no window focus; the window manager does it a moment after show(). */
    private fun giveDialogWindowFocus() {
        val viewRoot = View::class.java.getMethod("getViewRootImpl").invoke(dialogDecor())
        Shadow.extract<ShadowViewRootImpl>(viewRoot).callWindowFocusChanged(true)
        idle()
    }

    @Test
    fun theButtonHasTheFocusInTheCommitThatOpensTheModal() {
        openConfirm()
        assertFocusedInDialog(CONFIRM)
        idle()
        giveDialogWindowFocus()
        assertFocusedInDialog(CONFIRM)
    }

    @Test
    fun openingAModalSendsTheAppNoFocusAndNoBlur() {
        openConfirm()
        idle()
        assertFalse("the page's field did not take the focus", view(PAGE_FIELD).isFocused)
        assertEquals(emptyList<String>(), ModalCore.events)
    }

    @Test
    fun closingTheModalGivesTheFocusBackToTheOpener() {
        openConfirm()
        idle()
        ModalCore.events.clear()
        closeTopModal(from = CONFIRM, to = OPENER)
        assertNull(root.modalState.dialog)
        assertTrue(view(OPENER).isFocused)
        assertSame(view(OPENER), activity.window.decorView.findFocus())
        idle()
        assertTrue(view(OPENER).isFocused)
        assertFalse(view(CONFIRM).isFocused)
        assertEquals(emptyList<String>(), ModalCore.events)
        tap(OPENER)
        assertEquals(listOf("press $OPENER"), ModalCore.events)
    }

    @Test
    fun aSecondModalTakesTheFocusAndGivesItBackToTheFirst() {
        openConfirm()
        idle()
        openModal(SECOND_MODAL, CONFIRM, SECOND_CONFIRM) { button(SECOND_CONFIRM, SECOND_MODAL, 0) }
        assertFocusedInDialog(SECOND_CONFIRM)
        idle()
        closeTopModal(from = SECOND_CONFIRM, to = CONFIRM)
        idle()
        assertFocusedInDialog(CONFIRM)
    }

    @Test
    fun theFirstTapOnAButtonOfTheModalClicks() {
        openConfirm()
        idle()
        ModalCore.events.clear()
        tap(CONFIRM)
        assertEquals("the focused button", listOf("press $CONFIRM"), ModalCore.events)
        ModalCore.events.clear()
        tap(CANCEL)
        assertEquals("a button without the focus", listOf("press $CANCEL"), ModalCore.events)

        // A button that had the focus and lost it: Android must not spend the tap on giving it back.
        js {
            batch.setFocus(CONFIRM, false)
            batch.setFocus(CANCEL, true)
        }
        assertFalse(view(CONFIRM).isFocusableInTouchMode)
        ModalCore.events.clear()
        tap(CONFIRM)
        assertEquals("a button that lost the focus", listOf("press $CONFIRM"), ModalCore.events)
    }

    @Test
    fun aTextFieldInAModalIsFocusedOnceAndOpensTheKeyboardOnce() {
        val imm = activity.getSystemService(InputMethodManager::class.java)
        val keyboard = mutableListOf<Boolean>()
        shadowOf(imm).setSoftInputVisibilityHandler(
            ShadowInputMethodManager.SoftInputVisibilityChangeHandler { visible -> keyboard.add(visible) },
        )
        openModal(MODAL, OPENER, FIELD) { field(FIELD, MODAL, 0) }
        assertFocusedInDialog(FIELD)
        idle()
        giveDialogWindowFocus()
        assertFocusedInDialog(FIELD)
        assertEquals("events of the app", listOf("focus $FIELD"), ModalCore.events)
        assertEquals("the keyboard opened and stayed", listOf(true), keyboard)

        // The user closes it. No request that is still waiting may open it again.
        imm.hideSoftInputFromWindow(view(FIELD).windowToken, 0)
        idle()
        giveDialogWindowFocus()
        js { batch.setFrame(FIELD, 0f, 10f, 100f, 40f) }
        assertEquals(listOf(true, false), keyboard)
    }

    @Test
    fun aCommitThatOpensNoModalMovesNoFocus() {
        openConfirm()
        idle()
        closeTopModal(from = CONFIRM, to = OPENER)
        idle()
        assertNotNull(view(OPENER).parent)
        var changes = 0
        val count = ViewTreeObserver.OnGlobalFocusChangeListener { _, _ -> changes++ }
        activity.window.decorView.viewTreeObserver.addOnGlobalFocusChangeListener(count)
        repeat(3) { step -> js { batch.setFrame(OPENER, 0f, step + 1f, 100f, 40f) } }
        assertTrue(view(OPENER).isFocused)
        assertEquals(0, changes)
    }
}
