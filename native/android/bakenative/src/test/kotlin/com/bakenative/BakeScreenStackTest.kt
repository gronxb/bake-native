package com.bakenative

import android.animation.AnimatorSet
import android.animation.ValueAnimator
import android.graphics.Insets
import android.os.Bundle
import android.os.Looper
import android.view.View
import android.view.WindowInsets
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

    /** Each root keeps its pages in a manager of its own. The tabs are in [manager]. */
    private fun pagesOf(stack: BakeScreenStack) = requireNotNull(stack.pageManager)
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
        val homeContainer = homeRoot.parent as BakePageContainer
        assertFalse(homeContainer.clipChildren)
        assertFalse(homeContainer.clipToPadding)
        assertSame(homeContainer, bar.parent)
        assertSame(bar, homeContainer.hostedTabBar)
        assertEquals(View.VISIBLE, bar.visibility)
        assertFalse(bar.interactive)
        assertTrue(root.height > 0)
        assertEquals(root.height, bar.bottom)

        // Switching to Inbox re-pins the tab bar to root; switching back to Home parks it on Home's unclipped page container.
        tabStack.call("stack", listOf("inbox", "activate"))
        assertSame(root, bar.parent)
        assertEquals(null, homeContainer.hostedTabBar)
        assertTrue(bar.interactive)
        tabStack.call("stack", listOf("home", "activate"))
        assertSame(homeContainer, bar.parent)
        assertSame(bar, homeContainer.hostedTabBar)
        assertFalse(bar.interactive)

        // System back pops About and re-pins the tab bar back onto root.
        activity.onBackPressedDispatcher.onBackPressed()
        main.idleFor(500, TimeUnit.MILLISECONDS)
        assertEquals(listOf("about"), tabPopped)
        assertSame(root, bar.parent)
        assertEquals(null, homeContainer.hostedTabBar)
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

        // Verify default RNS v5 transition animates alpha 0 -> 1 and always restores alpha=1 and willNotDraw=true.
        val defaultDef = BakeScreenAnimationPresets.defaultPreset(sdkInt = 34)
        val appear = BakeScreenTimelineTransition(defaultDef.push.enter, defaultDef.push.exitZOrder)
            .onAppear(root, about, null, null) as ValueAnimator
        appear.start()
        assertEquals(0f, about.alpha, 0.01f)
        appear.end()
        assertEquals(1f, about.alpha, 0f)
        assertTrue(about.willNotDraw())

        // Verify per-page headers show Back arrow only on pushed screen, and tapping it pops the stack.
        val viewsMap = mutableMapOf<String, View>("bn-screen-0" to home, "about" to about)
        val poppedList = mutableListOf<String>()
        val navStack = BakeScreenStack(
            activity,
            root,
            viewsMap::get,
            poppedList::add,
            onPageChanged = root::showScreenHeader,
            onTabBarHostChanged = root::setTabBarHostView,
            onSyncPageHeader = root::syncPageHeader,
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
        val base = requireNotNull(pagesOf(stack).findFragmentByTag("bn-screen-0")) as BakePageFragment
        val detail = requireNotNull(pagesOf(stack).findFragmentByTag("detail")) as BakePageFragment
        assertTrue(requireNotNull(base.pageContainer).isTransitionGroup)
        val view = requireNotNull(detail.view) as BakePageContainer
        assertSame(views["detail"], detail.page)
        assertTrue(view.isTransitionGroup)
        val enter = detail.enterTransition as BakeScreenTimelineTransition
        view.layout(0, 0, 400, 800)
        val incoming = enter.onAppear(container, view, null, null) as ValueAnimator
        incoming.start()
        assertTrue(view.translationX > 0f)
        incoming.end()
        assertEquals(0f, view.translationX, 0f)
        val outgoing = (detail.returnTransition as BakeScreenTimelineTransition)
            .onDisappear(container, view, null, null) as ValueAnimator
        outgoing.start()
        outgoing.currentPlayTime = outgoing.duration / 2
        assertTrue(view.translationX > 0f)
        outgoing.end()
        assertEquals(0f, view.translationX, 0f)
    }

    @Test
    fun interruptedTimelineTransitionPreservesRestingTranslationAndRespectsRootRtl() {
        val view = FrameLayout(activity)
        container.layout(0, 0, 400, 800)
        view.layout(0, 0, 400, 800)
        val def = BakeScreenAnimationPresets.defaultPreset(sdkInt = 34)

        // Start enter, pause mid-flight, then interrupt with return before cancelling the first animator.
        val enter = BakeScreenTimelineTransition(def.push.enter, def.push.exitZOrder)
            .onAppear(container, view, null, null) as ValueAnimator
        enter.start()
        enter.currentPlayTime = enter.duration / 2
        assertTrue(view.translationX > 0f)

        val interrupt = BakeScreenTimelineTransition(def.pop.exit, def.pop.exitZOrder)
            .onDisappear(container, view, null, null) as ValueAnimator
        enter.cancel()
        interrupt.start()
        interrupt.end()
        assertEquals(0f, view.translationX, 0f)

        // RTL on the attached scene root flips LOGICAL_X slide direction even if a detached view lacks layoutDirection.
        activity.applicationInfo.flags =
            activity.applicationInfo.flags or android.content.pm.ApplicationInfo.FLAG_SUPPORTS_RTL
        container.layoutDirection = View.LAYOUT_DIRECTION_RTL
        assertEquals(View.LAYOUT_DIRECTION_RTL, container.layoutDirection)
        val detached = View(activity)
        val rtlEnter = BakeScreenTimelineTransition(def.push.enter, def.push.exitZOrder)
            .onAppear(container, detached, null, null) as ValueAnimator
        rtlEnter.start()
        assertTrue(detached.translationX < 0f)
        rtlEnter.end()
        assertEquals(0f, detached.translationX, 0f)

        val rtlExit = BakeScreenTimelineTransition(def.pop.exit, def.pop.exitZOrder)
            .onDisappear(container, detached, null, null) as ValueAnimator
        rtlExit.start()
        rtlExit.currentPlayTime = rtlExit.duration / 2
        assertTrue(detached.translationX < 0f)
        rtlExit.end()
        assertEquals(0f, detached.translationX, 0f)
    }

    /** The host's own container has the device's direction; the page has its root's. */
    @Test
    fun aPageSlidesInTheDirectionOfItsRootsLanguage() {
        activity.applicationInfo.flags =
            activity.applicationInfo.flags or android.content.pm.ApplicationInfo.FLAG_SUPPORTS_RTL
        container.layout(0, 0, 400, 800)
        for (rtl in listOf(true, false)) {
            container.layoutDirection = if (rtl) View.LAYOUT_DIRECTION_LTR else View.LAYOUT_DIRECTION_RTL
            val page = FrameLayout(activity)
            val host = BakePageContainer(activity, page, rtl)
            assertEquals(if (rtl) View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR, host.layoutDirection)
            assertEquals(rtl, ScreenLayoutMetrics.of(host, container).isRTL)
            assertEquals(rtl, ScreenLayoutMetrics.of(page, container).isRTL)
        }
    }

    @Test
    fun mixedTransitionsRestoreEachPagesTransitionGroupOnResume() {
        push(held = false)
        main.idleFor(1, TimeUnit.SECONDS)
        val detailFrag = requireNotNull(pagesOf(stack).findFragmentByTag("detail")) as BakePageFragment
        val detailHost = requireNotNull(detailFrag.pageContainer)
        assertTrue(detailHost.isTransitionGroup)

        // Pushing a non-PageFade screen clears transitionGroup so shared elements can resolve.
        val zoom = FrameLayout(activity).also { container.addView(it) }
        views["photo"] = zoom
        assertEquals(true, stack.call("push", listOf("photo", "zoom", emptyMap<String, Any>())))
        main.idleFor(1, TimeUnit.SECONDS)
        val photoHost = requireNotNull((pagesOf(stack).findFragmentByTag("photo") as BakePageFragment).pageContainer)
        assertFalse(detailHost.isTransitionGroup)
        assertFalse(photoHost.isTransitionGroup)

        // Popping back to detail restores transitionGroup for detail's own PageFade return.
        stack.call("pop", emptyList())
        main.idleFor(1, TimeUnit.SECONDS)
        assertTrue(detailHost.isTransitionGroup)

        // Reverse order: pushing default on top of a zoom screen sets transitionGroup,
        // and popping restores false when returning to the zoom screen.
        stack.call("pop", emptyList())
        main.idleFor(1, TimeUnit.SECONDS)
        val zoomBase = FrameLayout(activity).also { container.addView(it) }
        views["zoom-base"] = zoomBase
        assertEquals(true, stack.call("push", listOf("zoom-base", "zoom", emptyMap<String, Any>())))
        main.idleFor(1, TimeUnit.SECONDS)
        val zoomBaseHost = requireNotNull((pagesOf(stack).findFragmentByTag("zoom-base") as BakePageFragment).pageContainer)
        assertFalse(zoomBaseHost.isTransitionGroup)

        val leaf = FrameLayout(activity).also { container.addView(it) }
        views["leaf"] = leaf
        assertEquals(true, stack.call("push", listOf("leaf", "default", emptyMap<String, Any>())))
        main.idleFor(1, TimeUnit.SECONDS)
        val leafHost = requireNotNull((pagesOf(stack).findFragmentByTag("leaf") as BakePageFragment).pageContainer)
        assertTrue(zoomBaseHost.isTransitionGroup)
        assertTrue(leafHost.isTransitionGroup)

        stack.call("pop", emptyList())
        main.idleFor(1, TimeUnit.SECONDS)
        assertFalse(zoomBaseHost.isTransitionGroup)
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
        val detail = requireNotNull(pagesOf(stack).findFragmentByTag("detail"))
        assertFalse(detail.isResumed)
        assertSame(first, headerPage)
        assertTrue(entered.isEmpty())
        stack.call("startPostponedEnterTransition", emptyList())
        main.idleFor(1, TimeUnit.SECONDS)
        assertEquals(Lifecycle.State.RESUMED, detail.lifecycle.currentState)
        assertEquals(listOf("detail"), entered)
        assertSame(views["detail"], (detail as BakePageFragment).page)
        assertSame(views["detail"], headerPage)
        activity.onBackPressedDispatcher.onBackPressed()
        main.idleFor(1, TimeUnit.SECONDS)
        assertSame(first, (pagesOf(stack).findFragmentByTag("bn-screen-0") as BakePageFragment).page)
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
        val sheet = requireNotNull(pagesOf(host).findFragmentByTag("sheet"))
        assertEquals(240L, (sheet.enterTransition as Slide).duration)
        host.call("push", listOf("more", "unknown", emptyMap<String, Any>()))
        views["more"] = View(activity).also { container.addView(it) }
        main.idleFor(1, TimeUnit.SECONDS)
        val more = requireNotNull(pagesOf(host).findFragmentByTag("more"))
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
        assertEquals(2, pagesOf(stack).backStackEntryCount)
        assertTrue(popped.isEmpty())
        stack.call("pop", emptyList())
        main.idleFor(1, TimeUnit.SECONDS)
        assertSame(detail, (pagesOf(stack).findFragmentByTag("detail") as BakePageFragment).page)
        assertSame(detail, headerPage)
        assertEquals(listOf("editor"), popped)
        activity.onBackPressedDispatcher.onBackPressed()
        main.idleFor(1, TimeUnit.SECONDS)
        assertSame(first, (pagesOf(stack).findFragmentByTag("bn-screen-0") as BakePageFragment).page)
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
        assertEquals(1, pagesOf(stack).backStackEntryCount)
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
        val fragment = requireNotNull(pagesOf(stack).findFragmentByTag("photo"))
        assertTrue(fragment.sharedElementEnterTransition is TransitionSet)
        assertTrue(fragment.isResumed)
        assertEquals("photo", views["hero"]?.transitionName)
        assertEquals("thumb", views["thumb"]?.transitionName)
    }

    /**
     * Records the size it last painted at. The hardware renderer repaints a view only when it is
     * dirty and otherwise keeps showing its last recording, so [frame] paints only dirty views.
     */
    private class PaintedSize(context: android.content.Context) : BakeView(context) {
        var painted: Pair<Int, Int>? = null
        override fun onDraw(canvas: android.graphics.Canvas) {
            painted = width to height
            super.onDraw(canvas)
        }
        fun frame() {
            if (isDirty && width > 0 && height > 0) paint()
        }
        fun paint() = draw(android.graphics.Canvas(android.graphics.Bitmap.createBitmap(width, height, android.graphics.Bitmap.Config.ARGB_8888)))
    }

    /**
     * Like the platform's return morph: the incoming source is hidden with transition visibility and
     * repainted at the morph's size through its ghost, then laid out at its own size again while
     * still hidden, so that layout does not invalidate it, and finally shown.
     */
    private class MorphsHiddenSource : androidx.transition.Transition() {
        override fun captureStartValues(values: androidx.transition.TransitionValues) = Unit
        override fun captureEndValues(values: androidx.transition.TransitionValues) {
            val view = values.view as? PaintedSize ?: return
            if (!view.isAttachedToWindow) return
            val setTransitionVisibility = View::class.java.getDeclaredMethod("setTransitionVisibility", Int::class.javaPrimitiveType)
            val (l, t, r, b) = listOf(view.left, view.top, view.right, view.bottom)
            setTransitionVisibility.invoke(view, View.INVISIBLE)
            view.layout(l, t, l + (r - l) * 5 / 2, t + (b - t) * 5 / 2)
            view.paint()
            view.layout(l, t, r, b)
            setTransitionVisibility.invoke(view, View.VISIBLE)
        }
    }

    @Test
    fun theSourceIsRepaintedAtItsOwnSizeAfterTheZoomReturns() {
        val zoomStack = BakeScreenStack(
            activity, container, views::get, popped::add,
            templates = mapOf(
                "morphs" to { _ -> BakeScreenTransition(exit = null, sharedElement = Fade(), sharedElementReturn = MorphsHiddenSource()) },
            ),
        )
        val lab = BakeView(activity).also { first.addView(it, FrameLayout.LayoutParams(400, 800)) }
        lab.applyFrame(0, 0, 400, 800)
        val tile = PaintedSize(activity).also { lab.addView(it) }
        tile.applyVisual(0xff336699.toInt(), 8f, 8f, 8f, 8f, 0f, 0, 1f, false, 0f, 0, 0)
        tile.applyFrame(20, 30, 80, 70)
        views["thumb"] = tile
        val photo = FrameLayout(activity).also { container.addView(it) }
        views["photo"] = photo
        views["hero"] = ImageView(activity).also { photo.addView(it, 300, 240) }
        zoomStack.call("push", listOf("photo", "morphs", mapOf("context" to mapOf("sourceId" to "thumb", "destinationId" to "hero"))))
        framesFor(1000, tile)
        assertTrue(pagesOf(zoomStack).findFragmentByTag("photo")?.isResumed == true)
        zoomStack.call("pop", emptyList())
        framesFor(1000, tile)
        assertEquals(listOf("photo"), popped)
        assertEquals(listOf(20, 30, 80, 70), listOf(tile.left, tile.top, tile.right, tile.bottom))
        assertEquals(60 to 40, tile.painted)
    }

    private fun framesFor(ms: Long, view: PaintedSize) {
        repeat((ms / 16).toInt()) {
            main.idleFor(16, TimeUnit.MILLISECONDS)
            view.frame()
        }
    }

    /** Several screens reuse one id. [views] answers in document order, so the first screen wins. */
    private fun sameIdStack(pages: MutableMap<String, MutableMap<String, View>>) = BakeScreenStack(
        activity, container,
        { id -> views[id] ?: pages.values.firstNotNullOfOrNull { it[id] } },
        popped::add,
        findWithin = { scope, id -> if (scope == id) views[id] else pages[scope]?.get(id) },
    )

    @Test
    fun sameIdZoomMorphsIntoTheDestinationsOwnElement() {
        val tile = ImageView(activity).also { first.addView(it, 60, 40) }
        val pages = mutableMapOf("bn-screen-0" to mutableMapOf<String, View>("tile-same" to tile))
        val sameId = sameIdStack(pages)
        val detail = FrameLayout(activity).also { container.addView(it) }
        views["detail"] = detail
        val hero = ImageView(activity).also { detail.addView(it, 300, 240) }
        pages["detail"] = mutableMapOf("tile-same" to hero)
        sameId.call("push", listOf("detail", "zoom", mapOf("context" to mapOf("sourceId" to "tile-same"))))
        main.idleFor(1, TimeUnit.SECONDS)
        val fragment = requireNotNull(pagesOf(sameId).findFragmentByTag("detail"))
        assertTrue(fragment.isResumed)
        assertTrue(fragment.sharedElementEnterTransition is TransitionSet)
        assertEquals("tile-same", tile.transitionName)
        assertEquals("detail", hero.transitionName)
    }

    @Test
    fun sameIdZoomStartsFromTheOutgoingScreensElement() {
        val labTile = ImageView(activity).also { first.addView(it, 60, 40) }
        val pages = mutableMapOf("bn-screen-0" to mutableMapOf<String, View>("tile-same" to labTile))
        val sameId = sameIdStack(pages)
        for (key in listOf("one", "two")) {
            val page = FrameLayout(activity).also { container.addView(it) }
            views[key] = page
            pages[key] = mutableMapOf("tile-same" to ImageView(activity).also { page.addView(it, 300, 240) })
            sameId.call("push", listOf(key, "zoom", mapOf("context" to mapOf("sourceId" to "tile-same"))))
            main.idleFor(1, TimeUnit.SECONDS)
            assertTrue(pagesOf(sameId).findFragmentByTag(key)?.isResumed == true)
        }
        val two = requireNotNull(pagesOf(sameId).findFragmentByTag("two"))
        assertTrue(two.sharedElementEnterTransition is TransitionSet)
        assertEquals("tile-same", pages["one"]?.get("tile-same")?.transitionName)
        assertEquals("two", pages["two"]?.get("tile-same")?.transitionName)
    }

    /** Like AndroidX ChangeTransform drawing a ghost: hides the outgoing shared element and leaves it hidden. */
    private class HidesStartView : androidx.transition.Transition() {
        override fun captureStartValues(values: androidx.transition.TransitionValues) {
            if (values.view.isAttachedToWindow) values.view.transitionAlpha = 0f
        }
        override fun captureEndValues(values: androidx.transition.TransitionValues) = Unit
    }

    @Test
    fun theSourceElementIsVisibleAgainOnceTheZoomEnds() {
        val zoomStack = BakeScreenStack(
            activity, container, views::get, popped::add,
            templates = mapOf("hides" to { _ -> BakeScreenTransition(exit = null, sharedElement = HidesStartView()) }),
        )
        val thumb = ImageView(activity).also { first.addView(it, 60, 40) }
        views["thumb"] = thumb
        val photo = FrameLayout(activity).also { container.addView(it) }
        views["photo"] = photo
        views["hero"] = ImageView(activity).also { photo.addView(it, 300, 240) }
        val context = mapOf("sourceId" to "thumb", "destinationId" to "hero")
        zoomStack.call("push", listOf("photo", "hides", mapOf("context" to context)))
        main.idleFor(1, TimeUnit.SECONDS)
        assertTrue(pagesOf(zoomStack).findFragmentByTag("photo")?.isResumed == true)
        assertEquals("photo", views["hero"]?.transitionName)
        assertEquals(1f, thumb.transitionAlpha)
    }

    @Test
    fun lazyImageAppearingAfterTheFragmentMountsStillParticipatesInZoom() {
        val context = mapOf("sourceId" to "thumb", "destinationId" to "hero", "postpone" to true)
        views["thumb"] = ImageView(activity).also { first.addView(it, 60, 40) }
        stack.call("push", listOf("photo", "zoom", mapOf("context" to context)))
        val photo = FrameLayout(activity).also { container.addView(it) }
        views["photo"] = photo
        main.idleFor(150, TimeUnit.MILLISECONDS)
        val fragment = requireNotNull(pagesOf(stack).findFragmentByTag("photo"))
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
        assertSame(first, (pagesOf(stack).findFragmentByTag("bn-screen-0") as BakePageFragment).page)
        assertSame(first, headerPage)
        assertEquals(listOf("detail"), popped)
        assertEquals(0, pagesOf(stack).backStackEntryCount)
    }

    @Test
    fun missingImageCallbackCannotPermanentlyBlockNavigation() {
        push()
        main.idleFor(4, TimeUnit.SECONDS)
        assertTrue(pagesOf(stack).findFragmentByTag("detail")?.isResumed == true)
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

    @Test
    fun perFragmentHeadersSyncBeforeTransitionCompletesAndUpdateIndependently() {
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

        val home = BakeScroll(activity).apply { applyFrame(0, 0, 1080, 2400) }
        root.host.setVisual(home, 0, 0f, 0f, 0f, 0f, 0f, 0, 1f, 1, 0f, 0, 1 shl 10)
        val homeHeader = root.host.createView(10) as BakeHeaderView
        home.addView(homeHeader)
        root.host.setCustomPayload(homeHeader, 0, """{"title":"Home"}""")
        root.pageScrollView.addView(home)

        val about = BakeScroll(activity).apply { applyFrame(0, 0, 1080, 2400) }
        root.host.setVisual(about, 0, 0f, 0f, 0f, 0f, 0f, 0, 1f, 1, 0f, 0, 1 shl 10)
        val aboutHeader = root.host.createView(10) as BakeHeaderView
        about.addView(aboutHeader)
        root.host.setCustomPayload(aboutHeader, 0, """{"title":"About","rightItems":[{"id":"share","title":"Share"}]}""")

        val viewsMap = mutableMapOf<String, View>("bn-screen-0" to home, "about" to about)
        val poppedList = mutableListOf<String>()
        val navStack = BakeScreenStack(
            activity,
            root,
            viewsMap::get,
            poppedList::add,
            onPageChanged = root::showScreenHeader,
            onTabBarHostChanged = root::setTabBarHostView,
            onSyncPageHeader = root::syncPageHeader,
        )
        root.screenStack = navStack
        root.showScreenHeader(home)

        root.pageScrollView.addView(about)
        assertEquals(
            true,
            navStack.call("push", listOf("about", "default", mapOf("context" to mapOf("postpone" to true)))),
        )
        main.idleFor(150, TimeUnit.MILLISECONDS)

        // Before the postponed transition even finishes, both fragments own their own rendered headers.
        val homeContainer = home.parent as BakePageContainer
        val aboutContainer = about.parent as BakePageContainer
        val homeInline = requireNotNull(homeContainer.headerView)
        val aboutInline = requireNotNull(aboutContainer.headerView)
        assertEquals("Home", homeInline.headerTitleText)
        assertEquals("About", aboutInline.headerTitleText)
        assertEquals(View.VISIBLE, homeInline.visibility)
        assertEquals(View.VISIBLE, aboutInline.visibility)
        assertTrue(homeInline.height > 0)
        assertTrue(aboutInline.height > 0)
        assertTrue(homeInline.z > home.z)
        assertTrue(aboutInline.z > about.z)

        val homeBack = ArrayList<View>()
        homeInline.findViewsWithText(homeBack, "Navigate up", View.FIND_VIEWS_WITH_CONTENT_DESCRIPTION)
        assertTrue(homeBack.isEmpty())

        val aboutBack = ArrayList<View>()
        aboutInline.findViewsWithText(aboutBack, "Navigate up", View.FIND_VIEWS_WITH_CONTENT_DESCRIPTION)
        assertEquals(1, aboutBack.size)

        // Root overlay header is removed so only the per-fragment headers animate.
        var rootDirectHeaders = 0
        for (i in 0 until root.childCount) {
            if (root.getChildAt(i) is BakeHeaderView) rootDirectHeaders++
        }
        assertEquals(0, rootDirectHeaders)

        // Release transition and verify independent live updates on off-screen and on-screen headers.
        navStack.call("startPostponedEnterTransition", emptyList())
        main.idleFor(500, TimeUnit.MILLISECONDS)
        root.host.setCustomPayload(homeHeader, 0, """{"title":"Home Updated"}""")
        root.host.setCustomPayload(aboutHeader, 0, """{"title":"About Updated"}""")
        assertEquals("Home Updated", homeContainer.headerView?.headerTitleText)
        assertEquals("About Updated", aboutContainer.headerView?.headerTitleText)

        navStack.reset()
        root.destroy()
    }

    @Test
    fun hostedTabBarInBakeScrollTabIsUnclippedAndLaidOutInsidePageContainer() {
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
            onPageChanged = root::showScreenHeader,
            onTabBarHostChanged = root::setTabBarHostView,
            onSyncPageHeader = root::syncPageHeader,
        )
        root.screenStack = tabStack
        root.setTabBarHostView(null)

        val slot = BakeView(activity).also {
            root.pageScrollView.addView(it)
            it.applyFrame(0, 0, 1080, 2400)
        }
        val homeScroll = BakeScroll(activity).also {
            slot.addView(it)
            it.applyFrame(0, 0, 1080, 2400)
            root.host.setVisual(it, 0, 0f, 0f, 0f, 0f, 0f, 0, 1f, 1, 0f, 0, 1 shl 10)
        }
        tabViews["bn-tab-home"] = slot
        tabViews["bn-root-home"] = homeScroll
        tabStack.call("stack", listOf("home", "activate"))

        val aboutScroll = BakeScroll(activity).also {
            slot.addView(it)
            it.applyFrame(0, 0, 1080, 2400)
        }
        tabViews["about"] = aboutScroll

        assertEquals(
            true,
            tabStack.call(
                "stack",
                listOf("home", "push", mapOf("key" to "about", "template" to "default", "context" to mapOf("hideTabBar" to true))),
            ),
        )
        main.idleFor(500, TimeUnit.MILLISECONDS)

        val homeContainer = homeScroll.parent as BakePageContainer
        assertFalse(bar.parent is BakeScroll)
        assertSame(homeContainer, bar.parent)
        assertFalse(homeContainer.clipChildren)
        assertFalse(bar.isLayoutRequested)
        assertTrue(root.width > 0)
        assertEquals(root.width, bar.width)
        assertTrue(bar.height > 0)
        assertEquals(root.height, bar.bottom)
        assertEquals(View.VISIBLE, bar.visibility)
        assertTrue(bar.z > homeScroll.z)

        activity.onBackPressedDispatcher.onBackPressed()
        main.idleFor(500, TimeUnit.MILLISECONDS)
        assertEquals(listOf("about"), tabPopped)
        assertSame(root, bar.parent)
        assertFalse(bar.isLayoutRequested)
        assertEquals(0f, bar.translationZ, 0f)
        assertTrue(bar.interactive)

        tabStack.reset()
        root.destroy()
    }

    /**
     * The action bar of the activity puts the root 56 px below the window's top, so a status bar of
     * [statusBar] px covers only the rest of it. In the window, the header's content starts right below
     * the status bar, and the page right below the header.
     */
    private fun assertHeaderBelowStatusBar(statusBar: Int, root: View, header: View, page: View) {
        fun top(view: View) = IntArray(2).also { view.getLocationInWindow(it) }[1]
        assertEquals("place of the root", 56, top(root))
        assertEquals("space above the header's content", statusBar - 56, header.paddingTop)
        assertEquals("header's content in the window", statusBar, top(header) + header.paddingTop)
        assertEquals("page in the window", top(header) + header.height, top(page))
    }

    @Test
    fun nonEdgeToEdgePerFragmentHeaderInsetsPageBelowHeaderWithoutClippingTabBar() {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.headerInHostBar = false
        root.ignoresSafeArea = false
        activity.setContentView(root)
        root.layout(0, 0, 1080, 2400)

        val home = BakeScroll(activity).apply { applyFrame(0, 0, 1080, 2400) }
        root.host.setVisual(home, 0, 0f, 0f, 0f, 0f, 0f, 0, 1f, 1, 0f, 0, 1 shl 10)
        val homeHeader = root.host.createView(10) as BakeHeaderView
        home.addView(homeHeader)
        root.host.setCustomPayload(homeHeader, 0, """{"title":"Home"}""")
        root.pageScrollView.addView(home)

        val about = BakeScroll(activity).apply { applyFrame(0, 0, 1080, 2400) }
        root.host.setVisual(about, 0, 0f, 0f, 0f, 0f, 0f, 0, 1f, 1, 0f, 0, 1 shl 10)
        val aboutHeader = root.host.createView(10) as BakeHeaderView
        about.addView(aboutHeader)
        root.host.setCustomPayload(aboutHeader, 0, """{"title":"About"}""")

        val viewsMap = mutableMapOf<String, View>("bn-screen-0" to home, "about" to about)
        val navStack = BakeScreenStack(
            activity,
            root,
            viewsMap::get,
            {},
            onPageChanged = root::showScreenHeader,
            onTabBarHostChanged = root::setTabBarHostView,
            onSyncPageHeader = root::syncPageHeader,
        )
        root.screenStack = navStack
        root.showScreenHeader(home)
        root.pageScrollView.addView(about)
        assertEquals(true, navStack.call("push", listOf("about", "default", emptyMap<String, Any>())))
        main.idleFor(500, TimeUnit.MILLISECONDS)

        val aboutContainer = about.parent as BakePageContainer
        val aboutInline = requireNotNull(aboutContainer.headerView)
        assertTrue(aboutInline.height > 0)
        assertEquals(0, root.pageScrollView.top)
        assertEquals(aboutInline.height, about.top)
        assertEquals(aboutInline.height, root.chromeInsetsPx()[0])
        assertTrue(about.bottom <= aboutContainer.height)

        // Subsequent BakeView.applyFrame() must preserve the top header inset and clamp bottom inside container.
        about.applyFrame(0, 0, 1080, 2400)
        assertEquals(aboutInline.height, about.top)
        assertEquals(aboutContainer.height, about.bottom)

        // Late WindowInsets arriving after push must update inline header top padding and content inset.
        val beforeH = aboutInline.height
        val insets = WindowInsets.Builder()
            .setInsets(WindowInsets.Type.statusBars(), Insets.of(0, 80, 0, 0))
            .build()
        root.onApplyWindowInsets(insets)
        assertHeaderBelowStatusBar(80, root, aboutInline, about)
        assertEquals(beforeH + 80 - 56, aboutInline.height)
        assertEquals(aboutInline.height, about.top)
        assertEquals(aboutInline.height, root.chromeInsetsPx()[0])
        assertEquals(aboutContainer.height, about.bottom)

        // Toggling ignoresSafeArea updates inline header insets without leaving stale contentTop.
        root.ignoresSafeArea = true
        assertEquals(0, about.top)
        assertEquals(0, root.chromeInsetsPx()[0])
        root.fitsContent = true
        assertEquals(null, aboutContainer.headerView)

        navStack.reset()
        root.destroy()
    }

    @Test
    fun firstPushWithoutPreShownHeaderAndWithWindowInsetsAvoidsDoubleHeaderAndDoubleInset() {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.headerInHostBar = false
        root.ignoresSafeArea = false
        activity.setContentView(root)
        root.layout(0, 0, 1080, 2400)
        root.onApplyWindowInsets(
            WindowInsets.Builder()
                .setInsets(WindowInsets.Type.statusBars(), Insets.of(0, 64, 0, 0))
                .build(),
        )

        val home = BakeScroll(activity).apply { applyFrame(0, 0, 1080, 2400) }
        val homeHeader = root.host.createView(10) as BakeHeaderView
        home.addView(homeHeader)
        root.host.setCustomPayload(homeHeader, 0, """{"title":"Home"}""")
        root.pageScrollView.addView(home)

        val about = BakeScroll(activity).apply { applyFrame(0, 0, 1080, 2400) }
        val aboutHeader = root.host.createView(10) as BakeHeaderView
        about.addView(aboutHeader)
        root.host.setCustomPayload(aboutHeader, 0, """{"title":"About"}""")

        // Deliberately do NOT call root.showScreenHeader(home) before pushing (headerPage == null).
        val viewsMap = mutableMapOf<String, View>("bn-screen-0" to home, "about" to about)
        val navStack = BakeScreenStack(
            activity,
            root,
            viewsMap::get,
            {},
            onPageChanged = root::showScreenHeader,
            onTabBarHostChanged = root::setTabBarHostView,
            onSyncPageHeader = root::syncPageHeader,
        )
        root.screenStack = navStack

        root.pageScrollView.addView(about)
        assertEquals(
            true,
            navStack.call("push", listOf("about", "default", mapOf("context" to mapOf("postpone" to true)))),
        )
        main.idleFor(150, TimeUnit.MILLISECONDS)

        // Trigger a header chrome sync while still postponed and headerPage == null.
        root.host.setCustomPayload(homeHeader, 0, """{"title":"Home Fresh"}""")

        // No root overlay header should be created on top of BakePageContainer's inline header.
        var rootDirectHeaders = 0
        for (i in 0 until root.childCount) {
            if (root.getChildAt(i) is BakeHeaderView) rootDirectHeaders++
        }
        assertEquals(0, rootDirectHeaders)
        // pageScrollView must stay at top=0 (status bar inset is on the inline header, not doubled).
        assertEquals(0, root.pageScrollView.top)
        val homeContainer = home.parent as BakePageContainer
        assertEquals("Home Fresh", homeContainer.headerView?.headerTitleText)
        assertHeaderBelowStatusBar(64, root, requireNotNull(homeContainer.headerView), home)

        navStack.call("startPostponedEnterTransition", emptyList())
        main.idleFor(500, TimeUnit.MILLISECONDS)
        navStack.reset()
        root.destroy()
    }

    @Test
    fun brownfieldHostToolbarAvoidsDoubleHeaderForOpaqueAndUsesInlineForTransparent() {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        val toolbar = Toolbar(activity).apply { title = "Host" }
        root.hostToolbar = toolbar
        root.ignoresSafeArea = true
        activity.setContentView(root)
        root.layout(0, 0, 1080, 2400)

        val home = BakeScroll(activity).apply { applyFrame(0, 0, 1080, 2400) }
        val homeHeader = root.host.createView(10) as BakeHeaderView
        home.addView(homeHeader)
        root.host.setCustomPayload(homeHeader, 0, """{"title":"Trips"}""")
        root.pageScrollView.addView(home)

        val opaque = BakeScroll(activity).apply { applyFrame(0, 0, 1080, 2400) }
        val opaqueHeader = root.host.createView(10) as BakeHeaderView
        opaque.addView(opaqueHeader)
        root.host.setCustomPayload(opaqueHeader, 0, """{"title":"City"}""")

        val transparent = BakeScroll(activity).apply { applyFrame(0, 0, 1080, 2400) }
        val transparentHeader = root.host.createView(10) as BakeHeaderView
        transparent.addView(transparentHeader)
        root.host.setCustomPayload(transparentHeader, 0, """{"title":"Hero","transparent":true}""")

        val viewsMap = mutableMapOf<String, View>(
            "bn-screen-0" to home,
            "opaque" to opaque,
            "transparent" to transparent,
        )
        val navStack = BakeScreenStack(
            activity,
            root,
            viewsMap::get,
            {},
            onPageChanged = root::showScreenHeader,
            onTabBarHostChanged = root::setTabBarHostView,
            onSyncPageHeader = root::syncPageHeader,
        )
        root.screenStack = navStack
        root.showScreenHeader(home)

        root.pageScrollView.addView(opaque)
        assertEquals(true, navStack.call("push", listOf("opaque", "default", emptyMap<String, Any>())))
        main.idleFor(500, TimeUnit.MILLISECONDS)
        assertEquals("City", toolbar.title)
        assertEquals(null, (home.parent as BakePageContainer).headerView)
        assertEquals(null, (opaque.parent as BakePageContainer).headerView)

        root.pageScrollView.addView(transparent)
        assertEquals(true, navStack.call("push", listOf("transparent", "default", emptyMap<String, Any>())))
        main.idleFor(500, TimeUnit.MILLISECONDS)
        val transparentContainer = transparent.parent as BakePageContainer
        assertEquals("Hero", transparentContainer.headerView?.headerTitleText)
        assertEquals(View.GONE, toolbar.visibility)

        navStack.reset()
        root.destroy()
    }

    @Test
    fun multiLevelStackAndTabDeactivateKeepTabBarCleanlyOwnedAndRestored() {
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
            onPageChanged = root::showScreenHeader,
            onTabBarHostChanged = root::setTabBarHostView,
            onSyncPageHeader = root::syncPageHeader,
        )
        root.screenStack = tabStack
        root.setTabBarHostView(null)

        val slot = BakeView(activity).also {
            root.pageScrollView.addView(it)
            it.applyFrame(0, 0, 1080, 2400)
        }
        val homeScroll = BakeScroll(activity).also {
            slot.addView(it)
            it.applyFrame(0, 0, 1080, 2400)
        }
        tabViews["bn-tab-home"] = slot
        tabViews["bn-root-home"] = homeScroll
        tabStack.call("stack", listOf("home", "activate"))

        val aboutScroll = BakeScroll(activity).also {
            slot.addView(it)
            it.applyFrame(0, 0, 1080, 2400)
        }
        tabViews["about"] = aboutScroll
        assertEquals(
            true,
            tabStack.call(
                "stack",
                listOf("home", "push", mapOf("key" to "about", "template" to "default", "context" to mapOf("hideTabBar" to true))),
            ),
        )
        main.idleFor(500, TimeUnit.MILLISECONDS)
        val homeContainer = homeScroll.parent as BakePageContainer
        assertSame(homeContainer, bar.parent)
        assertFalse(bar.interactive)

        // Push a third screen that shows the tab bar again (hideTabBar=false): tab bar re-pins on settle.
        val detailScroll = BakeScroll(activity).also {
            slot.addView(it)
            it.applyFrame(0, 0, 1080, 2400)
        }
        tabViews["detail"] = detailScroll
        assertEquals(
            true,
            tabStack.call(
                "stack",
                listOf("home", "push", mapOf("key" to "detail", "template" to "default", "context" to mapOf("hideTabBar" to false))),
            ),
        )
        main.idleFor(500, TimeUnit.MILLISECONDS)
        assertSame(root, bar.parent)
        assertTrue(bar.interactive)
        assertEquals(0f, bar.translationZ, 0f)

        // Pop detail -> back on about (hideTabBar=true): tab bar parks on homeContainer again.
        activity.onBackPressedDispatcher.onBackPressed()
        main.idleFor(500, TimeUnit.MILLISECONDS)
        assertSame(homeContainer, bar.parent)
        assertFalse(bar.interactive)

        // Deactivating the tab while hideTabBar=true is active cleanly restores the tab bar to root.
        tabStack.call("stack", listOf("home", "deactivate"))
        assertSame(root, bar.parent)
        assertEquals(null, homeContainer.hostedTabBar)
        assertTrue(bar.interactive)
        assertEquals(0f, bar.translationZ, 0f)

        tabStack.reset()
        root.destroy()
    }

    @Test
    fun steadyStateHeaderSyncWithHostedTabBarDoesNotThrashLayoutAndCleanupRestoresTabBar() {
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

        val bar = root.host.createView(11) as BakeTabBarView
        root.pageScrollView.addView(bar)
        root.host.setCustomPayload(
            bar,
            0,
            """{"selected":"home","items":[{"id":"home","title":"Home"},{"id":"inbox","title":"Inbox"}]}""",
        )

        val tabViews = mutableMapOf<String, View>()
        val tabStack = BakeScreenStack(
            activity,
            root,
            tabViews::get,
            {},
            onPageChanged = root::showScreenHeader,
            onTabBarHostChanged = root::setTabBarHostView,
            onSyncPageHeader = root::syncPageHeader,
        )
        root.screenStack = tabStack
        root.setTabBarHostView(null)

        val slot = BakeView(activity).also {
            root.pageScrollView.addView(it)
            it.applyFrame(0, 0, 1080, 2400)
        }
        val homeScroll = BakeScroll(activity).also {
            slot.addView(it)
            it.applyFrame(0, 0, 1080, 2400)
        }
        val homeHeader = root.host.createView(10) as BakeHeaderView
        homeScroll.addView(homeHeader)
        root.host.setCustomPayload(homeHeader, 0, """{"title":"Home"}""")
        tabViews["bn-tab-home"] = slot
        tabViews["bn-root-home"] = homeScroll
        tabStack.call("stack", listOf("home", "activate"))

        val aboutScroll = BakeScroll(activity).also {
            slot.addView(it)
            it.applyFrame(0, 0, 1080, 2400)
        }
        val aboutHeader = root.host.createView(10) as BakeHeaderView
        aboutScroll.addView(aboutHeader)
        root.host.setCustomPayload(aboutHeader, 0, """{"title":"About"}""")
        tabViews["about"] = aboutScroll

        assertEquals(
            true,
            tabStack.call(
                "stack",
                listOf("home", "push", mapOf("key" to "about", "template" to "default", "context" to mapOf("hideTabBar" to true))),
            ),
        )
        main.idleFor(500, TimeUnit.MILLISECONDS)

        val homeContainer = homeScroll.parent as BakePageContainer
        assertSame(bar, homeContainer.hostedTabBar)
        assertTrue(homeContainer.headerView != null)
        homeContainer.fitToParent()
        assertFalse(homeContainer.isLayoutRequested)

        // Steady-state header sync with both headerView and hostedTabBar must not ping-pong bringToFront/requestLayout.
        tabStack.syncPageHeaders()
        assertFalse(homeContainer.isLayoutRequested)

        // Flipping fitsContent=true immediately detaches and cleans up the hosted tab bar.
        root.fitsContent = true
        assertEquals(null, homeContainer.hostedTabBar)
        assertEquals(null, bar.parent)
        assertTrue(bar.interactive)
        assertFalse(bar.pinnedToRoot)
        assertEquals(0f, bar.translationZ, 0f)
        assertSame(android.view.ViewOutlineProvider.BACKGROUND, bar.outlineProvider)

        // Re-enable chrome, re-host bar, then unmount bar via host.removeChild and verify zero dangling ref.
        root.fitsContent = false
        root.pageScrollView.addView(bar)
        tabStack.syncTabBarOwnership()
        assertSame(homeContainer, bar.parent)
        assertSame(bar, homeContainer.hostedTabBar)
        root.host.removeChild(root.pageScrollView, bar)
        assertEquals(null, homeContainer.hostedTabBar)
        tabStack.syncTabBarOwnership()
        assertEquals(null, homeContainer.hostedTabBar)
        assertEquals(0f, bar.translationZ, 0f)
        assertSame(android.view.ViewOutlineProvider.BACKGROUND, bar.outlineProvider)

        tabStack.reset()
        root.destroy()
    }

    @Test
    fun tabDetachAndReattachRestoresIsLaidOutSoTransitionsContinueRunning() {
        val tabViews = mutableMapOf<String, View>()
        val tabStack = BakeScreenStack(
            activity,
            container,
            tabViews::get,
            {},
        )
        val homeSlot = BakeView(activity).also {
            container.addView(it)
            it.applyFrame(0, 0, 360, 640)
        }
        val homeRoot = BakeView(activity).also {
            homeSlot.addView(it)
            it.applyFrame(0, 0, 360, 640)
        }
        tabViews["bn-tab-home"] = homeSlot
        tabViews["bn-root-home"] = homeRoot
        tabStack.call("stack", listOf("home", "activate"))

        val tabHostView = manager.findFragmentByTag("bn-tab-home")!!.requireView()
        assertTrue("initial tab host view must be laid out", tabHostView.isLaidOut)

        // Simulate switching away (`display: none` detaches the tab slot from the window) and back.
        container.removeView(homeSlot)
        assertFalse("detach clears Android isLaidOut flag", tabHostView.isLaidOut)

        container.addView(homeSlot)
        // Re-applying identical bounds must still re-layout so `isLaidOut` returns to true.
        homeSlot.applyFrame(0, 0, 360, 640)
        assertTrue("re-attached tab slot must restore isLaidOut", homeSlot.isLaidOut)
        assertTrue("re-attached BakeTabFragment view must restore isLaidOut", tabHostView.isLaidOut)

        val about = BakeView(activity).also {
            homeSlot.addView(it)
            it.applyFrame(0, 0, 360, 640)
        }
        tabViews["about"] = about
        assertEquals(
            true,
            tabStack.call("stack", listOf("home", "push", mapOf("key" to "about", "template" to "default"))),
        )
        main.idleFor(500, TimeUnit.MILLISECONDS)

        val tabChildManager = manager.findFragmentByTag("bn-tab-home")!!.childFragmentManager
        val pushed = tabChildManager.findFragmentByTag("about") as BakePageFragment
        assertTrue("push must attach BakePageContainer", pushed.view is BakePageContainer)
        assertTrue("tab host view must stay laid out through push", tabHostView.isLaidOut)
        assertTrue("default enterTransition must be BakeScreenTimelineTransition", pushed.enterTransition is BakeScreenTimelineTransition)

        // Detach and re-attach again while a pushed screen is mounted, then verify BakePageContainer
        // and BakeTabFragment both restore `isLaidOut` for subsequent pop transitions.
        val pushedContainer = about.parent as BakePageContainer
        assertTrue(pushedContainer.isLaidOut)
        container.removeView(homeSlot)
        assertFalse(pushedContainer.isLaidOut)
        assertFalse(tabHostView.isLaidOut)
        container.addView(homeSlot)
        homeSlot.applyFrame(0, 0, 360, 640)
        assertTrue("re-attached BakeTabFragment view must restore isLaidOut", tabHostView.isLaidOut)
        assertTrue("re-attached BakePageContainer must restore isLaidOut", pushedContainer.isLaidOut)
        assertTrue("re-attached page child must restore isLaidOut", about.isLaidOut)

        // Also verify activating the tab re-syncs layout even without a subsequent applyFrame call.
        container.removeView(homeSlot)
        assertFalse(tabHostView.isLaidOut)
        assertFalse(about.isLaidOut)
        container.addView(homeSlot)
        tabStack.call("stack", listOf("home", "activate"))
        assertTrue("activate must restore tabHostView.isLaidOut after re-attach", tabHostView.isLaidOut)
        assertTrue("re-attached BakePageContainer must restore isLaidOut on attach", pushedContainer.isLaidOut)
        assertTrue("re-attached page child must restore isLaidOut on attach", about.isLaidOut)

        tabStack.call("stack", listOf("home", "pop"))
        main.idleFor(500, TimeUnit.MILLISECONDS)
        assertEquals(0, tabChildManager.backStackEntryCount)

        tabStack.reset()
    }

    @Test
    fun defaultTimelineMatchesAndroid13RnsV5Timings() {
        val view = FrameLayout(activity)
        container.layout(0, 0, 400, 800)
        view.layout(0, 0, 400, 800)
        val def = BakeScreenAnimationPresets.defaultPreset(sdkInt = 34)

        // Push enter (appearing on top): 450ms slide, 0->1 alpha over 50..133ms.
        val pushEnter = BakeScreenTimelineTransition(def.push.enter, def.push.exitZOrder)
            .onAppear(container, view, null, null) as ValueAnimator
        assertEquals(450L, pushEnter.duration)
        pushEnter.start()
        assertEquals(0f, view.alpha, 0.01f)
        pushEnter.currentPlayTime = 25L
        assertEquals(0f, view.alpha, 0.01f)
        pushEnter.currentPlayTime = 140L
        assertEquals(1f, view.alpha, 0.01f)
        pushEnter.end()
        assertEquals(1f, view.alpha, 0f)

        // Push exit (disappearing underneath): 450ms slide, solid alpha=1.
        val pushExit = BakeScreenTimelineTransition(def.push.exit, def.push.exitZOrder)
            .onDisappear(container, view, null, null) as ValueAnimator
        assertEquals(450L, pushExit.duration)
        pushExit.start()
        pushExit.currentPlayTime = 100L
        assertEquals(1f, view.alpha, 0.01f)
        assertTrue(view.translationX < 0f)
        pushExit.end()
        assertEquals(1f, view.alpha, 0f)
        assertEquals(0f, view.translationX, 0f)

        // Pop enter (appearing underneath): solid alpha=1 across 450ms slide from -10% to 0.
        val popEnter = BakeScreenTimelineTransition(def.pop.enter, def.pop.exitZOrder)
            .onAppear(container, view, null, null) as ValueAnimator
        assertEquals(450L, popEnter.duration)
        popEnter.start()
        popEnter.currentPlayTime = 50L
        assertEquals(1f, view.alpha, 0.01f)
        assertTrue(view.translationX < 0f)
        popEnter.end()
        assertEquals(1f, view.alpha, 0f)

        // Pop exit (disappearing on top): 450ms slide, 1->0 alpha after 35ms over 83ms.
        val popExit = BakeScreenTimelineTransition(def.pop.exit, def.pop.exitZOrder)
            .onDisappear(container, view, null, null) as ValueAnimator
        assertEquals(450L, popExit.duration)
        popExit.start()
        popExit.currentPlayTime = 20L
        assertEquals(1f, view.alpha, 0.01f)
        popExit.currentPlayTime = 130L
        assertEquals(0f, view.alpha, 0.01f)
        popExit.end()
        assertEquals(1f, view.alpha, 0f)
    }

    @Test
    fun allAnimatedPresetsAttachPerFragmentHeaderInsideTransitionGroupWithStrictVisibilityMode() {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.headerInHostBar = false
        root.ignoresSafeArea = false
        activity.setContentView(root)
        root.layout(0, 0, 1080, 2400)

        val animatedPresets = listOf(
            "default",
            "fade",
            "fadeFromBottom",
            "fadeFromTop",
            "slideFromRight",
            "slideFromLeft",
            "slideFromBottom",
            "slideFromTop",
            "iosFromRight",
            "iosFromLeft",
        )

        for ((index, preset) in animatedPresets.withIndex()) {
            val home = BakeScroll(activity).apply { applyFrame(0, 0, 1080, 2400) }
            root.host.setVisual(home, 0, 0f, 0f, 0f, 0f, 0f, 0, 1f, 1, 0f, 0, 1 shl 10)
            val homeHeader = root.host.createView(10) as BakeHeaderView
            home.addView(homeHeader)
            root.host.setCustomPayload(homeHeader, 0, """{"title":"Transitions"}""")
            root.pageScrollView.removeAllViews()
            root.pageScrollView.addView(home)

            val stageKey = "stage-$index-$preset"
            val stage = BakeScroll(activity).apply { applyFrame(0, 0, 1080, 2400) }
            root.host.setVisual(stage, 0, 0f, 0f, 0f, 0f, 0f, 0, 1f, 1, 0f, 0, 1 shl 10)
            val stageHeader = root.host.createView(10) as BakeHeaderView
            stage.addView(stageHeader)
            root.host.setCustomPayload(stageHeader, 0, """{"title":"$preset"}""")

            val viewsMap = mutableMapOf<String, View>("bn-screen-0" to home, stageKey to stage)
            val navStack = BakeScreenStack(
                activity,
                root,
                viewsMap::get,
                {},
                onPageChanged = root::showScreenHeader,
                onTabBarHostChanged = root::setTabBarHostView,
                onSyncPageHeader = root::syncPageHeader,
            )
            root.screenStack = navStack
            root.showScreenHeader(home)

            root.pageScrollView.addView(stage)
            assertEquals(
                true,
                navStack.call("push", listOf(stageKey, preset, mapOf("context" to mapOf("postpone" to true)))),
            )
            main.idleFor(150, TimeUnit.MILLISECONDS)

            val homeContainer = home.parent as BakePageContainer
            val stageContainer = stage.parent as BakePageContainer
            val stageFragment = pagesOf(navStack).findFragmentByTag(stageKey) as BakePageFragment
            val homeFragment = pagesOf(navStack).findFragmentByTag("bn-screen-0") as BakePageFragment

            assertEquals("Transitions", requireNotNull(homeContainer.headerView).headerTitleText)
            assertEquals(preset, requireNotNull(stageContainer.headerView).headerTitleText)
            assertSame(stageContainer, stageContainer.headerView?.parent)
            assertTrue("$preset: incoming BakePageContainer must be a transition group so header moves with body", stageContainer.isTransitionGroup)
            assertTrue("$preset: outgoing BakePageContainer must be a transition group so header moves with body", homeContainer.isTransitionGroup)

            val enterTx = stageFragment.enterTransition as BakeScreenTimelineTransition
            val exitTx = homeFragment.exitTransition as BakeScreenTimelineTransition
            val popEnterTx = homeFragment.reenterTransition as BakeScreenTimelineTransition
            val popExitTx = stageFragment.returnTransition as BakeScreenTimelineTransition
            assertEquals("$preset enter must be MODE_IN", androidx.transition.Visibility.MODE_IN, enterTx.mode)
            assertEquals("$preset exit must be MODE_OUT", androidx.transition.Visibility.MODE_OUT, exitTx.mode)
            assertEquals("$preset popEnter must be MODE_IN", androidx.transition.Visibility.MODE_IN, popEnterTx.mode)
            assertEquals("$preset popExit must be MODE_OUT", androidx.transition.Visibility.MODE_OUT, popExitTx.mode)

            navStack.call("startPostponedEnterTransition", emptyList())
            main.idleFor(600, TimeUnit.MILLISECONDS)
            navStack.reset()
        }
    }

    @Test
    fun brownfieldNonTaskRootShowsNavigateUpOnRootAndFinishesActivity() {
        val secondaryController = Robolectric.buildActivity(NonTaskRootActivity::class.java).setup()
        val secondary = secondaryController.get()
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(secondary)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.headerInHostBar = false
        secondary.setContentView(root)
        root.layout(0, 0, 1080, 2400)

        val home = BakeScroll(secondary).apply { applyFrame(0, 0, 1080, 2400) }
        val homeHeader = root.host.createView(10) as BakeHeaderView
        home.addView(homeHeader)
        root.host.setCustomPayload(homeHeader, 0, """{"title":"Itinerary"}""")
        root.pageScrollView.addView(home)

        val navStack = BakeScreenStack(
            secondary,
            root,
            mapOf("bn-screen-0" to home)::get,
            {},
            onPageChanged = root::showScreenHeader,
            onTabBarHostChanged = root::setTabBarHostView,
            onSyncPageHeader = root::syncPageHeader,
        )
        root.screenStack = navStack
        root.showScreenHeader(home)

        assertTrue("Secondary Brownfield activity must report canExitHost() == true", navStack.canExitHost())
        fun findNavigateUp(view: View): View? {
            if (view.contentDescription == "Navigate up") return view
            if (view is android.view.ViewGroup) {
                for (i in 0 until view.childCount) {
                    findNavigateUp(view.getChildAt(i))?.let { return it }
                }
            }
            return null
        }
        val backBtn = requireNotNull(findNavigateUp(root))
        backBtn.performClick()
        assertTrue("Tapping Navigate up on brownfield root must finish the host Activity", secondary.isFinishing)
    }

    class NonTaskRootActivity : FragmentActivity() {
        override fun isTaskRoot(): Boolean = false
    }
}
