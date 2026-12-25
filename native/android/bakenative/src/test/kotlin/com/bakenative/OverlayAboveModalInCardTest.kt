package com.bakenative

import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import com.bakenative.batch.HostNodeKind
import java.time.Duration
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ErrorCollector
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowDialog
import org.robolectric.shadows.ShadowViewGroup

/** The open layers as the core tells them, from the lowest to the highest. */
@Implements(BakeNativeRootView::class, isInAndroidSdk = false)
class ShadowRootWithLayers : ShadowViewGroup() {
    class Layer(val view: View, val isModal: Boolean, var width: Float, var height: Float)

    @Implementation
    fun nativeOverlayCount(handle: Long): Int = layers.size

    @Implementation
    fun nativeOverlayViewAt(handle: Long, index: Int, outMeta: FloatArray): View? {
        val layer = layers[index]
        val modal = if (layer.isModal) 1f else 0f
        val inWindow = if (layers.take(index + 1).any { it.isModal }) 1f else 0f
        // x, y, width, height (dp), modal, explicit layer, traps focus, in the modal's window
        floatArrayOf(0f, 0f, layer.width, layer.height, modal, 1f, modal, inWindow).copyInto(outMeta)
        return layer.view
    }

    /** From now on the core gives the window's size to a modal and to each layer above it. */
    @Implementation
    fun nativeSetModalViewport(
        handle: Long, w: Float, h: Float, top: Float, right: Float, bottom: Float, left: Float,
    ) = layers.dropWhile { !it.isModal }.forEach {
        it.width = w
        it.height = h
    }

    @Implementation
    fun nativeCommit(handle: Long, wDp: Float, hDp: Float, dpr: Float): LongArray? {
        inNextCommit.also { inNextCommit = null }?.invoke()
        return null
    }

    companion object {
        /** What the app does while the next commit runs. */
        var inNextCommit: (() -> Unit)? = null
        var layers: List<Layer> = emptyList()
    }
}

/** A 300 x 240 card at (24, 100) in its window opens a `<Modal>` and an `<Overlay>`. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], shadows = [ShadowRootWithLayers::class], instrumentedPackages = ["com.bakenative"])
class OverlayAboveModalInCardTest {
    /** Tells every wrong result of a test, not only the first one. */
    @get:Rule
    val results = ErrorCollector()

    private val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
    private val decor = activity.window.decorView
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }
    private val modal: View
    private val overlay: View
    private val lower: View
    private val field: BakeTextInput
    private val focusEvents = ArrayList<String>()

    init {
        root.nativeHandle = 1L
        val page = FrameLayout(activity)
        page.addView(root, FrameLayout.LayoutParams(300, 240).apply { leftMargin = 24; topMargin = 100 })
        activity.setContentView(page)
        val views = root.host.batchRegistry
        views.commit {
            for (id in listOf(2L, 3L, 4L)) {
                views.createView(id, HostNodeKind.Modal, 0)
                views.insertChild(1L, id, (id - 2).toInt())
                views.setFrame(id, 0f, 0f, 300f, 240f)
            }
            views.createView(5L, HostNodeKind.TextInput, 0)
            views.insertChild(3L, 5L, 0)
            views.setFrame(5L, 20f, 20f, 200f, 40f)
        }
        rest()
        modal = views.lookup(2L)!!
        overlay = views.lookup(3L)!!
        lower = views.lookup(4L)!!
        field = views.lookup(5L) as BakeTextInput
        field.setFocusHandlers({ focusEvents.add("focus") }, { focusEvents.add("blur") })
    }

    @After
    fun reset() {
        ShadowRootWithLayers.inNextCommit = null
        show()
        root.nativeHandle = 0L
        root.destroy()
    }

    private fun check(result: () -> Unit) {
        results.checkSucceeds { result() }
    }

    private fun rest() = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(500))

    private fun show(vararg layers: ShadowRootWithLayers.Layer) {
        ShadowRootWithLayers.layers = layers.toList()
        root.syncOverlayAndScrollLock()
        rest()
    }

    private fun window(view: View, isModal: Boolean) =
        ShadowRootWithLayers.Layer(view, isModal, decor.width.toFloat(), decor.height.toFloat())

    private fun card(view: View) = ShadowRootWithLayers.Layer(view, false, 300f, 240f)

    private fun placeOf(view: View) = when {
        view.rootView !== decor -> "the modal's window"
        generateSequence(view.parent) { it.parent }.any { it === root } -> "the card"
        else -> "elsewhere"
    }

    @Test
    fun aModalKeepsItsWindowWhenAnOverlayOpensAboveIt() {
        show(window(modal, isModal = true))
        assertEquals("the modal alone", "the modal's window", placeOf(modal))
        val dialog = root.modalState.dialog
        assertNotNull(dialog)
        show(window(modal, isModal = true), window(overlay, isModal = false))
        assertEquals(
            listOf("the modal's window", "the modal's window"),
            listOf(placeOf(modal), placeOf(overlay)),
        )
        assertSame("the same dialog", dialog, root.modalState.dialog)
        val container = modal.parent as ViewGroup
        assertSame(container, overlay.parent)
        assertEquals("the overlay is on top", container.indexOfChild(modal) + 1, container.indexOfChild(overlay))
        assertEquals(
            "the overlay has the window's size",
            listOf(0, 0, decor.width, decor.height),
            listOf(overlay.left, overlay.top, overlay.right, overlay.bottom),
        )
    }

    @Test
    fun aModalKeepsItsWindowWhenTheOverlayAboveItCloses() {
        show(window(modal, isModal = true))
        val dialog = root.modalState.dialog
        show(window(modal, isModal = true), window(overlay, isModal = false))
        show(window(modal, isModal = true))
        assertEquals("the modal's window", placeOf(modal))
        assertEquals("the card", placeOf(overlay))
        assertSame("the same dialog", dialog, root.modalState.dialog)
    }

    @Test
    fun anOverlayBelowAModalStaysInTheCard() {
        show(card(overlay), window(modal, isModal = true))
        assertEquals("the card", placeOf(overlay))
        assertEquals("the modal's window", placeOf(modal))
    }

    @Test
    fun anOverlayWithoutAModalStaysInTheCard() {
        show(card(overlay))
        assertEquals("the card", placeOf(overlay))
        assertEquals(300 to 240, overlay.width to overlay.height)
    }

    @Test
    fun onlyTheOverlayAboveTheModalGoesToItsWindow() {
        show(card(lower), window(modal, isModal = true), window(overlay, isModal = false))
        assertEquals(
            listOf("the card", "the modal's window", "the modal's window"),
            listOf(placeOf(lower), placeOf(modal), placeOf(overlay)),
        )
        assertEquals(300 to 240, lower.width to lower.height)
    }

    @Test
    fun anOverlayThatOpensTogetherWithTheModalHasTheWindowsSizeAtOnce() {
        ShadowRootWithLayers.layers = listOf(ShadowRootWithLayers.Layer(modal, true, 300f, 240f), card(overlay))
        root.syncOverlayAndScrollLock()
        check { assertEquals("the modal's window", placeOf(overlay)) }
        check { assertEquals(decor.width to decor.height, overlay.width to overlay.height) }
    }

    /** Above the page and not in its own parent, which can clip it. */
    @Test
    fun anOverlayIsAboveTheCardsPageAsSoonAsTheModalBelowItCloses() {
        show(window(modal, isModal = true), window(overlay, isModal = false))
        ShadowRootWithLayers.layers = listOf(card(overlay))
        root.syncOverlayAndScrollLock()
        val layers = root.modalState.inlineContainer
        assertNotNull(layers)
        check { assertSame(root, layers?.parent) }
        check { assertSame(layers, overlay.parent) }
        check { assertEquals(300 to 240, overlay.width to overlay.height) }
    }

    @Test
    fun aFieldKeepsItsFocusAndTextWhenTheModalBelowItsOverlayCloses() {
        show(window(modal, isModal = true), window(overlay, isModal = false))
        check { assertEquals("the modal's window", placeOf(field)) }
        assertTrue(field.requestFocus())
        field.setText("half a wo")
        field.setSelection(4)
        focusEvents.clear()
        show(card(overlay))
        check { assertEquals("the card", placeOf(field)) }
        check { assertTrue("the field has the focus", field.isFocused) }
        check { assertEquals("half a wo" to 4, field.text.toString() to field.selectionStart) }
        check { assertEquals("no focus event", emptyList<String>(), focusEvents) }
        field.clearFocus()
        check { assertEquals("a later blur is told", listOf("blur"), focusEvents) }
    }

    @Test
    fun aFieldKeepsItsFocusAndTextWhenAModalOpensBelowItsOverlay() {
        show(card(overlay))
        assertTrue(field.requestFocus())
        field.setText("half a wo")
        focusEvents.clear()
        show(window(modal, isModal = true), window(overlay, isModal = false))
        check { assertEquals("the modal's window", placeOf(field)) }
        check { assertTrue("the field has the focus", field.isFocused) }
        check { assertEquals("half a wo", field.text.toString()) }
        check { assertEquals("no focus event", emptyList<String>(), focusEvents) }
    }

    @Test
    fun anOverlayThatWasInTheModalsWindowGoesBackToItsParentWhenItCloses() {
        val parent = overlay.parent
        show(window(modal, isModal = true), window(overlay, isModal = false))
        show(card(overlay), window(modal, isModal = true))
        check { assertEquals("lowered below the modal", "the card", placeOf(overlay)) }
        check { assertTrue("hoisted while it is lowered", BakeHoistedOverlays.isHoisted(overlay)) }
        show(window(modal, isModal = true))
        check { assertSame("closed", parent, overlay.parent) }
    }

    /** The first commit in the modal's window can run code of the app that closes the screen. */
    @Test
    fun noDialogIsShownWhenTheModalsFirstCommitClosesTheRoot() {
        val parent = modal.parent
        ShadowDialog.reset()
        var handleInCommit = 0L
        ShadowRootWithLayers.inNextCommit = {
            handleInCommit = root.nativeHandle
            root.destroy()
        }
        show(window(modal, isModal = true))
        assertEquals("the commit ran and closed the root", 1L to 0L, handleInCommit to root.nativeHandle)
        check { assertEquals("dialogs shown", 0, ShadowDialog.getShownDialogs().size) }
        check { assertNull("the dialog in the state", root.modalState.dialog) }
        check { assertNull("its container in the state", root.modalState.container) }
        check { assertSame("the modal's parent", parent, modal.parent) }
    }
}
