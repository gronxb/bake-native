package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.lang.ref.WeakReference

/**
 * The end of a root that has a screen stack, while its activity lives on (#761). The pages are fragments, so
 * the `FragmentManager` of the activity can keep them, and the root with them, after `destroy()`.
 */
class StackDestroyTest : StackTestBase() {
    /** [scenario] runs in a frame of its own, so no local keeps the root. The activity lives on. */
    private fun assertFreedAfter(scenario: () -> Screen) {
        val root = referenceAfter(scenario)
        frames(4000)
        assertEquals("held after its end", emptyList<String>(), stillHeld(mapOf("root" to root)))
    }

    private fun referenceAfter(scenario: () -> Screen) = WeakReference<Any>(scenario().root)

    /** The other tests stand on this: nothing but the stack keeps a root in a living activity. */
    @Test
    fun withoutAPushedPageItIsFreed() = assertFreedAfter {
        Screen().show().apply {
            root.destroy()
            leave()
        }
    }

    @Test
    fun withAPushedPageItIsFreed() = assertFreedAfter {
        Screen().show().pushed("a").apply {
            root.destroy()
            leave()
        }
    }

    @Test
    fun destroyedAfterItLeftTheWindow() = assertFreedAfter {
        Screen().show().pushed("a").apply {
            leave()
            frames(100)
            root.destroy()
        }
    }

    @Test
    fun destroyedAfterTheStateWasSaved() = assertFreedAfter {
        Screen().show().pushed("a").apply {
            stage.stopAndSaveState()
            root.destroy()
            leave()
        }
    }

    /** Else the user has to press Back once for each page that is not there any more. */
    @Test
    fun noPageStaysOnTheBackStackWhenTheActivityReturns() {
        Screen().show().pushed("a").apply {
            stage.stopAndSaveState()
            root.destroy()
            leave()
        }
        stage.controller.start().resume()
        frames(1000)
        assertEquals("entries on the back stack", 0, manager.backStackEntryCount)
    }

    @Test
    fun destroyedTwiceWithoutAPushedPage() = assertFreedAfter {
        Screen().show().apply {
            root.destroy()
            root.destroy()
            leave()
            root.destroy()
        }
    }

    @Test
    fun destroyedTwiceWithAPushedPage() = assertFreedAfter {
        Screen().show().pushed("a").apply {
            root.destroy()
            root.destroy()
            leave()
            root.destroy()
        }
    }

    @Test
    fun withATabItIsFreed() = assertFreedAfter {
        Screen().show().tabWithAPage().apply {
            root.destroy()
            leave()
        }
    }

    @Test
    fun withATabDestroyedAfterTheStateWasSaved() = assertFreedAfter {
        Screen().show().tabWithAPage().apply {
            stage.stopAndSaveState()
            root.destroy()
            leave()
        }
    }

    @Test
    fun afterAReloadAPageCanBePushed() {
        Screen().show().reload().pushed("a")
    }

    /** Today the old page is still in the `FragmentManager`, and the new document cannot push. */
    @Test
    fun afterAReloadWithAPushedPageAPageCanBePushed() {
        val screen = Screen().show().pushed("a").reload().push("a")
        frames(4000)
        assertEquals("pages that entered after the reload", listOf("a"), screen.entered.toList())
        assertEquals("entries on the back stack", 1, manager.backStackEntryCount)
    }

    /** What waits for the return of the host must end with it. */
    @Test
    fun theHostNeverStartsAgain() {
        val held = closeWithoutReturn()
        frames(4000)
        assertEquals("held after the activity's end", emptyList<String>(), stillHeld(held))
    }

    private fun closeWithoutReturn(): Map<String, WeakReference<out Any>> {
        val other = Stage()
        frames(100)
        val screen = Screen(other).show().pushed("a")
        other.stopAndSaveState()
        screen.root.destroy()
        other.controller.destroy()
        return mapOf("root" to WeakReference(screen.root), "activity" to WeakReference(other.activity))
    }

    /** What the host's own `commitNow()` throws when it removes the fragment that shows the root. */
    private fun removeHost(destroysItsRoot: Boolean, fill: Screen.() -> Unit): String? {
        val screen = Screen()
        val host = StackDestroyHost().also {
            it.root = screen.root
            it.destroysItsRoot = destroysItsRoot
        }
        manager.beginTransaction().add(stage.window.id, host).commitNow()
        frames(100)
        assertTrue("SETUP: the root is not in the window", screen.root.isAttachedToWindow)
        screen.fill()
        val thrown = runCatching { manager.beginTransaction().remove(host).commitNow() }.exceptionOrNull()
        frames(1000)
        if (thrown == null) assertTrue("SETUP: the root is still in the window", !screen.root.isAttachedToWindow)
        return thrown?.toString()
    }

    @Test
    fun aHostCanRemoveItsFragmentWithARoot() {
        assertEquals("thrown", null, removeHost(destroysItsRoot = true) {})
    }

    @Test
    fun aHostCanRemoveItsFragmentWithAPushedPage() {
        assertEquals("thrown", null, removeHost(destroysItsRoot = true) { pushed("a") })
    }

    @Test
    fun aRootIsFreedWhenItsHostFragmentEnds() = assertFreedAfter {
        val screen = Screen()
        val host = StackDestroyHost().also {
            it.root = screen.root
            it.destroysItsRoot = true
        }
        manager.beginTransaction().add(stage.window.id, host).commitNow()
        frames(100)
        screen.pushed("a")
        manager.beginTransaction().remove(host).commitNow()
        screen
    }

    @Test
    fun aHostCanRemoveItsFragmentWithARootThatHasTabs() {
        assertEquals("thrown", null, removeHost(destroysItsRoot = false) { tabWithAPage() })
        assertTrue("a tab is left", manager.fragments.none { it is BakeTabFragment })
    }

    @Test
    fun aHostCanDestroyARootThatHasTabsInOnDestroyView() {
        assertEquals("thrown", null, removeHost(destroysItsRoot = true) { tabWithAPage() })
        assertTrue("a tab is left", manager.fragments.none { it is BakeTabFragment })
    }

    /** Page a, then the host's own entry: Back never skips one, and never takes the host's first. */
    @Test
    fun backPopsThePageAndThenGoesToTheHost() {
        val screen = Screen()
        val host = StackDestroyHost().also { it.root = screen.root }
        manager.beginTransaction().add(stage.window.id, host).addToBackStack("host").commit()
        frames(100)
        screen.pushed("a")
        assertEquals("SETUP: primary navigation fragment", null, manager.primaryNavigationFragment)
        back()
        assertEquals("popped by the first Back", listOf("a"), screen.popped.toList())
        assertTrue("the first Back also closed the host's fragment", host.isAdded)
        back()
        assertTrue("the second Back did not reach the host", !host.isAdded)
    }

    @Test
    fun aHiddenHostFragmentComesBackWithItsPage() {
        val screen = Screen()
        val host = StackDestroyHost().also { it.root = screen.root }
        manager.beginTransaction().add(stage.window.id, host).commitNow()
        frames(100)
        screen.pushed("a")
        manager.beginTransaction().hide(host).addToBackStack("other").commit()
        frames(1000)
        assertTrue("SETUP: the host is not hidden", host.isHidden)
        back()
        assertTrue("SETUP: the host is still hidden", !host.isHidden)
        assertTrue("page a is gone", screen.shows("a"))
        back()
        assertEquals("popped by the next Back", listOf("a"), screen.popped.toList())
    }
}
