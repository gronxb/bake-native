package com.bakenative

import android.app.Activity
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.textclassifier.TextClassification
import android.view.textclassifier.TextClassifier
import android.widget.FrameLayout
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import java.util.function.Supplier
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.JUnitCore
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Where the inner test leaves the way to its main looper. A Robolectric test has class loaders of its own. */
private const val LOOPER = "BackgroundTaskAfterTestTest.looper"

/**
 * Android classifies a selected word in an AsyncTask, whose end is a message for the main looper. Robolectric empties
 * the looper after a test, but a task that ends later leaves its message to the next test, which has no app yet.
 */
class BackgroundTaskAfterTestTest {
    @Test
    fun aTaskThatRunsAtTheEndOfATestLeavesNoMessageToTheNextOne() {
        val looper = AtomicReference<Supplier<String>>()
        System.getProperties()[LOOPER] = looper
        val result = try {
            JUnitCore.runClasses(EndsDuringAClassificationTest::class.java)
        } finally {
            System.getProperties().remove(LOOPER)
        }
        assertEquals("${result.failures.map { it.trace }}", 1 to 0, result.runCount to result.failureCount)
        val limit = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
        while (runsATask()) {
            assertTrue("the classification does not end", System.nanoTime() < limit)
            Thread.sleep(5)
        }
        assertEquals("what waits for the next test", emptyList<String>(), looper.get().get().lines().filter { "AsyncTask" in it })
    }

    /** Asks the threads, because each Android version has an AsyncTask class of its own. */
    private fun runsATask() = Thread.getAllStackTraces().values.any { stack ->
        stack.any { it.className.startsWith("android.os.AsyncTask$") }
    }
}

/** The test that [BackgroundTaskAfterTestTest] runs. It is also right alone. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class EndsDuringAClassificationTest {
    private val main = shadowOf(Looper.getMainLooper())

    /** The drag of `TextFieldScrollTest.aDragThatSelectsTextScrollsToItsEnd`. */
    @Test
    fun aDragSelectsTextAndTheTestEnds() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val area = BakeTextArea(activity)
        activity.setContentView(FrameLayout(activity).apply { addView(area, 200, 72) })
        area.setText((1..9).joinToString("\n"))
        val asked = CountDownLatch(1)
        val testOver = CountDownLatch(1)
        area.setTextClassifier(object : TextClassifier {
            override fun classifyText(request: TextClassification.Request): TextClassification {
                asked.countDown()
                testOver.await()
                // Longer than Robolectric needs to clean up. A test that waits for the task just takes this long.
                Thread.sleep(500)
                return TextClassification.Builder().build()
            }
        })
        main.idle()
        assertTrue(area.requestFocus())
        main.idle()
        val start = SystemClock.uptimeMillis()
        area.touch(start, MotionEvent.ACTION_DOWN, 36f)
        // A long press selects a word.
        main.idleFor(1, TimeUnit.SECONDS)
        for (step in 1..14) area.touch(start, MotionEvent.ACTION_MOVE, 36f + step * 10)
        area.touch(start, MotionEvent.ACTION_UP, 176f)
        main.idle()
        assertTrue("nothing is selected", area.hasSelection())
        assertTrue("no classification began", asked.await(10, TimeUnit.SECONDS))
        val looper = Looper.getMainLooper()
        @Suppress("UNCHECKED_CAST")
        (System.getProperties()[LOOPER] as AtomicReference<Supplier<String>>?)?.set(
            Supplier { StringBuilder().also { out -> looper.dump({ line -> out.appendLine(line) }, "") }.toString() },
        )
        testOver.countDown()
    }

    private fun View.touch(start: Long, action: Int, y: Float) {
        val event = MotionEvent.obtain(start, SystemClock.uptimeMillis(), action, 6f, y, 0)
        dispatchTouchEvent(event)
        event.recycle()
    }
}
