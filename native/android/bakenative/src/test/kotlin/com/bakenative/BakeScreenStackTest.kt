package com.bakenative

import android.animation.AnimatorSet
import android.os.Bundle
import android.os.Looper
import android.view.View
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.Toolbar
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.transition.Fade
import androidx.transition.Slide
import androidx.transition.TransitionSet
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeScreenStackTest {
    private val controller = Robolectric.buildActivity(FragmentActivity::class.java).setup()
    private val activity = controller.get()
    private val container = FrameLayout(activity).also { activity.setContentView(it) }
    private val first = FrameLayout(activity).also { container.addView(it) }
    private val views = mutableMapOf<String, View>("bn-screen-0" to first)
    private val popped = mutableListOf<String>()
    private val entered = mutableListOf<String>()
    private var headerPage: View? = null
    private val stack = BakeScreenStack(
        activity, container, views::get, popped::add, entered::add,
        onPageChanged = { headerPage = it },
    )
    private val manager = activity.supportFragmentManager
    private val main = shadowOf(Looper.getMainLooper())

    @Test
    fun tabSelectionRetainsBothStacksAndRoutesBackToTheSelectedFragment() {
        fun select(id: String) {
            stack.call("stack", listOf(id, "activate"))
        }
        for (id in listOf("home", "inbox")) {
            val slot = BakeView(activity).also { container.addView(it) }
            views["bn-tab-" + id] = slot
            views["bn-root-" + id] = View(activity).also { slot.addView(it) }
            select(id)
            slot.applyFrame(0, 0, 360, 640)
            assertEquals(360, manager.primaryNavigationFragment!!.requireView().width)
            assertEquals(640, manager.primaryNavigationFragment!!.requireView().height)
            views[id] = BakeView(activity).also { slot.addView(it); it.applyFrame(0, 0, 360, 640) }
            assertEquals(true, stack.call("stack", listOf(id, "push", mapOf("key" to id, "template" to "default"))))
            main.idleFor(500, TimeUnit.MILLISECONDS)
        }
        select("home")
        assertEquals(views["home"], headerPage)
        activity.onBackPressedDispatcher.onBackPressed()
        main.idleFor(500, TimeUnit.MILLISECONDS)
        assertEquals(listOf("home"), popped)
        select("inbox")
        assertEquals(views["inbox"], headerPage)
        assertEquals(1, manager.primaryNavigationFragment!!.childFragmentManager.backStackEntryCount)
        stack.reset()
        assertTrue(manager.fragments.none { it is BakeTabFragment })
    }

    @Test
    fun hideTabBarPushKeepsTabBarAttachedToFirstStackAndRepinsOnBack() {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.ignoresSafeArea = true
        activity.setContentView(root)
        root.layout(0, 0, 1080, 2400)
        val bar = root.host.createView(11) as BakeTabBarView
        root.pageScrollView.addView(bar)
        root.host.setCustomPayload(
            bar,
            0,
            """{"selected":"home","items":[{"id":"home","title":"Home"},{"id":"inbox","title":"Inbox"}]}""",
        )
        val tabViews = mutableMapOf<String, View>()
        val tabPopped = mutableListOf<String>()
        val tabStack = BakeScreenStack(
            activity,
            root,
            tabViews::get,
            tabPopped::add,
            onTabBarHostChanged = root::setTabBarHostView,
        )
        root.setTabBarHostView(null)
        assertSame(root, bar.parent)
        assertEquals(View.VISIBLE, bar.visibility)
        assertTrue(bar.interactive)

        for (id in listOf("home", "inbox")) {
            val slot = BakeView(activity).also {
                root.pageScrollView.addView(it)
                it.applyFrame(0, 0, 1080, 2400)
            }
            val base = BakeView(activity).also {
                slot.addView(it)
                it.applyFrame(0, 0, 1080, 2400)
            }
            tabViews["bn-tab-$id"] = slot
            tabViews["bn-root-$id"] = base
            tabStack.call("stack", listOf(id, "activate"))
        }
        tabStack.call("stack", listOf("home", "activate"))
        val homeRoot = tabViews["bn-root-home"] as BakeView

        val about = BakeView(activity).also {
            (tabViews["bn-tab-home"] as BakeView).addView(it)
            it.applyFrame(0, 0, 1080, 2400)
        }
        tabViews["about"] = about
        assertEquals(
            true,
            tabStack.call(
                "stack",
                listOf("home", "push", mapOf("key" to "about", "template" to "default", "context" to mapOf("hideTabBar" to true))),
            ),
        )
        main.idleFor(500, TimeUnit.MILLISECONDS)
        assertSame(homeRoot, bar.parent)
        assertEquals(View.VISIBLE, bar.visibility)
        assertFalse(bar.interactive)
        assertTrue(root.height > 0)
        assertEquals(root.height, bar.bottom)

        // Switching to Inbox re-pins the tab bar to root; switching back to Home parks it on Home's first stack page.
        tabStack.call("stack", listOf("inbox", "activate"))
        assertSame(root, bar.parent)
        assertTrue(bar.interactive)
        tabStack.call("stack", listOf("home", "activate"))
        assertSame(homeRoot, bar.parent)
        assertFalse(bar.interactive)

        // System back pops About and re-pins the tab bar back onto root.
        activity.onBackPressedDispatcher.onBackPressed()
        main.idleFor(500, TimeUnit.MILLISECONDS)
        assertEquals(listOf("about"), tabPopped)
        assertSame(root, bar.parent)
        assertEquals(View.VISIBLE, bar.visibility)
        assertTrue(bar.interactive)
        tabStack.reset()
        root.destroy()
    }

    @Test
    fun pageFadeRestoresAlphaOnBakeViewAndHeaderBackButtonPopsStack() {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.headerInHostBar = false
        root.ignoresSafeArea = true
        activity.setContentView(root)
        root.layout(0, 0, 1080, 2400)

        val home = BakeView(activity).apply {
            applyFrame(0, 0, 1080, 2400)
            applyVisual(0, 0f, 0f, 0f, 0f, 0f, 0, 1f, true, 0f, 0, 0)
        }
        val homeHeader = root.host.createView(10) as BakeHeaderView
        home.addView(homeHeader)
        root.host.setCustomPayload(homeHeader, 0, """{"title":"Home"}""")
        root.pageScrollView.addView(home)

        val about = BakeView(activity).apply {
            applyFrame(0, 0, 1080, 2400)
            applyVisual(0, 0f, 0f, 0f, 0f, 0f, 0, 1f, true, 0f, 0, 0)
        }
        val aboutHeader = root.host.createView(10) as BakeHeaderView
        about.addView(aboutHeader)
        root.host.setCustomPayload(aboutHeader, 0, """{"title":"About"}""")

        // Verify PageFade animates alpha 0 -> 1 -> 0 and always restores alpha=1 and willNotDraw=true.
        val appear = PageFade(1f).onAppear(root, about, null, null) as AnimatorSet
        appear.start()
        assertEquals(0f, about.alpha, 0.01f)
        appear.end()
        assertEquals(1f, about.alpha, 0f)
        assertTrue(about.willNotDraw())

        // Verify pinned header shows Back arrow only on pushed screen, and tapping it pops the stack.
        val viewsMap = mutableMapOf<String, View>("bn-screen-0" to home, "about" to about)
        val poppedList = mutableListOf<String>()
        val navStack = BakeScreenStack(
            activity,
            root,
            viewsMap::get,
            poppedList::add,
            onPageChanged = root::showScreenHeader,
            onTabBarHostChanged = root::setTabBarHostView,
        )
        root.screenStack = navStack
        root.showScreenHeader(home)

        fun findBackButton(): View? {
            val found = ArrayList<View>()
            root.findViewsWithText(found, "Navigate up", View.FIND_VIEWS_WITH_CONTENT_DESCRIPTION)
            return found.firstOrNull()
        }
        assertEquals(null, findBackButton())

        root.pageScrollView.addView(about)
        assertEquals(true, navStack.call("push", listOf("about", "default", emptyMap<String, Any>())))
        main.idleFor(500, TimeUnit.MILLISECONDS)
        assertEquals(1f, about.alpha, 0f)
        assertTrue(about.willNotDraw())

        val backButton = requireNotNull(findBackButton())
        backButton.performClick()
        main.idleFor(500, TimeUnit.MILLISECONDS)
        assertEquals(listOf("about"), poppedList)
        assertEquals(1f, home.alpha, 0f)
        assertTrue(home.willNotDraw())
        assertEquals(null, findBackButton())

        navStack.reset()
        root.destroy()
    }

    private fun push(held: Boolean = true) {
        val args = listOf("detail", "default", mapOf("context" to mapOf("postpone" to held)))
        assertEquals(true, stack.call("push", args))
        assertEquals(false, stack.call("push", args))
        views["detail"] = FrameLayout(activity).also { container.addView(it) }
        main.idleFor(150, TimeUnit.MILLISECONDS)
    }

    @Test
    fun edgeToEdgeStackKeepsItsFullHeightUnderThePinnedHeader() {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.headerInHostBar = false
        root.layout(0, 0, 1080, 2400)
        val header = root.host.createView(10) as BakeHeaderView
        first.addView(header)
        root.host.setCustomPayload(header, 0, """{"title":"Home"}""")
        root.showScreenHeader(first)
        assertTrue(root.pageScrollView.top > 0)
        root.ignoresSafeArea = true
        assertEquals(0, root.pageScrollView.top)
        assertEquals(2400, root.pageScrollView.height)
        root.destroy()
    }

    @Test
    fun defaultPushAndReturnMoveTheWholePageInOppositeDirections() {
        push(held = false)
        main.idleFor(1, TimeUnit.SECONDS)
        val detail = requireNotNull(manager.findFragmentByTag("detail"))
        assertTrue(first.isTransitionGroup)
        val view = requireNotNull(detail.view) as FrameLayout
        assertTrue(view.isTransitionGroup)
        val enter = detail.enterTransition as Fade
        view.layout(0, 0, 400, 800)
        val incoming = enter.onAppear(container, view, null, null)!!
        incoming.start()
        assertTrue(view.translationX > 0f)
        incoming.end()
        assertEquals(0f, view.translationX, 0f)
        val outgoing = (detail.returnTransition as Fade).onDisappear(container, view, null, null)!!
        outgoing.start()
        (outgoing as AnimatorSet).currentPlayTime = outgoing.totalDuration / 2
        assertTrue(view.translationX > 0f)
        outgoing.end()
        assertEquals(0f, view.translationX, 0f)
    }

    @Test
    fun interruptedPageFadePreservesRestingTranslationAndRespectsRootRtl() {
        val view = FrameLayout(activity)
        container.layout(0, 0, 400, 800)
        view.layout(0, 0, 400, 800)

        // Start enter, pause mid-flight, then interrupt with return before cancelling the first animator.
        val enter = PageFade(1f).onAppear(container, view, null, null) as AnimatorSet
        enter.start()
        enter.currentPlayTime = enter.totalDuration / 2
        assertTrue(view.translationX > 0f)

        val interrupt = PageFade(1f).onDisappear(container, view, null, null) as AnimatorSet
        enter.cancel()
        interrupt.start()
        interrupt.end()
        assertEquals(0f, view.translationX, 0f)

        // RTL on the attached scene root flips slide direction even if a disappearing snapshot lacks layoutDirection.
        activity.applicationInfo.flags =
            activity.applicationInfo.flags or android.content.pm.ApplicationInfo.FLAG_SUPPORTS_RTL
        container.layoutDirection = View.LAYOUT_DIRECTION_RTL
        assertEquals(View.LAYOUT_DIRECTION_RTL, container.layoutDirection)
        val detached = View(activity)
        val rtlEnter = PageFade(1f).onAppear(container, detached, null, null) as AnimatorSet
        rtlEnter.start()
        assertTrue(detached.translationX < 0f)
        rtlEnter.end()
        assertEquals(0f, detached.translationX, 0f)

        val rtlExit = PageFade(1f).onDisappear(container, detached, null, null) as AnimatorSet
        rtlExit.start()
        rtlExit.currentPlayTime = rtlExit.totalDuration / 2
        assertTrue(detached.translationX < 0f)
        rtlExit.end()
        assertEquals(0f, detached.translationX, 0f)
    }

    @Test
    fun mixedTransitionsRestoreEachPagesTransitionGroupOnResume() {
        push(held = false)
        main.idleFor(1, TimeUnit.SECONDS)
        val detail = views["detail"] as FrameLayout
        assertTrue(detail.isTransitionGroup)

        // Pushing a non-PageFade screen clears transitionGroup so shared elements can resolve.
        val zoom = FrameLayout(activity).also { container.addView(it) }
        views["photo"] = zoom
        assertEquals(true, stack.call("push", listOf("photo", "zoom", emptyMap<String, Any>())))
        main.idleFor(1, TimeUnit.SECONDS)
        assertFalse(detail.isTransitionGroup)
        assertFalse(zoom.isTransitionGroup)

        // Popping back to detail restores transitionGroup for detail's own PageFade return.
        stack.call("pop", emptyList())
        main.idleFor(1, TimeUnit.SECONDS)
        assertTrue(detail.isTransitionGroup)

        // Reverse order: pushing default on top of a zoom screen sets transitionGroup,
        // and popping restores false when returning to the zoom screen.
        stack.call("pop", emptyList())
        main.idleFor(1, TimeUnit.SECONDS)
        val zoomBase = FrameLayout(activity).also { container.addView(it) }
        views["zoom-base"] = zoomBase
        assertEquals(true, stack.call("push", listOf("zoom-base", "zoom", emptyMap<String, Any>())))
        main.idleFor(1, TimeUnit.SECONDS)
        assertFalse(zoomBase.isTransitionGroup)

        val leaf = FrameLayout(activity).also { container.addView(it) }
        views["leaf"] = leaf
        assertEquals(true, stack.call("push", listOf("leaf", "default", emptyMap<String, Any>())))
        main.idleFor(1, TimeUnit.SECONDS)
        assertTrue(zoomBase.isTransitionGroup)
        assertTrue(leaf.isTransitionGroup)

        stack.call("pop", emptyList())
        main.idleFor(1, TimeUnit.SECONDS)
        assertFalse(zoomBase.isTransitionGroup)
    }

    @Test
    fun toolbarFollowsTheVisiblePageEvenWhenThePreviousHeaderUpdates() {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        val toolbar = Toolbar(activity).apply { title = "Host" }
        root.hostToolbar = toolbar
        val trips = root.host.createView(10) as BakeHeaderView
        val city = root.host.createView(10) as BakeHeaderView
        first.addView(trips)
        val detail = FrameLayout(activity).apply { addView(city) }
        root.host.setCustomPayload(trips, 0, """{"title":"Trips"}""")
        root.host.setCustomPayload(city, 0, """{"title":"City","rightItems":[{"id":"save","title":"Save"}]}""")
        root.showScreenHeader(first)
        assertEquals("Trips", toolbar.title)
        root.showScreenHeader(detail)
        root.host.setCustomPayload(trips, 0, """{"title":"Updated"}""")
        assertEquals("City", toolbar.title)
        assertSame(first, trips.parent)
        val save = ArrayList<View>()
        toolbar.findViewsWithText(save, "Save", View.FIND_VIEWS_WITH_TEXT)
        assertTrue(save.single() is Button)
        root.showScreenHeader(first)
        assertEquals("Updated", toolbar.title)
        save.clear()
        toolbar.findViewsWithText(save, "Save", View.FIND_VIEWS_WITH_TEXT)
        assertTrue(save.isEmpty())
        root.showScreenHeader(FrameLayout(activity))
        assertEquals("Host", toolbar.title)
        root.destroy()
    }

    @Test
    fun onlyReleaseAfterLayoutAndReturnTheOriginalViewOnSystemBack() {
        push()
        val detail = requireNotNull(manager.findFragmentByTag("detail"))
        assertFalse(detail.isResumed)
        assertSame(first, headerPage)
        assertTrue(entered.isEmpty())
        stack.call("startPostponedEnterTransition", emptyList())
        main.idleFor(1, TimeUnit.SECONDS)
        assertEquals(Lifecycle.State.RESUMED, detail.lifecycle.currentState)
        assertEquals(listOf("detail"), entered)
        assertSame(views["detail"], detail.view)
        assertSame(detail.view, headerPage)
        activity.onBackPressedDispatcher.onBackPressed()
        main.idleFor(1, TimeUnit.SECONDS)
        assertSame(first, manager.findFragmentByTag("bn-screen-0")?.view)
        assertSame(first, headerPage)
        assertEquals(listOf("detail"), popped)
        assertFalse(activity.isFinishing)
    }

    @Test
    fun customAndFallbackTemplatesApplyPerEdgeInBothDirections() {
        val host = BakeScreenStack(activity, container, views::get, popped::add, entered::add, mapOf(
            "default" to { BakeScreenTransition(enter = Fade().setDuration(170)) },
            "sheet" to { args -> BakeScreenTransition(
                enter = Slide().setDuration((args["duration"] as Number).toLong()),
                popExit = Slide().setDuration(100),
            ) },
        ))
        host.call("push", listOf("sheet", "sheet", mapOf("context" to mapOf("duration" to 240))))
        views["sheet"] = View(activity).also { container.addView(it) }
        main.idleFor(1, TimeUnit.SECONDS)
        val sheet = requireNotNull(manager.findFragmentByTag("sheet"))
        assertEquals(240L, (sheet.enterTransition as Slide).duration)
        host.call("push", listOf("more", "unknown", emptyMap<String, Any>()))
        views["more"] = View(activity).also { container.addView(it) }
        main.idleFor(1, TimeUnit.SECONDS)
        val more = requireNotNull(manager.findFragmentByTag("more"))
        assertEquals(170L, (more.enterTransition as Fade).duration)
        host.call("pop", emptyList())
        main.idleFor(1, TimeUnit.SECONDS)
        assertEquals(100L, (sheet.returnTransition as Slide).duration)
        assertEquals(listOf("sheet", "more"), entered)
        assertEquals(listOf("more"), popped)
    }

    @Test
    fun aSecondPushRestoresTheIntermediatePageBeforeTheRoot() {
        push(held = false)
        main.idleFor(1, TimeUnit.SECONDS)
        val detail = requireNotNull(views["detail"])
        assertEquals(true, stack.call("push", listOf("editor", "default", emptyMap<String, Any>())))
        views["editor"] = View(activity).also { container.addView(it) }
        main.idleFor(1, TimeUnit.SECONDS)
        assertEquals(2, manager.backStackEntryCount)
        assertTrue(popped.isEmpty())
        stack.call("pop", emptyList())
        main.idleFor(1, TimeUnit.SECONDS)
        assertSame(detail, manager.findFragmentByTag("detail")?.view)
        assertSame(detail, headerPage)
        assertEquals(listOf("editor"), popped)
        activity.onBackPressedDispatcher.onBackPressed()
        main.idleFor(1, TimeUnit.SECONDS)
        assertSame(first, manager.findFragmentByTag("bn-screen-0")?.view)
        assertSame(first, headerPage)
        assertEquals(listOf("editor", "detail"), popped)
    }

    @Test
    fun onlyRestoredTabHostsAreRemovedWhenAnotherRuntimeStarts() {
        views["bn-tab-home"] = FrameLayout(activity).also { container.addView(it) }
        stack.call("stack", listOf("home", "activate"))
        BakeScreenStack(activity, container, views::get, popped::add)
        assertTrue(manager.primaryNavigationFragment is BakeTabFragment)
        val saved = Bundle()
        controller.pause().saveInstanceState(saved).stop().destroy()
        val restored = Robolectric.buildActivity(FragmentActivity::class.java).create(saved)
        val host = restored.get()
        val newRoot = FrameLayout(host).also { host.setContentView(it) }
        BakeScreenStack(host, newRoot, { null }, popped::add)
        restored.start().resume().visible()
        main.idle()
        assertTrue(host.supportFragmentManager.fragments.none { it is BakeTabFragment })
    }

    @Test
    fun aNewRuntimeDoesNotRestoreFragmentsFromTheOldViewTree() {
        push(held = false)
        main.idleFor(1, TimeUnit.SECONDS)
        assertEquals(1, manager.backStackEntryCount)
        val saved = Bundle()
        controller.pause().saveInstanceState(saved).stop().destroy()
        val restored = Robolectric.buildActivity(FragmentActivity::class.java).create(saved)
        val host = restored.get()
        val newRoot = FrameLayout(host).also { host.setContentView(it) }
        BakeScreenStack(host, newRoot, { null }, popped::add)
        restored.start().resume().visible()
        main.idle()
        assertEquals(0, host.supportFragmentManager.backStackEntryCount)
        assertTrue(host.supportFragmentManager.fragments.isEmpty())
        assertTrue(popped.isEmpty())
    }

    @Test
    fun cachedImageCanReleaseBeforeTheDestinationCommits() {
        val context = mapOf("sourceId" to "thumb", "destinationId" to "hero", "postpone" to true)
        views["thumb"] = ImageView(activity).also { first.addView(it, 60, 40) }
        stack.call("push", listOf("photo", "zoom", mapOf("context" to context)))
        stack.call("startPostponedEnterTransition", emptyList())
        val photo = FrameLayout(activity).also { container.addView(it) }
        views["photo"] = photo
        views["hero"] = ImageView(activity).also { photo.addView(it, 300, 240) }
        main.idleFor(1, TimeUnit.SECONDS)
        val fragment = requireNotNull(manager.findFragmentByTag("photo"))
        assertTrue(fragment.sharedElementEnterTransition is TransitionSet)
        assertTrue(fragment.isResumed)
        assertEquals("photo", views["hero"]?.transitionName)
        assertEquals("thumb", views["thumb"]?.transitionName)
    }

    @Test
    fun lazyImageAppearingAfterTheFragmentMountsStillParticipatesInZoom() {
        val context = mapOf("sourceId" to "thumb", "destinationId" to "hero", "postpone" to true)
        views["thumb"] = ImageView(activity).also { first.addView(it, 60, 40) }
        stack.call("push", listOf("photo", "zoom", mapOf("context" to context)))
        val photo = FrameLayout(activity).also { container.addView(it) }
        views["photo"] = photo
        main.idleFor(150, TimeUnit.MILLISECONDS)
        val fragment = requireNotNull(manager.findFragmentByTag("photo"))
        assertFalse(fragment.isResumed)
        views["hero"] = ImageView(activity).also { photo.addView(it, 300, 240) }
        stack.call("startPostponedEnterTransition", emptyList())
        main.idleFor(1, TimeUnit.SECONDS)
        assertTrue(fragment.isResumed)
        assertEquals("photo", views["hero"]?.transitionName)
    }

    @Test
    fun popWhileWaitingForAnImageCancelsExactlyOnce() {
        push()
        stack.call("pop", emptyList())
        stack.call("startPostponedEnterTransition", emptyList())
        main.idleFor(4, TimeUnit.SECONDS)
        assertSame(first, manager.findFragmentByTag("bn-screen-0")?.view)
        assertSame(first, headerPage)
        assertEquals(listOf("detail"), popped)
        assertEquals(0, manager.backStackEntryCount)
    }

    @Test
    fun missingImageCallbackCannotPermanentlyBlockNavigation() {
        push()
        main.idleFor(4, TimeUnit.SECONDS)
        assertTrue(manager.findFragmentByTag("detail")?.isResumed == true)
        stack.call("pop", emptyList())
        main.idleFor(1, TimeUnit.SECONDS)
        assertEquals(listOf("detail"), popped)
    }

    @Test
    fun systemBackOnSecondaryTabRootReturnsToInitialTab() {
        var returnedToFirst = 0
        lateinit var tabStack: BakeScreenStack
        tabStack = BakeScreenStack(
            activity,
            container,
            views::get,
            popped::add,
            entered::add,
            onBackToFirstTab = {
                returnedToFirst++
                tabStack.call("stack", listOf("home", "activate"))
                true
            },
        )
        for (id in listOf("home", "inbox")) {
            val slot = BakeView(activity).also { container.addView(it) }
            views["bn-tab-$id"] = slot
            views["bn-root-$id"] = BakeView(activity).also { slot.addView(it); it.applyFrame(0, 0, 360, 640) }
            slot.applyFrame(0, 0, 360, 640)
            tabStack.call("stack", listOf(id, "activate"))
        }
        // Push a detail screen inside the secondary tab ("inbox").
        val inboxSlot = views["bn-tab-inbox"] as BakeView
        views["message"] = BakeView(activity).also { inboxSlot.addView(it); it.applyFrame(0, 0, 360, 640) }
        assertEquals(true, tabStack.call("stack", listOf("inbox", "push", mapOf("key" to "message", "template" to "default"))))
        main.idleFor(500, TimeUnit.MILLISECONDS)

        // First system back pops the pushed screen inside Inbox without switching tabs.
        activity.onBackPressedDispatcher.onBackPressed()
        main.idleFor(500, TimeUnit.MILLISECONDS)
        assertEquals(listOf("message"), popped)
        assertEquals(0, returnedToFirst)

        // Second system back at the Inbox root returns to the initial tab ("home") instead of finishing.
        activity.onBackPressedDispatcher.onBackPressed()
        main.idleFor(200, TimeUnit.MILLISECONDS)
        assertEquals(1, returnedToFirst)
        assertFalse(activity.isFinishing)

        // System back at the initial tab ("home") root is not intercepted by tabRootBackCallback.
        tabStack.dispose()
    }
}
