package com.bakenative

import android.graphics.Insets
import android.graphics.Rect
import android.os.Build
import android.os.Looper
import android.view.DisplayCutout
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager.LayoutParams
import android.widget.EditText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.robolectric.Shadows.shadowOf
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter

/**
 * What the system knows of the screen, or of the part of it that the page's task has. All numbers are px from the top.
 *
 * "Measured" is an Android 9 emulator of 1080 x 2400 px with a bar of 126 px and a keyboard that starts at 1533, "read" is
 * PhoneWindowManager.layoutWindowLw and WindowState.computeFrameLw of Android 9. Android 10 has the same in
 * DisplayPolicy.layoutWindowLw: read, not measured.
 */
internal data class ImeScreen(
    val name: String,
    val width: Int,
    val height: Int,
    /** The part of the bottom edge that the bar has now. Measured: 0 in landscape, where it is at the side, and while it is hidden. */
    val bar: Int,
    /** From the bottom edge, with the bar in it. 0 while it is closed. */
    val keyboard: Int,
    /** Measured: a hidden bar stays in the stable insets of both windows. */
    val stableBar: Int = bar,
    val pageTop: Int = 0,
    /** Measured: the page goes behind the bar, and in the upper half of a split screen it ends where its task ends. */
    val pageEnd: Int = height,
    /**
     * Where the extra window ends. Read: FLAG_LAYOUT_IN_SCREEN alone gives it the restricted screen, and a task that is not the
     * whole screen cuts it. Measured: 2274 with the bar, 2400 with a hidden one, 1080 in landscape, 1155 in the upper half.
     */
    val extraEndIfOther: Int? = null,
) {
    val extraEnd get() = extraEndIfOther ?: minOf(pageEnd, height - bar)
    private val keyboardTop get() = height - keyboard
    private fun coveredBy(top: Int, end: Int) = maxOf(end - top, 0)

    /** Measured, page with adjustNothing or adjustPan: 126 with the bar, else 0. */
    val pageBar get() = coveredBy(height - bar, pageEnd)
    val pageStable get() = coveredBy(height - stableBar, pageEnd)

    /** Measured: 0 with the bar, 126 with a hidden one. */
    val extraStable get() = coveredBy(height - stableBar, extraEnd)

    /** What the page has to be told: how far the keyboard reaches into its window, or 0. The bar alone is no keyboard. */
    val truth get() = coveredBy(keyboardTop, pageEnd).takeIf { it > pageBar } ?: 0

    /**
     * Measured with adjustPan: 2400 - 1533. Measured with adjustNothing: only the bar is in it, but while the bar is hidden
     * the keyboard is in it, 2400 - 1533.
     */
    fun pageVisibleInset(mode: Int) =
        if (mode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING && bar == stableBar) pageBar else maxOf(pageBar, coveredBy(keyboardTop, pageEnd))

    /** Read: only adjustResize has the keyboard in the content insets. */
    fun pageSystemInset(mode: Int) = if (mode == LayoutParams.SOFT_INPUT_ADJUST_RESIZE) pageVisibleInset(mode) else pageBar

    /** Measured: 741 with the keyboard and the bar, 560 in landscape. Its system inset is 0 in every state. */
    val extraVisibleInset get() = coveredBy(keyboardTop, extraEnd)
}

internal class ImeCase(val name: String, val mode: Int, val states: List<ImeScreen>, val extraFirst: Boolean)

/** The page's window and the extra one, each with the size and insets that it was told last. */
internal class ImePhone(private val case: ImeCase) {
    val controller = visibleActivity()
    private val decor = controller.get().window.decorView as ViewGroup
    private val told = HashMap<View, ImeScreen>()
    private var toAnswer: View? = null
    private var posted: Runnable? = null
    private var isInLayout = false
    var now = case.states.first()
        private set
    var refuses = false
    var asked = 0

    /** Of these, the ones to the window with the page, which belongs to the host app. */
    var askedPage = 0

    /** Not a known phone: a layout of the window with the page brings nothing new. */
    var pageStaysBehind = false
    var reads = 0

    /** Runs before the system answers for the window with the page. */
    var beforeDecorAnswers: (() -> Unit)? = null
    val events = mutableListOf<Pair<String, Int>>()
    val root: BakeNativeRootView
    val field: EditText

    init {
        val activity = controller.get()
        activity.window.setSoftInputMode(case.mode)
        root = try {
            BakeNativeRootView.skipNativeInitForTest = true
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.imeState.keyboardEventForTest = { state, overlap -> events += state to overlap }
        root.imeState.below30.run {
            animationsAreOn = { false }
            // Until the windows are attached and laid out by Robolectric, nothing covers them.
            visibleBottom = VisibleBottom { decor.height }
            post = { _, action -> posted = action }
            layOutAgain = {
                if (it === decor && extra() != null) assertFalse("asked from inside a layout", isInLayout)
                asked++
                if (it === decor) askedPage++
                toAnswer = it.takeIf { !refuses }
                !refuses
            }
        }
        decor.addView(root)
        field = EditText(activity)
        root.pageScrollView.addView(field)
        root.layout(0, 0, 400, 800)
        field.layout(0, 0, 200, 40)
        assertTrue(field.requestFocus())
        assertEquals(case.name, case.mode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING, extra() != null)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(case.name, emptyList<Any>(), events)
        root.imeState.below30.visibleBottom = VisibleBottom {
            reads++
            if (it === decor) beforeDecorAnswers?.invoke()
            visibleEnd(it)
        }
        tellAll()
        repeat(2) { frame() }
    }

    fun extra() = BakeImeWindow.of(decor)?.view

    fun windows() = listOfNotNull(decor, extra())

    /** Read, View.getWindowVisibleDisplayFrame: the display frame of now, less the visible insets of the last message. */
    private fun visibleEnd(window: View): Int {
        val last = told.getOrPut(window) { now }
        return if (window === decor) now.pageEnd - last.pageVisibleInset(case.mode) else now.extraEnd - last.extraVisibleInset
    }

    fun tell(window: View) {
        told[window] = now
        apply(window, now)
    }

    /** The extra window comes and goes with the focus. Robolectric lays its windows out with its own sizes, so they get the last ones again. */
    fun focus(on: Boolean) {
        if (on) field.requestFocus() else field.clearFocus()
        shadowOf(Looper.getMainLooper()).idle()
        for (window in windows()) apply(window, told.getOrPut(window) { now })
        extra()?.let(::layOut)
    }

    private fun apply(window: View, now: ImeScreen) {
        val isPage = window === decor
        val top = if (isPage) now.pageTop else 0
        insets(window, if (isPage) now.pageSystemInset(case.mode) else 0, if (isPage) now.pageStable else now.extraStable)
        ReflectionHelpers.setField(ReflectionHelpers.getField<Any>(window, "mAttachInfo"), "mWindowTop", top)
        window.layout(0, 0, if (isPage) now.width else 1, (if (isPage) now.pageEnd else now.extraEnd) - top)
        if (isPage) root.layout(0, 0, now.width, now.pageEnd - top)
    }

    fun tellExtra() = extra()?.let(::tell)

    fun tellPage() = tell(decor)

    fun layOut(window: View) {
        isInLayout = true
        window.viewTreeObserver.dispatchOnGlobalLayout()
        isInLayout = false
    }

    val hasPosted get() = posted != null

    /** Without the layout that a View asks for with new ones. */
    fun setDecorParams(params: LayoutParams) = ReflectionHelpers.setField(View::class.java, decor, "mLayoutParams", params)

    /** The main thread comes to what was posted. */
    fun runPosted() {
        val action = posted ?: return
        posted = null
        action.run()
    }

    /** Something lays the windows out. A window that asked for it gets what the system has by then. */
    fun frame(next: ImeScreen = now) {
        answer()
        now = next
        windows().forEach(::layOut)
    }

    /** The system tells the window that asked what it has by now. */
    private fun answer(): View? {
        runPosted()
        val window = toAnswer?.takeIf { it in windows() } ?: return null
        toAnswer = null
        if (window !== decor || !pageStaysBehind) tell(window)
        return window
    }

    /** Only the answer to our own question, and nothing when there is none. */
    fun followUp(): Boolean = answer()?.also(::layOut) != null

    /** The windows that the system still has to tell something, because their size or an inset has changed. */
    fun behind() = windows().filter { window ->
        val last = told.getOrPut(window) { now }
        if (window === decor) {
            last.width != now.width || last.pageTop != now.pageTop || last.pageEnd != now.pageEnd || last.pageStable != now.pageStable ||
                last.pageVisibleInset(case.mode) != now.pageVisibleInset(case.mode) || last.pageSystemInset(case.mode) != now.pageSystemInset(case.mode)
        } else {
            last.extraEnd != now.extraEnd || last.extraStable != now.extraStable || last.extraVisibleInset != now.extraVisibleInset
        }
    }

    fun becomes(screen: ImeScreen) {
        now = screen
        repeat(3) { frame() }
        val windows = windows()
        for (window in if (case.extraFirst) windows.reversed() else windows) {
            tell(window)
            repeat(2) { frame() }
        }
    }

    fun tellAll() = windows().forEach(::tell)

    fun systemHas(screen: ImeScreen) {
        now = screen
    }

    fun close() {
        root.destroy()
        controller.pause().stop().destroy()
    }

    private fun insets(window: View, system: Int, stable: Int) {
        val none = ClassParameter.from(Boolean::class.javaPrimitiveType, false)
        @Suppress("DEPRECATION")
        val insets = if (Build.VERSION.SDK_INT >= 29) {
            WindowInsets.Builder().setSystemWindowInsets(Insets.of(0, 0, 0, system)).setStableInsets(Insets.of(0, 0, 0, stable)).build()
        } else {
            // Android 9 has no builder.
            ReflectionHelpers.callConstructor(
                WindowInsets::class.java, ClassParameter.from(Rect::class.java, Rect(0, 0, 0, system)),
                ClassParameter.from(Rect::class.java, null), ClassParameter.from(Rect::class.java, Rect(0, 0, 0, stable)), none, none,
                ClassParameter.from(DisplayCutout::class.java, null),
            )
        }
        val attachInfo = ReflectionHelpers.getField<Any>(window, "mAttachInfo")
        ReflectionHelpers.setField(ReflectionHelpers.getField<Any>(attachInfo, "mViewRootImpl"), "mLastWindowInsets", insets)
    }
}
