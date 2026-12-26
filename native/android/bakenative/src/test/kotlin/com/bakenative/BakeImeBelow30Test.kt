package com.bakenative

import android.app.Activity
import android.graphics.Insets
import android.graphics.Rect
import android.os.Build
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.EditText
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter

/**
 * The keyboard on Android 9 and 10. What Android tells a window is put in by hand here, from what
 * PhoneWindowManager and DisplayPolicy do for each soft input mode. That a device says the same is for the
 * device tests. Animations are off here: [BakeImeMotionTest] has the movement.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29], qualifiers = WINDOW_400_BY_800)
class BakeImeBelow30Test {
    private val activity: Activity = visibleActivity().get()
    private val decor = activity.window.decorView as ViewGroup
    private val events = mutableListOf<Pair<String, Int>>()
    private var visibleBottom = 0
    private var reads = 0

    /** A root at [top]..[bottom] of a window of 400 x 800, or of [card], with a text field that has the focus. */
    private fun root(top: Int = 0, bottom: Int = 800, focus: Boolean = true, card: ViewGroup? = null): BakeNativeRootView {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.imeState.keyboardEventForTest = { state, overlap -> events += state to overlap }
        root.imeState.movement.animationsAreOn = { false }
        // The system has nothing else to say here. [BakeImeResizeTest] has a window that is behind.
        root.imeState.below30.layOutAgain = {
            root.reportImeBelow30(it)
            true
        }
        root.imeState.below30.visibleBottom = VisibleBottom {
            reads++
            visibleBottom
        }
        if (card == null) decor.addView(root) else root.mount(card) { _, _, _ -> }
        val field = EditText(activity)
        root.pageScrollView.addView(field)
        place(root, top, bottom)
        field.layout(0, 0, 200, 40)
        if (focus) assertTrue(field.requestFocus())
        tell(decor, system = BAR)
        windowFocus(true)
        return root
    }

    /** Another window, for example a dialog of the host, takes the focus of this one or gives it back. */
    private fun windowFocus(has: Boolean) =
        ReflectionHelpers.setField(ReflectionHelpers.getField<Any>(decor, "mAttachInfo"), "mHasWindowFocus", has)

    private fun place(root: View, top: Int, bottom: Int, width: Int = 400, height: Int = 800) {
        decor.layout(0, 0, width, height)
        root.layout(0, top, width, bottom)
    }

    /** What the system says to the window of [view]: the bottom system inset and the end of the visible frame. */
    private fun tell(view: View, system: Int, visible: Int = 800 - BAR) {
        visibleBottom = visible
        val attachInfo = ReflectionHelpers.getField<Any>(view, "mAttachInfo")
        val viewRoot = ReflectionHelpers.getField<Any>(attachInfo, "mViewRootImpl")
        ReflectionHelpers.setField(viewRoot, "mLastWindowInsets", insets(system))
    }

    private fun insets(system: Int): WindowInsets {
        val bars = Rect(0, 0, 0, system)
        val stable = Rect(0, 0, 0, BAR)
        if (Build.VERSION.SDK_INT >= 29) {
            @Suppress("DEPRECATION")
            return WindowInsets.Builder().setSystemWindowInsets(Insets.of(bars)).setStableInsets(Insets.of(stable)).build()
        }
        // Android 9 has no builder.
        return ReflectionHelpers.callConstructor(
            WindowInsets::class.java,
            ClassParameter.from(Rect::class.java, bars),
            ClassParameter.from(Rect::class.java, null),
            ClassParameter.from(Rect::class.java, stable),
            ClassParameter.from(Boolean::class.javaPrimitiveType, false),
            ClassParameter.from(Boolean::class.javaPrimitiveType, false),
            ClassParameter.from(android.view.DisplayCutout::class.java, null),
        )
    }

    private fun laidOut(view: View = decor) = view.viewTreeObserver.dispatchOnGlobalLayout()

    private fun BakeNativeRootView.isOpen() = handleKeyboardModuleCallTyped("isVisible") as Boolean

    @Test
    fun theKeyboardIsWhatReachesPastTheNavigationBar() {
        // adjustResize has it in the system inset, adjustPan in the visible frame only.
        assertEquals(300, imeBottomBelow30(300, 48, 800, 500))
        assertEquals(300, imeBottomBelow30(48, 48, 800, 500))
        // Closed. The bar alone is no keyboard, also not when the page is behind it.
        assertEquals(0, imeBottomBelow30(48, 48, 800, 752))
        assertEquals(0, imeBottomBelow30(0, 48, 800, 800))
        // adjustNothing says nothing.
        assertEquals(0, imeBottomBelow30(48, 48, 800, 752))
        // The lower half of a split screen, and a window that ends above the keyboard.
        assertEquals(300, imeBottomBelow30(48, 48, 1600, 1300))
        assertEquals(0, imeBottomBelow30(0, 0, 800, 1300))
        // A small floating keyboard is a keyboard too.
        assertEquals(90, imeBottomBelow30(48, 48, 800, 710))
        // The system gave no answer.
        assertEquals(0, imeBottomBelow30(48, 48, 800, 0))
    }

    /** What an Android 9 emulator said: a window of 2400 px, a bar of 126 px, first a text and then a number keyboard. */
    @Test
    fun adjustResizeOnAndroid9GivesTheHeightAboveTheBar() {
        val closed = imeBottomBelow30(126, 126, 2400, 2274)
        val text = imeBottomBelow30(867, 126, 2400, 1533)
        val number = imeBottomBelow30(751, 126, 2400, 1649)
        assertEquals(listOf(0, 867, 751), listOf(closed, text, number))
        // adjustPan and the extra window know it from the visible frame alone.
        assertEquals(867, imeBottomBelow30(126, 126, 2400, 1533))

        fun overlap(rootHeight: Int, keyboard: Int, safeBottom: Int) = computeImeOverlapWindowPx(
            targetHeightPx = rootHeight, effBottomInsetPx = safeBottom, imeBottomInsetPx = keyboard,
            rootWindowHeightPx = 2400, targetWindowTopPx = 0,
        )
        // Edge-to-edge the root keeps its height. Otherwise it ends at the keyboard, which is open and covers nothing.
        assertEquals(listOf(741, 625), listOf(overlap(2400, text, 126), overlap(2400, number, 126)))
        assertEquals(listOf(0, 0), listOf(overlap(1533, text, 0), overlap(1649, number, 0)))
    }

    @Test
    fun adjustPanReportsOpenAnotherHeightAndClosedOnceEach() {
        val root = root()
        laidOut()
        assertEquals(emptyList<Any>(), events)
        assertFalse(root.isOpen())

        tell(decor, system = BAR, visible = 500)
        repeat(3) { laidOut() }
        assertTrue(root.isOpen())
        tell(decor, system = BAR, visible = 540)
        repeat(3) { laidOut() }
        tell(decor, system = BAR)
        repeat(3) { laidOut() }
        assertFalse(root.isOpen())
        assertEquals(listOf("didShow" to 300, "didShow" to 260, "didHide" to 0), events)
        root.destroy()
    }

    /** Back finds the keyboard open, and Android does not take the wish to hide it: the field in front may be another view's. */
    private fun backThatHidesNothing(resizes: Boolean): BakeNativeRootView {
        val root = root()
        tell(decor, system = if (resizes) 300 else BAR, visible = 500)
        repeat(3) { laidOut() }
        assertEquals("SETUP: open", "didShow", events.single().first)
        events.clear()
        assertFalse("SETUP: Back goes on to the page", root.dismissVisibleImeOnBack(hideSoftInput = { false }))
        return root
    }

    @Test
    fun aKeyboardThatClosesAfterBackIsToldOnce() {
        for (resizes in listOf(false, true)) {
            events.clear()
            val root = backThatHidesNothing(resizes)
            tell(decor, system = BAR)
            repeat(3) { laidOut() }
            assertEquals("resizes: $resizes", listOf("didHide" to 0), events)
            assertFalse(root.isOpen())
            root.destroy()
        }
    }

    /** Nobody told the page that it had closed, so there is nothing to say again: it still knows the keyboard with its height. */
    @Test
    fun aKeyboardThatStaysAfterBackIsStillKnown() {
        for (resizes in listOf(false, true)) {
            events.clear()
            val root = backThatHidesNothing(resizes)
            repeat(3) { laidOut() }
            assertEquals("resizes: $resizes", emptyList<Any>(), events)
            assertTrue(root.isOpen())
            assertEquals(300, (root.handleKeyboardModuleCallTyped("getHeight") as Number).toInt())
            root.destroy()
        }
    }

    @Test
    fun adjustResizeReportsOpenAlsoWhenTheRootEndsAboveTheKeyboard() {
        val root = root()
        tell(decor, system = 300, visible = 500)
        place(root, 0, 500)
        laidOut()
        assertTrue(root.isOpen())
        assertEquals(listOf("didShow" to 0), events)
        tell(decor, system = BAR)
        place(root, 0, 800)
        laidOut()
        assertFalse(root.isOpen())
        assertEquals(listOf("didShow" to 0, "didHide" to 0), events)
        assertEquals("the system inset is enough", 1, reads)
        root.destroy()
    }

    @Test
    fun theKeyboardIsNoSafeAreaBehindTheBars() {
        val root = root()
        root.dispatchApplyWindowInsets(insets(BAR))
        assertEquals(BAR, root.windowSafeBottomPx)
        // The system puts them in the window's own insets before it passes them down.
        tell(decor, system = 300, visible = 500)
        root.dispatchApplyWindowInsets(insets(300))
        assertEquals(BAR, root.windowSafeBottomPx)
        laidOut()
        assertEquals("above the bar, as from Android 11 on", listOf("didShow" to 300 - BAR), events)
        root.destroy()
    }

    /** In a card that ends 20 px above the window's end. There Android 10 takes the bars through `WindowInsets.inset`. */
    @Test
    fun theKeyboardIsNoSafeAreaOfAnEmbeddedRoot() {
        val card = FrameLayout(activity)
        decor.addView(card)
        decor.layout(0, 0, 400, 800)
        card.layout(0, 100, 400, 780)
        val root = root(bottom = 680, card = card)
        // Laying out the window by hand gives the card its own measured size, so it is placed again.
        fun inCard() {
            card.layout(0, 100, 400, 780)
            root.layout(0, 0, 400, 680)
        }
        inCard()
        root.dispatchApplyWindowInsets(insets(BAR))
        assertEquals("the part of the bar that is over the card", BAR - 20, root.windowSafeBottomPx)

        tell(decor, system = 300, visible = 500)
        root.dispatchApplyWindowInsets(insets(300))
        inCard()
        assertEquals("the keyboard is no bar", BAR - 20, root.windowSafeBottomPx)
        laidOut()
        assertTrue(root.isOpen())
        assertEquals("above the bar, as in a full window", listOf("didShow" to 300 - BAR), events)
        root.destroy()
    }

    @Test
    fun anOffsetRootGetsOnlyThePartThatIsOverIt() {
        val root = root(top = 100, bottom = 600)
        tell(decor, system = BAR, visible = 500)
        laidOut()
        assertEquals(listOf("didShow" to 100), events)
        // Moved by the host while the keyboard is open.
        place(root, 0, 450)
        laidOut()
        assertEquals(listOf("didShow" to 100, "didShow" to 0), events)
        assertTrue(root.isOpen())
        root.destroy()
    }

    @Test
    fun theNavigationBarOverThePageIsNoKeyboard() {
        val root = root()
        root.ignoresSafeArea = true
        repeat(2) { laidOut() }
        assertFalse(root.isOpen())
        assertEquals(emptyList<Any>(), events)
        root.destroy()
    }

    /** The bar leaves and comes back while a field has the focus. The stable inset stays: the bar can return at any time. */
    @Test
    fun hidingAndShowingTheBarsIsNoKeyboard() {
        val root = root()
        repeat(2) {
            tell(decor, system = 0, visible = 800)
            laidOut()
            // The bar shows over the page for a moment.
            tell(decor, system = 0, visible = 800 - BAR)
            laidOut()
            tell(decor, system = BAR)
            laidOut()
        }
        assertTrue("the system was asked", reads > 0)
        assertFalse(root.isOpen())
        assertEquals(emptyList<Any>(), events)
        root.destroy()
    }

    @Test
    fun aRotationAndASplitWithoutAKeyboardReportNone() {
        val root = root()
        for ((width, height) in listOf(800 to 400, 400 to 800, 400 to 390, 400 to 800)) {
            place(root, 0, height, width = width, height = height)
            tell(decor, system = BAR, visible = height - BAR)
            repeat(2) { laidOut() }
        }
        assertFalse(root.isOpen())
        assertEquals(emptyList<Any>(), events)
        root.destroy()
    }

    /** One row of keys, a tenth of the window: the old limit of 100 dp for Back did not count it as open. */
    @Test
    fun aSmallKeyboardIsOpenWithItsOwnHeight() {
        val root = root()
        tell(decor, system = BAR, visible = 710)
        laidOut()
        assertTrue(root.isOpen())
        assertEquals(listOf("didShow" to 90), events)
        assertTrue("Back closes the keyboard first", root.dismissVisibleImeOnBack(hideSoftInput = { true }))
        root.destroy()
    }

    @Test
    fun rotatingWithTheKeyboardOpenReportsTheNewHeightOnce() {
        val root = root()
        tell(decor, system = BAR, visible = 500)
        laidOut()
        place(root, 0, 400, width = 800, height = 400)
        tell(decor, system = BAR, visible = 180)
        repeat(2) { laidOut() }
        assertEquals(listOf("didShow" to 300, "didShow" to 220), events)
        root.destroy()
    }

    @Test
    fun theSystemIsNotAskedWithoutATextEditor() {
        val root = root(focus = false)
        decor.findFocus()?.clearFocus()
        repeat(5) { laidOut() }
        assertEquals(0, reads)
        root.destroy()
    }

    /** The page is told what covers its window, whoever opened the keyboard, as visualViewport on the web. */
    @Test
    fun theKeyboardOfAHostDialogIsReportedAlsoWithoutAFocusedFieldOfOurs() {
        for (resizes in listOf(false, true)) {
            events.clear()
            val root = root(focus = false)
            decor.findFocus()?.clearFocus()
            windowFocus(false)
            laidOut()
            assertEquals("losing the focus says nothing", emptyList<Any>(), events)
            tell(decor, system = if (resizes) 300 else BAR, visible = 500)
            repeat(2) { laidOut() }
            assertTrue("resizes=$resizes", root.isOpen())
            // The dialog closes and the window has the focus again before the keyboard has gone.
            windowFocus(true)
            laidOut()
            tell(decor, system = BAR)
            repeat(2) { laidOut() }
            assertFalse("resizes=$resizes", root.isOpen())
            assertEquals("resizes=$resizes", listOf("didShow", "didHide"), events.map { it.first })
            root.destroy()
            decor.removeView(root)
        }
    }

    @Test
    fun losingTheWindowFocusAloneReportsNothing() {
        val root = root()
        tell(decor, system = BAR, visible = 500)
        laidOut()
        // A menu or an alert: the keyboard stays.
        windowFocus(false)
        laidOut()
        windowFocus(true)
        laidOut()
        assertEquals(listOf("didShow" to 300), events)
        // A dialog with a field of its own: at most one closed/open pair, and only when the system says closed.
        windowFocus(false)
        tell(decor, system = BAR)
        repeat(2) { laidOut() }
        tell(decor, system = BAR, visible = 540)
        repeat(2) { laidOut() }
        assertEquals(listOf("didShow" to 300, "didHide" to 0, "didShow" to 260), events)
        root.destroy()
    }

    @Test
    fun aHiddenOrRemovedRootKeepsNoListener() {
        val root = root()
        val watcher = checkNotNull(root.devState.imeWatcher)
        assertTrue(watcher.isWatching)
        tell(decor, system = BAR, visible = 500)
        laidOut()
        root.visibility = View.INVISIBLE
        assertFalse(watcher.isWatching)
        tell(decor, system = BAR)
        laidOut()
        assertEquals(listOf("didShow" to 300), events)
        // Shown again without a layout: it learns that the keyboard has gone.
        root.visibility = View.VISIBLE
        assertTrue(watcher.isWatching)
        assertEquals(listOf("didShow" to 300, "didHide" to 0), events)
        decor.removeView(root)
        assertFalse(watcher.isWatching)
    }

    @Test
    fun twoRootsInOneWindowEachGetTheirPart() {
        val upper = root(top = 0, bottom = 400)
        val lower = root(top = 400, bottom = 800)
        tell(decor, system = BAR, visible = 500)
        laidOut()
        assertEquals(setOf("didShow" to 0, "didShow" to 300), events.toSet())
        assertEquals(2, events.size)
        upper.destroy()
        lower.destroy()
    }

    @Test
    fun aDialogReportsTheKeyboardOfItsOwnWindow() {
        for (sheet in listOf(false, true)) {
            events.clear()
            val root = root()
            val panel = BakeModalView(activity)
            val field = BakeTextInput(activity)
            panel.addView(field)
            panel.applyFrame(0, 0, 400, 800)
            // The new window lays itself out before the test can tell it of a navigation bar, so it has none until then.
            visibleBottom = 800
            if (sheet) root.presentOrUpdateSheetDialog(panel) else root.presentOrUpdateModalDialog(panel, 0)
            shadowOf(Looper.getMainLooper()).idle()
            val dialog = checkNotNull(if (sheet) root.sheetState.dialog else root.modalState.dialog)
            val window = dialog.window!!.decorView
            window.layout(0, 0, 400, 800)
            field.layout(0, 0, 200, 40)
            assertTrue(field.requestFocus())
            tell(window, system = BAR, visible = 500)
            laidOut(window)
            assertTrue("sheet=$sheet", root.isOpen())
            assertEquals("sheet=$sheet", "didShow", events.single().first)
            // The page behind has nothing to say while the dialog is there.
            laidOut()
            assertEquals("sheet=$sheet", 1, events.size)
            // Gone with the dialog.
            tell(decor, system = BAR)
            if (sheet) root.dismissSheetDialog(notifyJs = false) else root.dismissModalDialog(clearNativeViewport = false)
            assertEquals("sheet=$sheet", listOf("didShow", "didHide"), events.map { it.first })
            assertFalse("sheet=$sheet", root.isOpen())
            decor.removeView(root)
        }
    }

    /** The system tells a floating sheet nothing, but it still tells the page behind. */
    @Test
    fun aFloatingSheetKeepsTheKeyboardOfThePageUntilItCloses() {
        for (resizes in listOf(false, true)) for (wasOpen in listOf(true, false)) {
            val name = "resizes=$resizes wasOpen=$wasOpen"
            events.clear()
            val root = root()
            fun keyboard(open: Boolean) = tell(decor, system = if (open && resizes) 300 else BAR, visible = if (open) 500 else 800 - BAR)
            keyboard(wasOpen)
            laidOut()
            val before = if (wasOpen) listOf("didShow" to 300) else emptyList()
            assertEquals(name, before, events)
            val panel = BakeModalView(activity)
            panel.applyFrame(0, 0, 400, 300)
            root.presentOrUpdateSheetDialog(panel)
            shadowOf(Looper.getMainLooper()).idle()
            assertTrue(root.sheetState.dialog!!.window!!.isFloating)
            windowFocus(false)
            keyboard(true)
            repeat(2) { laidOut() }
            laidOut(root.sheetState.dialog!!.window!!.decorView)
            assertEquals("$name: the sheet's keyboard", before, events)
            assertEquals(name, wasOpen, root.isOpen())
            keyboard(false)
            repeat(2) { laidOut() }
            root.dismissSheetDialog(notifyJs = false)
            windowFocus(true)
            laidOut()
            assertEquals("$name: closed", if (wasOpen) before + ("didHide" to 0) else before, events)
            assertFalse(name, root.isOpen())
            root.destroy()
            decor.removeView(root)
        }
    }

    /** The other path: from Android 11 on the insets report, and nothing of this file runs. */
    @Test
    @Config(sdk = [30])
    fun fromAndroid11OnThereIsNoWatcher() {
        val root = root()
        assertNull(root.devState.imeWatcher)
        visibleBottom = 500
        laidOut()
        assertEquals(0, reads)
        assertEquals(emptyList<Any>(), events)
        root.applyImeWindowInsets(WindowInsets.Builder().setInsets(WindowInsets.Type.ime(), Insets.of(0, 0, 0, 300)).build())
        root.viewTreeObserver.dispatchOnPreDraw()
        assertEquals(listOf("didShow" to 300), events)
        root.destroy()
    }

    private companion object {
        const val BAR = 48
    }

    /** The numbers are those of [ImeScreen]: page end, its bar, its stable inset, end and visible end of the extra window. */
    @Test
    fun theTwoVisibleEndsGiveTheKeyboardWithAdjustNothing() {
        assertEquals("closed", 0, imeBottomFromExtraWindow(2400, 126, 126, 2274, 2274))
        assertEquals("open", 867, imeBottomFromExtraWindow(2400, 126, 126, 2274, 1533))
        assertEquals("landscape", 560, imeBottomFromExtraWindow(1080, 0, 0, 1080, 520))
        assertEquals("hidden bar", 0, imeBottomFromExtraWindow(2400, 0, 126, 2400, 2400))
        assertEquals("hidden bar, open", 867, imeBottomFromExtraWindow(2400, 0, 126, 2400, 1533))
        assertEquals("only the bar comes back", 0, imeBottomFromExtraWindow(2400, 0, 126, 2400, 2274))
        assertEquals("the page ends above the keyboard", 0, imeBottomFromExtraWindow(1200, 0, 0, 2274, 1533))
        assertEquals("a part of the page", 200, imeBottomFromExtraWindow(1200, 0, 0, 2274, 1000))
    }

    /** The same numbers, and those of a split screen: [ImeScreen] has which of them are measured. */
    @Test
    fun aPageIsBehindOnlyWhileItsOwnTwoEndsDiffer() {
        for ((name, visible) in listOf("closed" to 2274, "open" to 1533)) assertFalse("portrait, $name", isPageBehind(2400, 126, 2274, visible))
        for ((name, visible) in listOf("closed" to 1080, "open" to 520)) assertFalse("landscape, $name", isPageBehind(1080, 0, 1080, visible))
        for ((name, visible) in listOf("closed" to 2400, "open" to 1533)) assertFalse("hidden bar, $name", isPageBehind(2400, 0, visible, visible))
        assertFalse("upper half", isPageBehind(1155, 0, 1155, 1155))
        for ((name, visible) in listOf("closed" to 2274, "open" to 1533)) assertFalse("lower half, $name", isPageBehind(2400, 126, 2274, visible))
        for ((name, visible) in listOf("closed" to 1800, "open" to 1533)) assertFalse("freeform, $name", isPageBehind(1800, 0, 1800, visible))

        assertTrue("to landscape", isPageBehind(2400, 126, 1080 - 126, 1080))
        assertTrue("to portrait", isPageBehind(1080, 0, 2400, 1533))
        assertTrue("to the upper half", isPageBehind(2400, 126, 1155 - 126, 1155))
        assertTrue("to the whole screen", isPageBehind(1155, 0, 2400, 2274))
    }
}
