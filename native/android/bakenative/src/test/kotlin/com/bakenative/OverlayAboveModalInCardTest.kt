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
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowViewGroup

/** The open layers as the core tells them, from the lowest to the highest. */
@Implements(BakeNativeRootView::class, isInAndroidSdk = false)
class ShadowRootWithLayers : ShadowViewGroup() {
    class Layer(val view: View, val isModal: Boolean, val width: Float, val height: Float)

    @Implementation
    fun nativeHasModal(handle: Long): Boolean = layers.any { it.isModal }

    /** `top_modal_view` of the core: none while an overlay is on top. */
    @Implementation
    fun nativeTopModalView(handle: Long): View? = layers.lastOrNull()?.takeIf { it.isModal }?.view

    @Implementation
    fun nativeOverlayCount(handle: Long): Int = layers.size

    @Implementation
    fun nativeOverlayViewAt(handle: Long, index: Int, outMeta: FloatArray): View? {
        val layer = layers[index]
        val modal = if (layer.isModal) 1f else 0f
        // x, y, width, height (dp), modal, explicit layer, traps focus
        floatArrayOf(0f, 0f, layer.width, layer.height, modal, 1f, modal).copyInto(outMeta)
        return layer.view
    }

    companion object {
        var layers: List<Layer> = emptyList()
    }
}

/** A 300 x 240 card at (24, 100) in its window opens a `<Modal>` and an `<Overlay>`. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], shadows = [ShadowRootWithLayers::class], instrumentedPackages = ["com.bakenative"])
class OverlayAboveModalInCardTest {
    private val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
    private val decor = activity.window.decorView
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }
    private val modal: View
    private val overlay: View

    init {
        root.nativeHandle = 1L
        val page = FrameLayout(activity)
        page.addView(root, FrameLayout.LayoutParams(300, 240).apply { leftMargin = 24; topMargin = 100 })
        activity.setContentView(page)
        val views = root.host.batchRegistry
        views.commit {
            for (id in listOf(2L, 3L)) {
                views.createView(id, HostNodeKind.Modal, 0)
                views.insertChild(1L, id, (id - 2).toInt())
                views.setFrame(id, 0f, 0f, 300f, 240f)
            }
        }
        rest()
        modal = views.lookup(2L)!!
        overlay = views.lookup(3L)!!
    }

    @After
    fun reset() {
        show()
        root.nativeHandle = 0L
        root.destroy()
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
}
