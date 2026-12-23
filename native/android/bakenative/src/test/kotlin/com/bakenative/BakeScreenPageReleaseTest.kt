package com.bakenative

import android.animation.Animator
import android.animation.AnimatorSet
import android.animation.ValueAnimator
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.activity.BackEventCompat
import androidx.fragment.app.FragmentActivity
import androidx.transition.Transition
import androidx.transition.TransitionManager
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer
import java.lang.ref.WeakReference
import java.time.Duration

/**
 * A page that was popped is freed, however its transition ran (#675). AndroidX keeps the animators that run in a
 * static list, each with its views. From API 34 the system's Back seeks the transition instead of running it.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeScreenPageReleaseTest {
    private val controller = Robolectric.buildActivity(FragmentActivity::class.java).setup()
    private val activity = controller.get()
    private val container = FrameLayout(activity).also { activity.setContentView(it) }
    private val views = mutableMapOf<String, View>("bn-screen-0" to FrameLayout(activity).also { container.addView(it) })
    private val popped = ArrayList<String>()
    private val entered = ArrayList<String>()
    private val stack = BakeScreenStack(activity, container, views::get, popped::add, entered::add)
    private val manager = activity.supportFragmentManager
    private val back = activity.onBackPressedDispatcher
    private val main = shadowOf(Looper.getMainLooper())
    private val pages = ArrayList<WeakReference<BakePageContainer>>()

    /** Frames come with the clock. By default Robolectric runs a whole animation at the first `idle`. */
    @Before
    fun framesFollowTheClock() {
        forgetOtherTests()
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(FRAME)
        frames(100)
    }

    @After
    fun leaveNothingBehind() {
        setAnimatorScale(1f)
        if (!activity.isDestroyed) controller.pause().stop().destroy()
        forgetOtherTests()
    }

    /**
     * AndroidX keeps running animations per thread, and Robolectric does not reset them. A test that stopped halfway
     * would leave its animators, and a spring clock of a `Choreographer` that is gone: no later Back would end.
     */
    private fun forgetOtherTests() {
        threadLocal(Transition::class.java, "sRunningAnimators").remove()
        threadLocal(TransitionManager::class.java, "sRunningTransitions").remove()
        threadLocal(Class.forName("androidx.dynamicanimation.animation.AnimationHandler"), "sAnimatorHandler").remove()
    }

    private fun threadLocal(owner: Class<*>, name: String) =
        owner.getDeclaredField(name).apply { isAccessible = true }.get(null) as ThreadLocal<*>

    private fun frames(ms: Long) = repeat((ms / FRAME.toMillis()).toInt()) { main.idleFor(FRAME) }

    private fun setAnimatorScale(scale: Float) {
        ValueAnimator::class.java.getMethod("setDurationScale", Float::class.javaPrimitiveType).invoke(null, scale)
    }

    private fun running(): Set<Animator> {
        val list = threadLocal(Transition::class.java, "sRunningAnimators").get() as Map<*, *>? ?: return emptySet()
        return list.keys.mapTo(HashSet()) { it as Animator }
    }

    private fun startPush(key: String) {
        views[key] = BakeView(activity).also {
            container.addView(it)
            it.applyFrame(0, 0, container.width, container.height)
        }
        assertEquals("SETUP: push $key", true, stack.call("push", listOf(key, "default", emptyMap<String, Any>())))
    }

    private fun push(key: String) {
        startPush(key)
        frames(1000)
        remember(key)
        assertTrue("$key was pushed but never entered", key in entered)
    }

    private fun remember(key: String) {
        val page = requireNotNull(manager.findFragmentByTag(key) as? BakePageFragment) { "SETUP: $key is not in the stack" }
        pages.add(WeakReference(requireNotNull(page.pageContainer)))
    }

    /** As the system sends it, for the gesture and for the Back key. */
    private fun startBack() {
        val before = running()
        back.dispatchOnBackStarted(BackEventCompat(0f, 0f, 0f, BackEventCompat.EDGE_LEFT))
        frames(100)
        assertTrue("SETUP: Back does not seek", (running() - before).any { it is AnimatorSet })
    }

    private fun assertFreed(rounds: Int) {
        frames(3000)
        assertEquals("SETUP: pages in the stack", 0, manager.backStackEntryCount)
        assertEquals("SETUP: popped pages", rounds, popped.toSet().size)
        assertEquals("SETUP: pages to look at", rounds, pages.size)
        assertNoPageIsHeld()
    }

    private fun assertNoPageIsHeld() {
        views.keys.removeAll { it != "bn-screen-0" }
        for (attempt in 1..20) {
            if (alive() == 0) break
            System.gc()
            frames(48)
            Thread.sleep(20)
        }
        assertEquals("closed pages alive, animators in AndroidX's list", 0 to 0, alive() to running().size)
    }

    private fun alive() = pages.count { it.get() != null }

    @Test
    fun poppedByTheApp() {
        repeat(ROUNDS) {
            push("p$it")
            stack.call("pop", emptyList())
            frames(1000)
        }
        assertFreed(ROUNDS)
    }

    @Test
    fun poppedByTheBackKey() {
        repeat(ROUNDS) {
            push("p$it")
            startBack()
            back.onBackPressed()
            frames(2000)
        }
        assertFreed(ROUNDS)
    }

    @Test
    fun poppedByTheBackGesture() {
        repeat(ROUNDS) {
            push("p$it")
            startBack()
            for (step in 1..5) {
                back.dispatchOnBackProgressed(BackEventCompat(step * 20f, 0f, step / 10f, BackEventCompat.EDGE_LEFT))
                frames(16)
            }
            back.onBackPressed()
            frames(2000)
        }
        assertFreed(ROUNDS)
    }

    @Test
    fun poppedAfterACancelledGesture() {
        repeat(ROUNDS) {
            push("p$it")
            startBack()
            back.dispatchOnBackProgressed(BackEventCompat(40f, 0f, 0.3f, BackEventCompat.EDGE_LEFT))
            frames(16)
            back.dispatchOnBackCancelled()
            frames(2000)
            assertEquals("SETUP: the page stays", 1, manager.backStackEntryCount)
            stack.call("pop", emptyList())
            frames(1000)
        }
        assertFreed(ROUNDS)
    }

    /** The gesture was let go, the page still runs back, and the app pops it. */
    @Test
    fun poppedWhileACancelledGestureRunsBack() {
        val delays = longArrayOf(16, 48, 80, 160, 320)
        delays.forEachIndexed { round, delay ->
            push("p$round")
            startBack()
            for (step in 1..5) {
                back.dispatchOnBackProgressed(BackEventCompat(step * 20f, 0f, step / 10f, BackEventCompat.EDGE_LEFT))
                frames(16)
            }
            back.dispatchOnBackCancelled()
            frames(delay)
            assertEquals("SETUP: the page stays", 1, manager.backStackEntryCount)
            stack.call("pop", emptyList())
            frames(2000)
            assertEquals("popped pages, $delay ms after the cancel", round + 1, popped.toSet().size)
        }
        assertFreed(delays.size)
    }

    @Test
    fun poppedWhileTheNextPageIsPushed() {
        repeat(ROUNDS) {
            push("p$it")
            startBack()
            back.onBackPressed()
            frames(32)
            assertTrue("SETUP: Back has ended already", "p$it" !in popped)
            startPush("q$it")
            frames(2000)
            remember("q$it")
            startBack()
            back.onBackPressed()
            frames(2000)
        }
        assertFreed(2 * ROUNDS)
    }

    @Test
    fun poppedWhileItIsPushed() {
        repeat(ROUNDS) {
            startPush("p$it")
            frames(100)
            remember("p$it")
            stack.call("pop", emptyList())
            frames(2000)
        }
        assertFreed(ROUNDS)
    }

    @Test
    fun poppedWithAnimationsOff() {
        setAnimatorScale(0f)
        repeat(ROUNDS) {
            push("p$it")
            startBack()
            back.onBackPressed()
            frames(2000)
        }
        assertFreed(ROUNDS)
    }

    /** Below API 34 Back runs the transition, there is no seeking. */
    @Test
    @Config(sdk = [28, 29, 33])
    fun poppedByTheBackKeyBeforeAndroid14() {
        repeat(ROUNDS) {
            push("p$it")
            back.onBackPressed()
            frames(2000)
        }
        assertFreed(ROUNDS)
    }

    /** A new document: the stack is emptied and used again. */
    @Test
    fun stackIsResetDuringTheGesture() {
        repeat(ROUNDS) {
            push("p$it")
            startBack()
            stack.reset()
            back.dispatchOnBackCancelled()
            frames(2000)
        }
        assertClosed(ROUNDS)
    }

    @Test
    fun stackIsResetWhileBackEnds() {
        repeat(ROUNDS) {
            push("p$it")
            startBackEnd("p$it")
            stack.reset()
            frames(2000)
        }
        assertClosed(ROUNDS)
    }

    /** The app takes the root out of an Activity that stays. The root disposes its stack while it is detached. */
    @Test
    fun rootIsRemovedDuringTheGesture() {
        push("p0")
        startBack()
        removeRoot()
        back.onBackPressed()
        frames(2000)
        assertClosed(1)
    }

    @Test
    fun rootIsRemovedWhileBackEnds() {
        push("p0")
        startBackEnd("p0")
        removeRoot()
        frames(2000)
        assertClosed(1)
    }

    @Test
    fun activityIsDestroyedDuringTheGesture() {
        push("p0")
        startBack()
        controller.pause().stop().destroy()
        frames(2000)
        assertNoPageIsHeld()
    }

    @Test
    fun activityIsDestroyedWhileBackEnds() {
        push("p0")
        startBackEnd("p0")
        controller.pause().stop().destroy()
        frames(2000)
        assertNoPageIsHeld()
    }

    /** Lets go of the gesture and stops while the page still moves out. */
    private fun startBackEnd(key: String) {
        startBack()
        back.onBackPressed()
        frames(32)
        assertTrue("SETUP: Back has ended already", key !in popped)
    }

    private fun removeRoot() {
        container.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(view: View) = Unit
            override fun onViewDetachedFromWindow(view: View) = stack.dispose()
        })
        (container.parent as ViewGroup).removeView(container)
    }

    private fun assertClosed(rounds: Int) {
        assertEquals("SETUP: pages in the stack", 0, manager.backStackEntryCount)
        assertEquals("SETUP: pages to look at", rounds, pages.size)
        assertNoPageIsHeld()
    }

    @Test
    fun everyPushArrivesAfterManyBacks() = assertEveryPushArrives()

    @Test
    fun everyPushArrivesAfterManyBacksWithAnimationsOff() {
        setAnimatorScale(0f)
        assertEveryPushArrives()
    }

    private fun assertEveryPushArrives() = repeat(25) {
        push("p$it")
        startBack()
        back.onBackPressed()
        frames(2000)
        assertEquals("closed pages", it + 1, popped.size)
    }

    private companion object {
        val FRAME: Duration = Duration.ofMillis(16)
        const val ROUNDS = 5
    }
}
