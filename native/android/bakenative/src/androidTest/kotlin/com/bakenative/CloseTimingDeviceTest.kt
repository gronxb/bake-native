package com.bakenative

import android.app.Activity
import android.app.Application
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Looper
import android.os.MessageQueue
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.util.Log
import android.util.Printer
import android.view.Choreographer
import android.view.View
import android.view.WindowManager.LayoutParams
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Test

/**
 * A measurement, not a check: how long an activity takes from `finish()` to its end, and whether the main thread went idle
 * meanwhile. No time and no failed step turns it red. It is not on the list of tools/android-device-tests and not for `main`.
 *
 * Android 9 (ActivityStackSupervisor, ActivityThread.Idler) ends a finished activity when the activity that comes back has
 * been drawn and the main thread of THAT activity's process goes idle, or 10 s after it came back. So the place below counts:
 * - [overTheLauncher]: as in the device tests. The thread that has to go idle is the launcher's.
 * - [overAnActivityOfThisApp]: as in a host app. It is ours.
 * - [overAnActivityThatDraws]: the scale for the other two. Three activities that draw in every frame, one of them a page
 *   with a backdrop blur.
 *
 * A main thread that waits for a frame with a sync barrier in its queue is not idle (MessageQueue.next).
 */
class CloseTimingDeviceTest {
    private enum class Kind {
        /** The end of BakeImeDeviceTest.aPageThatIgnoresTheSafeAreaIsToldThePartBehindTheBarToo. */
        BEHIND_THE_BAR,

        /** The end of BakeImeDeviceTest.anImmersiveHostKeepsItsFlagsAndBars. */
        IMMERSIVE,

        /** A text field of Android and nothing of BakeNative. The keyboard opens and closes as in the other two. */
        NO_ROOT,
    }

    private enum class Below { INVALIDATES_IN_ITS_FRAME, INVALIDATES_IN_ITS_DRAW, BACKDROP_BLUR_IN_EACH_FRAME }

    private class Row(val kind: String, val total: Long?, val wait: Long?, val notIdle: Long)

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val application = instrumentation.targetContext.applicationContext as Application
    private val modes = listOf(
        LayoutParams.SOFT_INPUT_ADJUST_NOTHING, LayoutParams.SOFT_INPUT_ADJUST_PAN, LayoutParams.SOFT_INPUT_ADJUST_RESIZE,
    )

    /** What the main thread does from [start] to [stop]. All of it runs on that thread. */
    private class MainThread : Printer, MessageQueue.IdleHandler {
        /** From the first message after an idle moment to the next idle moment. */
        val busy = ArrayList<LongRange>()
        val names = HashMap<String, Int>()
        val idleAt = ArrayList<Long>()
        /** The message that took the longest, and its time. */
        var longest = 0L to "-"
            private set
        private var from = -1L
        private var name = "-"
        private var nameAt = 0L

        fun start() {
            from = SystemClock.uptimeMillis()
            Looper.myQueue().addIdleHandler(this)
            Looper.getMainLooper().setMessageLogging(this)
        }

        fun stop() {
            Looper.getMainLooper().setMessageLogging(null)
            Looper.myQueue().removeIdleHandler(this)
            endStretch(SystemClock.uptimeMillis())
        }

        override fun println(line: String) {
            val now = SystemClock.uptimeMillis()
            if (!line.startsWith(BEFORE)) {
                // The end of a message that began before this did has no start here.
                if (nameAt > 0 && now - nameAt > longest.first) longest = now - nameAt to name
                return
            }
            if (from < 0) from = now
            nameAt = now
            name = line.removePrefix(BEFORE).replace(IDENTITY, "")
            names[name] = (names[name] ?: 0) + 1
        }

        override fun queueIdle(): Boolean {
            val now = SystemClock.uptimeMillis()
            endStretch(now)
            idleAt += now
            return true
        }

        private fun endStretch(now: Long) {
            if (from >= 0) busy += from..now
            from = -1
        }

        /** The longest stretch without an idle moment inside [start]..[end], and all of them together. */
        fun notIdle(start: Long, end: Long): Pair<Long, Long> {
            val parts = busy.map { minOf(it.last, end) - maxOf(it.first, start) }.filter { it > 0 }
            return (parts.maxOrNull() ?: 0L) to parts.sum()
        }

        private companion object {
            const val BEFORE = ">>>>> Dispatching to "
            val IDENTITY = Regex("\\{[0-9a-f]+\\}|@[0-9a-f]+")
        }
    }

    /** One activity from `finish()` to the moment when [watched] has left its window. That is after `BakeNativeRootView.destroy()`. */
    private inner class Closing(private val activity: Activity, private val watched: View) :
        Application.ActivityLifecycleCallbacks, View.OnAttachStateChangeListener {
        val at = LinkedHashMap<String, Long>()
        val thread = MainThread()
        val ended = CountDownLatch(1)

        fun start() {
            application.registerActivityLifecycleCallbacks(this)
            watched.addOnAttachStateChangeListener(this)
            thread.start()
            mark(FINISH)
            activity.finish()
        }

        fun stop() {
            thread.stop()
            application.unregisterActivityLifecycleCallbacks(this)
            watched.removeOnAttachStateChangeListener(this)
        }

        private fun mark(name: String) {
            if (name !in at) at[name] = SystemClock.uptimeMillis()
        }

        override fun onActivityPaused(a: Activity) { if (a === activity) mark(PAUSE) }
        override fun onActivityStopped(a: Activity) { if (a === activity) mark(STOP) }
        override fun onActivityDestroyed(a: Activity) { if (a === activity) mark(DESTROY) }
        override fun onActivityResumed(a: Activity) { if (a !== activity) mark(NEXT) }
        override fun onActivityCreated(a: Activity, state: Bundle?) = Unit
        override fun onActivityStarted(a: Activity) = Unit
        override fun onActivitySaveInstanceState(a: Activity, state: Bundle) = Unit
        override fun onViewAttachedToWindow(v: View) = Unit
        override fun onViewDetachedFromWindow(v: View) {
            mark(DETACHED)
            ended.countDown()
        }
    }

    @Test
    fun overTheLauncher() = withoutTheFullScreenMessage { report("launcher", closeAll("launcher", below = null), ROUNDS * Kind.values().size) }

    @Test
    fun overAnActivityOfThisApp() = withoutTheFullScreenMessage {
        val below = open(ImeTestPlainActivity::class.java)
        main { below.setContentView(FrameLayout(below)) }
        report("own activity", closeAll("own activity", below), ROUNDS * Kind.values().size)
        main { below.finish() }
    }

    @Test
    fun overAnActivityThatDraws() {
        val rows = ArrayList<Row>()
        for (kind in Below.values()) {
            val below = open(ImeTestPlainActivity::class.java)
            val stop = drawInEachFrame(below, kind)
            repeat(SCALE_ROUNDS) { round ->
                val activity = open(ImeTestActivity::class.java)
                val content = FrameLayout(activity)
                main { activity.setContentView(content) }
                SystemClock.sleep(1000)
                rows += close("own activity, $kind", round, kind.name, "-", activity, content, below, "ok")
            }
            main { stop(); below.finish() }
            SystemClock.sleep(3000)
        }
        report("own activity that draws", rows, SCALE_ROUNDS * Below.values().size)
    }

    /** The kinds take turns, and each round starts with another one. */
    private fun closeAll(place: String, below: Activity?): List<Row> {
        val rows = ArrayList<Row>()
        val kinds = Kind.values()
        repeat(ROUNDS) { round ->
            for (i in kinds.indices) {
                val kind = kinds[(round + i) % kinds.size]
                val mode = modes[round % modes.size]
                var opened: Activity? = null
                var root: View? = null
                val prepared = runCatching {
                    if (kind == Kind.NO_ROOT) openWithoutRoot(mode) { opened = it }
                    else openWithRoot(kind, mode) { opened = it.activity; root = it.root }
                }.exceptionOrNull()?.toString()?.lineSequence()?.first() ?: "ok"
                // The start of the screen failed, so nobody has its activity. The next closings would be over it.
                val activity = opened
                if (activity == null) {
                    say("place=$place round=$round kind=$kind NOT MEASURED: $prepared")
                    return rows
                }
                rows += close(place, round, kind.name, "$mode", activity, root ?: activity.window.decorView, below, prepared)
                SystemClock.sleep(500)
            }
        }
        return rows
    }

    @Suppress("DEPRECATION")
    private fun openWithRoot(kind: Kind, mode: Int, opened: (ImeTestScreen) -> Unit) {
        val screen = ImeTestScreen(mode).also(opened)
        val asks = kind == Kind.IMMERSIVE
        if (asks) {
            screen.main {
                screen.decor.systemUiVisibility = View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_FULLSCREEN or
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                screen.root.keepScreenOn = true
            }
            SystemClock.sleep(1000)
        } else {
            screen.goBehindTheBar(ignores = true)
        }
        fun ask() {
            if (!asks) return
            screen.main { screen.root.imeState.below30.layOutAgain(screen.decor) }
            SystemClock.sleep(1000)
        }
        ask()
        screen.openKeyboard(screen.field)
        screen.waitUntilQuiet()
        ask()
        screen.back()
        screen.waitForKeyboard(false)
    }

    private fun openWithoutRoot(mode: Int, opened: (Activity) -> Unit) {
        val activity = open(ImeTestActivity::class.java, mode).also(opened)
        lateinit var field: EditText
        main {
            field = EditText(activity)
            activity.setContentView(FrameLayout(activity).apply { addView(field, FrameLayout.LayoutParams(400, 120)) })
        }
        until("the window has the focus") { var has = false; main { has = field.hasWindowFocus() }; has }
        main {
            field.requestFocus()
            activity.getSystemService(InputMethodManager::class.java).showSoftInput(field, 0)
        }
        fun keyboard(shown: Boolean) {
            until("the system's keyboard, shown=$shown") { ("mInputShown=true" in shell("dumpsys input_method")) == shown }
            SystemClock.sleep(1000)
        }
        keyboard(true)
        shell("input keyevent 4")
        SystemClock.sleep(1500)
        keyboard(false)
    }

    /** Returns what ends the drawing. */
    private fun drawInEachFrame(activity: Activity, kind: Below): () -> Unit {
        var running = true
        main {
            val inEachFrame: () -> Unit
            when (kind) {
                Below.INVALIDATES_IN_ITS_FRAME -> {
                    val view = View(activity).apply { setBackgroundColor(Color.WHITE) }
                    activity.setContentView(view)
                    inEachFrame = view::invalidate
                }
                Below.INVALIDATES_IN_ITS_DRAW -> {
                    activity.setContentView(object : View(activity) {
                        override fun onDraw(canvas: Canvas) {
                            if (running) invalidate()
                        }
                    })
                    inEachFrame = {}
                }
                Below.BACKDROP_BLUR_IN_EACH_FRAME -> {
                    BakeNativeRootView.skipNativeInitForTest = true
                    val root = try {
                        BakeNativeRootView(activity)
                    } finally {
                        BakeNativeRootView.skipNativeInitForTest = false
                    }
                    root.devState.backdropBlurFn = { _, _, _, _ -> }
                    activity.setContentView(root)
                    val glass = BakeView(activity)
                    root.pageScrollView.addView(glass)
                    glass.applyVisual(0x1AFFFFFF, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)
                    glass.applyFrame(0, 0, 120, 120)
                    glass.setBackdropBlurRadius(4f)
                    root.host.backdropBlurViews.add(glass)
                    // What BakeNativeRootView.onMotionFrameTick does in each frame of an animation.
                    inEachFrame = root::invalidateBackdropBlurs
                }
            }
            val choreographer = Choreographer.getInstance()
            choreographer.postFrameCallback(object : Choreographer.FrameCallback {
                override fun doFrame(time: Long) {
                    if (!running) return
                    inEachFrame()
                    choreographer.postFrameCallback(this)
                }
            })
        }
        return { running = false }
    }

    private fun close(
        place: String, round: Int, kind: String, mode: String, activity: Activity, watched: View, below: Activity?, prepared: String,
    ): Row {
        val load = shell("cat /proc/loadavg").split(' ').first()
        val closing = Closing(activity, watched)
        main { closing.start() }
        // Nothing asks the main thread anything until then. The device tests ask every 50 ms.
        val ended = closing.ended.await(LIMIT_S, TimeUnit.SECONDS)
        main { closing.stop() }
        val at = closing.at
        val start = at.getValue(FINISH)
        val pause = at[PAUSE]
        val stop = at[STOP]
        val (longest, sum) = closing.thread.notIdle(pause ?: start, stop ?: SystemClock.uptimeMillis())
        val total = at[DETACHED]?.minus(start)
        val wait = if (pause != null && stop != null) stop - pause else null
        val idleAfterNext = at[NEXT]?.let { next -> closing.thread.idleAt.firstOrNull { it >= next }?.minus(start) }
        val names = closing.thread.names
        val most = names.entries.sortedByDescending { it.value }.take(5).joinToString("; ") { "${it.value}x ${it.key}" }
        say(
            "place=$place round=$round kind=$kind mode=$mode load=$load task=${if (below == null) "own" else "${activity.taskId == below.taskId}"} " +
                listOf(PAUSE, NEXT, STOP, DESTROY, DETACHED).joinToString(" ") { "$it=${at[it]?.minus(start) ?: "-"}" } +
                " wait=${wait ?: "-"} longestNotIdle=$longest allNotIdle=$sum idleMoments=${closing.thread.idleAt.size}" +
                " idleAfterNext=${idleAfterNext ?: "-"} messages=${names.values.sum()} ended=$ended prepared=$prepared " +
                "longestMessage=${closing.thread.longest.first} [${closing.thread.longest.second}] most=[$most]",
        )
        return Row(kind, total, wait, longest)
    }

    private fun report(place: String, rows: List<Row>, expected: Int) {
        for ((kind, own) in rows.groupBy { it.kind }) {
            fun line(values: List<Long>) = values.sorted().let { if (it.isEmpty()) "-" else "median ${it[it.size / 2]} max ${it.last()}" }
            say(
                "SUMMARY api=${Build.VERSION.SDK_INT} place=$place kind=$kind closings=${own.size} total: ${line(own.mapNotNull { it.total })} " +
                    "wait: ${line(own.mapNotNull { it.wait })} longestNotIdle: ${line(own.map { it.notIdle })} " +
                    "slow(total >= $SLOW_MS or no end)=${own.count { (it.total ?: Long.MAX_VALUE) >= SLOW_MS }}",
            )
        }
        say("SUMMARY place=$place closings=${rows.size} of $expected")
    }

    private fun open(type: Class<out Activity>, mode: Int = LayoutParams.SOFT_INPUT_ADJUST_NOTHING): Activity = instrumentation.startActivitySync(
        Intent(instrumentation.targetContext, type).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra(ImeTestActivity.MODE, mode or LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN),
    )

    private fun main(action: () -> Unit) = instrumentation.runOnMainSync(action)

    private fun until(what: String, condition: () -> Boolean) {
        val end = SystemClock.uptimeMillis() + 8000
        while (!condition()) {
            check(SystemClock.uptimeMillis() < end) { "not in 8 s: $what" }
            SystemClock.sleep(100)
        }
    }

    private fun shell(command: String): String =
        ParcelFileDescriptor.AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command))
            .bufferedReader().use { it.readText() }

    /** To logcat, and into the output of `am instrument -r`. */
    private fun say(line: String) {
        Log.i(TAG, line)
        instrumentation.sendStatus(2, Bundle().apply { putString("closing", line) })
    }

    private companion object {
        const val TAG = "CloseTiming"
        const val ROUNDS = 20
        const val SCALE_ROUNDS = 3
        const val LIMIT_S = 60L

        /** The 122 good closings of the device tests took 3.3 s or less. */
        const val SLOW_MS = 5000L

        const val FINISH = "finish"
        const val PAUSE = "onPause"
        const val NEXT = "nextOnResume"
        const val STOP = "onStop"
        const val DESTROY = "onDestroy"
        const val DETACHED = "detached"
    }
}
