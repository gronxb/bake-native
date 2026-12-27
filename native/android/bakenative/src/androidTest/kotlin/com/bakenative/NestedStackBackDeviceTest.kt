package com.bakenative

import android.content.Intent
import android.os.SystemClock
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.fragment.app.FragmentActivity
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * `NestedStackBackTest` with the Back key of a real window, in an activity whose last Back ends it. The root is smaller
 * than the window and not at its corner. Needs the JNI libraries.
 */
class NestedStackBackDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val activity = instrumentation.startActivitySync(
        Intent(instrumentation.targetContext, FragmentTestActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    ) as FragmentActivity
    private val views = HashMap<String, View>()
    private val entered = ArrayList<String>()
    private val popped = ArrayList<String>()
    private lateinit var root: BakeNativeRootView
    private lateinit var stack: BakeScreenStack

    private fun <T> main(work: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(work) }
        return result!!.getOrThrow()
    }

    private fun waitFor(what: String, done: () -> Boolean) {
        val end = SystemClock.uptimeMillis() + 5000
        while (!main(done)) {
            assertTrue("$what did not come. Popped: ${main { popped.toList() }}, ended: ${activity.isFinishing}", SystemClock.uptimeMillis() < end)
            SystemClock.sleep(20)
        }
        instrumentation.waitForIdleSync()
    }

    private fun addTo(parent: ViewGroup) = BakeView(activity).also { parent.addView(it) }.apply { applyFrame(0, 0, 600, 800) }

    private fun send(id: String, action: String, payload: Map<String, Any> = emptyMap()): Any =
        stack.call("stack", listOf(id, action, payload))

    private fun show() = main {
        val window = FrameLayout(activity)
        activity.setContentView(window)
        root = BakeNativeRootView(activity)
        window.addView(root, FrameLayout.LayoutParams(600, 800).apply { topMargin = 200; leftMargin = 60 })
        stack = BakeScreenStack(activity, root, views::get, popped::add, entered::add)
        root.screenStack = stack
        views["page"] = addTo(root.pageScrollView)
    }.also { waitFor("the window") { root.isAttachedToWindow && root.isLaidOut } }

    private fun start(id: String, page: String) {
        main {
            val slot = addTo(views.getValue(page) as ViewGroup)
            views["bn-tab-$id"] = slot
            views["bn-root-$id"] = addTo(slot)
            assertEquals("SETUP: $id does not start", Unit, send(id, "activate"))
        }
        instrumentation.waitForIdleSync()
    }

    private fun push(id: String, key: String) {
        main {
            views[key] = addTo(views.getValue("bn-tab-$id") as ViewGroup)
            assertEquals("SETUP: push $key", true, send(id, "push", mapOf("key" to key, "template" to "default")))
        }
        waitFor("SETUP: $key") { key in entered }
    }

    private fun unmount(id: String) = main {
        send(id, "reset")
        views.remove("bn-tab-$id")!!.let { (it.parent as ViewGroup).removeView(it) }
    }

    /** Each Back pops the next of [keys], and the one after the last ends the activity. */
    private fun assertBackPops(vararg keys: String) {
        for (i in 1..keys.size) {
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
            waitFor("the pop of ${keys[i - 1]}") { popped.size >= i }
            assertEquals("popped by $i Backs", keys.take(i), main { popped.toList() })
            assertTrue("Back $i also went to the host", !activity.isFinishing)
        }
        instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
        waitFor("the Back of the host") { activity.isFinishing }
        assertEquals("popped by the Back of the host", keys.toList(), main { popped.toList() })
    }

    @After
    fun finish() = main {
        root.destroy()
        activity.finish()
    }

    private fun home() {
        show()
        start("home", "page")
        push("home", "list")
        start("sheet", "list")
    }

    @Test
    fun theInnerStackGoesFirstThenTheOuterOneThenTheHost() {
        home()
        push("sheet", "a")
        assertBackPops("a", "list")
    }

    @Test
    fun anInnerStackAtItsFirstPageLeavesBackToTheOuterOne() {
        home()
        assertBackPops("list")
    }

    @Test
    fun afterTheInnerStackClosedBackIsForTheOuterOne() {
        home()
        push("sheet", "a")
        unmount("sheet")
        assertBackPops("list")
    }

    @Test
    fun theOuterStackUnmountsWhileTheInnerOneIsOpen() {
        home()
        push("sheet", "a")
        unmount("home")
        main { send("sheet", "reset") }
        assertBackPops()
    }

    /** The page that holds the inner stack is covered: the user sees the later page, and it goes first. */
    @Test
    fun aPageThatCoversTheInnerStackGoesFirst() {
        home()
        push("sheet", "a")
        push("home", "detail")
        assertBackPops("detail", "a", "list")
    }
}
