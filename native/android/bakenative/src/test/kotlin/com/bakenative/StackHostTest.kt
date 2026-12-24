package com.bakenative

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentManager
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** A fragment of the host app that runs [onView] while the `FragmentManager` creates its view. */
internal class WorkingHost : Fragment() {
    var onView: (FrameLayout) -> Unit = {}

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, state: Bundle?): View =
        FrameLayout(requireContext()).also(onView)
}

/** The fragment that holds the pages of a root (#761): when it comes and goes, and who gets Back meanwhile. */
class StackHostTest : StackTestBase() {
    private fun hostFragment(screen: Screen) = StackDestroyHost().also { it.root = screen.root }

    private fun add(fragment: Fragment) = manager.beginTransaction().add(stage.window.id, fragment).commitNow()

    private fun assertBackPopsItsPage(screen: Screen, key: String) {
        assertTrue("SETUP: $key is not shown", screen.shows(key))
        back()
        assertEquals("popped", key, screen.popped.lastOrNull())
        assertTrue("Back closed the activity", !stage.activity.isFinishing)
    }

    @Test
    fun aRootThatNeverPushesNeedsNoFragment() {
        Screen().show()
        assertEquals("fragments", emptyList<Fragment>(), manager.fragments)
    }

    @Test
    fun backPopsThePageOfEitherRoot() {
        val first = Screen().show()
        val second = Screen().show()
        assertBackPopsItsPage(first.pushed("a"), "a")
        assertBackPopsItsPage(second.pushed("b"), "b")
        assertBackPopsItsPage(first.pushed("c"), "c")
    }

    @Test
    fun backPopsThePageOfEitherRootInAHostFragment() {
        val first = Screen().also { add(hostFragment(it)) }
        val second = Screen().also { add(hostFragment(it)) }
        frames(100)
        assertBackPopsItsPage(first.pushed("a"), "a")
        assertBackPopsItsPage(second.pushed("b"), "b")
        assertBackPopsItsPage(first.pushed("c"), "c")
    }

    /** The first root pushes again while the page of the second is open. */
    @Test
    fun backFollowsThePushesAndNotTheRoots() {
        val first = Screen().also { add(hostFragment(it)) }
        frames(100)
        val second = Screen().show()
        first.pushed("a")
        second.pushed("b")
        first.pushed("c")
        assertBackPopsItsPage(first, "c")
        assertEquals("popped in the second root", emptyList<String>(), second.popped.toList())
        assertBackPopsItsPage(second, "b")
        assertBackPopsItsPage(first, "a")
    }

    /** [screen] shows page a. The modal of [owner] is over it. */
    private fun assertBackClosesTheModalFirst(screen: Screen, owner: Screen = screen) {
        back()
        assertEquals("modals closed by the first Back", 1, owner.modalsClosed)
        assertEquals("popped by the first Back", emptyList<String>(), screen.popped.toList())
        assertBackPopsItsPage(screen, "a")
        assertEquals("modals closed by both", 1, owner.modalsClosed)
    }

    @Test
    fun aModalThatOpenedBeforeTheFirstPushClosesFirst() {
        val screen = Screen().show()
        screen.openModal()
        assertBackClosesTheModalFirst(screen.pushed("a"))
    }

    @Test
    fun aModalThatOpenedAfterThePushClosesFirst() {
        val screen = Screen().show().pushed("a")
        screen.openModal()
        assertBackClosesTheModalFirst(screen)
    }

    @Test
    fun aModalOfAnotherRootClosesFirst() {
        val other = Screen().show()
        val screen = Screen().show()
        other.openModal()
        assertBackClosesTheModalFirst(screen.pushed("a"), other)
    }

    /** The host's Fragment is not primary, so our own callback pops the page. */
    @Test
    fun aModalInAHostFragmentClosesFirst() {
        val screen = Screen().also { add(hostFragment(it)) }
        frames(100)
        screen.openModal()
        assertBackClosesTheModalFirst(screen.pushed("a"))
    }

    /** AndroidX adds its callbacks again at every start. */
    @Test
    fun aModalStillClosesFirstAfterTheAppWasInTheBackground() {
        val screen = Screen().show().pushed("a")
        screen.openModal()
        stage.controller.pause().stop().start().resume()
        frames(100)
        assertBackClosesTheModalFirst(screen)
    }

    /** As on `main`, where our page and the host's entry are on one back stack. */
    @Test
    fun anEntryThatTheHostAddedAfterThePageGoesFirst() {
        val screen = Screen().show().pushed("a")
        val later = Fragment()
        manager.beginTransaction().add(later, "later").addToBackStack("later").commit()
        frames(100)
        back()
        assertTrue("the host's entry is still there", !later.isAdded)
        assertEquals("popped by the first Back", emptyList<String>(), screen.popped.toList())
        assertBackPopsItsPage(screen, "a")
    }

    @Test
    fun theHostGetsItsPrimaryFragmentBack() {
        val primary = Fragment()
        manager.beginTransaction().add(primary, "primary").setPrimaryNavigationFragment(primary).commitNow()
        val screen = Screen().show().pushed("a")
        assertBackPopsItsPage(screen, "a")
        assertSame("after the page", primary, manager.primaryNavigationFragment)
        screen.pushed("b").root.destroy()
        frames(100)
        assertSame("after the root", primary, manager.primaryNavigationFragment)
    }

    /** What AndroidX restores of ours has no JavaScript. It must not take a Back press, also without a new root. */
    @Test
    fun aRestoredActivityHasNothingOfTheOldRoot() {
        val primary = Fragment()
        manager.beginTransaction().add(primary, "primary").setPrimaryNavigationFragment(primary).commitNow()
        Screen().show().pushed("a")
        val saved = stage.stopAndSaveState()
        stage.controller.destroy()
        val next = Stage(saved)
        next.start()
        frames(100)
        assertEquals("fragments", listOf("primary"), next.manager.fragments.map { it.tag })
        assertEquals("primary fragment", "primary", next.manager.primaryNavigationFragment?.tag)
    }

    /** The first page is in the first frame, nothing throws, and the root can push afterwards. */
    private fun assertEnters(screen: Screen, enter: () -> Unit) {
        val thrown = runCatching(enter).exceptionOrNull()
        assertEquals("thrown", null, thrown?.toString())
        frames(16)
        assertTrue("the first page is not there", screen.shows("bn-screen-0"))
        frames(100)
        assertBackPopsItsPage(screen.pushed("a"), "a")
    }

    @Test
    fun aRootEntersInOnCreateView() {
        val screen = Screen()
        assertEnters(screen) { add(WorkingHost().also { it.onView = { view -> view.addView(screen.root) } }) }
    }

    /** The activity's own manager is busy, and it is the one this root needs. */
    @Test
    fun aRootEntersTheWindowDuringATransaction() {
        val screen = Screen()
        assertEnters(screen) {
            add(WorkingHost().also {
                it.onView = { stage.window.addView(screen.root, FrameLayout.LayoutParams(320, 470)) }
            })
        }
    }

    @Test
    fun aRootEntersInARow() {
        val screen = Screen()
        val list = RecyclerView(stage.activity)
        list.layoutManager = LinearLayoutManager(stage.activity)
        list.adapter = object : RecyclerView.Adapter<RecyclerView.ViewHolder>() {
            override fun getItemCount() = 1
            override fun onBindViewHolder(holder: RecyclerView.ViewHolder, position: Int) = Unit
            override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): RecyclerView.ViewHolder {
                val row = FrameLayout(parent.context)
                row.layoutParams = RecyclerView.LayoutParams(320, 470)
                row.addView(screen.root)
                return object : RecyclerView.ViewHolder(row) {}
            }
        }
        assertEnters(screen) { add(WorkingHost().also { it.onView = { view -> view.addView(list) } }) }
    }

    /** JavaScript selects its first tab at the start, and tries again in the next frame when it gets `false`. */
    @Test
    fun aTabWaitsForTheHostsTransaction() {
        val screen = Screen().show()
        screen.addTab()
        var during: Any? = null
        add(WorkingHost().also { it.onView = { during = screen.activateTab() } })
        assertEquals("answer during the transaction", false, during)
        assertEquals("answer after it", Unit, screen.activateTab())
        assertTrue("no tab", manager.fragments.any { it is BakeTabFragment })
    }

    /** The removal has to wait for the host's transaction. Until then nothing of the root is in the fragments. */
    @Test
    fun aRemovalThatWaitsHoldsNothing() {
        val screen = Screen().show().pushed("a")
        val pages = pagesIn(manager)
        assertEquals("SETUP: pages", 1, pages.size)
        val left = ArrayList<Any?>()
        add(WorkingHost().also {
            it.onView = {
                screen.root.destroy()
                for (page in pages) {
                    left.addAll(listOf(page.page, page.pageContainer, page.removed, page.onPageChanged, page.onSyncHeader))
                }
                left.addAll(allFragments(manager).filterIsInstance<BakeStackFragment>().map { ours -> ours.view?.parent })
            }
        })
        assertEquals("held while it waits", emptyList<Any>(), left.filterNotNull())
        frames(100)
        assertTrue("a fragment of ours is left", allFragments(manager).none { it is BakeStackFragment })
    }

    /** JavaScript waits for the end of the page it took back, also in a root that is in no window yet (#739). */
    @Test
    fun aPushTakenBackWithoutAWindowEnds() {
        val screen = Screen()
        screen.startPush("a")
        screen.pop()
        frames(100)
        assertEquals("popped", listOf("a"), screen.popped.toList())
        assertTrue("the activity was closed", !stage.activity.isFinishing)
    }

    private fun pagesIn(manager: FragmentManager) = allFragments(manager).filterIsInstance<BakePageFragment>()
}
