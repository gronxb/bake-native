package com.bakenative

import android.app.Activity
import android.app.Dialog
import android.graphics.Insets
import android.graphics.Rect
import android.os.Looper
import android.view.MotionEvent
import android.view.WindowInsets
import android.view.WindowManager
import android.view.inputmethod.InputMethodManager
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
    fun keyboardInsetsLeaveFixedBarAndItsAccessibilityBoundsInPlace() {
        activity.setContentView(root)
        val bar = BakeView(activity)
        root.pageScrollView.addView(bar)
        root.host.setA11y(bar, 0, 0, 0, "", "", "raw-bar")
        shadowOf(Looper.getMainLooper()).idle()
        val page = root.pageScrollView
        bar.applyFrame(0, page.height - 40, page.width, page.height)
        fun bounds(): Rect {
            val node = bar.createAccessibilityNodeInfo()
            assertEquals("raw-bar", node.viewIdResourceName)
            return Rect().also { node.getBoundsInScreen(it) }
        }
        val before = bounds()
        assertEquals(40, before.height())
        root.applyImeWindowInsets(WindowInsets.Builder()
            .setInsets(WindowInsets.Type.ime(), Insets.of(0, 0, 0, 300))
            .setVisible(WindowInsets.Type.ime(), true).build())
        root.viewTreeObserver.dispatchOnPreDraw()
        assertEquals(300, root.imeBottomInsetPx)
        assertEquals(before, bounds())
        assertEquals(0, page.scrollY)
    }

    @Test
    fun toolbarButtonKeepsItsIdentityWhenTheLastFieldDisablesIt() {
        val next = BakeView(activity)
        val id = "keyboard-toolbar-next-field"
        activity.setContentView(next)
        for (disabled in listOf(false, true, false)) {
            root.host.setHandlers(next, 2L, if (disabled) 0 else HANDLER_PRESS)
            root.host.setA11y(next, 1, 0, if (disabled) A11Y_DISABLED else A11Y_CLICKABLE, "Next field", "", id)
            val node = next.createAccessibilityNodeInfo()
            assertEquals("android.widget.Button", node.className)
            assertEquals("Next field", node.contentDescription)
            assertEquals(id, node.viewIdResourceName)
            assertEquals(!disabled, node.isEnabled)
        }
    }

    @Test
    fun modalTitleTapEndsEditingInItsOwnWindow() = checkTitleTap(sheet = false)

    @Test
    fun sheetTitleTapEndsEditingInItsOwnWindow() = checkTitleTap(sheet = true)

    private fun checkTitleTap(sheet: Boolean) {
        activity.setContentView(root)
        root.layout(0, 0, 600, 1000)
        val panel = BakeModalView(activity)
        val field = BakeTextInput(activity)
        panel.addView(field)
        panel.applyFrame(0, 0, 600, 1000)
        if (sheet) root.presentOrUpdateSheetDialog(panel) else root.presentOrUpdateModalDialog(panel, 0)
        val dialog = checkNotNull(if (sheet) root.sheetState.dialog else root.modalState.dialog)
        try {
            shadowOf(Looper.getMainLooper()).idle()
            val decor = dialog.window!!.decorView
            decor.layout(0, 0, 600, 1000)
            panel.applyFrame(0, 0, 600, 1000)
            field.layout(0, 180, 500, 250)
            assertTrue(field.requestFocus())
            val ime = field.context.getSystemService(InputMethodManager::class.java)
            ime.showSoftInput(field, 0)
            assertTrue(shadowOf(ime).isSoftInputVisible)
            fun touch(action: Int, y: Float): Boolean {
                val event = MotionEvent.obtain(10L, 11L, action, 50f, y, 0)
                return try { dialog.dispatchTouchEvent(event) } finally { event.recycle() }
            }
            fun tap() {
                assertTrue("retain the unclaimed title press", touch(MotionEvent.ACTION_DOWN, 40f))
                touch(MotionEvent.ACTION_UP, 40f)
                shadowOf(Looper.getMainLooper()).idle()
            }
            touch(MotionEvent.ACTION_DOWN, 40f)
            touch(MotionEvent.ACTION_MOVE, 140f)
            touch(MotionEvent.ACTION_UP, 140f)
            shadowOf(Looper.getMainLooper()).idle()
            assertTrue("a drag is not a tap", field.hasFocus())
            root.host.preventedDownTime = 10L
            tap()
            assertTrue("preventDefault keeps focus", field.hasFocus())
            assertTrue(shadowOf(ime).isSoftInputVisible)
            root.host.preventedDownTime = Long.MIN_VALUE
            tap()
            assertFalse("title tap ends editing", field.hasFocus())
            assertFalse(shadowOf(ime).isSoftInputVisible)
            assertTrue(dialog.isShowing)
        } finally {
            if (sheet) root.dismissSheetDialog(false) else root.dismissModalDialog(false)
        }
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
            assertEquals(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING,
                window.attributes.softInputMode and WindowManager.LayoutParams.SOFT_INPUT_MASK_ADJUST)
            assertEquals(WindowManager.LayoutParams.WRAP_CONTENT, window.attributes.height)
        } finally {
            root.dismissSheetDialog(notifyJs = false)
        }
    }

    @Test
    fun modalDragDoesNotPanTheDialogOrPage() {
        val modal = BakeModalView(activity)
        val container = BakeModalDialogContainer(activity, android.view.View(activity), { modal })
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
            assertEquals(0, root.pageScrollView.scrollY)
            assertEquals(0, container.scrollY)
        } finally {
            dialog.dismiss()
        }
    }

    @Test
    fun modalStaysPutEvenWhenTheFocusedFieldIsObscured() {
        val container = FrameLayout(activity)
        val field = BakeTextInput(activity)
        container.addView(field)
        val dialog = Dialog(activity)
        dialog.setContentView(container)
        dialog.show()
        root.modalState.dialog = dialog
        root.modalState.container = container
        shadowOf(Looper.getMainLooper()).idle()
        dialog.window!!.decorView.layout(0, 0, 600, 1000)
        container.layout(0, 0, 600, 1000)
        field.layout(0, 120, 500, 180)
        assertTrue(field.requestFocus())
        root.imeBottomInsetPx = 400
        assertEquals(0, container.scrollY)
        field.layout(0, 820, 500, 880)
        assertTrue(field.bottom > container.rootView.height - root.computeImeOverlapPx())
        assertEquals(820, field.top)
        assertEquals(0, container.scrollY)
        dialog.dismiss()
    }

    @Test
    fun stackedOverlaysBothHoistOutOfClippingAncestorInCoreOrder() {
        activity.setContentView(root)
        val clip = BakeView(activity).apply { box.overflowClip = true }
        val lower = BakeModalView(activity)
        val upper = BakeModalView(activity)
        root.pageScrollView.addView(clip)
        clip.addView(lower)
        root.pageScrollView.addView(upper)

        val entries = ArrayList<ResolvedOverlaySlot>(2).apply {
            add(ResolvedOverlaySlot().apply { set(lower, 0f, 0f, 390f, 844f, isModal = true, explicitLayer = true, trapFocus = true) })
            add(ResolvedOverlaySlot().apply { set(upper, 0f, 0f, 390f, 844f, isModal = true, explicitLayer = true, trapFocus = true) })
        }
        root.presentOrUpdateModalDialog(entries, 0, 2, 0)
        try {
            val container = checkNotNull(root.modalState.container)
            assertSame(container, lower.parent)
            assertSame(container, upper.parent)
            assertTrue(container.indexOfChild(lower) < container.indexOfChild(upper))
            assertTrue(BakeHoistedOverlays.isHoisted(lower))
            assertTrue(BakeHoistedOverlays.isHoisted(upper))
            assertEquals(android.view.View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS, lower.importantForAccessibility)
            assertNotEquals(android.view.View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS, upper.importantForAccessibility)
        } finally {
            root.dismissModalDialog(clearNativeViewport = false)
        }
        assertSame(clip, lower.parent)
        assertSame(root.pageScrollView, upper.parent)
        assertFalse(BakeHoistedOverlays.isHoisted(lower))
        assertFalse(BakeHoistedOverlays.isHoisted(upper))
    }

    @Test
    fun aDialogThatMovesWhileItIsOpenGoesBackToItsNewPlace() {
        activity.setContentView(root)
        val page = BakeView(activity)
        root.pageScrollView.addView(page)
        val dialog = BakeModalView(activity)
        val rows = List(2) { BakeView(activity) }
        (listOf(dialog) + rows).forEachIndexed { i, view -> root.host.insertChild(page, view, i) }
        val entries = arrayListOf(
            ResolvedOverlaySlot().apply { set(dialog, 0f, 0f, 390f, 844f, isModal = true, explicitLayer = true, trapFocus = true) },
        )
        fun children() = List(page.childCount, page::getChildAt)
        for ((index, order) in listOf(1 to listOf(rows[0], dialog, rows[1]), 2 to rows + dialog, 0 to listOf(dialog) + rows)) {
            root.presentOrUpdateModalDialog(entries, 0, 1, 0)
            root.host.insertChild(page, dialog, index)
            assertSame(root.modalState.container, dialog.parent)
            root.dismissModalDialog(clearNativeViewport = false)
            assertEquals(order, children())
        }
        // Without a move it goes back to where it was.
        root.presentOrUpdateModalDialog(entries, 0, 1, 0)
        root.dismissModalDialog(clearNativeViewport = false)
        assertEquals(listOf(dialog) + rows, children())
    }

    @Test
    fun aNewZIndexAloneReordersFixedSiblingsUnderTheRoot() {
        activity.setContentView(root)
        val page = BakeView(activity)
        root.pageScrollView.addView(page)
        val (scrim, still, moving) = List(3) { BakeView(activity) }
        listOf(scrim, still, moving).forEachIndexed { i, view -> root.host.insertChild(page, view, i) }
        fun zIndex(view: BakeView, z: Int) =
            root.host.setVisual(view, 0, 0f, 0f, 0f, 0f, 0f, 0, 1f, 0, 0f, z)
        zIndex(still, 2)
        // The calls of the core: `a_new_z_index_alone_moves_one_fixed_sibling_of_the_root` in keyed_move.rs.
        for ((z, index, order) in listOf(
            Triple(3, 2, listOf(scrim, still, moving)),
            Triple(1, 1, listOf(scrim, moving, still)),
            Triple(-1, 0, listOf(moving, scrim, still)),
            Triple(3, 2, listOf(scrim, still, moving)),
        )) {
            root.host.batchRegistry.commit {
                zIndex(moving, z)
                root.host.insertChild(page, moving, index)
            }
            assertEquals(order, List(page.childCount, page::getChildAt))
            // Android paints by z first and by child order after that.
            assertEquals(order, order.sortedBy { it.z })
        }
    }

    @Test
    fun steadyStateCommitsBehindOpenMenuAndModalTriggerZeroRequestLayoutPasses() {
        var layoutRequests = 0
        val spyParent = object : FrameLayout(activity) {
            override fun requestLayout() {
                layoutRequests++
                super.requestLayout()
            }
        }
        activity.setContentView(spyParent)
        spyParent.addView(root)
        spyParent.layout(0, 0, 390, 844)
        root.layout(0, 0, 390, 844)
        root.pageScrollView.layout(0, 0, 390, 844)

        val clip = BakeView(activity).apply { box.overflowClip = true }
        val menu = BakeModalView(activity)
        val modal = BakeModalView(activity)
        root.pageScrollView.addView(clip)
        clip.addView(menu)
        root.pageScrollView.addView(modal)

        val entries = ArrayList<ResolvedOverlaySlot>(2).apply {
            add(ResolvedOverlaySlot().apply { set(menu, 40f, 241f, 200f, 66f, isModal = false, explicitLayer = true, trapFocus = false) })
            add(ResolvedOverlaySlot().apply { set(modal, 0f, 0f, 390f, 844f, isModal = true, explicitLayer = true, trapFocus = true) })
        }
        try {
            // Initial hoist of both inline menu and blocking modal.
            root.syncInlineOverlays(entries, 0, 1)
            root.presentOrUpdateModalDialog(entries, 1, 2, 0x33000000)
            shadowOf(Looper.getMainLooper()).idle()
            val inlineContainer = checkNotNull(root.modalState.inlineContainer)
            val modalContainer = checkNotNull(root.modalState.container)
            assertSame(inlineContainer, menu.parent)
            assertSame(modalContainer, modal.parent)
            // Complete the initial layout pass so isLayoutRequested is cleared before steady state.
            spyParent.layout(0, 0, 390, 844)
            root.layout(0, 0, 390, 844)
            inlineContainer.layout(0, 0, 390, 844)
            modalContainer.layout(0, 0, 390, 844)
            modal.layout(0, 0, 390, 844)

            // Steady state: 100 repeated overlay syncs must trigger ZERO requestLayout passes.
            layoutRequests = 0
            repeat(100) {
                root.syncInlineOverlays(entries, 0, 1)
                root.presentOrUpdateModalDialog(entries, 1, 2, 0x33000000)
            }
            assertEquals("Steady-state sync behind open menu + modal must trigger 0 requestLayout passes", 0, layoutRequests)
            assertFalse("root must not request layout in steady state", root.isLayoutRequested)
            assertFalse("inlineContainer must not request layout in steady state", inlineContainer.isLayoutRequested)
            assertFalse("modalContainer must not request layout in steady state", modalContainer.isLayoutRequested)
            assertFalse("menu must not request layout in steady state", menu.isLayoutRequested)
            assertFalse("modal must not request layout in steady state", modal.isLayoutRequested)
        } finally {
            root.teardownInlineOverlays()
            root.dismissModalDialog(clearNativeViewport = false)
        }
    }

    @Test
    fun closingOverlaysClearsAllScratchViewReferences() {
        activity.setContentView(root)
        root.layout(0, 0, 390, 844)
        root.pageScrollView.layout(0, 0, 390, 844)

        val clip = BakeView(activity).apply { box.overflowClip = true }
        val menu = BakeModalView(activity)
        val modal = BakeModalView(activity)
        root.pageScrollView.addView(clip)
        clip.addView(menu)
        root.pageScrollView.addView(modal)

        // Seed activeScratch and singleModalScratch as syncOverlayAndScrollLock / presentOrUpdateModalDialog do.
        root.modalState.activeScratch.add(
            ResolvedOverlaySlot().apply { set(menu, 40f, 241f, 200f, 66f, isModal = false, explicitLayer = true, trapFocus = false) },
        )
        root.modalState.activeScratch.add(
            ResolvedOverlaySlot().apply { set(modal, 0f, 0f, 390f, 844f, isModal = true, explicitLayer = true, trapFocus = true) },
        )
        root.syncInlineOverlays(root.modalState.activeScratch, 0, 1)
        root.presentOrUpdateModalDialog(modal, 0x33000000)
        // Single-modal helper must clear its scratch slot immediately after syncing.
        assertTrue(root.modalState.singleModalScratch.all { it.view == null })
        assertTrue(root.modalState.retainedScratch.isEmpty())

        // Close both overlays via teardown/dismiss and syncOverlayAndScrollLock (no native doc -> empty stack).
        root.dismissModalDialog(clearNativeViewport = false)
        root.teardownInlineOverlays()
        root.syncOverlayAndScrollLock()

        assertTrue(
            "activeScratch must not retain closed View references",
            root.modalState.activeScratch.all { it.view == null },
        )
        assertTrue(
            "singleModalScratch must not retain closed View references",
            root.modalState.singleModalScratch.all { it.view == null },
        )
        assertTrue(
            "retainedScratch must be empty after closing overlays",
            root.modalState.retainedScratch.isEmpty(),
        )
        assertTrue(root.modalState.hoistedInlineOverlays.isEmpty())
        assertTrue(root.modalState.hoistedModals.isEmpty())
    }

    @Test
    fun inlineOverlayDismissesStaleSheetDialogBeforeAdoptingView() {
        activity.setContentView(root)
        root.layout(0, 0, 390, 844)
        root.pageScrollView.layout(0, 0, 390, 844)

        val clip = BakeView(activity).apply { box.overflowClip = true }
        val lower = BakeModalView(activity)
        val upper = BakeModalView(activity)
        root.pageScrollView.addView(clip)
        clip.addView(lower)
        root.pageScrollView.addView(upper)

        // Simulate a stale full-screen legacy sheet Dialog holding `upper` before inline overlays
        // become active.
        upper.applyFrame(0, 0, 390, 844)
        root.presentOrUpdateSheetDialog(upper)
        val staleDialog = checkNotNull(root.sheetState.dialog)
        assertTrue(staleDialog.isShowing)
        assertSame(upper, root.sheetState.hoistedView)

        val entries = ArrayList<ResolvedOverlaySlot>(2).apply {
            add(ResolvedOverlaySlot().apply { set(lower, 0f, 0f, 390f, 844f, isModal = false, explicitLayer = true, trapFocus = false) })
            add(ResolvedOverlaySlot().apply { set(upper, 0f, 0f, 390f, 844f, isModal = false, explicitLayer = true, trapFocus = false) })
        }
        try {
            root.applyActiveOverlayStack(
                entries = entries,
                activeCount = 2,
                useModalDialog = false,
                backdropArgb = 0,
                openSheetView = null,
            )
            assertNull("stale sheet Dialog must be dismissed before adopting inline overlays", root.sheetState.dialog)
            assertFalse("stale sheet Dialog window must not remain showing", staleDialog.isShowing)
            assertNull(root.sheetState.hoistedView)
            val inlineContainer = checkNotNull(root.modalState.inlineContainer)
            assertSame(inlineContainer, lower.parent)
            assertSame(inlineContainer, upper.parent)
            assertTrue(inlineContainer.indexOfChild(lower) < inlineContainer.indexOfChild(upper))
        } finally {
            root.teardownInlineOverlays()
        }
    }
}
