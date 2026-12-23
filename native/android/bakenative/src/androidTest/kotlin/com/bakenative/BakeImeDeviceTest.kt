package com.bakenative

import android.accessibilityservice.AccessibilityService
import android.app.AlertDialog
import android.app.Dialog
import android.app.UiAutomation
import android.graphics.Rect
import android.os.Build
import android.os.SystemClock
import android.util.Log
import android.view.Choreographer
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager.LayoutParams
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
    }

    /** Runs [change] while a field has the focus and no keyboard is open. Nothing may say that one is. */
    private fun withoutKeyboard(name: String, change: (ImeTestScreen) -> Unit) {
        for (mode in modes) {
            val screen = ImeTestScreen(mode)
            try {
                screen.main { assertTrue(screen.field.requestFocus()) }
                if (api < 30 && mode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING) assertEquals(1, screen.extraWindows())
                assertFalse("no keyboard at the start", screen.keyboardIsShown())
                val watch = EveryFrame(screen)
                screen.main { Choreographer.getInstance().postFrameCallback(watch) }
                change(screen)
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
    fun hidingAndShowingTheBarsIsNoKeyboard() = withoutKeyboard("bars") { screen ->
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
    fun turningTheScreenIsNoKeyboard() = withoutKeyboard("rotation") { screen ->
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

    private fun split(screen: ImeTestScreen) {
        val automation = screen.instrumentation.uiAutomation
        val full = screen.read { screen.decor.height }
        fun toggle() = assertTrue(automation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_TOGGLE_SPLIT_SCREEN))
        toggle()
        screen.waitFor("the screen is split") { screen.activity.isInMultiWindowMode && screen.decor.height < full }
        SystemClock.sleep(1000)
        toggle()
        screen.waitFor("the page has the whole screen again") { !screen.activity.isInMultiWindowMode && screen.decor.height == full }
    }

    @Test
    fun aKeyboardThatIsAlreadyOpenIsReportedWhenAFieldGetsTheFocus() {
        for (mode in modes) {
            val screen = ImeTestScreen(mode)
            try {
                screen.openKeyboard(screen.hostField)
                note("already open mode=$mode, field of the host: open=${screen.read { screen.isOpen() }} events=${screen.events}")
                screen.openKeyboard(screen.field)
                screen.waitFor("mode $mode: open") { screen.isOpen() && screen.root.imeBottomInsetPx > 0 }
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
        for (mode in modes) for (ours in listOf(true, false)) {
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
                        field.requestFocus()
                        show()
                    }
                }
                screen.waitFor("$name: the dialog has the focus") { dialog.window!!.decorView.hasWindowFocus() }
                screen.waitForKeyboard(true)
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
                val after = screen.read { screen.events.map { it.first } }
                note("$name, dialog closed: events=$after")
                if (api < 30) assertTrue("$name: $after", after.count { it == "didHide" } <= 1 && "didShow" !in after)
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
        for ((name, end) in ends) {
            val screen = ImeTestScreen(LayoutParams.SOFT_INPUT_ADJUST_NOTHING)
            try {
                var target = screen.field
                if (name == "dialog") {
                    target = screen.openInDialog(sheet = false)
                }
                screen.openKeyboard(target)
                assertEquals("$name: while it is open", if (api < 30) 1 else 0, screen.extraWindows())
                end(screen)
                SystemClock.sleep(1500)
                // The page's own field may have the focus again after the dialog, with a window of its own until it is left.
                if (name == "dialog") screen.main { screen.hostField.requestFocus() }
                SystemClock.sleep(500)
                assertEquals("$name: afterwards", 0, screen.extraWindows())
            } finally {
                if (!screen.activity.isDestroyed) screen.close()
            }
            SystemClock.sleep(500)
            assertEquals("$name: after the activity", 0, screen.extraWindows())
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
            note("sheet with the keyboard: ${state()} at=$open field to $fieldBottom keyboard from $keyboardTop extra=${screen.extraWindows()}")
            assertTrue("the user sees the field: it ends at $fieldBottom, the keyboard starts at $keyboardTop", fieldBottom <= keyboardTop)
            assertTrue("the sheet is above the keyboard: $open, before $closed", open.last < closed.last)
            assertEquals("a floating sheet needs no extra window", 0, screen.extraWindows())
            assertFalse("open with height 0 below Android 11", api < 30 && screen.read { screen.isOpen() && screen.height() == 0 })

            screen.back()
            screen.waitForKeyboard(false)
            note("sheet after the first Back: ${state()} at=${position()}")
            assertTrue("the first Back closes only the keyboard", screen.read { screen.root.sheetState.dialog?.isShowing == true })
            assertEquals("the sheet is back at its place", closed, position())
            screen.back()
            screen.waitFor("the second Back closes the sheet") { screen.root.sheetState.dialog == null }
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
                web.settings.javaScriptEnabled = true
                web.webViewClient = object : WebViewClient() {
                    override fun onPageFinished(view: WebView, url: String?) {
                        loaded = true
                    }
                }
                screen.root.pageScrollView.addView(web)
                val spec = { size: Int -> View.MeasureSpec.makeMeasureSpec(size, View.MeasureSpec.EXACTLY) }
                web.measure(spec(800), spec(600))
                web.layout(0, 200, 800, 800)
                web.loadData(PAGE, "text/html", "utf-8")
            }
            screen.waitFor("the page of the WebView is loaded", 20_000) { loaded }
            SystemClock.sleep(1000)
            /** What the page itself knows: its size, the field's place, what is under each tap, and every event it got. */
            fun page(moment: String) {
                var said: String? = null
                screen.main { web.evaluateJavascript(STATE) { said = it } }
                val answered = screen.comes(3000) { said != null }
                val view = screen.read {
                    val at = IntArray(2).also(web::getLocationOnScreen)
                    val seen = Rect().also(web::getGlobalVisibleRect)
                    "at=${at.toList()} size=${web.width}x${web.height} visible=$seen focus=${web.hasFocus()} window=${web.hasWindowFocus()} layoutRequested=${web.isLayoutRequested}"
                }
                note("probe $moment: $view page=${if (answered) said else "NO ANSWER in 3 s"}")
            }
            fun tap(part: Double) {
                val at = IntArray(2)
                val y = screen.read { web.getLocationOnScreen(at); at[1] + (web.height * part).toInt() }
                page("before the tap at ${at[0] + 200},$y")
                val output = screen.shell("input tap ${at[0] + 200} $y")
                SystemClock.sleep(1000)
                page("1 s after it (input said '${output.trim()}')")
            }
            tap(0.25)
            screen.waitFor("the WebView has the focus") { web.hasFocus() }
            assertFalse("no keyboard for a text", screen.keyboardIsShown())
            tap(0.75)
            if (!screen.keyboardIsShown()) {
                SystemClock.sleep(7000)
                page("8 s after it, keyboard=${screen.keyboardIsShown()}")
            }
            screen.waitForKeyboard(true)
            val (open, height) = screen.read { screen.isOpen() to screen.height() }
            note("field in a focused WebView: open=$open height=$height events=${screen.events}")
            assertEquals("open", api >= 30, open)
            assertEquals("has a height", api >= 30, height > 0)
        } finally {
            screen.close()
        }
    }

    private companion object {
        const val PAGE = "<body style='margin:0'><div style='height:50vh'>Text</div>" +
            "<input style='display:block;width:100%;height:50vh;box-sizing:border-box'></body>" +
            "<script>window.got=[];for(const n of ['pointerdown','pointerup','pointercancel','click','focusin','focusout','resize'])" +
            "addEventListener(n,e=>got.push([Math.round(performance.now()),n,e.target.tagName||'window',Math.round(e.clientX||0),Math.round(e.clientY||0)].join(' ')),true)</script>"
        const val STATE = "(()=>{const b=document.querySelector('input').getBoundingClientRect();return [Math.round(performance.now()),document.readyState," +
            "innerWidth+'x'+innerHeight,'dpr '+devicePixelRatio,'field '+[b.left,b.top,b.right,b.bottom].map(Math.round),'active '+document.activeElement.tagName,got.join('; ')].join(' | ')})()"
    }
}
