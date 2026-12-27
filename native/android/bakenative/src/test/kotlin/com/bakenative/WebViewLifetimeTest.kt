package com.bakenative

import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.fragment.app.FragmentActivity
import com.bakenative.batch.HostNodeKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowWebView
import java.lang.ref.WeakReference
import java.util.concurrent.TimeUnit

private enum class Place { SCREEN, TAB, ROW }

/** Notes what the platform's web view is told, in order. */
@Implements(WebView::class)
class CountingWebView : ShadowWebView() {
    val calls = ArrayList<String>()

    @Implementation
    override fun loadDataWithBaseURL(
        baseUrl: String?, data: String?, mimeType: String?, encoding: String?, historyUrl: String?,
    ) {
        calls.add("load")
        super.loadDataWithBaseURL(baseUrl, data, mimeType, encoding, historyUrl)
    }

    @Implementation
    override fun onPause() {
        calls.add("pause")
        super.onPause()
    }

    @Implementation
    override fun onResume() {
        calls.add("resume")
        super.onResume()
    }

    @Implementation
    override fun destroy() {
        calls.add("destroy")
        super.destroy()
    }
}

/**
 * The page in a `<WebView>` lives as long as its node (#776). Its view leaves the window more often: another screen
 * covers it, or it moves into the window of a modal. What the user typed there would be lost with the page.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 35], shadows = [CountingWebView::class])
class WebViewLifetimeTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private val main = shadowOf(Looper.getMainLooper())

    private fun settle() = main.idleFor(1, TimeUnit.SECONDS)
    private fun calls(page: WebView) = Shadow.extract<CountingWebView>(page).calls

    /** A root that is offset and smaller than the window, with a web view on its first screen or elsewhere on it. */
    private inner class Stage(place: Place = Place.SCREEN) {
        val controller = Robolectric.buildActivity(FragmentActivity::class.java).setup()
        val activity: FragmentActivity = controller.get()
        val window = FrameLayout(activity).also { activity.setContentView(it) }
        val root = run {
            BakeNativeRootView.skipNativeInitForTest = true
            try {
                BakeNativeRootView(activity)
            } finally {
                BakeNativeRootView.skipNativeInitForTest = false
            }
        }
        val popped = ArrayList<String>()
        private val views = HashMap<String, View>()
        private val registry = root.host.batchRegistry
        private val content: BakeView
        val screen: BakeView
        val stack: BakeScreenStack
        val web: BakeWebView
        private val list = BakeRecyclerList(activity)

        /** The rows that slot 0 of the list showed, in order. */
        val rowsOfTheSlot = ArrayList<Int>()

        init {
            window.addView(root, FrameLayout.LayoutParams(320, 470).apply { topMargin = 56 })
            content = group(root.pageScrollView)
            screen = group(content).also { views["bn-screen-0"] = it }
            stack = BakeScreenStack(activity, root, views::get, popped::add)
            root.screenStack = stack
            registry.createView(NODE, HostNodeKind.WebView, 0)
            web = registry.lookup(NODE) as BakeWebView
            val parent = when (place) {
                Place.SCREEN -> screen
                Place.TAB -> {
                    for (id in TABS) addTab(id)
                    views.getValue("bn-root-home") as BakeView
                }
                Place.ROW -> addList()
            }
            parent.addView(web)
            web.applyCustomPayload("""{"html":"<input>"}""")
            settle()
        }

        private fun group(parent: ViewGroup) =
            BakeView(activity).also { parent.addView(it) }.apply { applyFrame(0, 0, 320, 470) }

        fun page(): WebView? = (0 until web.childCount).map { web.getChildAt(it) }.filterIsInstance<WebView>().singleOrNull()

        fun push() {
            views["a"] = group(content)
            assertEquals("SETUP: push", true, stack.call("push", listOf("a", "default", emptyMap<String, Any>())))
            settle()
            assertTrue("SETUP: the web view is still in the window", !web.isAttachedToWindow)
        }

        fun back() {
            activity.onBackPressedDispatcher.onBackPressed()
            settle()
            assertEquals("SETUP: popped", listOf("a"), popped.toList())
            assertTrue("SETUP: the web view is not back", web.isAttachedToWindow)
        }

        private fun addTab(id: String) {
            val slot = group(screen)
            views["bn-tab-$id"] = slot
            views["bn-root-$id"] = group(slot)
        }

        /** Ten rows of 100 dp in a list of 250 dp. Returns slot 0, which shows row 0. */
        private fun addList(): BakeView {
            val density = activity.resources.displayMetrics.density
            screen.addView(list)
            list.setBindHandlers(onBind = { slot, row -> if (slot == 0) rowsOfTheSlot.add(row) }, onUnbind = null)
            val slots = List(6) { BakeView(activity) }
            slots.forEachIndexed { index, slot -> list.registerSlot(index, slot) }
            list.setListConfig(10, 100f)
            list.applyFrame(0, 0, (320 * density).toInt(), (250 * density).toInt())
            settle()
            assertEquals("SETUP: the row of the slot", 0, list.boundRowForSlotForTest(0))
            assertTrue("SETUP: the slot is not in the window", slots[0].isAttachedToWindow)
            rowsOfTheSlot.clear()
            return slots[0]
        }

        /** As a finger does it. */
        fun scrollRows(dp: Int) {
            list.scrollBy(0, (dp * activity.resources.displayMetrics.density).toInt())
            settle()
        }

        fun select(id: String) {
            assertEquals("SETUP: select $id", Unit, stack.call("stack", listOf(id, "activate")))
            for (other in TABS) {
                views.getValue("bn-tab-$other").visibility = if (other == id) View.VISIBLE else View.GONE
            }
            settle()
        }

        /** As a keyed move does it: the node stays, and its view gets a new parent. */
        fun moveInto(parent: BakeView) {
            root.host.insertChildImpl(parent, web, 0)
            settle()
            assertSame("SETUP: the parent", parent, web.parent)
            assertTrue("SETUP: the web view is not in the window", web.isAttachedToWindow)
        }

        fun anotherParent(): BakeView = group(screen)

        fun deleteNode() {
            (web.parent as ViewGroup).removeView(web)
            registry.releaseView(NODE)
        }

        /** The system takes the window away after `onDestroy`. Robolectric leaves it. */
        fun endActivity() {
            val decor = activity.window.decorView
            val windows = activity.windowManager
            controller.pause().stop().destroy()
            if (decor.isAttachedToWindow) windows.removeViewImmediate(decor)
        }
    }

    private fun assertLives(stage: Stage, page: WebView) {
        assertSame("the page", page, stage.page())
        assertEquals("destroyed", 0, calls(page).count { it == "destroy" })
        assertEquals("loaded", 1, calls(page).count { it == "load" })
    }

    private fun assertEndedOnce(page: WebView) {
        settle()
        assertEquals("destroyed", 1, calls(page).count { it == "destroy" })
        assertEquals("the last call", "destroy", calls(page).last())
    }

    @Test
    fun thePageIsKeptWhileAnotherScreenCoversIt() {
        val stage = Stage()
        val page = stage.page()!!
        stage.push()
        assertLives(stage, page)
        assertEquals("out of the window", "pause", calls(page).last())
        stage.back()
        assertLives(stage, page)
        assertEquals("in the window again", "resume", calls(page).last())
    }

    /** The modal is laid out in the page first, and its view moves into the dialog then. */
    @Test
    fun thePageIsKeptWhenAModalOpensAndCloses() {
        val stage = Stage()
        val page = stage.page()!!
        val window = stage.web.rootView
        stage.root.presentOrUpdateModalDialog(stage.screen, 0)
        settle()
        assertTrue("SETUP: not in the dialog", stage.web.isAttachedToWindow && stage.web.rootView !== window)
        assertLives(stage, page)
        assertEquals("in the dialog", "resume", calls(page).last())
        stage.root.dismissModalDialog(clearNativeViewport = false)
        settle()
        assertSame("SETUP: not in the page again", window, stage.web.rootView)
        assertLives(stage, page)
        assertEquals("in the page again", "resume", calls(page).last())
    }

    /** The view never leaves the window then, so the page hears nothing at all. */
    @Test
    fun thePageIsKeptWhenItsNodeMovesToAnotherParent() {
        val stage = Stage()
        val page = stage.page()!!
        val before = calls(page).toList()
        for (parent in listOf(stage.anotherParent(), stage.screen)) {
            stage.moveInto(parent)
            assertLives(stage, page)
            assertEquals("told by the move", before, calls(page).toList())
        }
        stage.deleteNode()
        assertEndedOnce(page)
    }

    @Test
    fun thePageIsKeptWhenTheTabChanges() {
        val stage = Stage(Place.TAB)
        val page = stage.page()!!
        for (id in listOf("home", "inbox", "home")) {
            stage.select(id)
            assertLives(stage, page)
        }
    }

    /** No other row took the slot meanwhile, so the node stays. */
    @Test
    fun thePageIsKeptWhenItsRowScrollsOutAndBack() {
        val stage = Stage(Place.ROW)
        val page = stage.page()!!
        stage.scrollRows(110)
        assertTrue("SETUP: the row is still in the window", !stage.web.isAttachedToWindow)
        assertEquals("SETUP: rows of the slot", emptyList<Int>(), stage.rowsOfTheSlot.toList())
        assertLives(stage, page)
        assertEquals("out of the window", "pause", calls(page).last())
        stage.scrollRows(-110)
        assertTrue("SETUP: the row is not back", stage.web.isAttachedToWindow)
        assertEquals("SETUP: rows of the slot", listOf(0), stage.rowsOfTheSlot.toList())
        assertLives(stage, page)
        assertEquals("in the window again", "resume", calls(page).last())
    }

    /** By design: the slot shows another item then, and the renderer deletes the web view of the old one. */
    @Test
    fun thePageEndsOnceWhenItsSlotShowsAnotherItem() {
        val stage = Stage(Place.ROW)
        val page = stage.page()!!
        stage.scrollRows(110)
        stage.scrollRows(200)
        assertTrue("SETUP: no other row took the slot", stage.rowsOfTheSlot.any { it != 0 })
        stage.deleteNode()
        assertEndedOnce(page)
        stage.scrollRows(-310)
        assertEndedOnce(page)
        assertEquals("the page", null, stage.page())
    }

    @Test
    fun thePageEndsOnceWithItsNode() {
        val stage = Stage()
        val page = stage.page()!!
        stage.deleteNode()
        assertEndedOnce(page)
        stage.root.destroy()
        assertEndedOnce(page)
    }

    @Test
    fun thePageEndsOnceWithItsNodeOutOfTheWindow() {
        val stage = Stage()
        val page = stage.page()!!
        stage.push()
        stage.deleteNode()
        assertEndedOnce(page)
        stage.root.destroy()
        assertEndedOnce(page)
    }

    @Test
    fun thePageEndsOnceWithItsRoot() {
        val stage = Stage()
        val page = stage.page()!!
        stage.root.destroy()
        assertEndedOnce(page)
        stage.window.removeView(stage.root)
        stage.root.destroy()
        assertEndedOnce(page)
    }

    @Test
    fun thePageEndsOnceWithItsRootOutOfTheWindow() {
        val stage = Stage()
        val page = stage.page()!!
        stage.push()
        stage.root.destroy()
        assertEndedOnce(page)
    }

    @Test
    fun thePageEndsOnceWithItsActivity() {
        val stage = Stage()
        val page = stage.page()!!
        stage.endActivity()
        assertEndedOnce(page)
    }

    /** Nothing in it starts again once the node is gone. */
    @Test
    fun aLatePayloadBringsNoPageBack() {
        val stage = Stage()
        stage.deleteNode()
        stage.web.applyCustomPayload("""{"html":"<p>late</p>"}""")
        assertEquals("the page", null, stage.page())
    }

    /** [scenario] runs in a frame of its own, so no local keeps the activity. */
    private fun referencesAfter(scenario: (Stage) -> Unit): Map<String, WeakReference<out Any>> {
        val stage = Stage()
        val references = mapOf(
            "activity" to WeakReference<Any>(stage.activity),
            "web view" to WeakReference<Any>(stage.web),
            "page" to WeakReference<Any>(stage.page()!!),
        )
        scenario(stage)
        settle()
        return references
    }

    private fun assertNothingIsHeld(scenario: (Stage) -> Unit) {
        val references = referencesAfter(scenario)
        settle()
        assertEquals("held after the end", emptyList<String>(), stillHeld(references))
    }

    @Test
    fun nothingIsHeldAfterTheNodeAndTheActivity() = assertNothingIsHeld {
        it.deleteNode()
        it.endActivity()
    }

    @Test
    fun nothingIsHeldAfterTheRootAndTheActivity() = assertNothingIsHeld {
        it.push()
        it.root.destroy()
        it.endActivity()
    }

    @Test
    fun nothingIsHeldAfterTheActivity() = assertNothingIsHeld { it.endActivity() }

    private companion object {
        const val NODE = 5L
        val TABS = listOf("home", "inbox")
    }
}
