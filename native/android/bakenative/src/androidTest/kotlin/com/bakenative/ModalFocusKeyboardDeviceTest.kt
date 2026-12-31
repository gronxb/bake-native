package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * A text field gets the focus back from a `Modal` that Back closes, with the real keyboard (#1170): the keyboard comes
 * back only when it was open when the `Modal` opened. The root is smaller than the window and not at its corner, so the
 * keyboard need not cover it. Needs the JNI libraries and an Android keyboard.
 */
class ModalFocusKeyboardDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private lateinit var activity: Activity
    private lateinit var root: BakeNativeRootView
    private lateinit var field: BakeTextInput
    private lateinit var settingBefore: String

    @Before fun open() {
        settingBefore = shell("settings get secure $SETTING").trim()
        shell("settings put secure $SETTING 1")
        instrumentation.setInTouchMode(true)
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        main {
            val parent = FrameLayout(activity)
            activity.setContentView(parent)
            val dp = activity.resources.displayMetrics.density
            root = BakeNativeRootView(activity)
            val size = FrameLayout.LayoutParams((280 * dp).toInt(), (160 * dp).toInt())
            size.leftMargin = (24 * dp).toInt()
            size.topMargin = (120 * dp).toInt()
            parent.addView(root, size)
            root.loadBundle(null, PAGE.toByteArray(), 280f, 160f)
            root.hydrate()
        }
        waitFor("the page has a text field") { find<BakeTextInput>(root) != null && activity.window.decorView.hasWindowFocus() }
        field = read { checkNotNull(find<BakeTextInput>(root)) }
    }

    @After fun close() {
        shell(if (settingBefore == "null") "settings delete secure $SETTING" else "settings put secure $SETTING $settingBefore")
        main {
            root.destroy()
            activity.finish()
        }
        instrumentation.setInTouchMode(true)
    }

    @Test fun aClosedKeyboardStaysClosed() {
        focusWithAClosedKeyboard()
        openTheModal()
        closeTheModalWithBack()
        assertKeyboard("after the Modal", false)
    }

    @Test fun anOpenKeyboardComesBack() {
        pressFocus()
        waitForKeyboard("ref.focus()", true)
        openTheModal()
        waitForKeyboard("the Modal has no text field", false)
        closeTheModalWithBack()
        waitForKeyboard("after the Modal", true)
    }

    @Test fun theAppsOwnFocusCallOpensTheKeyboardAfterwards() {
        focusWithAClosedKeyboard()
        openTheModal()
        closeTheModalWithBack()
        assertKeyboard("after the Modal", false)
        pressFocus()
        waitForKeyboard("ref.focus() on the field with the focus", true)
    }

    @Test fun aTapOnTheFieldOpensTheKeyboardAfterwards() {
        focusWithAClosedKeyboard()
        openTheModal()
        closeTheModalWithBack()
        assertKeyboard("after the Modal", false)
        val at = IntArray(2)
        main { field.getLocationOnScreen(at) }
        shell("input tap ${at[0] + field.width / 2} ${at[1] + field.height / 2}")
        waitForKeyboard("a tap on the field with the focus", true)
    }

    /** No touch: Tab reaches the field, and a key in it opens the `Modal`. */
    @Test fun aHardwareKeyboardGetsItsFieldBack() {
        instrumentation.setInTouchMode(false)
        for (i in 1..4) {
            if (read { field.isFocused }) break
            shell("input keyevent 61")
            SystemClock.sleep(500)
        }
        assertTrue("SETUP: Tab reaches the field", read { field.isFocused })
        shell("input keyevent 41")
        waitForTheModal()
        // The key in the field can bring the keyboard too.
        waitForKeyboard("SETUP: the Modal has no text field", false)
        closeTheModalWithBack()
    }

    /** The user closes the keyboard with Back. The field keeps the focus. */
    private fun focusWithAClosedKeyboard() {
        pressFocus()
        waitForKeyboard("ref.focus()", true)
        shell("input keyevent 4")
        waitForKeyboard("Back closes the keyboard", false)
        assertTrue("SETUP: the field keeps the focus", read { field.isFocused })
    }

    private fun pressFocus() = press("focus")

    private fun openTheModal() {
        press("open")
        waitForTheModal()
    }

    private fun waitForTheModal() {
        waitFor("SETUP: the Modal opens") { root.modalState.dialog?.isShowing == true }
        waitFor("SETUP: the window of the Modal has the focus") { root.modalState.dialog?.window?.decorView?.hasWindowFocus() == true }
        waitFor("SETUP: the field lets go of the focus") { !field.isFocused }
    }

    private fun closeTheModalWithBack() {
        waitUntilTheKeyboardLeavesBackAlone()
        logWhoHasTheKeys()
        shell("input keyevent 4")
        waitFor("Back closes the Modal") { root.modalState.dialog?.isShowing != true }
        assertTrue("SETUP: no sheet comes after the Modal", read { root.sheetState.dialog == null })
        waitFor("the window of the page has the focus after the Modal") { activity.window.decorView.hasWindowFocus() }
        // The focus and the keyboard come a moment after the window.
        SystemClock.sleep(1500)
        Log.i(TAG, "after the Modal: focused=${read { field.isFocused }} keyboard=${keyboardIsShown()}")
        assertTrue("the field has the focus again after the Modal", read { field.isFocused })
    }

    /** The page has two boxes: the first calls `ref.focus()`, the second opens the `Modal`. The box of a `Modal` comes after them. */
    private fun press(what: String) {
        val done = read {
            val boxes = mutableListOf<View>()
            fun collect(view: View) {
                if (view !is BakeTextInput && view.hasOnClickListeners()) boxes += view
                else if (view is ViewGroup) for (i in 0 until view.childCount) collect(view.getChildAt(i))
            }
            collect(root)
            boxes.size >= 2 && boxes[if (what == "focus") 0 else 1].performClick()
        }
        assertTrue("SETUP: the box for $what", done)
    }

    private inline fun <reified T : View> find(view: View): T? {
        val open = ArrayDeque(listOf(view))
        while (open.isNotEmpty()) {
            val next = open.removeFirst()
            if (next is T) return next
            if (next is ViewGroup) for (i in 0 until next.childCount) open += next.getChildAt(i)
        }
        return null
    }

    private fun main(work: () -> Unit) = instrumentation.runOnMainSync(work)

    private fun <T> read(value: () -> T): T {
        var result: T? = null
        main { result = value() }
        @Suppress("UNCHECKED_CAST")
        return result as T
    }

    private fun waitFor(what: String, condition: () -> Boolean) {
        val end = SystemClock.uptimeMillis() + 8000
        while (!read(condition)) {
            assertTrue(what, SystemClock.uptimeMillis() < end)
            SystemClock.sleep(50)
        }
    }

    /** What the system says, not what this library believes. */
    private fun keyboardIsShown() = "mInputShown=true" in shell("dumpsys input_method")

    private fun assertKeyboard(name: String, shown: Boolean) = assertEquals("$name: the keyboard is open", shown, keyboardIsShown())

    private fun waitForKeyboard(name: String, shown: Boolean) {
        val end = SystemClock.uptimeMillis() + 8000
        while (keyboardIsShown() != shown) {
            assertTrue("$name: the keyboard, open=$shown", SystemClock.uptimeMillis() < end)
            SystemClock.sleep(100)
        }
        // Its window moves in or out, and the page is told a moment later.
        SystemClock.sleep(1000)
        assertKeyboard(name, shown)
    }

    /**
     * The keyboard app gets each key before the page. It takes Back while it holds itself for open (`handleBack` in Android's
     * `InputMethodService`), also when the system already says that it is closed.
     */
    private fun waitUntilTheKeyboardLeavesBackAlone() {
        val end = SystemClock.uptimeMillis() + 8000
        while (true) {
            val state = shell("dumpsys input_method").substringAfter("Input method service state", "")
            // Android 9 has no `mDecorViewVisible`.
            val open = listOf("mShowInputRequested", "mWindowVisible", "mDecorViewVisible")
                .associateWith { Regex("\\b$it=(\\w+)").find(state)?.groupValues?.get(1) }
            if (open["mShowInputRequested"] == "false" && open["mWindowVisible"] == "false" && open["mDecorViewVisible"] != "true") return
            assertTrue("SETUP: the keyboard app leaves Back alone, it says $open", SystemClock.uptimeMillis() < end)
            SystemClock.sleep(50)
        }
    }

    private fun logWhoHasTheKeys() {
        val lines = shell("dumpsys input_method").lines() + shell("dumpsys window").lines()
        val names = listOf("mInputShown=", "mCurFocusedWindow=", "mServedView=", "mCurrentFocus=")
        for (line in lines) if (names.any { it in line }) Log.i(TAG, "before Back: ${line.trim()}")
    }

    private fun shell(command: String): String =
        ParcelFileDescriptor.AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command))
            .bufferedReader().use { it.readText() }

    private companion object {
        const val TAG = "ModalFocus"
        const val SETTING = "show_ime_with_hard_keyboard"

        /**
         * As React's `Modal` and the runtime do: the `Modal` has these attributes and leaves the page when it closes. One
         * that stays there with `open` is an open sheet. The core hears what Android did with the focus.
         */
        val PAGE = """
            var root = __bn.root(), modal = null, active;
            function box(parent, press) {
              var node = __bn.create(0);
              __bn.style(node, 3, 100, 0);
              __bn.style(node, 4, 40, 0);
              __bn.handlers(node, 1);
              __bn.insert(parent, node, null);
              presses[__bn.key(node)] = press;
              return node;
            }
            var presses = {};
            var field = __bn.create(5);
            __bn.style(field, 3, 200, 0);
            __bn.style(field, 4, 48, 0);
            __bn.handlers(field, ${(1 shl 4) or (1 shl 5) or (1 shl 6)});
            __bn.insert(root, field, null);
            __bn.attr(box(root, function () { __bn.focus(field); }), "tabindex", "-1");
            __bn.attr(box(root, open), "tabindex", "-1");
            function open() {
              if (modal) return;
              modal = __bn.create(9);
              var attributes = {
                style: "position: fixed; top: 0; right: 0; bottom: 0; left: 0; width: 100vw; height: 100dvh; z-index: 1000",
                "aria-modal": "true", tabindex: "-1", "data-bake-level": "0", open: "true",
              };
              for (var name in attributes) __bn.attr(modal, name, attributes[name]);
              box(modal, function () {});
              __bn.insert(root, modal, null);
              __bn.showModal(modal, active);
              __bn.commit();
            }
            globalThis.__bnDispatch = function (key, type) {
              if (type === "press" && presses[key]) presses[key]();
              if (key === __bn.key(field)) {
                if (type === "focus" || type === "blur") {
                  active = type === "focus" ? field : undefined;
                  __bn.focusReport(field, type === "focus");
                }
                if (type === "keydown") open();
              }
              if (type === "closerequest" && modal) {
                var closed = modal;
                modal = null;
                __bn.remove(root, closed);
                __bn.commit();
                return 1;
              }
              return 0;
            };
            __bn.commit();
        """.trimIndent()
    }
}
