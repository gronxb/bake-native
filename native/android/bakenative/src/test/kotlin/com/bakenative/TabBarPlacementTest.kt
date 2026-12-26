package com.bakenative

import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.fragment.app.FragmentActivity
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The `<TabBar>` that shows sits at the bottom of the root, wherever it stands in the page.
 * The root is smaller than the window and offset in it.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 35])
class TabBarPlacementTest {
    private val activity = Robolectric.buildActivity(FragmentActivity::class.java).setup().get()
    private val picked = mutableListOf<String>()
    private val root: BakeNativeRootView

    init {
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        activity.setContentView(FrameLayout(activity).also { it.addView(root) })
        root.layout(24, 100, 24 + WIDTH, 100 + HEIGHT)
    }

    @After
    fun end() = root.destroy()

    private fun commit(change: () -> Unit) {
        change()
        root.onAfterNativeMutation()
    }

    private fun BakeTabBarView.set(name: String, hidden: Boolean = false) = root.host.setCustomPayload(
        this, 0, """{"selected":"$name","hidden":$hidden,"items":[{"id":"$name","title":"$name"},{"id":"more","title":"More"}]}""",
    )

    /** A bar under [depth] views, in a commit of its own. */
    private fun bar(name: String, depth: Int = 1, hidden: Boolean = false): BakeTabBarView {
        val bar = root.host.createView(VIEW_KIND_TABBAR) as BakeTabBarView
        commit {
            var parent: ViewGroup = root.pageScrollView
            repeat(depth) {
                val view = root.host.createView(VIEW_KIND_VIEW) as BakeView
                root.host.insertChild(parent, view, parent.childCount)
                parent = view
            }
            bar.set(name, hidden)
            bar.setTabSelectHandler { _, id -> picked.add(id) }
            root.host.insertChild(parent, bar, 0)
        }
        return bar
    }

    /** The bars that the user can see at the bottom of [place], by the name of their first tab. */
    private fun shown(place: ViewGroup = root) = (0 until place.childCount).map(place::getChildAt)
        .filterIsInstance<BakeTabBarView>()
        .filter { it.visibility == View.VISIBLE && it.width == WIDTH && it.bottom == HEIGHT && it.height >= 80 }
        .map { it.getChildAt(0).tag }

    private fun pageBottom() = root.pageScrollView.bottom

    @Test
    fun aBarSitsAtTheBottomOfTheRootAtEachDepth() {
        for (depth in listOf(0, 3, 8, 20)) {
            val bar = bar("home", depth)
            assertEquals("under $depth views", listOf("tab-home"), shown())
            assertEquals("under $depth views: the page runs below the bar", bar.top, pageBottom())
            commit {
                root.host.removeChild(root, bar)
                root.host.releaseViewResources(bar)
            }
            assertEquals("SETUP: the bar stays", emptyList<Any>(), shown())
        }
    }

    @Test
    fun aHiddenBarDoesNotHideAnother() {
        for (hiddenFirst in listOf(true, false)) {
            val bars = listOf(bar("home", hidden = hiddenFirst), bar("search", hidden = !hiddenFirst))
            assertEquals("the hidden one first: $hiddenFirst", listOf(if (hiddenFirst) "tab-search" else "tab-home"), shown())
            commit {
                for (bar in bars) {
                    root.host.removeChild(bar.parent as ViewGroup, bar)
                    root.host.releaseViewResources(bar)
                }
            }
        }
    }

    @Test
    fun theOtherBarComesInTheSameCommit() {
        val home = bar("home")
        val search = bar("search", hidden = true)
        for (name in listOf("search", "home", "search")) {
            commit {
                home.set("home", hidden = name != "home")
                search.set("search", hidden = name != "search")
            }
            assertEquals(listOf("tab-$name"), shown())
            assertTrue("the page runs below the bar", pageBottom() <= HEIGHT - 80)
            picked.clear()
            assertTrue("Back finds no first tab", root.selectFirstTab())
            assertEquals(listOf(name), picked)
        }
        commit {
            home.set("home", hidden = true)
            search.set("search", hidden = true)
        }
        assertEquals(emptyList<Any>(), shown())
        assertEquals("no bar takes no space", HEIGHT, pageBottom())
    }

    @Test
    fun theOtherBarComesInALaterCommit() {
        val home = bar("home")
        val search = bar("search", depth = 6, hidden = true)
        commit { home.set("home", hidden = true) }
        assertEquals(emptyList<Any>(), shown())
        commit { search.set("search") }
        assertEquals(listOf("tab-search"), shown())
    }

    @Test
    fun anotherBarComesWhenTheShownOneIsRemoved() {
        val home = bar("home")
        val search = bar("search", hidden = true)
        commit {
            root.host.removeChild(root, home)
            root.host.releaseViewResources(home)
            search.set("search")
        }
        assertEquals(listOf("tab-search"), shown())
    }

    /** A page without the bar keeps it on the page below, which goes away with it. */
    @Test
    fun theBarOfAPageBelowChangesToo() {
        val home = bar("home")
        val search = bar("search", hidden = true)
        val page = root.host.createView(VIEW_KIND_VIEW)
        val below = BakePageContainer(activity, page)
        root.pageScrollView.addView(below)
        below.layout(0, 0, WIDTH, HEIGHT)
        root.setTabBarHostView(below)
        assertSame("SETUP: the bar is not on the page", below, home.parent)
        commit {
            home.set("home", hidden = true)
            search.set("search")
        }
        assertEquals(listOf("tab-search"), shown(below))
        assertSame(search, below.hostedTabBar)
        assertFalse("a bar that leaves with its page takes presses", search.interactive)

        root.setTabBarHostView(null)
        assertEquals(listOf("tab-search"), shown())
        assertTrue(search.interactive)
        commit {
            home.set("home")
            search.set("search", hidden = true)
        }
        assertEquals(listOf("tab-home"), shown())
        assertTrue("the bar came back and takes no press", home.interactive)
    }

    @Test
    fun aRootAsHighAsItsContentKeepsNoBar() {
        val home = bar("home")
        val search = bar("search", hidden = true)
        commit {
            home.set("home", hidden = true)
            search.set("search")
        }
        root.fitsContent = true
        commit { home.set("home") }
        assertEquals(emptyList<Any>(), shown())
    }

    private companion object {
        const val WIDTH = 300
        const val HEIGHT = 400
    }
}
