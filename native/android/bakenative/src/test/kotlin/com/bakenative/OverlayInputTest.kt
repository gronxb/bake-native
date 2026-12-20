package com.bakenative

import android.app.Activity
import android.app.Dialog
import android.graphics.Rect
import android.os.Looper
import android.view.MotionEvent
import android.view.WindowManager
import android.widget.FrameLayout
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class OverlayInputTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }

    @Test
    fun virtualRowsStayAccessibleAfterTheirOverflowAnchorScrollsOffscreen() {
        val scroll = BakeScroll(activity)
        val anchor = BakeView(activity)
        val row = BakeView(activity)
        activity.setContentView(scroll)
        scroll.addView(anchor)
        anchor.addView(row)
        root.host.setA11y(row, 3, 0, 0, "Message", "", "bubble-120")
        shadowOf(Looper.getMainLooper()).idle()
        scroll.layout(0, 0, 300, 500)
        anchor.layout(0, 0, 300, 500)
        row.layout(10, 8200, 190, 8260)
        scroll.scrollTo(0, 8000)
        val info = anchor.createAccessibilityNodeInfo()
        val bounds = Rect()
        info.getBoundsInScreen(bounds)
        assertEquals(60, bounds.height())
        assertTrue(info.isVisibleToUser)
        assertEquals("bubble-120", row.createAccessibilityNodeInfo().viewIdResourceName)
        anchor.box.overflowClip = true
        assertFalse(anchor.createAccessibilityNodeInfo().isVisibleToUser)
    }

    @Test
    fun pressableScrimRejectsDragEvenWhenLiftIsInside() {
        var clicks = 0
        val host = BakeViewHost(activity, { _, type, _, _ -> if (type == "press") clicks++ },
            {}, { _, _ -> }, { _, _, _, _, _ -> })
        val scrim = BakeView(activity)
        activity.setContentView(scrim)
        host.setHandlers(scrim, 2L, HANDLER_PRESS)
        scrim.applyFrame(0, 0, 600, 900)
        fun touch(action: Int, y: Float) {
            val ev = MotionEvent.obtain(1L, 2L, action, 6f, y, 0)
            try { scrim.dispatchTouchEvent(ev) } finally { ev.recycle() }
        }
        touch(MotionEvent.ACTION_DOWN, 640f)
        touch(MotionEvent.ACTION_MOVE, 120f)
        touch(MotionEvent.ACTION_UP, 640f)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(0, clicks)
        scrim.applyFrame(0, 0, 600, 900)
        touch(MotionEvent.ACTION_DOWN, 640f)
        touch(MotionEvent.ACTION_UP, 641f)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(1, clicks)
    }

    @Test
    fun modalAnnouncesPaneTitleWithoutDuplicatingChildText() {
        val modal = BakeModalView(activity)
        activity.setContentView(modal)
        val list = BakeView(activity)
        modal.addView(list)
        root.host.setA11y(modal, 15, 0, 0, "Projects", "", "dialog")
        root.host.setA11y(list, 44, 0, 0, "Projects", "", "list")
        val info = modal.createAccessibilityNodeInfo()
        assertEquals("Projects", info.paneTitle)
        assertNull(info.contentDescription)
        assertNull(info.text)
        assertEquals("dialog", info.viewIdResourceName)
        assertEquals("Projects", list.createAccessibilityNodeInfo().contentDescription)
        val title = BakeText(activity)
        val wrapper = BakeView(activity)
        wrapper.addView(title)
        modal.addView(wrapper, 0)
        root.host.setText(title, "Projects", 0, 16f, 400, 1, 0)
        assertNull(list.createAccessibilityNodeInfo().contentDescription)
        root.host.setText(title, "Other", 0, 16f, 400, 1, 0)
        assertEquals("Projects", list.createAccessibilityNodeInfo().contentDescription)
    }

    @Test
    fun pageSizedSheetKeepsItsLayoutWhenTheKeyboardOpens() {
        activity.setContentView(root)
        root.layout(0, 0, 600, 1000)
        val sheet = BakeModalView(activity)
        sheet.applyFrame(0, 0, 600, 1000)
        root.presentOrUpdateSheetDialog(sheet)
        try {
            val window = checkNotNull(root.sheetState.dialog?.window)
            assertEquals(WindowManager.LayoutParams.MATCH_PARENT, window.attributes.height)
            assertEquals(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING,
                window.attributes.softInputMode and WindowManager.LayoutParams.SOFT_INPUT_MASK_ADJUST)
        } finally {
            root.dismissSheetDialog(notifyJs = false)
        }
    }

    @Test
    fun shortSheetKeepsItsFloatingWindow() {
        activity.setContentView(root)
        root.layout(0, 0, 600, 1000)
        val sheet = BakeModalView(activity)
        sheet.applyFrame(0, 0, 600, 350)
        root.presentOrUpdateSheetDialog(sheet)
        try {
            val window = checkNotNull(root.sheetState.dialog?.window)
            assertTrue(window.isFloating)
            assertEquals(WindowManager.LayoutParams.WRAP_CONTENT, window.attributes.height)
        } finally {
            root.dismissSheetDialog(notifyJs = false)
        }
    }

    @Test
    fun modalDragRevealsControlsUnderTheKeyboardAndKeepsThePageStill() {
        val modal = BakeModalView(activity)
        val container = BakeModalDialogContainer(activity, android.view.View(activity), { modal }, root = root)
        val field = BakeTextInput(activity)
        modal.addView(field)
        container.addView(modal)
        val dialog = Dialog(activity)
        dialog.setContentView(container)
        dialog.show()
        try {
            root.modalState.dialog = dialog
            root.modalState.container = container
            shadowOf(Looper.getMainLooper()).idle()
            dialog.window!!.decorView.layout(0, 0, 600, 1000)
            container.layout(0, 0, 600, 1000)
            modal.applyFrame(0, 0, 600, 1000)
            field.layout(0, 80, 500, 150)
            assertTrue(field.requestFocus())
            root.imeBottomInsetPx = 400
            assertTrue(container.isAttachedToWindow)
            assertEquals(1000, container.rootView.height)
            assertTrue(root.computeImeOverlapPx() >= 400)
            fun touch(action: Int, y: Float) {
                val e = MotionEvent.obtain(1L, 2L, action, 100f, y, 0)
                try { container.dispatchTouchEvent(e) } finally { e.recycle() }
            }
            touch(MotionEvent.ACTION_DOWN, 480f)
            touch(MotionEvent.ACTION_MOVE, 280f)
            touch(MotionEvent.ACTION_UP, 280f)
            assertEquals(200, container.scrollY)
            root.updateImeKeyboardAvoidance(400)
            assertEquals(200, container.scrollY)
            assertEquals(0, root.pageScrollView.scrollY)
            root.updateImeKeyboardAvoidance(0)
            assertEquals(0, container.scrollY)
        } finally {
            dialog.dismiss()
        }
    }

    @Test
    fun modalOnlyPansWhenTheFocusedFieldIsObscured() {
        val container = FrameLayout(activity)
        val field = BakeTextInput(activity)
        container.addView(field)
        val dialog = Dialog(activity)
        dialog.setContentView(container)
        dialog.show()
        root.modalState.dialog = dialog
        root.modalState.container = container
        container.layout(0, 0, 600, 1000)
        field.layout(0, 120, 500, 180)
        assertTrue(field.requestFocus())
        root.updateImeKeyboardAvoidance(400)
        assertEquals(0, container.scrollY)
        field.layout(0, 820, 500, 880)
        root.updateImeKeyboardAvoidance(400)
        assertTrue(container.scrollY >= 280)
        root.updateImeKeyboardAvoidance(0)
        assertEquals(0, container.scrollY)
        dialog.dismiss()
    }
}
