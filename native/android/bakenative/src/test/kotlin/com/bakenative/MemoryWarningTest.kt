package com.bakenative

import android.app.Activity
import android.app.Application
import android.content.ComponentCallbacks2
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.widget.FrameLayout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TestRule
import org.junit.runner.RunWith
import org.junit.runners.model.Statement
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer
import org.robolectric.util.ReflectionHelpers
import java.lang.ref.WeakReference
import java.time.Duration

/** The system's memory warning reaches every open root. The app calls nothing (#547). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], shadows = [ShadowNativeRoot::class], instrumentedPackages = ["com.bakenative"])
@Suppress("DEPRECATION")
class MemoryWarningTest {
    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    private val activity = controller.get()
    private val app: Application = RuntimeEnvironment.getApplication()
    private val window = FrameLayout(activity)
    private val opened = ArrayList<BakeNativeRootView>()
    private val notes = ArrayList<String>()

    /** PROBE: a failed test says what it saw. */
    @get:Rule
    val say = TestRule { base, _ ->
        object : Statement() {
            override fun evaluate() = try {
                base.evaluate()
            } catch (e: AssertionError) {
                throw AssertionError("${e.message}\n" + notes.joinToString("\n"), e)
            }
        }
    }

    private fun id(what: Any?) = what?.let { Integer.toHexString(System.identityHashCode(it)) }

    /** PROBE */
    private fun note(moment: String) {
        val warnings = ReflectionHelpers.getStaticField<BakeMemoryWarnings>(BakeNativeRootView::class.java, "memoryWarnings")
        val registered = ReflectionHelpers.getField<Any?>(warnings, "app")
        val waiting = ReflectionHelpers.getField<Map<BakeNativeRootView, Boolean>>(BakeNativeRootView.memoryTrim, "waiting")
        val step = ReflectionHelpers.getField<Any?>(BakeNativeRootView.memoryTrim, "next")
        val layout = window.rootView.parent?.let { ReflectionHelpers.getField<Boolean>(it, "mTraversalScheduled") }
        notes += "PROBE $moment: application of the test ${id(app)}, with the listener ${id(registered)}, " +
            "of the roots ${opened.map { id(it.context.applicationContext) }}; roots that the warning reached and that wait " +
            "${waiting.keys.map { it.nativeHandle }}; step posted ${step != null}; a layout waits for a frame $layout; " +
            "trims ${NativeCalls.trims}"
    }

    @Before
    fun setUp() {
        NativeCalls.reset()
        // A process has one application, but here each test has its own. A root that an earlier test left open would keep
        // the listener at the application of that test.
        val warnings = ReflectionHelpers.getStaticField<BakeMemoryWarnings>(BakeNativeRootView::class.java, "memoryWarnings")
        ReflectionHelpers.setField(warnings, "app", null)
        // A root that waits asks again in every frame. By default one idle call plays all of them.
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
        activity.setContentView(window)
    }

    @After
    fun tearDown() {
        note("at the end")
        repeat(3) { frame() }
        note("three frames later")
        opened.forEach { it.destroy() }
        NativeCalls.reset()
        // A step that still waits would be lost with this test, and the later ones would wait for it.
        laidOut()
    }

    /** A card: smaller than the window and not at its corner. */
    private fun open(handle: Long): BakeNativeRootView {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
        root.nativeHandle = handle
        window.addView(root, FrameLayout.LayoutParams(200, 120).apply { setMargins(40, 90, 0, 0) })
        laidOut()
        opened += root
        return root
    }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    /** What was asked for since the last call, without roots that another test class left open. */
    private fun trims() = note("after the idle call").let {
        NativeCalls.trims.filter { it.first in A..C }.sortedBy { it.first }.also { NativeCalls.trims.clear() }
    }

    private fun warn(level: Int): List<Pair<Long, Int>> {
        laidOut()
        app.onTrimMemory(level)
        note("after onTrimMemory($level)")
        idle()
        return trims()
    }

    private fun frame() = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(16))

    /**
     * Plays the frames that a changed page waits for. Until its layout has run, Android holds back every other task of the
     * main thread, so without a frame no trim would come in these tests.
     */
    private fun laidOut() = repeat(3) { frame() }

    private val hidden = ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN
    private val critical = ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL

    @Test
    fun everyOpenRootIsTrimmedOnceAndAClosedOneIsNot() {
        val closed = open(A)
        open(B)
        open(C)
        closed.destroy()
        assertEquals(listOf(B to 1, C to 1), warn(critical))
        // The app forwards it as well, as the guide of 0.13.0 says.
        app.onTrimMemory(critical)
        opened.forEach { it.onTrimMemory() }
        idle()
        assertEquals(listOf(B to 1, C to 1), trims())
    }

    @Test
    fun aVisibleAppIsNotStoppedForAnEarlyLevel() {
        open(A)
        assertEquals(emptyList<Any>(), warn(ComponentCallbacks2.TRIM_MEMORY_RUNNING_MODERATE))
        assertEquals(emptyList<Any>(), warn(ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW))
        app.onLowMemory()
        idle()
        assertEquals(listOf(A to 1), trims())
    }

    @Test
    fun aRootOfAStoppedActivityIsHiddenAndOneThatIsBackInTimeIsLeftAlone() {
        open(A)
        controller.pause().stop()
        assertEquals(listOf(A to 0), warn(hidden))
        app.onTrimMemory(hidden)
        controller.start().resume()
        opened.single().updateVisibility("visible")
        laidOut()
        assertEquals(emptyList<Any>(), trims())
    }

    /** Its activity is gone, but nobody called `destroy()`. */
    @Test
    fun aRootOfADestroyedActivityIsStillTrimmed() {
        open(A)
        controller.pause().stop().destroy()
        assertEquals(listOf(A to 0), warn(hidden))
    }

    @Test
    fun aHeldRootDoesNotKeepTheOtherWaiting() {
        open(A)
        open(B)
        NativeCalls.heldRoot = A
        assertEquals(1, warn(critical).count { it.first == B })
        frame()
        assertEquals(listOf(A to 1), trims())
        NativeCalls.heldRoot = 0L
        frame()
        assertEquals(listOf(A to 1), trims())
        repeat(3) { frame() }
        assertEquals(emptyList<Any>(), trims())
    }

    @Test
    fun aFingerIsToldUntilItLeavesAlsoWhenNobodyTookIt() {
        val root = open(A)
        val now = SystemClock.uptimeMillis()
        fun send(action: Int) = MotionEvent.obtain(now, now, action, 20f, 20f, 0).let { root.dispatchTouchEvent(it); it.recycle() }
        root.setOnTouchListener { _, _ -> true }
        send(MotionEvent.ACTION_DOWN)
        assertTrue(root.touchStream.touching)
        assertEquals(listOf(A to 2), warn(critical))
        send(MotionEvent.ACTION_UP)
        assertFalse(root.touchStream.touching)
        assertEquals(listOf(A to 1), warn(critical))
        // Android sends nothing more after a first event that no view took.
        root.touchStream.after(root, MotionEvent.obtain(now, now, MotionEvent.ACTION_DOWN, 20f, 20f, 0), taken = false)
        assertFalse(root.touchStream.touching)
    }

    /** The process opens BakeNative once and never again: nothing of it stays behind in the application. */
    @Test
    fun theListenerLeavesWithTheLastRoot() {
        val listening = ArrayList<Boolean>()
        val stub = object : android.content.ContextWrapper(app) {
            override fun getApplicationContext(): android.content.Context = this
            override fun registerComponentCallbacks(callback: android.content.ComponentCallbacks) { listening += true }
            override fun unregisterComponentCallbacks(callback: android.content.ComponentCallbacks) { listening += false }
        }
        var open = 0
        val warnings = BakeMemoryWarnings(roots = { open > 0 }, warn = {})
        repeat(2) { open++; warnings.start(stub) }
        open--
        warnings.stopIfUnused()
        assertEquals(listOf(true), listening)
        open--
        warnings.stopIfUnused()
        assertEquals(listOf(true, false), listening)
        // It opens again, is forgotten without `destroy()`, and the next warning ends it.
        open++
        warnings.start(stub)
        open--
        warnings.onTrimMemory(hidden)
        assertEquals(listOf(true, false, true, false), listening)
    }

    /** A root that nobody destroys. */
    private fun forgotten(): WeakReference<BakeNativeRootView> {
        BakeNativeRootView.skipNativeInitForTest = true
        return try { WeakReference(BakeNativeRootView(app)) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }

    @Test
    fun theListenerKeepsNoRootAlive() {
        val root = forgotten()
        app.onTrimMemory(hidden)
        laidOut()
        assertEquals(emptyList<String>(), stillHeld(mapOf("root" to root)))
    }

    @Test
    fun aForgottenRootDoesNotKeepALaterOneFromTheWarning() {
        val first = forgotten()
        open(A)
        assertEquals("beside it", listOf(A to 1), warn(critical))
        opened.single().destroy()
        assertEquals(emptyList<String>(), stillHeld(mapOf("root" to first)))
        // Nobody is open any more: this warning ends the listener, and the next root starts it again.
        assertEquals(emptyList<Any>(), warn(critical))
        open(B)
        assertEquals("after it", listOf(B to 1), warn(critical))
    }
}

// Handles that no other test uses.
private const val A = 54701L
private const val B = 54702L
private const val C = 54703L
