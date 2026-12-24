package com.bakenative

import android.accessibilityservice.AccessibilityService
import android.app.AlertDialog
import android.app.Dialog
import android.app.UiAutomation
import android.os.Build
import android.text.InputType
import android.os.SystemClock
import android.util.Log
import android.view.Choreographer
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager.LayoutParams
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/**
 * The keyboard with the real window manager and the real keyboard, for Android 9 and 10. The tests also run on newer
 * versions, where the insets report: what they log there (tag ImeDevice) is the reference. A device needs a
 * navigation bar with buttons.
 */
class BakeImeDeviceTest {
    private val modes = listOf(
        LayoutParams.SOFT_INPUT_ADJUST_NOTHING, LayoutParams.SOFT_INPUT_ADJUST_PAN, LayoutParams.SOFT_INPUT_ADJUST_RESIZE,
    )
    private val api = Build.VERSION.SDK_INT

    private fun note(text: String) = Log.i(ImeTestScreen.TAG, "api=$api $text")

    /** Lays the page out in every frame, so that a size the page and the system disagree about is seen too. */
    private class EveryFrame(private val screen: ImeTestScreen) : Choreographer.FrameCallback {
        var frames = 0
        var open = 0
        private var running = true

        override fun doFrame(time: Long) {
            if (!running) return
            frames++
            if (screen.root.imeBottomInsetPx > 0) open++
            screen.root.requestLayout()
            Choreographer.getInstance().postFrameCallback(this)
        }

        fun stop() {
            running = false
        }

        /** Waits until the page has been drawn [count] times more, so that a state was really on the screen. */
        fun draw(count: Int, state: String) {
            val from = screen.read { frames }
            screen.waitFor("$count frames $state") { frames >= from + count }
        }
    }

    /** The plain case, three times with each mode: the page is told the part that the keyboard covers, and that it has gone. */
    @Test
    fun openingAndClosingTheKeyboardIsTold() = openAndClose("plain")

    /** The root ends at the end of the screen. A page that sets nothing keeps to the safe area, so the part behind the bar does not count. */
    @Test
    fun aPageBehindTheBarIsToldThePartAboveTheBar() = openAndClose("behind the bar, safe area", toTheEnd = true)

    /** The same root, but the page uses all of it: the keyboard covers the bar's height more. */
    @Test
    fun aPageThatIgnoresTheSafeAreaIsToldThePartBehindTheBarToo() = openAndClose("behind the bar, all of it", toTheEnd = true, ignores = true)

    @Test
    fun aPageWithAHiddenBarIsToldAllOfTheKeyboard() = withoutTheFullScreenMessage {
        openAndClose("hidden bar", toTheEnd = true, ignores = true, hidden = true)
    }

    @Suppress("DEPRECATION")
    private fun openAndClose(kind: String, toTheEnd: Boolean = false, ignores: Boolean = false, hidden: Boolean = false) = everyCase(modes) { mode ->
        val screen = ImeTestScreen(mode)
        try {
            if (toTheEnd) screen.goBehindTheBar(ignores, hidden)
            if (hidden && api < 30) screen.recordHeights()
            repeat(3) { round ->
                val name = "$kind mode=$mode round=$round"
                screen.main { screen.events.clear(); screen.times.clear() }
                screen.openKeyboard(screen.field)
                screen.waitUntilQuiet()
                val times = screen.read { screen.times.toList() }
                note("$name times: ${times.map { (what, px, at) -> "$what $px +${at - times[0].at}" }}")
                screen.hasWindows("$name open", ImeTestScreen.ACTIVITY, screen.extraOfPage)
                val keyboardTop = screen.keyboardTop()
                val (rootEnd, screenEnd, bar) = screen.read { Triple(screen.rootEnd(), screen.decor.height, screen.decor.rootWindowInsets.stableInsetBottom) }
                val pageEnd = if (ignores) rootEnd else minOf(rootEnd, screenEnd - bar)
                val covered = maxOf(0, pageEnd - keyboardTop)
                note("$name open: root to $rootEnd, page to $pageEnd, screen to $screenEnd, bar=$bar, keyboard from $keyboardTop, covered=$covered height=${screen.read { screen.height() }} events=${screen.read { screen.events.toList() }}")
                // With adjustResize the window decides whether the root keeps its height, so that is only logged.
                if (toTheEnd && mode != LayoutParams.SOFT_INPUT_ADJUST_RESIZE) assertEquals("$name: the root's end", screenEnd, rootEnd)
                assertTrue("$name: open", screen.read { screen.isOpen() })
                assertEquals("$name: covered", "didShow" to covered, screen.read { screen.events.last() })
                screen.back()
                screen.waitForKeyboard(false)
                screen.hasWindows("$name closed", ImeTestScreen.ACTIVITY, screen.extraOfPage)
                val (open, height, events) = screen.read { Triple(screen.isOpen(), screen.height(), screen.events.toList()) }
                note("$name closed: open=$open height=$height events=$events")
                assertEquals("$name: closed", false to 0, open to height)
                val phases = events.map { it.first }.filter { it != "move" }
                if (api >= 30) return@repeat
                if (hidden) assertNull("$name: ${complaintAboutMovements(times, covered)}", complaintAboutMovements(times, covered))
                val movements = if (hidden) times.count { it.what == "willShow" } else 1
                assertEquals(name, List(movements) { listOf("willShow", "didShow") }.flatten() + listOf("willHide", "didHide"), phases)
            }
        } finally {
            screen.close()
        }
    }

    /** The library is made to see 63 px more than Android has, and the check of the test above has to find that. Not with adjustResize: there the height comes in an inset. */
    @Test
    fun aHeightThatAndroidDidNotGiveIsFound() = withoutTheFullScreenMessage {
        assumeTrue("Android 9 and 10", api < 30)
        everyCase(modes - LayoutParams.SOFT_INPUT_ADJUST_RESIZE) { mode ->
            val screen = ImeTestScreen(mode)
            try {
                screen.goBehindTheBar(ignores = true, hidden = true)
                screen.recordHeights()
                screen.openKeyboard(screen.field)
                screen.waitUntilQuiet()
                // As this test itself reads them from Android, which can give 63 px more itself at the first opening. So the
                // false height is above all of them.
                val heights = screen.read { screen.times.filter { it.what == ImeTime.HEIGHT }.map { it.px } }
                val right = heights.last()
                val wrong = heights.max() + 63
                fun complaint() = screen.read { complaintAboutMovements(screen.times.toList(), right) }
                assertNull("mode $mode: before", complaint())
                val below30 = screen.root.imeState.below30
                val real = below30.visibleBottom
                fun see(bottom: VisibleBottom) {
                    screen.main { below30.visibleBottom = bottom; screen.root.reportImeBelow30(screen.decor) }
                    SystemClock.sleep(1000)
                    screen.waitUntilQuiet()
                }
                see { screen.decor.height - wrong }
                see(real)
                note("false height mode=$mode: ${complaint()}, events=${screen.read { screen.events.toList() }}")
                assertEquals("mode $mode", "Android never gave $wrong", complaint())
            } finally {
                screen.close()
            }
        }
    }

    /** Runs [change] while a field has the focus and no keyboard is open. Nothing may say that one is. */
    private fun withoutKeyboard(name: String, change: (ImeTestScreen, EveryFrame) -> Unit) {
        everyCase(modes) { mode ->
            val screen = ImeTestScreen(mode)
            try {
                screen.main { assertTrue(screen.field.requestFocus()) }
                screen.hasWindows("$name mode=$mode", ImeTestScreen.ACTIVITY, screen.extraOfPage)
                assertFalse("no keyboard at the start", screen.keyboardIsShown())
                val watch = EveryFrame(screen)
                screen.main { Choreographer.getInstance().postFrameCallback(watch) }
                change(screen, watch)
                SystemClock.sleep(500)
                screen.main { watch.stop() }
                note("$name mode=$mode frames=${watch.frames} open=${watch.open} events=${screen.events}")
                assertFalse("no keyboard at the end", screen.keyboardIsShown())
                assertTrue("frames were drawn", watch.frames > 30)
                assertEquals("$name, mode $mode: frames with an open keyboard", 0, watch.open)
                assertEquals("$name, mode $mode", emptyList<Any>(), screen.events.filter { it.first != "didHide" })
            } finally {
                screen.close()
            }
        }
    }

    @Suppress("DEPRECATION")
    @Test
    fun hidingAndShowingTheBarsIsNoKeyboard() = withoutKeyboard("bars") { screen, _ ->
        val bar = screen.read { screen.decor.rootWindowInsets.systemWindowInsetBottom }
        assertTrue("the device has a navigation bar", bar > 0)
        repeat(3) {
            screen.main {
                screen.decor.systemUiVisibility = View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_FULLSCREEN or
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            }
            screen.waitFor("the bar has gone") { screen.decor.rootWindowInsets.systemWindowInsetBottom == 0 }
            SystemClock.sleep(500)
            screen.main { screen.decor.systemUiVisibility = 0 }
            screen.waitFor("the bar is back") { screen.decor.rootWindowInsets.systemWindowInsetBottom == bar }
            SystemClock.sleep(500)
        }
    }

    @Test
    fun turningTheScreenIsNoKeyboard() = withoutKeyboard("rotation") { screen, _ ->
        val automation = screen.instrumentation.uiAutomation
        val portrait = screen.read { screen.decor.height > screen.decor.width }
        try {
            repeat(3) {
                assertTrue(automation.setRotation(UiAutomation.ROTATION_FREEZE_90))
                screen.waitFor("turned") { (screen.decor.height > screen.decor.width) != portrait }
                SystemClock.sleep(500)
                assertTrue(automation.setRotation(UiAutomation.ROTATION_FREEZE_0))
                screen.waitFor("turned back") { (screen.decor.height > screen.decor.width) == portrait }
                SystemClock.sleep(500)
            }
        } finally {
            automation.setRotation(UiAutomation.ROTATION_UNFREEZE)
        }
    }

    @Test
    fun splittingTheScreenIsNoKeyboard() {
        assumeTrue("the action to split the screen is for Android 9 and 10 here", api < 30)
        withoutKeyboard("split", ::split)
    }

    private fun split(screen: ImeTestScreen, watch: EveryFrame) {
        val automation = screen.instrumentation.uiAutomation
        val full = screen.read { screen.decor.height }
        fun toggle() = assertTrue(automation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_TOGGLE_SPLIT_SCREEN))
        toggle()
        screen.waitFor("the screen is split") { screen.activity.isInMultiWindowMode && screen.decor.height < full }
        watch.draw(20, "in the split screen")
        assertTrue("still split", screen.read { screen.activity.isInMultiWindowMode && screen.decor.height < full })
        toggle()
        screen.waitFor("the page has the whole screen again") { !screen.activity.isInMultiWindowMode && screen.decor.height == full }
        watch.draw(20, "on the whole screen again")
    }

    @Test
    fun aKeyboardThatIsAlreadyOpenIsReportedWhenAFieldGetsTheFocus() {
        everyCase(modes) { mode ->
            val screen = ImeTestScreen(mode)
            try {
                screen.openKeyboard(screen.hostField)
                screen.hasWindows("already open mode=$mode, field of the host", ImeTestScreen.ACTIVITY)
                note("already open mode=$mode, field of the host: open=${screen.read { screen.isOpen() }} events=${screen.events}")
                screen.openKeyboard(screen.field)
                screen.waitFor("mode $mode: open") { screen.isOpen() && screen.root.imeBottomInsetPx > 0 }
                screen.hasWindows("already open mode=$mode, our field", ImeTestScreen.ACTIVITY, screen.extraOfPage)
                note("already open mode=$mode, our field: height=${screen.read { screen.height() }} events=${screen.events}")
                // This window does not go behind the bars, so with adjustResize the page ends at the keyboard: open, covered by nothing.
                val height = screen.read { screen.height() }
                if (mode == LayoutParams.SOFT_INPUT_ADJUST_RESIZE) assertEquals("the page ends at the keyboard", 0, height)
                else assertTrue("mode $mode: covers the page", height > 0)
                screen.back()
                screen.waitForKeyboard(false)
                screen.waitFor("mode $mode: closed") { !screen.isOpen() && screen.height() == 0 }
            } finally {
                screen.close()
            }
        }
    }

    /**
     * Windows of the host on top of the page. The page is told what covers its window, whoever opened the keyboard, and losing the
     * focus alone says nothing. Below Android 11 one case is a known limit: adjustNothing, and no field of ours had the focus.
     */
    @Test
    fun theKeyboardOfAHostDialogIsReportedAndAnAlertIsNot() {
        everyCase(modes.flatMap { listOf(it to true, it to false) }) { (mode, ours) ->
            val name = "host dialog mode=$mode, our field has the focus=$ours"
            val screen = ImeTestScreen(mode)
            try {
                if (ours) {
                    screen.openKeyboard(screen.field)
                    screen.waitFor("$name: open") { screen.isOpen() }
                    SystemClock.sleep(500)
                } else {
                    screen.main {
                        val page = screen.root.parent as View
                        page.isFocusableInTouchMode = true
                        assertTrue(page.requestFocus())
                    }
                }
                val extra = screen.extraOfPage.takeIf { ours }
                screen.hasWindows("$name, before", ImeTestScreen.ACTIVITY, extra)
                val before = screen.read { screen.events.clear(); screen.isOpen() }
                val alert = screen.read { AlertDialog.Builder(screen.activity).setMessage("No field here").show() }
                screen.waitFor("$name: the alert has the focus") { !screen.decor.hasWindowFocus() }
                SystemClock.sleep(1000)
                screen.main { alert.dismiss() }
                screen.waitFor("$name: the page has the focus again") { screen.decor.hasWindowFocus() }
                SystemClock.sleep(1000)
                note("$name, alert: events=${screen.read { screen.events.toList() }}")
                if (api < 30) assertEquals("$name: an alert says nothing", emptyList<Any>(), screen.read { screen.events.toList() })
                assertEquals("$name: after the alert", before, screen.read { screen.isOpen() })

                val dialog = screen.read {
                    screen.events.clear()
                    Dialog(screen.activity).apply {
                        val field = EditText(screen.activity)
                        setContentView(field, ViewGroup.LayoutParams(600, LayoutParams.WRAP_CONTENT))
                        window!!.setSoftInputMode(LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE)
                        window!!.attributes = window!!.attributes.apply { title = ImeTestScreen.HOST_DIALOG }
                        field.requestFocus()
                        show()
                    }
                }
                screen.waitFor("$name: the dialog has the focus") { dialog.window!!.decorView.hasWindowFocus() }
                screen.waitForKeyboard(true)
                screen.hasWindows("$name, dialog", ImeTestScreen.ACTIVITY, ImeTestScreen.HOST_DIALOG, extra)
                val (open, events) = screen.read { screen.isOpen() to screen.events.map { it.first } }
                note("$name, dialog: open=$open events=${screen.read { screen.events.toList() }}")
                val isTold = ours || mode != LayoutParams.SOFT_INPUT_ADJUST_NOTHING
                if (api < 30) {
                    assertEquals("$name: open", isTold, open)
                    // A plain page on Android 9 hears nothing new when the keyboard goes over to the dialog. Android 14 says 0 for a moment.
                    if (ours || !isTold) assertEquals(name, emptyList<String>(), events)
                    else assertEquals("$name: $events", 1 to 0, events.count { it == "didShow" } to events.count { it == "didHide" })
                }
                screen.main { screen.events.clear(); dialog.dismiss() }
                screen.waitForKeyboard(false)
                screen.waitFor("$name: closed") { !screen.isOpen() && screen.height() == 0 }
                screen.hasWindows("$name, dialog closed", ImeTestScreen.ACTIVITY, extra)
                val after = screen.read { screen.events.map { it.first } }
                note("$name, dialog closed: events=$after")
                if (api < 30) assertTrue("$name: $after", after.count { it == "didHide" } <= 1 && "didShow" !in after)
            } finally {
                screen.close()
            }
        }
    }

    /**
     * The first time a field for digits gets the focus after one for letters, the keyboard can come up with the letters'
     * height and change it on the way. The second time it comes with its own. Each opening is one start and one end.
     */
    @Test
    fun aKeyboardThatChangesItsHeightOnTheWayUpIsOneMovement() {
        everyCase(modes) { mode ->
            val screen = ImeTestScreen(mode)
            try {
                for ((name, type) in listOf(
                    "letters" to InputType.TYPE_CLASS_TEXT, "digits after letters" to InputType.TYPE_CLASS_NUMBER,
                    "digits after digits" to InputType.TYPE_CLASS_NUMBER, "letters after digits" to InputType.TYPE_CLASS_TEXT,
                )) {
                    val times = screen.read {
                        screen.events.clear()
                        screen.field.inputType = type
                        val from = SystemClock.uptimeMillis()
                        mutableListOf<String>().also { list ->
                            screen.root.imeState.keyboardEventForTest = { state, overlap ->
                                screen.events += state to overlap
                                list += "$state $overlap +${SystemClock.uptimeMillis() - from}"
                            }
                        }
                    }
                    screen.openKeyboard(screen.field)
                    screen.hasWindows("on the way up mode=$mode $name", ImeTestScreen.ACTIVITY, screen.extraOfPage)
                    note("on the way up mode=$mode $name: ${screen.read { times.toList() }}")
                    val phases = screen.read { screen.events.map { it.first }.filter { it != "move" } }
                    if (api < 30) assertEquals("mode $mode, $name", listOf("willShow", "didShow"), phases)
                    screen.back()
                    screen.waitForKeyboard(false)
                    screen.main { screen.field.clearFocus() }
                }
            } finally {
                screen.close()
            }
        }
    }

    /**
     * To be sure of a change the host's window gets its own attributes again. A host without bars that keeps the screen on
     * keeps all of it: what the system has for the window, what the window has itself, and the bars. With adjustNothing the
     * extra window is asked in its place.
     */
    @Suppress("DEPRECATION")
    @Test
    fun anImmersiveHostKeepsItsFlagsAndBars() = withoutTheFullScreenMessage {
        everyCase(modes) { mode ->
            val screen = ImeTestScreen(mode)
            try {
                val bars = View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
                    View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                screen.main {
                    screen.decor.systemUiVisibility = bars
                    screen.root.keepScreenOn = true
                }
                screen.waitFor("the bars have gone") {
                    screen.decor.rootWindowInsets.run { systemWindowInsetBottom == 0 && systemWindowInsetTop == 0 }
                }
                SystemClock.sleep(1000)
                fun state() = screen.systemAttributes() + screen.read {
                    val own = screen.activity.window.attributes
                    " own flags=${own.flags} mode=${own.softInputMode} ui=${screen.decor.windowSystemUiVisibility} insets=" +
                        screen.decor.rootWindowInsets.run { listOf(systemWindowInsetTop, systemWindowInsetBottom, stableInsetTop, stableInsetBottom) }
                }
                var asked = 0
                val ask = screen.root.imeState.below30.layOutAgain
                screen.main {
                    screen.root.imeState.below30.layOutAgain = { window ->
                        if (window === screen.decor) asked++
                        ask(window)
                    }
                }
                fun askAndCompare(name: String): String {
                    val before = state()
                    screen.main { assertTrue(ask(screen.decor)) }
                    SystemClock.sleep(1000)
                    assertEquals("mode $mode, $name", before, state())
                    return before
                }
                val closed = askAndCompare("closed")
                note("immersive mode=$mode closed: $closed")
                screen.openKeyboard(screen.field)
                screen.hasWindows("immersive mode=$mode open", ImeTestScreen.ACTIVITY, screen.extraOfPage)
                note("immersive mode=$mode open: ${askAndCompare("open")} asked=$asked events=${screen.read { screen.events.toList() }}")
                screen.back()
                screen.waitForKeyboard(false)
                val phases = screen.read { screen.events.map { it.first }.filter { it != "move" } }
                note("immersive mode=$mode closed again: asked=$asked phases=$phases")
                assertEquals("mode $mode: as before the keyboard", closed, state())
                if (api >= 30) return@everyCase
                assertEquals("mode $mode", listOf("willShow", "didShow", "willHide", "didHide"), phases)
                if (mode == LayoutParams.SOFT_INPUT_ADJUST_PAN) assertTrue("the window was asked", asked > 0)
                else assertEquals("mode $mode: the window was asked", 0, asked)
            } finally {
                screen.close()
            }
        }
    }

    /** Every way a page can end while its keyboard is open. */
    @Test
    fun noWindowIsLeftBehind() {
        val ends = listOf<Pair<String, (ImeTestScreen) -> Unit>>(
            "blur" to { it.main { it.root.handleKeyboardModuleCallTyped("dismiss") } },
            "detach" to { it.main { (it.root.parent as ViewGroup).removeView(it.root) } },
            "dialog" to { it.main { it.root.dismissModalDialog(clearNativeViewport = false) } },
            "finish" to { it.close() },
        )
        everyCase(ends) { (name, end) ->
            val screen = ImeTestScreen(LayoutParams.SOFT_INPUT_ADJUST_NOTHING)
            try {
                var target = screen.field
                if (name == "dialog") {
                    target = screen.openInDialog(sheet = false)
                }
                screen.openKeyboard(target)
                screen.hasWindows("$name: while it is open", ImeTestScreen.ACTIVITY, ImeTestScreen.OUR_DIALOG.takeIf { name == "dialog" }, screen.extraOfPage)
                end(screen)
                SystemClock.sleep(1500)
                // The page's own field may have the focus again after the dialog, with a window of its own until it is left.
                if (name == "dialog") screen.main { screen.hostField.requestFocus() }
                SystemClock.sleep(500)
                screen.hasWindowsNow("$name: afterwards", ImeTestScreen.ACTIVITY.takeIf { name != "finish" })
            } finally {
                if (!screen.activity.isDestroyed) screen.close()
            }
            SystemClock.sleep(500)
            screen.hasWindowsNow("$name: after the activity")
            assertEquals(name, emptyList<String>(), screen.leakWarnings())
        }
    }

    /** A sheet of its content's height: the system moves it above the keyboard, so nothing covers it. */
    @Test
    fun aFloatingSheetMovesUpAndBackClosesTheKeyboardFirst() {
        val screen = ImeTestScreen(LayoutParams.SOFT_INPUT_ADJUST_NOTHING)
        try {
            val field = screen.openInDialog(sheet = true)
            val at = IntArray(2)
            fun position() = screen.read {
                val sheet = screen.root.sheetState.container!!
                sheet.getLocationOnScreen(at)
                at[1]..at[1] + sheet.height
            }
            fun state() = screen.read { "open=${screen.isOpen()} height=${screen.height()} events=${screen.events}" }
            val closed = position()
            note("sheet closed: ${state()} at=$closed")
            screen.openKeyboard(field)
            val open = position()
            val keyboardTop = screen.keyboardTop()
            val fieldBottom = screen.read {
                field.getLocationOnScreen(at)
                at[1] + field.height
            }
            note("sheet with the keyboard: ${state()} at=$open field to $fieldBottom keyboard from $keyboardTop")
            assertTrue("the user sees the field: it ends at $fieldBottom, the keyboard starts at $keyboardTop", fieldBottom <= keyboardTop)
            assertTrue("the sheet is above the keyboard: $open, before $closed", open.last < closed.last)
            // A floating sheet needs no extra window.
            screen.hasWindows("sheet with the keyboard", ImeTestScreen.ACTIVITY, ImeTestScreen.OUR_DIALOG)
            assertFalse("open with height 0 below Android 11", api < 30 && screen.read { screen.isOpen() && screen.height() == 0 })

            screen.back()
            screen.waitForKeyboard(false)
            note("sheet after the first Back: ${state()} at=${position()}")
            assertTrue("the first Back closes only the keyboard", screen.read { screen.root.sheetState.dialog?.isShowing == true })
            assertEquals("the sheet is back at its place", closed, position())
            screen.back()
            screen.waitFor("the second Back closes the sheet") { screen.root.sheetState.dialog == null }
            screen.hasWindows("sheet after the second Back", ImeTestScreen.ACTIVITY)
            note("sheet after the second Back: ${state()}")
        } finally {
            screen.close()
        }
    }

    /**
     * A known limit below Android 11, and what newer versions say. The WebView has the focus before its field has, so
     * no focus changes and no extra window opens.
     */
    @Test
    fun aFieldInAWebViewThatAlreadyHasTheFocus() {
        val screen = ImeTestScreen(LayoutParams.SOFT_INPUT_ADJUST_NOTHING)
        try {
            lateinit var web: WebView
            var loaded = false
            screen.main {
                web = WebView(screen.activity)
                web.settings.javaScriptEnabled = true // Only to ask the page which element has the focus.
                web.webViewClient = object : WebViewClient() {
                    override fun onPageFinished(view: WebView, url: String?) {
                        loaded = true
                    }
                }
                screen.root.pageScrollView.addView(web, ViewGroup.LayoutParams(800, 600))
                val spec = { size: Int -> View.MeasureSpec.makeMeasureSpec(size, View.MeasureSpec.EXACTLY) }
                web.measure(spec(800), spec(600))
                web.layout(0, 200, 800, 800)
                val half = (300 / screen.activity.resources.displayMetrics.density).toInt()
                web.loadData(page(half), "text/html", "utf-8")
            }
            screen.waitFor("the page of the WebView is loaded", 20_000) { loaded }
            SystemClock.sleep(1000)
            fun tap(part: Double) {
                val at = IntArray(2)
                val y = screen.read { web.getLocationOnScreen(at); at[1] + (web.height * part).toInt() }
                screen.shell("input tap ${at[0] + 200} $y")
                SystemClock.sleep(1000)
            }
            fun focused(): String? {
                var tag: String? = null
                screen.main { web.evaluateJavascript("document.activeElement.tagName") { tag = it } }
                screen.waitFor("the page answers") { tag != null }
                return tag
            }
            tap(0.25)
            screen.waitFor("the WebView has the focus") { web.hasFocus() }
            assertEquals("the text took no focus", "\"BODY\"", focused())
            assertFalse("no keyboard for a text", screen.keyboardIsShown())
            tap(0.75)
            assertEquals("the field has the focus", "\"INPUT\"", focused())
            screen.waitForKeyboard(true)
            screen.hasWindows("field in a focused WebView", ImeTestScreen.ACTIVITY)
            val (open, height) = screen.read { screen.isOpen() to screen.height() }
            note("field in a focused WebView: open=$open height=$height events=${screen.events}")
            assertEquals("open", api >= 30, open)
            assertEquals("has a height", api >= 30, height > 0)
        } finally {
            screen.close()
        }
    }

    private companion object {
        /**
         * A text above a field, each [half] CSS pixels high. Not in `vh`: in the WebView of this test that came out as
         * no height, and every tap missed the field.
         */
        fun page(half: Int) = "<body style='margin:0'><div style='height:${half}px'>Text</div>" +
            "<input style='display:block;width:100%;height:${half}px;box-sizing:border-box'></body>"
    }
}
