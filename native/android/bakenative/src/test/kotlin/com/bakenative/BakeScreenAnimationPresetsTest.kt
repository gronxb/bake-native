package com.bakenative

import android.animation.ValueAnimator
import android.os.Looper
import android.view.View
import android.widget.FrameLayout
import androidx.fragment.app.FragmentActivity
import androidx.transition.Fade
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeScreenAnimationPresetsTest {
    private lateinit var activity: FragmentActivity
    private lateinit var container: FrameLayout
    private val main get() = shadowOf(Looper.getMainLooper())

    @Before
    fun setUp() {
        activity = Robolectric.buildActivity(FragmentActivity::class.java).setup().get()
        container = FrameLayout(activity).also {
            it.id = View.generateViewId()
            activity.setContentView(it)
            it.layout(0, 0, 400, 800)
        }
    }

    @Test
    fun allRnsV5PresetsAndZoomAreRegisteredInBuiltIns() {
        val expected = setOf(
            "default",
            "none",
            "fade",
            "fadeFromBottom",
            "fadeFromTop",
            "slideFromRight",
            "slideFromLeft",
            "slideFromBottom",
            "slideFromTop",
            "iosFromRight",
            "iosFromLeft",
            "zoom",
        )
        assertEquals(expected, BakeScreenTransition.builtIns.keys)
        for (name in expected) {
            val t = BakeScreenTransition.builtIns.getValue(name)(emptyMap<String, Any>())
            assertNotNull("builtIn $name should construct a BakeScreenTransition", t)
            if (name != "zoom") {
                val enter = t.enter as BakeScreenTimelineTransition
                assertTrue("$name must support predictive back seeking", enter.isSeekingSupported)
            }
        }
    }

    @Test
    fun optionValidationMatchesRnsV5RulesAndFallsBackToDefault() {
        // Untimed presets reject duration / easing / distance.
        assertNull(parseScreenPresetOptions(ScreenPresetName.DEFAULT, mapOf("duration" to 200)))
        assertNull(parseScreenPresetOptions(ScreenPresetName.NONE, mapOf("easing" to "linear")))

        // Timed presets accept duration and easing, reject distance.
        val slideOpts = parseScreenPresetOptions(
            ScreenPresetName.SLIDE_FROM_RIGHT,
            mapOf("duration" to 600, "easing" to "emphasizedDecelerate", "hideTabBar" to true),
        )
        assertNotNull(slideOpts)
        assertEquals(600L, slideOpts!!.durationMs)
        assertEquals(ScreenEasing.Named(ScreenEasingName.EMPHASIZED_DECELERATE), slideOpts.easing)
        assertNull(parseScreenPresetOptions(ScreenPresetName.SLIDE_FROM_RIGHT, mapOf("distance" to "15%")))

        // Fade-from-edge presets accept duration, easing (including bezier), and distance (dp or %).
        val fadeEdgeOpts = parseScreenPresetOptions(
            ScreenPresetName.FADE_FROM_BOTTOM,
            mapOf("duration" to 700, "easing" to listOf(0.2, 0.0, 0.0, 1.0), "distance" to "16%"),
        )
        assertNotNull(fadeEdgeOpts)
        assertEquals(700L, fadeEdgeOpts!!.durationMs)
        assertEquals(ScreenEasing.Bezier(0.2f, 0f, 0f, 1f), fadeEdgeOpts.easing)
        assertEquals(ScreenLength.Percent(0.16f), fadeEdgeOpts.distance)

        val dpOpts = parseScreenPresetOptions(ScreenPresetName.FADE_FROM_TOP, mapOf("distance" to 48))
        assertEquals(ScreenLength.Dp(48f), dpOpts!!.distance)

        // Malformed & overflow values return null (never crash) and fall back to default.
        assertNull(parseScreenPresetOptions(ScreenPresetName.FADE, mapOf("duration" to 0)))
        assertNull(parseScreenPresetOptions(ScreenPresetName.FADE, mapOf("duration" to -100)))
        assertNull(parseScreenPresetOptions(ScreenPresetName.FADE, mapOf("easing" to "bogus")))
        assertNull(parseScreenPresetOptions(ScreenPresetName.FADE, mapOf("easing" to listOf(1.5, 0.0, 0.0, 1.0))))
        assertNull(parseScreenPresetOptions(ScreenPresetName.FADE, mapOf("easing" to listOf(0.2, 1e39, 0.5, 1.0))))
        assertNull(parseScreenPresetOptions(ScreenPresetName.FADE_FROM_BOTTOM, mapOf("distance" to "-5%")))
        assertNull(parseScreenPresetOptions(ScreenPresetName.FADE_FROM_BOTTOM, mapOf("distance" to 0)))
        assertNull(parseScreenPresetOptions(ScreenPresetName.FADE_FROM_BOTTOM, mapOf("distance" to 1e39)))

        // Huge durations are bounded so Long startMs + durationMs never overflows.
        val hugeDuration = BakeScreenAnimationPresets.resolve(
            ScreenPresetName.FADE_FROM_BOTTOM,
            mapOf("duration" to 1e20),
            sdkInt = 34,
        )
        assertTrue(hugeDuration.push.durationMs in 1L..600_000L)
        assertTrue(hugeDuration.pop.durationMs in 1L..600_000L)

        // Resolve with invalid option falls back to default (450ms on API 34).
        val fallback = BakeScreenAnimationPresets.resolve(ScreenPresetName.FADE, mapOf("duration" to -1), sdkInt = 34)
        assertEquals(450L, fallback.push.durationMs)
    }

    @Test
    fun durationRescalingPreservesAsymmetryAndDefaultApiBranching() {
        // fadeFromBottom is asymmetric: 350ms push, 250ms pop. Retiming to 700ms doubles both.
        val retimed = BakeScreenAnimationPresets.resolve(
            ScreenPresetName.FADE_FROM_BOTTOM,
            mapOf("duration" to 700),
            sdkInt = 34,
        )
        assertEquals(700L, retimed.push.durationMs)
        assertEquals(500L, retimed.pop.durationMs)

        // Pre-API 33 default uses 200ms crossZoom with scale tracks.
        val pre33 = BakeScreenAnimationPresets.defaultPreset(sdkInt = 31)
        assertEquals(200L, pre33.push.durationMs)
        assertEquals(200L, pre33.pop.durationMs)
        assertTrue(pre33.push.enter.tracks.any { it is ScreenTrack.Property && it.property == ScreenViewProperty.SCALE })

        // API 33+ default uses 450ms logical-X slide.
        val api33 = BakeScreenAnimationPresets.defaultPreset(sdkInt = 33)
        assertEquals(450L, api33.push.durationMs)
        assertTrue(api33.push.enter.tracks.any { it is ScreenTrack.Translate && it.axis == ScreenAxis.LOGICAL_X })

        // none is 20ms static with push UNDER and pop OVER.
        val none = BakeScreenAnimationPresets.resolve(ScreenPresetName.NONE, emptyMap<String, Any>(), sdkInt = 34)
        assertEquals(20L, none.push.durationMs)
        assertEquals(ScreenZOrder.UNDER, none.push.exitZOrder)
        assertEquals(ScreenZOrder.OVER, none.pop.exitZOrder)
    }

    @Test
    fun allNamedEasingsAndIosParallaxScrimWorkEndToEnd() {
        for (easing in ScreenEasingName.entries) {
            assertNotNull(ScreenInterpolators.of(ScreenEasing.Named(easing), activity))
        }
        assertNotNull(ScreenInterpolators.of(ScreenEasing.Bezier(0.2f, 0f, 0f, 1f), activity))

        // iosFromRight: foreground translates +400->0, background translates 0->-120 + dim 0->0.1.
        val iosDef = BakeScreenAnimationPresets.resolve(ScreenPresetName.IOS_FROM_RIGHT, emptyMap<String, Any>(), sdkInt = 34)
        val entering = FrameLayout(activity).also { it.layout(0, 0, 400, 800) }
        val exiting = FrameLayout(activity).also { it.layout(0, 0, 400, 800) }

        val enterAnim = BakeScreenTimelineTransition(iosDef.push.enter, iosDef.push.exitZOrder)
            .onAppear(container, entering, null, null) as ValueAnimator
        assertEquals(200L, enterAnim.duration)
        assertEquals(400f, entering.translationX, 0.5f)
        enterAnim.start()
        enterAnim.end()
        assertEquals(0f, entering.translationX, 0f)

        val exitAnim = BakeScreenTimelineTransition(iosDef.push.exit, iosDef.push.exitZOrder)
            .onDisappear(container, exiting, null, null) as ValueAnimator
        exitAnim.start()
        exitAnim.currentPlayTime = 100L
        assertEquals(-60f, exiting.translationX, 2f)
        exitAnim.end()
        assertEquals(0f, exiting.translationX, 0f)
    }

    @Test
    fun atomicReplaceSupportsPushAndPopReplaceAnimationAndKeepsBackStackDepth() {
        val views = mutableMapOf<String, View>()
        val popped = mutableListOf<String>()
        val entered = mutableListOf<String>()
        val first = FrameLayout(activity).also {
            container.addView(it)
            it.layout(0, 0, 400, 800)
        }
        views["bn-screen-0"] = first
        val stack = BakeScreenStack(activity, container, views::get, popped::add, entered::add)

        // Push screen A with slideFromRight (400ms).
        val pageA = FrameLayout(activity).also {
            container.addView(it)
            it.layout(0, 0, 400, 800)
        }
        views["screen-a"] = pageA
        assertEquals(true, stack.call("push", listOf("screen-a", "slideFromRight", mapOf("context" to emptyMap<String, Any>()))))
        main.idleFor(500, TimeUnit.MILLISECONDS)
        assertEquals(listOf("screen-a"), entered)
        assertEquals(1, stack.pageManager?.backStackEntryCount)

        // Replace A with B using replaceAnimation = "push" + fadeFromBottom (350ms push / 250ms pop).
        val pageB = FrameLayout(activity).also {
            container.addView(it)
            it.layout(0, 0, 400, 800)
        }
        views["screen-b"] = pageB
        assertEquals(
            true,
            stack.call(
                "replace",
                listOf(
                    "screen-b",
                    "fadeFromBottom",
                    mapOf("context" to mapOf("replaceAnimation" to "push", "distance" to "12%")),
                ),
            ),
        )
        main.idleFor(500, TimeUnit.MILLISECONDS)
        assertEquals(listOf("screen-a", "screen-b"), entered)
        assertEquals(listOf("screen-a"), popped)
        assertEquals(1, stack.pageManager?.backStackEntryCount)
        val fragB = stack.pageManager?.findFragmentByTag("screen-b") as BakePageFragment
        assertEquals(350L, (fragB.enterTransition as BakeScreenTimelineTransition).timeline.durationMs)
        assertEquals(250L, (fragB.returnTransition as BakeScreenTimelineTransition).timeline.durationMs)

        // Replace B with C using default replaceAnimation = "pop": plays B's 250ms pop exit!
        val pageC = FrameLayout(activity).also {
            container.addView(it)
            it.layout(0, 0, 400, 800)
        }
        views["screen-c"] = pageC
        assertEquals(
            true,
            stack.call(
                "replace",
                listOf("screen-c", "iosFromRight", mapOf("context" to mapOf("replaceAnimation" to "pop"))),
            ),
        )
        main.idleFor(500, TimeUnit.MILLISECONDS)
        assertEquals(listOf("screen-a", "screen-b", "screen-c"), entered)
        assertEquals(listOf("screen-a", "screen-b"), popped)
        assertEquals(1, stack.pageManager?.backStackEntryCount)
        val fragC = stack.pageManager?.findFragmentByTag("screen-c") as BakePageFragment
        // Entering C during replaceAnimation="pop" plays B's pop timeline (250ms), while C's future pop uses iosFromRight (200ms).
        assertEquals(250L, (fragC.enterTransition as BakeScreenTimelineTransition).timeline.durationMs)
        assertEquals(200L, (fragC.returnTransition as BakeScreenTimelineTransition).timeline.durationMs)

        // Popping C returns directly to root (depth 0), never A or B.
        stack.call("pop", emptyList())
        main.idleFor(500, TimeUnit.MILLISECONDS)
        assertEquals(0, stack.pageManager?.backStackEntryCount)
        assertEquals(listOf("screen-a", "screen-b", "screen-c"), popped)

        stack.reset()
    }

    /** One motion: no side comes from the page that enters. Mixed, one page is gone while the other still slides in. */
    @Test
    fun replaceAsPopLeavesASideStillThatTheOutgoingPopLeavesStill() {
        val still = mapOf<String, (Map<*, *>) -> BakeScreenTransition>(
            "onlyEnters" to { _ -> BakeScreenTransition(enter = Fade(), exit = null, popEnter = Fade(), popExit = null) },
        )
        // The pop of a zoom fades the closing page and leaves the page under it alone.
        for ((outgoing, enters, exits) in listOf(Triple("zoom", false, true), Triple("onlyEnters", true, false))) {
            val views = mutableMapOf<String, View>()
            fun page(key: String) = FrameLayout(activity).also {
                container.addView(it)
                it.layout(0, 0, 400, 800)
                views[key] = it
            }
            page("bn-screen-0")
            val entered = mutableListOf<String>()
            val stack = BakeScreenStack(activity, container, views::get, {}, entered::add, templates = still)
            page("old")
            assertEquals(true, stack.call("push", listOf("old", outgoing, mapOf("context" to emptyMap<String, Any>()))))
            main.idleFor(500, TimeUnit.MILLISECONDS)
            val old = stack.pageManager?.findFragmentByTag("old") as BakePageFragment
            page("new")
            val slide = mapOf("context" to mapOf("replaceAnimation" to "pop"))
            assertEquals(true, stack.call("replace", listOf("new", "slideFromRight", slide)))
            main.idleFor(500, TimeUnit.MILLISECONDS)
            assertEquals(outgoing, listOf("old", "new"), entered)
            val new = stack.pageManager?.findFragmentByTag("new") as BakePageFragment
            assertEquals("$outgoing: the new page moves", enters, new.enterTransition is Fade)
            assertEquals("$outgoing: the new page moves in its own way", enters, new.enterTransition != null)
            assertEquals("$outgoing: the old page moves", exits, old.exitTransition is Fade)
            assertEquals("$outgoing: the old page moves in the new page's way", exits, old.exitTransition != null)
            stack.reset()
            container.removeAllViews()
        }
    }

    /** Without a motion nothing may wait for its end: the new page is entered and the old one is gone all the same. */
    @Test
    fun replaceAsPopWithoutAnyMotionEntersOnceAndRemovesTheOldPage() {
        val templates = mapOf<String, (Map<*, *>) -> BakeScreenTransition>(
            "allNull" to { _ -> BakeScreenTransition(enter = null, exit = null, popEnter = null, popExit = null) },
        )
        // The preset "none" is a timeline of 20 ms in which nothing moves. Only a template can have no transition at all.
        for (outgoing in listOf("allNull", "none")) {
            val views = mutableMapOf<String, View>()
            fun page(key: String) = FrameLayout(activity).also {
                container.addView(it)
                it.layout(0, 0, 400, 800)
                views[key] = it
            }
            page("bn-screen-0")
            val popped = mutableListOf<String>()
            val entered = mutableListOf<String>()
            val stack = BakeScreenStack(activity, container, views::get, popped::add, entered::add, templates = templates)
            val oldPage = page("old")
            assertEquals(true, stack.call("push", listOf("old", outgoing, mapOf("context" to emptyMap<String, Any>()))))
            main.idleFor(500, TimeUnit.MILLISECONDS)
            assertEquals("$outgoing: pushed", listOf("old"), entered)
            val old = stack.pageManager?.findFragmentByTag("old") as BakePageFragment
            val newPage = page("new")
            val pop = mapOf("context" to mapOf("replaceAnimation" to "pop"))
            assertEquals(true, stack.call("replace", listOf("new", "slideFromRight", pop)))
            val places = mutableSetOf<Pair<Float, Float>>()
            repeat(50) {
                main.idleFor(10, TimeUnit.MILLISECONDS)
                val host = newPage.parent as? View
                places.add((host?.translationX ?: 0f) + newPage.translationX to (host?.alpha ?: 1f) * newPage.alpha)
            }
            assertEquals("$outgoing: the new page stands still", setOf(0f to 1f), places)
            val new = stack.pageManager?.findFragmentByTag("new") as BakePageFragment
            if (outgoing == "allNull") {
                assertNull("the new page has no motion", new.enterTransition)
                assertNull("the old page has no motion", old.exitTransition)
            }
            assertEquals("$outgoing: entered", listOf("old", "new"), entered)
            assertEquals("$outgoing: removed", listOf("old"), popped)
            assertNull("$outgoing: the old page left the stack", stack.pageManager?.findFragmentByTag("old"))
            assertEquals("$outgoing: the old page is out of the window", false, oldPage.isAttachedToWindow)
            assertEquals("$outgoing: the new page is in the window", true, newPage.isAttachedToWindow)
            assertEquals("$outgoing: one Back to the library", 1, stack.pageManager?.backStackEntryCount)
            stack.reset()
            container.removeAllViews()
        }
    }

    @Test
    fun seekDrivenPredictiveBackAttachesAndRestoresScrimWithoutAnimatorStart() {
        val iosDef = BakeScreenAnimationPresets.resolve(ScreenPresetName.IOS_FROM_RIGHT, emptyMap<String, Any>(), sdkInt = 34)
        val host = FrameLayout(activity).also { it.layout(0, 0, 400, 800) }
        val transition = BakeScreenTimelineTransition(iosDef.push.exit, iosDef.push.exitZOrder)
        val anim = transition.onDisappear(container, host, null, null) as ValueAnimator
        // Simulate predictive-back seeking: currentPlayTime advances without calling anim.start().
        anim.currentPlayTime = 100L
        assertEquals(-60f, host.translationX, 2f)
        // A seeked animator is never started, so AndroidX restores via TransitionListener.onTransitionCancel.
        transition.clone() // sanity check cloneable
        val method = androidx.transition.Transition::class.java.getDeclaredMethod("cancel")
        method.isAccessible = true
        method.invoke(transition)
        assertEquals(0f, host.translationX, 0f)
    }

    @Test
    fun crashSafetyHandlesMalformedArgsThrowingTemplatesAndZeroSizeViews() {
        val views = mutableMapOf<String, View>()
        val first = FrameLayout(activity).also { container.addView(it) }
        views["bn-screen-0"] = first
        val throwingTemplates = mapOf<String, (Map<*, *>) -> BakeScreenTransition>(
            "exploding" to { throw RuntimeException("boom") },
        )
        val stack = BakeScreenStack(activity, container, views::get, {}, templates = throwingTemplates)

        // Malformed args never throw IndexOutOfBoundsException / ClassCastException.
        assertEquals(false, stack.call("push", emptyList()))
        assertEquals(false, stack.call("push", listOf(123, "fade", "not-a-map")))
        assertEquals(false, stack.call("replace", listOf(null, null, null)))
        assertEquals(false, stack.call("stack", emptyList()))

        // A throwing custom template falls back cleanly to default without crashing.
        val page = FrameLayout(activity).also {
            container.addView(it)
            it.layout(0, 0, 400, 800)
        }
        views["safe-page"] = page
        assertEquals(true, stack.call("push", listOf("safe-page", "exploding", mapOf("context" to emptyMap<String, Any>()))))
        main.idleFor(500, TimeUnit.MILLISECONDS)
        assertEquals(1, stack.pageManager?.backStackEntryCount)

        // Zero-size view on iosFromRight scrim does not crash.
        val zeroHost = FrameLayout(activity)
        val iosDef = BakeScreenAnimationPresets.resolve(ScreenPresetName.IOS_FROM_RIGHT, emptyMap<String, Any>(), sdkInt = 34)
        val anim = BakeScreenTimelineTransition(iosDef.push.exit, iosDef.push.exitZOrder)
            .onDisappear(container, zeroHost, null, null) as ValueAnimator
        anim.start()
        anim.currentPlayTime = 100L
        anim.end()

        stack.reset()
    }
}
