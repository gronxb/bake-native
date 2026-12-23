package com.bakenative

import android.accessibilityservice.AccessibilityService
import android.app.AlertDialog
import android.app.Dialog
import android.app.UiAutomation
import android.content.Intent
import android.os.Build
import android.os.ParcelFileDescriptor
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

    private fun ImeTestScreen.rootEnd(): Int {
        val at = IntArray(2)
        root.getLocationOnScreen(at)
        return at[1] + root.height
    }

    @Suppress("DEPRECATION")
    private fun ImeTestScreen.goBehindTheBar(ignores: Boolean, hidden: Boolean) {
        val behind = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        val away = View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        main {
            root.ignoresSafeArea = ignores
            decor.systemUiVisibility = if (hidden) behind or away else behind
        }
        waitFor("the page ends at the end of the screen, hidden bar=$hidden") {
            rootEnd() == decor.height && (decor.rootWindowInsets.systemWindowInsetBottom == 0) == hidden
        }
    }

    @Suppress("DEPRECATION")
    private fun openAndClose(kind: String, toTheEnd: Boolean = false, ignores: Boolean = false, hidden: Boolean = false) = everyCase(modes) { mode ->
        val screen = ImeTestScreen(mode)
        try {
            if (toTheEnd) screen.goBehindTheBar(ignores, hidden)
            repeat(3) { round ->
                val name = "$kind mode=$mode round=$round"
                screen.main { screen.events.clear() }
                screen.openKeyboard(screen.field)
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
                val (open, height, events) = screen.read { Triple(screen.isOpen(), screen.height(), screen.events.toList()) }
                note("$name closed: open=$open height=$height events=$events")
                assertEquals("$name: closed", false to 0, open to height)
                val phases = events.map { it.first }.filter { it != "move" }
                if (api < 30) assertEquals(name, listOf("willShow", "didShow", "willHide", "didHide"), phases)
            }
        } finally {
            screen.close()
        }
    }

    /** Only logs: what Android itself does with a mode that is set after the window has come. There is no BakeNative view in this window. */
    @Test
    fun logTheModeOfAWindowWithoutUs() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        fun shell(command: String) =
            ParcelFileDescriptor.AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command)).bufferedReader().use { it.readText() }
        everyCase(modes.flatMap { listOf(it to false, it to true) }) { (mode, early) ->
            val activity = instrumentation.startActivitySync(
                Intent(instrumentation.targetContext, ImeTestActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    .putExtra(ImeTestActivity.MODE, if (early) mode else -1),
            )
            fun log(step: String) {
                SystemClock.sleep(700)
                val system = shell("dumpsys window windows").split(Regex(" Window\\{\\S+ [^}]*ImeTestActivity\\}:")).last()
                    .substringAfter("mAttrs=", "").substringBefore("Requested w=")
                val adjust = Regex("adjust=(\\w+)").find(system)?.groupValues?.get(1)
                instrumentation.runOnMainSync { note("NOROOT mode=$mode early=$early [$step] system's adjust=$adjust own mode=${activity.window.attributes.softInputMode}") }
            }
            try {
                lateinit var view: View
                instrumentation.runOnMainSync {
                    view = View(activity)
                    activity.setContentView(view)
                }
                log("started")
                if (!early) instrumentation.runOnMainSync { activity.window.setSoftInputMode(mode) }
                log("mode set")
                instrumentation.runOnMainSync { view.visibility = View.GONE }
                log("a view is gone")
                instrumentation.runOnMainSync { view.visibility = View.VISIBLE }
                log("a view is visible")
                instrumentation.runOnMainSync { activity.windowManager.updateViewLayout(activity.window.decorView, activity.window.decorView.layoutParams) }
                log("own attributes again")
            } finally {
                instrumentation.runOnMainSync { activity.finish() }
                SystemClock.sleep(700)
            }
        }
    }

    /** Only logs, no keyboard: which insets reach the root, what it makes of them, and where the page's frame ends on the screen. */
    @Suppress("DEPRECATION")
    @Test
    fun logTheInsetsThatReachThePage() = withoutTheFullScreenMessage {
        val behind = View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        val away = View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        val stable = View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        val flags = listOf("no flags" to 0, "behind stable" to (behind or stable), "behind" to behind, "hidden stable" to (behind or away or stable), "hidden" to (behind or away))
        val cases = listOf(ImeTestActivity::class.java, ImeTestPlainActivity::class.java).flatMap { type ->
            modes.flatMap { mode -> listOf(false, true).map { Triple(type, mode, it) } }
        }
        everyCase(cases) { (type, mode, early) ->
            val screen = ImeTestScreen(mode, type, early)
            try {
                var reached = "nothing"
                screen.main {
                    screen.root.setOnApplyWindowInsetsListener { view, insets ->
                        reached = "${insets.systemWindowInsetTop}/${insets.systemWindowInsetBottom} stable ${insets.stableInsetTop}/${insets.stableInsetBottom} consumed=${insets.isConsumed}"
                        view.onApplyWindowInsets(insets)
                    }
                }
                for ((name, ui) in flags) {
                    screen.main { reached = "nothing"; screen.decor.systemUiVisibility = ui; screen.root.requestApplyInsets() }
                    SystemClock.sleep(800)
                    val system = screen.shell("dumpsys window windows").split(Regex(" Window\\{\\S+ [^}]*${type.simpleName}\\}:")).last()
                        .substringAfter("mAttrs=", "").substringBefore("Requested w=")
                    val adjust = Regex("adjust=(\\w+)").find(system)?.groupValues?.get(1)
                    note(screen.read {
                        val at = IntArray(2)
                        fun View.span(): String {
                            getLocationOnScreen(at)
                            return "${javaClass.simpleName} ${at[1]}..${at[1] + height}"
                        }
                        val own = screen.root.rootWindowInsets
                        val parents = generateSequence(screen.root.parent as? View) { it.parent as? View }.joinToString { it.span() }
                        "INSETS bar=${screen.activity.actionBar != null} mode=$mode early=$early [$name] system's adjust=$adjust own mode=${screen.activity.window.attributes.softInputMode} | " +
                            "reached root: $reached | rootWindowInsets: ${own.systemWindowInsetTop}/${own.systemWindowInsetBottom} stable ${own.stableInsetTop}/${own.stableInsetBottom} | " +
                            "windowSafeBottomPx=${screen.root.windowSafeBottomPx} | ${screen.root.span()} | page ${screen.root.pageScrollView.span()} | $parents"
                    })
                }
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
                if (api < 30 && mode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING) assertEquals(1, screen.extraWindows())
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
                fun state(): String {
                    // The window of the test before can still be in the list for a moment.
                    val end = SystemClock.uptimeMillis() + 5000
                    // Not the line of its WindowStateAnimator, which ends the same way.
                    val entry = Regex(" Window\\{(\\S+) [^}]*ImeTestActivity\\}:")
                    var windows: Set<String>
                    var dump: String
                    do {
                        dump = screen.shell("dumpsys window windows")
                        windows = entry.findAll(dump).map { it.groupValues[1] }.toSet()
                    } while (windows.size != 1 && SystemClock.uptimeMillis() < end)
                    note("immersive mode=$mode lines of the test in the system's list: ${dump.lines().map { it.trim() }.filter { it.endsWith("ImeTestActivity}:") }}")
                    assertEquals("windows of the test in the system's list", 1, windows.size)
                    val system = dump.split(entry).last().substringAfter("mAttrs=", "").substringBefore("Requested w=")
                    assertTrue("the system lists the attributes", system.isNotEmpty())
                    return system.replace(Regex("\\s+"), " ") + screen.read {
                        val own = screen.activity.window.attributes
                        " own flags=${own.flags} mode=${own.softInputMode} ui=${screen.decor.windowSystemUiVisibility} insets=" +
                            screen.decor.rootWindowInsets.run { listOf(systemWindowInsetTop, systemWindowInsetBottom, stableInsetTop, stableInsetBottom) }
                    }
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

    /** Android's "Viewing full screen" has the focus while it is there, so no keyboard comes up on the page behind it. */
    private fun withoutTheFullScreenMessage(test: () -> Unit) {
        val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
        fun shell(command: String) =
            ParcelFileDescriptor.AutoCloseInputStream(automation.executeShellCommand(command)).bufferedReader().use { it.readText().trim() }
        val before = shell("settings get secure $FULL_SCREEN_MESSAGE")
        shell("settings put secure $FULL_SCREEN_MESSAGE confirmed")
        try {
            test()
        } finally {
            shell(if (before == "null" || before.isEmpty()) "settings delete secure $FULL_SCREEN_MESSAGE" else "settings put secure $FULL_SCREEN_MESSAGE $before")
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
            val (open, height) = screen.read { screen.isOpen() to screen.height() }
            note("field in a focused WebView: open=$open height=$height events=${screen.events}")
            assertEquals("open", api >= 30, open)
            assertEquals("has a height", api >= 30, height > 0)
        } finally {
            screen.close()
        }
    }

    private companion object {
        const val FULL_SCREEN_MESSAGE = "immersive_mode_confirmations"

        /**
         * A text above a field, each [half] CSS pixels high. Not in `vh`: in the WebView of this test that came out as
         * no height, and every tap missed the field.
         */
        fun page(half: Int) = "<body style='margin:0'><div style='height:${half}px'>Text</div>" +
            "<input style='display:block;width:100%;height:${half}px;box-sizing:border-box'></body>"
    }
}
