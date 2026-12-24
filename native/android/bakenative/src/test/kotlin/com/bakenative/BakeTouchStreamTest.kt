package com.bakenative

import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import java.time.Duration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer

/**
 * What the Android host adds to the core's press rule: the time, the facts, one wake-up, and the
 * order of commit and events. The core is a script here; its rule has its own tests.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 34])
class BakeTouchStreamTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }
    private val main = shadowOf(Looper.getMainLooper())
    private val log = mutableListOf<String>()

    /** What the core answers to a landing, a lift, a wake-up or a cancel: flags, or a delay from bit 8. */
    private val answers = HashMap<Int, Int>()
    private val host = BakeViewHost(
        activity,
        onDispatchEvent = { node, type, held, _ -> log.add("$type $node ${held.toInt()}") },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )
    private val stream = BakeTouchStream(
        host, Handler(Looper.getMainLooper()),
        step = { _, _, step, time ->
            log.add("step ${step and 0xf} facts ${step shr 4} at ${time - start}")
            answers[step and 0xf] ?: 0
        },
        commitNow = { log.add("commit") },
    )
    private val press = BakeActivePress(8, { stream.commit() }, { stream.tell() }) { x, y, surface -> stream.update(x, y, surface) }
        .also { it.stream = stream }
    private var start = 0L

    init {
        // Frames follow the test's clock. By default one idle call plays a whole fling to its end.
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
    }

    private fun send(target: ViewGroup, action: Int, x: Float = 20f, y: Float = 20f) {
        if (action == MotionEvent.ACTION_DOWN) start = SystemClock.uptimeMillis()
        val ev = MotionEvent.obtain(start, SystemClock.uptimeMillis(), action, x, y, 0)
        try {
            press.dispatchPress(target, ev, BakePressSurface.PAGE, 0f, 0f, 1f) { log.add("views"); true }
        } finally {
            ev.recycle()
        }
    }

    /** Layout and drawing wait for a frame, so time has to pass for them too. */
    private fun pass(ms: Long) = main.idleFor(Duration.ofMillis(ms))

    private fun box(): FrameLayout = FrameLayout(activity).also {
        activity.setContentView(it, ViewGroup.LayoutParams(400, 400))
        pass(50)
        log.clear()
    }

    @Test
    fun eventsFollowTheCommitOfTheirLookInTheSameTurn() {
        answers[1] = COMMIT or PRESSIN
        answers[4] = COMMIT or PRESSOUT
        val box = box()
        send(box, MotionEvent.ACTION_DOWN)
        // Nothing ran on the main looper in between, so no frame did either.
        assertEquals(listOf("step 1 facts 0 at 0", "views", "commit", "pressin 0 0"), log)
        log.clear()
        pass(30)
        send(box, MotionEvent.ACTION_UP)
        assertEquals(listOf("step 4 facts 0 at 30", "commit", "pressout 0 30", "views"), log)
    }

    @Test
    fun theWakeUpComesAtTheTimeTheCoreAskedForAndOnlyOnce() {
        answers[1] = WANTED or (100 shl 8)
        answers[5] = COMMIT or PRESSIN
        val box = box()
        send(box, MotionEvent.ACTION_DOWN)
        log.clear()
        pass(99)
        assertEquals(emptyList<String>(), log)
        pass(1)
        assertEquals(listOf("step 5 facts 0 at 100", "commit", "pressin 0 100"), log)
        pass(1000)
        assertEquals(3, log.size)
    }

    @Test
    fun aDragASecondFingerAndACancelledTouchEndTheWait() {
        for (end in listOf(MotionEvent.ACTION_MOVE, MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_CANCEL)) {
            answers[1] = WANTED or (100 shl 8)
            val box = box()
            send(box, MotionEvent.ACTION_DOWN)
            pass(20)
            log.clear()
            send(box, end, y = if (end == MotionEvent.ACTION_MOVE) 60f else 20f)
            pass(1000)
            assertEquals(listOf("step 0 facts 0 at 20", "views"), log)
        }
    }

    @Test
    fun aTouchDuringTheLookOfTheTapBeforeReachesTheViewsAndEndsThatLookFirst() {
        for (gap in listOf(0L, 1L, 75L, 149L)) {
            answers[1] = WANTED or (100 shl 8)
            answers[4] = COMMIT or PRESSIN or (150 shl 8)
            answers[5] = COMMIT or PRESSOUT
            val box = box()
            send(box, MotionEvent.ACTION_DOWN)
            pass(30)
            send(box, MotionEvent.ACTION_UP)
            pass(gap)
            log.clear()
            answers[1] = COMMIT or PRESSOUT or WANTED or (100 shl 8)
            send(box, MotionEvent.ACTION_DOWN)
            pass(40)
            send(box, MotionEvent.ACTION_UP)
            pass(149)
            val second = listOf(
                "step 1 facts 0 at 0", "views", "commit", "pressout 0 0",
                "step 4 facts 0 at 40", "commit", "pressin 0 40", "views",
            )
            assertEquals("$gap ms", second, log)
            pass(1000)
            assertEquals("$gap ms", second + listOf("step 5 facts 0 at 190", "commit", "pressout 0 190"), log)
        }
    }

    @Test
    fun aClosedDocumentIsNeitherWokenNorTold() {
        answers[1] = WANTED or (100 shl 8)
        val box = box()
        send(box, MotionEvent.ACTION_DOWN)
        log.clear()
        stream.close()
        pass(1000)
        stream.tell()
        assertEquals(emptyList<String>(), log)
    }

    @Test
    fun aScrollViewOfTheAppAroundTheRootIsAFactOnlyWhileItCanScroll() {
        val box = FrameLayout(activity)
        val outer = android.widget.ScrollView(activity)
        // A ScrollView asks its child how tall it is and ignores the height of the layout params.
        box.minimumHeight = 5000
        outer.addView(box, FrameLayout.LayoutParams(300, ViewGroup.LayoutParams.WRAP_CONTENT))
        activity.setContentView(outer, ViewGroup.LayoutParams(400, 400))
        pass(50)
        send(box, MotionEvent.ACTION_DOWN)
        assertEquals("step 1 facts 4 at 0", log.first())
        log.clear()
        box.minimumHeight = 100
        pass(50)
        send(box, MotionEvent.ACTION_DOWN)
        assertTrue("$log", "step 1 facts 0 at 0" in log)
    }

    /** A scroller inside a dialog or sheet: its own container sees the touch, not the page. */
    @Test
    fun aDialogsCoastingScrollerTakesTheTouchAndThePagesBehindItDoesNot() {
        val scroller = BakeScroll(activity)
        val row = BakeView(activity)
        var clicks = 0
        row.setOnClickListener { clicks++ }
        val dialog = BakeModalDialogContainer(activity, View(activity), { scroller }, root.activePress)
        dialog.addView(scroller)
        activity.setContentView(dialog, ViewGroup.LayoutParams(600, 800))
        pass(50)
        scroller.applyFrame(0, 0, 600, 800)
        scroller.addView(row)
        row.applyFrame(0, 0, 600, 40_000)

        fun event(action: Int, y: Float): Boolean {
            if (action == MotionEvent.ACTION_DOWN) start = SystemClock.uptimeMillis()
            val ev = MotionEvent.obtain(start, SystemClock.uptimeMillis(), action, 100f, y, 0)
            try { return dialog.dispatchTouchEvent(ev) } finally { ev.recycle() }
        }
        fun tap() {
            event(MotionEvent.ACTION_DOWN, 300f)
            pass(40)
            event(MotionEvent.ACTION_UP, 300f)
            pass(50)
        }

        event(MotionEvent.ACTION_DOWN, 600f)
        for (i in 1..8) {
            pass(10)
            event(MotionEvent.ACTION_MOVE, 600f - 40f * i)
        }
        event(MotionEvent.ACTION_UP, 280f)
        repeat(2) {
            val before = scroller.scrollY
            pass(50)
            assertTrue("the content must still coast", scroller.scrollY != before)
        }
        tap()
        assertEquals(0, clicks)
        val stopped = scroller.scrollY
        pass(500)
        assertEquals(stopped, scroller.scrollY)
        tap()
        assertEquals(1, clicks)

        // The page behind coasts, and the dialog's row still presses.
        val behind = object : BakeCoaster {
            override val coasts = true
            override val dragsTouch = false
            override fun stop() = Unit
            override fun takeTouch() = throw AssertionError("not under this touch")
            override fun releaseTouch() = throw AssertionError("not under this touch")
        }
        BakeCoasting.started(behind)
        try { tap() } finally { BakeCoasting.ended(behind) }
        assertEquals(2, clicks)
    }

    @Test
    fun aTouchThatStoppedAScrollIsMarkedForTheKeyboardAndTheFocus() {
        val box = box()
        val ev = MotionEvent.obtain(5L, 5L, MotionEvent.ACTION_DOWN, 1f, 1f, 0)
        try {
            host.stoppedScrollDownTime = 5L
            assertTrue(host.stoppedScroll(ev))
            stream.before(box, ev)
            assertFalse("a touch at rest is a normal one", host.stoppedScroll(ev))
        } finally {
            ev.recycle()
        }
    }

    private companion object {
        const val COMMIT = 1
        const val WANTED = 2
        const val PRESSOUT = 4
        const val PRESSIN = 8
    }
}
