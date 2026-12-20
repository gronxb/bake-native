package com.bakenative

import android.app.Activity
import android.app.Dialog
import android.content.Context
import android.graphics.Insets
import android.os.IBinder
import android.os.Looper
import android.view.KeyEvent
import android.view.View
import android.view.WindowInsets
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import androidx.fragment.app.FragmentActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeBackImeTest {
    private fun newTestRoot(activity: Activity): BakeNativeRootView {
        BakeNativeRootView.skipNativeInitForTest = true
        return try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
    }

    private fun imeInsets(bottomPx: Int, visible: Boolean = bottomPx > 0): WindowInsets =
        WindowInsets.Builder()
            .setInsets(WindowInsets.Type.ime(), Insets.of(0, 0, 0, bottomPx))
            .setVisible(WindowInsets.Type.ime(), visible)
            .build()

    private fun setViewRootWindowInsets(view: View, insets: WindowInsets) {
        val attachInfo = View::class.java.getDeclaredField("mAttachInfo").apply { isAccessible = true }.get(view)
        val viewRootImpl = attachInfo.javaClass.getDeclaredField("mViewRootImpl").apply { isAccessible = true }.get(attachInfo)
        val field = viewRootImpl.javaClass.declaredFields.first { it.name == "mLastWindowInsets" || it.name == "mWindowInsets" }
        field.isAccessible = true
        field.set(viewRootImpl, insets)
        assertEquals(insets, view.rootWindowInsets)
    }

    @Test
    fun backPressWithOpenImeDismissesKeyboardBeforeCloseWatcher() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible().get()
        val root = newTestRoot(activity)
        activity.setContentView(root)
        val field = EditText(activity)
        root.pageScrollView.addView(field)
        root.layout(0, 0, 400, 800)
        field.layout(0, 720, 400, 800)
        assertTrue(field.requestFocus())

        val imm = activity.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
        imm.showSoftInput(field, 0)
        assertTrue(shadowOf(imm).isSoftInputVisible)

        var closeRequests = 0
        root.closeRequestDispatcherForTest = {
            closeRequests++
            1
        }
        setViewRootWindowInsets(root, imeInsets(700))
        root.applyImeWindowInsets(imeInsets(700))
        root.viewTreeObserver.dispatchOnPreDraw()
        assertEquals(0, root.pageScrollView.scrollY)
        assertEquals(0f, root.pageScrollView.translationY, 0f)

        // First Back press dismisses the open soft keyboard without closing the CloseWatcher.
        assertTrue(root.handleBackPress())
        assertFalse(shadowOf(imm).isSoftInputVisible)
        assertEquals(0, closeRequests)

        // Once the keyboard has dismissed, a second Back press dispatches closerequest.
        root.imeBottomInsetPx = 0
        setViewRootWindowInsets(root, imeInsets(0, visible = false))
        assertTrue(root.handleBackPress())
        assertEquals(1, closeRequests)
    }

    @Test
    fun backPressWithOpenWindowImeInsetsDismissesKeyboardBeforeCloseWatcher() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible().get()
        val root = newTestRoot(activity)
        activity.setContentView(root)
        val field = EditText(activity)
        root.pageScrollView.addView(field)
        root.layout(0, 0, 400, 800)
        field.layout(0, 0, 400, 80)
        assertTrue(field.requestFocus())

        val imm = activity.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
        imm.showSoftInput(field, 0)
        assertTrue(shadowOf(imm).isSoftInputVisible)

        // Simulate window IME insets reported on rootView even if imeBottomInsetPx is still 0.
        root.imeBottomInsetPx = 0
        setViewRootWindowInsets(root, imeInsets(640))

        var closeRequests = 0
        root.closeRequestDispatcherForTest = {
            closeRequests++
            1
        }

        assertTrue(root.handleBackPress())
        assertFalse(shadowOf(imm).isSoftInputVisible)
        assertEquals(0, closeRequests)

        setViewRootWindowInsets(root, imeInsets(0, visible = false))
        assertTrue(root.handleBackPress())
        assertEquals(1, closeRequests)
    }

    @Test
    fun backPressWithClosedImeDispatchesCloseRequestImmediately() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible().get()
        val root = newTestRoot(activity)
        activity.setContentView(root)
        root.layout(0, 0, 400, 800)
        root.imeBottomInsetPx = 0
        setViewRootWindowInsets(root, imeInsets(0, visible = false))

        var closeRequests = 0
        root.closeRequestDispatcherForTest = {
            closeRequests++
            1
        }

        assertTrue(root.handleBackPress())
        assertEquals(1, closeRequests)
    }

    @Test
    fun staleImeBottomInsetDoesNotDeadlockBackWhenLiveWindowInsetsReportClosed() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible().get()
        val root = newTestRoot(activity)
        activity.setContentView(root)
        root.layout(0, 0, 400, 800)

        // Cached imeBottomInsetPx is stale (> 0), while live WindowInsets report IME closed and
        // InputMethodManager has no open soft keyboard.
        root.imeBottomInsetPx = 700
        setViewRootWindowInsets(root, imeInsets(0, visible = false))
        val imm = activity.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
        assertFalse(shadowOf(imm).isSoftInputVisible)

        var closeRequests = 0
        root.closeRequestDispatcherForTest = {
            closeRequests++
            1
        }

        assertTrue(root.handleBackPress())
        assertEquals(1, closeRequests)
        assertEquals(0, root.imeBottomInsetPx)
    }

    @Test
    fun staleImeBottomInsetDuringAnimationFallsThroughWhenImmReturnsFalse() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible().get()
        val root = newTestRoot(activity)
        activity.setContentView(root)
        root.layout(0, 0, 400, 800)

        // Even if an IME animation flag was left active alongside a stale cached inset, when
        // hideSoftInputFromWindow returns false and live insets report closed, dismissVisibleImeOnBack
        // must clear the stale inset and return false so Back falls through to CloseWatcher.
        root.imeState.imeInsetsGate.prepare()
        root.imeBottomInsetPx = 700
        setViewRootWindowInsets(root, imeInsets(0, visible = false))

        var attempts = 0
        assertFalse(
            root.dismissVisibleImeOnBack(
                hideSoftInput = {
                    attempts++
                    false
                },
            ),
        )
        assertEquals(1, attempts)
        assertEquals(0, root.imeBottomInsetPx)

        // Subsequent handleBackPress dispatches closerequest immediately.
        var closeRequests = 0
        root.closeRequestDispatcherForTest = {
            closeRequests++
            1
        }
        assertTrue(root.handleBackPress())
        assertEquals(1, closeRequests)
    }

    @Test
    fun dismissVisibleImeOnBackTriesPrimaryImeWindowTokenThenFallbackWindowToken() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible().get()
        val root = newTestRoot(activity)
        activity.setContentView(root)
        root.layout(0, 0, 400, 800)

        val modalContainer = FrameLayout(activity)
        val modalButton = View(activity).apply { isFocusable = true; isFocusableInTouchMode = true }
        modalContainer.addView(modalButton, FrameLayout.LayoutParams(200, 60))
        val modalDialog = Dialog(activity).apply {
            setContentView(modalContainer)
            show()
        }
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(modalButton.requestFocus())
        root.modalState.dialog = modalDialog
        root.modalState.container = modalContainer

        val rootToken = root.windowToken
        val modalDecor = modalDialog.window!!.decorView
        val modalToken = modalDecor.windowToken

        // Case 1: Root window owns live IME while modal has a focused non-input view -> root token first.
        setViewRootWindowInsets(root, imeInsets(680))
        setViewRootWindowInsets(modalDecor, imeInsets(0, visible = false))
        val triedRootFirst = mutableListOf<IBinder>()
        assertTrue(
            root.dismissVisibleImeOnBack(
                hideSoftInput = { token ->
                    triedRootFirst.add(token)
                    triedRootFirst.size == 2 // force fallback to secondary token if distinct
                },
            ),
        )
        assertEquals(rootToken, triedRootFirst.first())
        if (rootToken != modalToken) {
            assertEquals(listOf(rootToken, modalToken), triedRootFirst)
        }

        // Case 2: Modal window owns live IME -> modal token first.
        setViewRootWindowInsets(root, imeInsets(0, visible = false))
        setViewRootWindowInsets(modalDecor, imeInsets(720))
        val triedModalFirst = mutableListOf<IBinder>()
        assertTrue(
            root.dismissVisibleImeOnBack(
                hideSoftInput = { token ->
                    triedModalFirst.add(token)
                    true
                },
            ),
        )
        assertEquals(modalToken, triedModalFirst.first())

        root.dismissModalDialog(clearNativeViewport = false)
    }

    @Test
    fun modalDialogDismissReconcilesStaleImeInsetSoSubsequentBackDispatchesCloseRequest() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible().get()
        val root = newTestRoot(activity)
        activity.setContentView(root)
        root.layout(0, 0, 400, 800)

        val modalContainer = FrameLayout(activity)
        val modalDialog = Dialog(activity).apply {
            setContentView(modalContainer)
            show()
        }
        shadowOf(Looper.getMainLooper()).idle()
        root.modalState.dialog = modalDialog
        root.modalState.container = modalContainer

        // Simulate IME open inside modal while main window reports IME closed.
        root.imeBottomInsetPx = 720
        root.imeState.imeInsetsGate.prepare()
        setViewRootWindowInsets(root, imeInsets(0, visible = false))

        root.dismissModalDialog(clearNativeViewport = false)
        assertEquals(0, root.imeBottomInsetPx)
        assertFalse(root.imeState.imeInsetsGate.isAnimating)

        var closeRequests = 0
        root.closeRequestDispatcherForTest = {
            closeRequests++
            1
        }

        assertTrue(root.handleBackPress())
        assertEquals(1, closeRequests)
    }

    @Test
    fun backDispatcherDismissesImeFirstAndKeepsCloseWatcherRegisteredUntilSecondBack() {
        val activity = Robolectric.buildActivity(FragmentActivity::class.java).setup().get()
        val root = newTestRoot(activity)
        activity.setContentView(root)
        val field = EditText(activity)
        root.pageScrollView.addView(field)
        root.layout(0, 0, 400, 800)
        field.layout(0, 0, 400, 80)
        assertTrue(field.requestFocus())

        val imm = activity.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
        imm.showSoftInput(field, 0)
        assertTrue(shadowOf(imm).isSoftInputVisible)

        var closeRequests = 0
        root.closeRequestDispatcherForTest = {
            closeRequests++
            root.host.invokeModule("BakeCloseRequest", "setHasTargets", listOf(false))
            1
        }
        root.host.invokeModule("BakeCloseRequest", "setHasTargets", listOf(true))
        assertTrue(root.backDispatcher.isInvokedRegistered)
        assertTrue(root.backDispatcher.isPressedRegistered)

        root.imeBottomInsetPx = 680
        setViewRootWindowInsets(root, imeInsets(680))

        // First system Back dismisses IME and leaves the CloseWatcher & back dispatcher active.
        activity.onBackPressedDispatcher.onBackPressed()
        shadowOf(Looper.getMainLooper()).idle()
        assertFalse(shadowOf(imm).isSoftInputVisible)
        assertEquals(0, closeRequests)
        assertTrue(root.backDispatcher.isInvokedRegistered)
        assertTrue(root.backDispatcher.isPressedRegistered)

        // Second system Back (with IME dismissed) closes the CloseWatcher and unregisters.
        root.imeBottomInsetPx = 0
        setViewRootWindowInsets(root, imeInsets(0, visible = false))
        activity.onBackPressedDispatcher.onBackPressed()
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(1, closeRequests)
        assertFalse(root.backDispatcher.isInvokedRegistered)
        assertFalse(root.backDispatcher.isPressedRegistered)
    }

    @Test
    fun modalDialogBackPressDismissesModalImeBeforeClosingModal() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible().get()
        val root = newTestRoot(activity)
        activity.setContentView(root)
        root.layout(0, 0, 400, 800)

        val modalContainer = FrameLayout(activity)
        val modalInput = EditText(activity)
        modalContainer.addView(modalInput, FrameLayout.LayoutParams(360, 80))
        val modalDialog = object : Dialog(activity) {
            @Suppress("DEPRECATION")
            override fun onBackPressed() {
                root.handleBackPress()
            }
        }.apply {
            setContentView(modalContainer)
            setCancelable(false)
            show()
        }
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(modalDialog.isShowing)
        assertTrue(modalInput.requestFocus())

        root.modalState.dialog = modalDialog
        root.modalState.container = modalContainer

        val imm = activity.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
        imm.showSoftInput(modalInput, 0)
        assertTrue(shadowOf(imm).isSoftInputVisible)

        // Report IME open on the modal dialog window's decorView (main window inset stays 0).
        root.imeBottomInsetPx = 0
        setViewRootWindowInsets(root, imeInsets(0, visible = false))
        val modalDecor = modalDialog.window!!.decorView
        setViewRootWindowInsets(modalDecor, imeInsets(720))

        var closeRequests = 0
        root.closeRequestDispatcherForTest = {
            closeRequests++
            1
        }

        // First Back press inside modal dismisses the soft keyboard, not the modal CloseWatcher.
        @Suppress("DEPRECATION")
        modalDialog.onBackPressed()
        assertFalse(shadowOf(imm).isSoftInputVisible)
        assertEquals(0, closeRequests)
        assertTrue(modalDialog.isShowing)

        // Second Back press once IME is gone dispatches closerequest to close the modal.
        setViewRootWindowInsets(modalDecor, imeInsets(0, visible = false))
        @Suppress("DEPRECATION")
        modalDialog.onBackPressed()
        assertEquals(1, closeRequests)

        root.dismissModalDialog(clearNativeViewport = false)
    }

    @Test
    fun dispatchKeyEventBackDismissesOpenImeBeforeCloseWatcher() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible().get()
        val root = newTestRoot(activity)
        activity.setContentView(root)
        val field = EditText(activity)
        root.pageScrollView.addView(field)
        root.layout(0, 0, 400, 800)
        field.layout(0, 0, 400, 80)
        assertTrue(field.requestFocus())

        val imm = activity.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
        imm.showSoftInput(field, 0)
        assertTrue(shadowOf(imm).isSoftInputVisible)

        var closeRequests = 0
        root.closeRequestDispatcherForTest = {
            closeRequests++
            1
        }
        root.imeBottomInsetPx = 700
        setViewRootWindowInsets(root, imeInsets(700))

        assertTrue(root.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_BACK)))
        assertFalse(shadowOf(imm).isSoftInputVisible)
        assertEquals(0, closeRequests)

        root.imeBottomInsetPx = 0
        setViewRootWindowInsets(root, imeInsets(0, visible = false))
        assertTrue(root.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_BACK)))
        assertEquals(1, closeRequests)
    }

    @Test
    fun floatingImeVisibleWithZeroBottomInsetStillDismissesBeforeCloseWatcher() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible().get()
        val root = newTestRoot(activity)
        activity.setContentView(root)
        val field = EditText(activity)
        root.pageScrollView.addView(field)
        root.layout(0, 0, 400, 800)
        field.layout(0, 0, 400, 80)
        assertTrue(field.requestFocus())

        val imm = activity.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
        imm.showSoftInput(field, 0)
        assertTrue(shadowOf(imm).isSoftInputVisible)

        // Floating/undocked IME can report 0 bottom inset while WindowInsets.isVisible(IME) is true.
        root.imeBottomInsetPx = 0
        setViewRootWindowInsets(root, imeInsets(bottomPx = 0, visible = true))

        var closeRequests = 0
        root.closeRequestDispatcherForTest = {
            closeRequests++
            1
        }

        assertTrue(root.handleBackPress())
        assertFalse(shadowOf(imm).isSoftInputVisible)
        assertEquals(0, closeRequests)

        setViewRootWindowInsets(root, imeInsets(bottomPx = 0, visible = false))
        assertTrue(root.handleBackPress())
        assertEquals(1, closeRequests)
    }

    @Test
    fun handleBackPressWithNoCloseTargetsReturnsFalseWhenImeClosedAndDismissesWhenImeOpen() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible().get()
        val root = newTestRoot(activity)
        activity.setContentView(root)
        val field = EditText(activity)
        root.pageScrollView.addView(field)
        root.layout(0, 0, 400, 800)
        field.layout(0, 0, 400, 80)
        assertTrue(field.requestFocus())

        // No CloseWatcher / close targets registered.
        root.host.invokeModule("BakeCloseRequest", "setHasTargets", listOf(false))
        assertFalse(root.backDispatcher.isInvokedRegistered)
        assertFalse(root.backDispatcher.isPressedRegistered)
        root.closeRequestDispatcherForTest = { 0 }

        // Keyboard closed -> returns false so host navigation / Activity handles Back.
        root.imeBottomInsetPx = 0
        setViewRootWindowInsets(root, imeInsets(0, visible = false))
        assertFalse(root.handleBackPress())

        // Keyboard open -> dismisses keyboard cleanly and consumes Back.
        val imm = activity.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
        imm.showSoftInput(field, 0)
        assertTrue(shadowOf(imm).isSoftInputVisible)
        root.imeBottomInsetPx = 640
        setViewRootWindowInsets(root, imeInsets(640))
        assertTrue(root.handleBackPress())
        assertFalse(shadowOf(imm).isSoftInputVisible)

        // Keyboard closed again -> returns false.
        root.imeBottomInsetPx = 0
        setViewRootWindowInsets(root, imeInsets(0, visible = false))
        assertFalse(root.handleBackPress())
    }
}
