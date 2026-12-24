package com.bakenative

import android.os.Looper
import android.view.View
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.lifecycle.findViewTreeLifecycleOwner
import com.bakenative.batch.HostNodeKind
import java.lang.ref.WeakReference
import java.time.Duration
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

/** A modal and a sheet have the owners of the page's window. After they close, nothing keeps those alive. */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [34],
    qualifiers = "xhdpi",
    shadows = [ShadowRootWithFirstScreen::class],
    instrumentedPackages = ["com.bakenative"],
)
class DialogReleaseTest {
    private enum class Dialog { None, Modal, Sheet }

    @After
    fun reset() = ShadowRootWithModal.reset()

    private fun rest() = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(500))

    /** In a method of its own, so that no local of the test holds the activity. */
    private fun openAndClose(kind: Dialog, seen: MutableMap<String, WeakReference<out Any>>) {
        val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
        val activity = controller.get()
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        activity.setContentView(FrameLayout(activity).apply { addView(root, FrameLayout.LayoutParams(420, 260)) })
        val views = root.host.batchRegistry
        views.commit {
            views.createView(2L, HostNodeKind.View, 0)
            views.insertChild(1L, 2L, 0)
            views.setFrame(2L, 0f, 0f, 200f, 100f)
        }
        rest()
        val content: View = views.lookup(2L)!!
        when (kind) {
            Dialog.None -> Unit
            Dialog.Modal -> ShadowRootWithModal.show(root, content)
            Dialog.Sheet -> root.presentOrUpdateSheetDialog(content)
        }
        rest()
        if (kind != Dialog.None) {
            assertNotSame("$kind: a window of its own", activity.window.decorView, content.rootView)
            assertSame("$kind: the owner", activity, content.findViewTreeLifecycleOwner())
            seen["$kind: its window"] = WeakReference(content.rootView)
        }
        if (kind == Dialog.Modal) ShadowRootWithModal.show(root, null)
        if (kind == Dialog.Sheet) root.dismissSheetDialog(notifyJs = false)
        rest()
        assertSame("$kind: back in the page", activity.window.decorView, content.rootView)
        seen["$kind: the activity"] = WeakReference(activity)
        root.nativeHandle = 0L
        root.destroy()
        controller.pause().stop().destroy()
        rest()
    }

    /** `None` is the control: an activity without a dialog must be free here too. */
    private fun assertFreed(kind: Dialog) {
        val seen = mutableMapOf<String, WeakReference<out Any>>()
        openAndClose(kind, seen)
        ShadowDialog.reset()
        assertEquals("still held", emptyList<String>(), stillHeld(seen))
    }

    @Test
    fun anActivityWithoutADialogIsFreed() = assertFreed(Dialog.None)

    @Test
    fun aClosedModalFreesTheActivity() = assertFreed(Dialog.Modal)

    @Test
    fun aClosedSheetFreesTheActivity() = assertFreed(Dialog.Sheet)
}
