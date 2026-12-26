package com.bakenative

import android.app.Activity
import android.graphics.Insets
import android.graphics.Rect
import android.os.Build
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsAnimation
import android.view.animation.LinearInterpolator
import android.widget.EditText
import android.widget.FrameLayout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer
import java.time.Duration

/**
 * A Modal comes while the keyboard is open for the page. It is a window of its own and takes the focus, so Android closes the
 * keyboard. The law: when the system has told both windows and both were drawn, the page knows the keyboard as it is, in
 * whatever order the messages came. What the system says is put in by hand; that a device says it is for a device test.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = WINDOW_400_BY_800)
class KeyboardUnderAModalTest {
    private val activity: Activity = visibleActivity().get()
    private val decor = activity.window.decorView as ViewGroup
    private val events = mutableListOf<Pair<String, Int>>()

    /** What each window was told last. */
    private val told = HashMap<View, Int>()

    /** False: as a window that is not edge-to-edge, which keeps the insets of the keyboard for itself. */
    private var pageGetsInsets = true
    private var page = Rect(0, 0, 400, 800)
    private lateinit var root: BakeNativeRootView

    @Before
    fun framesComeWithTheClock() {
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(FRAME)
    }

    @After
    fun close() = root.destroy()

    private fun openPage() {
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.imeState.keyboardEventForTest = { state, overlap -> events += state to overlap }
        root.imeState.movement.animationsAreOn = { false }
        root.imeState.below30.layOutAgain = {
            root.reportImeBelow30(it)
            true
        }
        // The Modal's window has adjustNothing and hears nothing below API 30. The page's window and the extra one do.
        root.imeState.below30.visibleBottom = VisibleBottom { if (it === modalWindow()) 800 else 800 - (told[it] ?: told[modalWindow()] ?: 0) }
        // First, because in this window the views before it would use up the insets of the keyboard.
        val place = FrameLayout.LayoutParams(page.width(), page.height(), Gravity.TOP or Gravity.LEFT)
        place.setMargins(page.left, page.top, 0, 0)
        decor.addView(root, 0, place)
        listenAs(decor)
        val field = EditText(activity)
        root.pageScrollView.addView(field)
        decor.layout(0, 0, 400, 800)
        root.layout(page.left, page.top, page.right, page.bottom)
        field.layout(0, 0, 200, 40)
        assertTrue(field.requestFocus())
        tell(decor, KEYBOARD)
        draw()
        assertEquals("SETUP: the page's keyboard is open", listOf("didShow" to page.bottom - (800 - KEYBOARD)), events)
        events.clear()
    }

    private fun modalWindow(): View? = root.modalState.dialog?.window?.decorView

    /** Robolectric has no keyboard, so whenever insets come to a window, those of [told] are put in their place. */
    private fun listenAs(window: View) {
        if (Build.VERSION.SDK_INT < 30) return
        window.setOnApplyWindowInsetsListener { v, _ ->
            val insets = insets(told[v] ?: 0)
            setViewRootWindowInsets(v, insets)
            if (v !== decor || pageGetsInsets) insets else WindowInsets.Builder().build()
        }
    }

    private fun insets(height: Int) = WindowInsets.Builder()
        .setInsets(WindowInsets.Type.ime(), Insets.of(0, 0, 0, height)).setVisible(WindowInsets.Type.ime(), height > 0).build()

    /** The Modal's window exists from the first frame on. Until then Android has not closed the keyboard: both have it. */
    private fun openModal(): BakeTextInput {
        val panel = BakeModalView(activity)
        val field = BakeTextInput(activity)
        panel.addView(field)
        panel.applyFrame(0, 0, 400, 800)
        root.presentOrUpdateModalDialog(panel, 0)
        val window = checkNotNull(modalWindow()) { "SETUP: no Modal" }
        told[window] = KEYBOARD
        listenAs(window)
        frames(3)
        window.layout(0, 0, 400, 800)
        field.layout(0, 0, 200, 40)
        if (Build.VERSION.SDK_INT < 30) tellWindow(window, insetsBelow30(Rect(), Rect()))
        return field
    }

    private fun tell(window: View, height: Int) {
        told[window] = height
        if (Build.VERSION.SDK_INT >= 30) window.dispatchApplyWindowInsets(insets(height))
    }

    /** Android lays out and draws each window that was told something. */
    private fun draw() {
        for (window in listOfNotNull(decor, modalWindow())) {
            BakeImeWindow.of(window)?.view?.let {
                it.layout(0, 0, 1, 800)
                it.viewTreeObserver.dispatchOnGlobalLayout()
            }
            window.viewTreeObserver.dispatchOnGlobalLayout()
            window.viewTreeObserver.dispatchOnPreDraw()
        }
        frames(3)
    }

    private fun frames(count: Int) = repeat(count) { shadowOf(Looper.getMainLooper()).idleFor(FRAME) }

    /** The last end that the page heard, and what it gets when it asks. */
    private fun known() = Triple(
        events.lastOrNull { it.first.startsWith("did") }, root.handleKeyboardModuleCallTyped("isVisible"),
        (root.handleKeyboardModuleCallTyped("getHeight") as Number).toInt(),
    )

    private fun closedByTheModal(modalIsToldFirst: Boolean = false) {
        openModal()
        val windows = listOfNotNull(decor, modalWindow())
        for (window in if (modalIsToldFirst) windows.reversed() else windows) tell(window, 0)
        draw()
        assertEquals("the Modal is open: $events", CLOSED, known())
        assertEquals("told once: $events", 1, events.count { it.first == "didHide" })
    }

    @Test
    fun aModalThatClosesTheKeyboardTellsThePage() {
        openPage()
        closedByTheModal()
    }

    @Test
    fun soItDoesWhenItsWindowIsToldFirst() {
        openPage()
        closedByTheModal(modalIsToldFirst = true)
    }

    @Test
    fun soItDoesInAWindowThatKeepsTheInsets() {
        pageGetsInsets = false
        openPage()
        closedByTheModal()
    }

    @Test
    fun aFieldInTheModalOpensItAgainAndTheClosingModalClosesIt() {
        for (keyboardGoesFirst in listOf(true, false)) {
            events.clear()
            if (!::root.isInitialized) openPage() else reopen()
            val field = openModal()
            for (window in listOfNotNull(decor, modalWindow())) tell(window, 0)
            draw()
            assertEquals("the Modal is open: $events", CLOSED, known())
            assertTrue(field.requestFocus())
            frames(3)
            for (window in listOfNotNull(decor, modalWindow())) tell(window, KEYBOARD)
            draw()
            assertEquals("the Modal's field has it: $events", OPEN, known())
            val close = listOf({ tell(decor, 0); draw() }, { root.dismissModalDialog(clearNativeViewport = false); draw() })
            for (step in if (keyboardGoesFirst) close else close.reversed()) step()
            assertEquals("the Modal has gone, keyboard first: $keyboardGoesFirst: $events", CLOSED, known())
        }
    }

    private fun reopen() {
        tell(decor, KEYBOARD)
        draw()
        assertEquals("SETUP: the page's keyboard is open again", OPEN, known())
        events.clear()
    }

    /**
     * Android can still animate the keyboard out of the page's window, which had it, and tells the Modal's window at another
     * moment. It gives a window the last insets between prepare and start. Below API 30 no such animation exists.
     */
    @Test
    @Config(sdk = [34])
    fun theOrderOfTheTwoWindowsDoesNotMatter() = inEveryOrder(drawnBetween = false)

    @Test
    @Config(sdk = [34])
    fun norDoesItWhenAFrameIsDrawnAfterEachMessage() = inEveryOrder(drawnBetween = true)

    /** A card from y = 100 to 650: the keyboard covers its last 150 px. The Modal over it fills the window. */
    @Test
    @Config(sdk = [34])
    fun norDoesItForACardInTheWindow() {
        page = Rect(50, 100, 350, 650)
        inEveryOrder(drawnBetween = false)
    }

    private fun inEveryOrder(drawnBetween: Boolean) {
        val wrong = (0..5).mapNotNull { at ->
            openPage()
            openModal()
            val modal = checkNotNull(modalWindow())
            val hide = WindowInsetsAnimation(WindowInsets.Type.ime(), LinearInterpolator(), 160)
            val steps = mutableListOf(
                "prepare" to { root.dispatchWindowInsetsAnimationPrepare(hide) },
                "page told" to { tell(decor, 0) },
                "start" to {
                    root.dispatchWindowInsetsAnimationStart(hide, WindowInsetsAnimation.Bounds(Insets.NONE, Insets.of(0, 0, 0, KEYBOARD)))
                    Unit
                },
                "progress" to {
                    root.dispatchWindowInsetsAnimationProgress(insets(KEYBOARD / 2), listOf(hide))
                    Unit
                },
                "end" to { root.dispatchWindowInsetsAnimationEnd(hide) },
            )
            steps.add(at, "Modal told" to { tell(modal, 0) })
            for ((_, step) in steps) {
                step()
                if (drawnBetween) draw()
            }
            repeat(2) { draw() }
            val order = steps.joinToString { it.first }
            val complaint = "$order: $events, then ${known()}".takeIf { known() != CLOSED || !heardOneClose() }
            root.dismissModalDialog(clearNativeViewport = false)
            // A page of its own for each order: one that got stuck must not decide about the next.
            decor.removeView(root)
            root.destroy()
            told.clear()
            events.clear()
            complaint
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    /** One end, alone or after one start of the same movement. */
    private fun heardOneClose() = events.map { it.first }.filter { it != "move" } in listOf(listOf("didHide"), listOf("willHide", "didHide"))

    private companion object {
        const val KEYBOARD = 300
        val FRAME: Duration = Duration.ofMillis(16)
        val CLOSED = Triple("didHide" to 0, false, 0)
        val OPEN = Triple("didShow" to KEYBOARD, true, KEYBOARD)
    }
}
