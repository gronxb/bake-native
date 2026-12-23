package com.bakenative

import android.os.Bundle
import android.util.Log
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.fragment.app.Fragment
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.shadows.ShadowLog

/** A fragment of the host app that builds a new root for every view. */
internal class NewRootHost : Fragment() {
    var newRoot: () -> BakeNativeRootView = { error("SETUP: no root") }
    private var root: BakeNativeRootView? = null

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, state: Bundle?): View =
        FrameLayout(requireContext()).apply { addView(newRoot().also { root = it }) }

    override fun onDestroyView() {
        root?.destroy()
        root = null
        super.onDestroyView()
    }
}

/**
 * Two roots with a screen stack in one `FragmentManager` (#762). Each JavaScript runtime counts its screens
 * from 1, so both roots use the same key.
 */
class TwoRootStacksTest : StackTestBase() {
    private fun entered(vararg roots: Screen) = roots.map { it.entered.toList() }
    private fun popped(vararg roots: Screen) = roots.map { it.popped.toList() }

    @Test
    fun aSecondRootLeavesThePageOfTheFirst() {
        val first = Screen(viewId = FIRST).show().pushed(KEY)
        assertTrue("SETUP: the page is not shown", first.shows(KEY))
        Screen(viewId = SECOND).show()
        frames(1000)
        assertTrue("the page of the first root is gone", first.shows(KEY))
        assertEquals("entries on the back stack", 1, manager.backStackEntryCount)
    }

    @Test
    fun bothRootsCanPush() {
        val first = Screen(viewId = FIRST).show()
        val second = Screen(viewId = SECOND).show()
        first.pushed(KEY)
        second.push(KEY)
        frames(4000)
        assertEquals("pages that entered", listOf(listOf(KEY), listOf(KEY)), entered(first, second))
        assertTrue("the page of the first root is gone", first.shows(KEY))
        assertTrue("the page of the second root is not shown", second.shows(KEY))
    }

    @Test
    fun theEndOfOneRootLeavesThePageOfTheOther() {
        val first = Screen(viewId = FIRST).show()
        val second = Screen(viewId = SECOND).show()
        first.pushed(KEY)
        second.root.destroy()
        second.leave()
        frames(1000)
        assertTrue("the page of the first root is gone", first.shows(KEY))
        assertEquals("entries on the back stack", 1, manager.backStackEntryCount)
    }

    @Test
    fun bothRootsCanHaveATabWithTheSameName() {
        val first = Screen(viewId = FIRST).show()
        val second = Screen(viewId = SECOND).show()
        first.tabWithAPage()
        second.tabWithAPage()
        assertTrue("the page in the tab of the first root is gone", first.shows("inTab"))
        assertTrue("the page in the tab of the second root is not shown", second.shows("inTab"))
    }

    /** The last page that came goes first, and each Back pops one. */
    @Test
    fun backPopsOnePageOfOneRoot() {
        val first = Screen(viewId = FIRST).show()
        val second = Screen(viewId = SECOND).show()
        first.pushed(KEY)
        second.push(KEY)
        assertEquals("pages that entered", listOf(listOf(KEY), listOf(KEY)), entered(first, second))
        back()
        assertEquals("popped by the first Back", listOf(emptyList(), listOf(KEY)), popped(first, second))
        back()
        assertEquals("popped by both", listOf(listOf(KEY), listOf(KEY)), popped(first, second))
    }

    /** The user does not see the first root, so Back is not for its page. */
    @Test
    fun backLeavesThePageOfARootThatIsNotVisible() {
        val first = Screen(viewId = FIRST).show()
        Screen(viewId = SECOND).show()
        first.pushed(KEY)
        first.root.visibility = View.GONE
        frames(100)
        back()
        assertEquals("popped in the hidden root", emptyList<String>(), first.popped.toList())
        first.root.visibility = View.VISIBLE
        frames(100)
        assertTrue("the page of the first root is gone", first.shows(KEY))
    }

    @Test
    fun aHostFragmentCanBuildANewRootOnEveryReturn() {
        val screens = ArrayList<Screen>()
        val host = NewRootHost().also {
            it.newRoot = { Screen(viewId = FIRST).also(screens::add).root }
        }
        manager.beginTransaction().add(stage.window.id, host).commitNow()
        frames(100)
        repeat(2) { round ->
            screens.last().pushed(KEY)
            manager.beginTransaction().replace(stage.window.id, Fragment()).addToBackStack("other").commit()
            frames(1000)
            assertEquals("SETUP: roots", round + 1, screens.size)
            val thrown = runCatching { back() }.exceptionOrNull()
            assertEquals("thrown on return $round", null, thrown?.toString())
            assertEquals("SETUP: no new root on return $round", round + 2, screens.size)
        }
        screens.last().push(KEY)
        assertEquals("pages that entered in the last root", listOf(KEY), screens.last().entered.toList())
        back()
        assertEquals("popped in the last root", listOf(KEY), screens.last().popped.toList())
        assertTrue("the host's fragment is gone", host.isAdded)
    }

    @Test
    fun bothRootsCanPushAfterTheActivityIsCreatedAgain() {
        Screen(viewId = FIRST).show().pushed(KEY)
        val saved = stage.stopAndSaveState()
        stage.controller.destroy()
        val next = Stage(saved)
        val first = Screen(next, FIRST)
        val second = Screen(next, SECOND)
        next.start()
        first.show()
        second.show()
        assertEquals("restored entries on the back stack", 0, next.manager.backStackEntryCount)
        first.push(KEY)
        second.push(KEY)
        frames(4000)
        assertEquals("pages that entered", listOf(listOf(KEY), listOf(KEY)), entered(first, second))
    }

    /** The first root had a page and is not built again. Its page is empty now and must not cost a Back. */
    @Test
    fun aRestoredPageWithoutItsRootDoesNotStay() {
        Screen(viewId = FIRST).show().pushed(KEY)
        val saved = stage.stopAndSaveState()
        stage.controller.destroy()
        val next = Stage(saved)
        val second = Screen(next, SECOND)
        next.start()
        second.show()
        frames(1000)
        assertEquals("restored entries on the back stack", 0, next.manager.backStackEntryCount)
    }

    @Test
    fun withoutANameTheSecondRootReportsAnErrorAndTheFirstKeepsItsPage() {
        val first = Screen().show().pushed(KEY)
        ShadowLog.reset()
        val thrown = runCatching {
            Screen().show().push(KEY)
            frames(4000)
        }.exceptionOrNull()
        val reported = ShadowLog.getLogs().filter { it.type >= Log.ERROR }.map { it.msg } + listOfNotNull(thrown?.message)
        assertTrue("the page of the first root is gone", first.shows(KEY))
        assertTrue("no error names the missing id: $reported", reported.any { Regex("\\bid\\b").containsMatchIn(it) })
    }

    private companion object {
        /** View ids that a host would have in its resources, the same in every run. */
        const val FIRST = 0x7f0a0001
        const val SECOND = 0x7f0a0002
        const val KEY = "bn-screen-1"
    }
}
