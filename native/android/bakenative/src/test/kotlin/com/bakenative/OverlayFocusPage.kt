package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.MotionEvent
import android.view.View
import android.view.inputmethod.InputMethodManager
import android.widget.FrameLayout
import com.bakenative.batch.HostNodeKind
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowInputMethodManager
import org.robolectric.shadows.ShadowViewGroup
import org.robolectric.shadows.ShadowViewRootImpl
import org.robolectric.shadows.ShadowWindowManagerGlobal
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter

/** The part of the core these tests need: which modals are open, and which events reached the app. */
internal object ModalCore {
    val open = mutableListOf<View>()
    val events = mutableListOf<String>()
    /** The open bottom sheet, which is not in the overlay stack. */
    var sheet: View? = null
    /** Draws the open modals in the page's window, as under a floating layer. */
    var inPage = false
    /** What the app does when an event reaches it. */
    var onEvent: ((String) -> Unit)? = null
    var js: (() -> Unit)? = null

    fun reset() {
        open.clear()
        events.clear()
        sheet = null
        inPage = false
        onEvent = null
        js = null
    }

    fun receive(event: String) {
        events.add(event)
        onEvent?.invoke(event)
    }
}

/** Stands in for the JNI library; every other external function returns 0, false or null. */
@Implements(BakeNativeRootView::class, isInAndroidSdk = false)
class ShadowModalRoot : ShadowViewGroup() {
    @Implementation
    fun nativeHasModal(handle: Long): Boolean = ModalCore.open.isNotEmpty() && !ModalCore.inPage

    @Implementation
    fun nativeTopModalView(handle: Long): View? = ModalCore.open.lastOrNull()

    @Implementation
    fun nativeOpenSheetView(handle: Long): View? = ModalCore.sheet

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
        ModalCore.receive("$type ${nodePtr / ID_NODE}")
        return false
    }

    @Implementation
    fun nativeDispatchEventFlags(handle: Long, nodePtr: Long, type: String, payload: Double, extra: Any?): Int {
        if (type == "compositionend") ModalCore.receive("$type ${nodePtr / ID_NODE}")
        return 0
    }

    @Implementation
    fun nativeDispatchHostEvent(handle: Long, name: String, payload: Any?) {
        if (name == "test:js") ModalCore.js?.invoke()
    }
}

internal const val ID_NODE = 0x1000L
internal const val ID_PAGE = 1L
internal const val ID_OPENER = 2L
internal const val ID_PAGE_FIELD = 3L
internal const val ID_NEW_BUTTON = 4L
internal const val ID_MODAL = 10L
internal const val ID_CONFIRM = 11L
internal const val ID_CANCEL = 12L
internal const val ID_FIELD = 13L
internal const val ID_SECOND_MODAL = 20L
internal const val ID_SECOND_CONFIRM = 21L

/** A page with a button and a text field, and the commits the core sends when overlays open and close. */
internal abstract class OverlayFocusPage {
    /** False: a hardware key was used last. Robolectric's own default depends on the graphics mode. */
    protected var touchMode = true
        set(value) {
            field = value
            applyTouchMode()
        }

    protected val controller = Robolectric.buildActivity(Activity::class.java).setup()
    protected val activity = controller.get()
    protected lateinit var root: BakeNativeRootView
    protected val batch get() = root.host.batchRegistry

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
        assertEquals(touchMode, root.isInTouchMode)
        js {
            button(ID_OPENER, ID_PAGE, 0)
            field(ID_PAGE_FIELD, ID_PAGE, 1)
        }
        js { batch.setFocus(ID_OPENER, true) }
        assertTrue(view(ID_OPENER).isFocused)
        ModalCore.events.clear()
    }

    @After
    fun tearDown() {
        ModalCore.reset()
        root.nativeHandle = 0L
        root.destroy()
        controller.pause().stop().destroy()
    }

    protected fun idle() {
        shadowOf(Looper.getMainLooper()).idle()
        applyTouchMode()
    }

    /** For the windows that are open, and for what Android asks Robolectric's window manager later. */
    private fun applyTouchMode() {
        val on = ClassParameter.from(Boolean::class.javaPrimitiveType, touchMode)
        ReflectionHelpers.callStaticMethod<Any?>(ShadowWindowManagerGlobal::class.java, "setInTouchMode", on)
        for (window in listOfNotNull(activity.window, root.modalState.dialog?.window, root.sheetState.dialog?.window)) {
            val info = ReflectionHelpers.getField<Any?>(window.decorView, "mAttachInfo") ?: continue
            ReflectionHelpers.setField(info, "mInTouchMode", touchMode)
        }
    }

    protected fun view(id: Long): View = batch.lookup(id)!!

    /** JS runs inside a JNI call and commits one batch, as React does on a tap. */
    protected fun turn(commit: () -> Unit) {
        ModalCore.js = { batch.commit(commit) }
        root.host.onDispatchHostEvent("test:js", null)
    }

    protected fun js(commit: () -> Unit) {
        turn(commit)
        idle()
    }

    protected fun add(id: Long, kind: HostNodeKind, parent: Long, index: Int, mask: Int) {
        batch.createView(id, kind, 0)
        batch.setFrame(id, 0f, index * 50f, 100f, 40f)
        batch.setHandlers(id, id * ID_NODE, mask)
        batch.insertChild(parent, id, index)
    }

    protected fun button(id: Long, parent: Long, index: Int) =
        add(id, HostNodeKind.View, parent, index, HANDLER_PRESS)

    protected fun field(id: Long, parent: Long, index: Int) =
        add(id, HostNodeKind.TextInput, parent, index, HANDLER_FOCUS or HANDLER_BLUR or HANDLER_CHANGE)

    /** What the core sends when a modal opens: the modal, then blur and focus, in one commit. */
    protected fun openModal(modal: Long, from: Long, to: Long, content: () -> Unit) = turn {
        batch.createView(modal, HostNodeKind.Modal, 0)
        batch.setFrame(modal, 0f, 0f, 200f, 200f)
        batch.insertChild(ID_PAGE, modal, 2)
        content()
        batch.setFocus(from, false)
        batch.setFocus(to, true)
        ModalCore.open.add(view(modal))
    }

    protected fun openConfirm() = openModal(ID_MODAL, ID_OPENER, ID_CONFIRM) {
        button(ID_CONFIRM, ID_MODAL, 0)
        button(ID_CANCEL, ID_MODAL, 1)
    }

    /** What the core sends when the app unmounts the top modal: no blur, its views are gone. */
    protected fun unmountTopModal(modal: Long, content: List<Long>, to: Long) = turn {
        ModalCore.open.removeAt(ModalCore.open.size - 1)
        for (id in content) {
            batch.removeChild(modal, id)
            batch.releaseView(id)
        }
        batch.removeChild(ID_PAGE, modal)
        batch.releaseView(modal)
        batch.setFocus(to, true)
    }

    protected fun closeTopModal(from: Long, to: Long) = turn {
        ModalCore.open.removeAt(ModalCore.open.size - 1)
        batch.setFocus(from, false)
        batch.setFocus(to, true)
    }

    protected open fun dialogDecor(): View = root.modalState.dialog!!.window!!.decorView

    protected fun assertFocusedInDialog(id: Long) {
        assertSame("the overlay is in its dialog", dialogDecor(), view(id).rootView)
        assertTrue("view $id has the input focus", view(id).isFocused)
        assertSame(view(id), dialogDecor().findFocus())
        // What TalkBack reads. A node is empty until the first frame attaches the dialog's views.
        if (view(id).isAttachedToWindow) {
            assertTrue("the node of view $id says so", view(id).createAccessibilityNodeInfo().isFocused)
        }
    }

    protected fun tap(id: Long) {
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
            val event = MotionEvent.obtain(100, 110, action, 10f, 10f, 0)
            try { view(id).dispatchTouchEvent(event) } finally { event.recycle() }
        }
        idle()
    }

    /** Robolectric gives a dialog no window focus; the window manager does it a moment after show(). */
    protected fun giveDialogWindowFocus() {
        val viewRoot = View::class.java.getMethod("getViewRootImpl").invoke(dialogDecor())
        Shadow.extract<ShadowViewRootImpl>(viewRoot).callWindowFocusChanged(true)
        idle()
    }

    protected fun recordKeyboard(): List<Boolean> {
        val keyboard = mutableListOf<Boolean>()
        shadowOf(activity.getSystemService(InputMethodManager::class.java)).setSoftInputVisibilityHandler(
            ShadowInputMethodManager.SoftInputVisibilityChangeHandler { visible -> keyboard.add(visible) },
        )
        return keyboard
    }
}
