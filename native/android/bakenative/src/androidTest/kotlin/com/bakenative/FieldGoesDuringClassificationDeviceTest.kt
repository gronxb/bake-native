package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.AsyncTask
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.ActionMode
import android.view.InputDevice
import android.view.Menu
import android.view.MenuItem
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.textclassifier.TextClassification
import android.view.textclassifier.TextClassifier
import android.view.textclassifier.TextSelection
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * `FieldGoesDuringClassificationTest` with a finger, a real core and a real Hermes. Android waits only a part of a
 * second for the answer about a selected word. So the field goes as soon as Android asks, before anything else on the
 * main thread, and the answer comes after that. Needs the JNI libraries.
 */
class FieldGoesDuringClassificationDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val main = Handler(Looper.getMainLooper())
    private val asked = CountDownLatch(1)
    private val answer = CountDownLatch(1)
    private var menus = 0
    private lateinit var activity: Activity
    private lateinit var window: FrameLayout
    private lateinit var root: BakeNativeRootView
    private lateinit var field: BakeTextInput

    @Before
    fun open() {
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        onMain {
            val dp = activity.resources.displayMetrics.density
            window = FrameLayout(activity)
            activity.setContentView(window)
            root = BakeNativeRootView(activity)
            window.addView(root, FrameLayout.LayoutParams((280 * dp).toInt(), (300 * dp).toInt()).apply {
                leftMargin = (24 * dp).toInt()
                topMargin = (120 * dp).toInt()
            })
            root.loadBundle(null, APP.toByteArray(), 280f, 300f)
            root.hydrate()
        }
        rest()
        onMain {
            field = checkNotNull(field(root)) { "SETUP: no field" }
            assertTrue("SETUP: the field has the focus", field.requestFocus())
        }
        rest()
    }

    @After
    fun close() {
        answer.countDown()
        onMain {
            root.destroy()
            activity.finish()
        }
    }

    /** Assertions run here: one on the main thread would end the whole run. */
    private fun <T> onMain(work: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(work) }
        return result!!.getOrThrow()
    }

    private fun rest() {
        SystemClock.sleep(600)
        instrumentation.waitForIdleSync()
    }

    private fun field(view: View): BakeTextInput? =
        view as? BakeTextInput
            ?: (view as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { field(g.getChildAt(it)) } }

    private class Over : RuntimeException()

    /**
     * Two taps select the word, [goes] runs while Android classifies it, and then the classification ends. Returns what
     * the main thread threw: a loop of the test catches it, or the whole run would end there.
     */
    private fun selectAndThen(goes: () -> Unit): Throwable? {
        val at = IntArray(2)
        onMain {
            field.setTextClassifier(object : TextClassifier {
                override fun suggestSelection(request: TextSelection.Request): TextSelection {
                    held()
                    return TextSelection.Builder(request.startIndex, request.endIndex).build()
                }

                override fun classifyText(request: TextClassification.Request): TextClassification {
                    held()
                    return TextClassification.Builder().build()
                }

                private fun held() {
                    if (asked.count == 0L) return
                    main.postAtFrontOfQueue {
                        goes()
                        answer.countDown()
                    }
                    asked.countDown()
                    answer.await()
                }
            })
            field.customSelectionActionModeCallback = object : ActionMode.Callback {
                override fun onCreateActionMode(mode: ActionMode, menu: Menu): Boolean = true.also { menus++ }
                override fun onPrepareActionMode(mode: ActionMode, menu: Menu) = false
                override fun onActionItemClicked(mode: ActionMode, item: MenuItem) = false
                override fun onDestroyActionMode(mode: ActionMode) = Unit
            }
            field.getLocationOnScreen(at)
        }
        var thrown: Throwable? = null
        val left = CountDownLatch(1)
        main.post {
            while (true) {
                try {
                    Looper.loop()
                } catch (_: Over) {
                    break
                } catch (error: Throwable) {
                    if (thrown == null) thrown = error
                }
            }
            left.countDown()
        }
        val x = at[0] + field.compoundPaddingLeft + field.textSize
        val y = at[1] + field.height / 2f
        repeat(2) {
            val down = SystemClock.uptimeMillis()
            touch(down, MotionEvent.ACTION_DOWN, x, y)
            touch(down, MotionEvent.ACTION_UP, x, y)
        }
        val began = asked.await(10, TimeUnit.SECONDS)
        // The end of the classification is in the main queue when the next task runs, and the menu opens after it.
        if (began) {
            assertTrue("SETUP: the step did not run", answer.await(10, TimeUnit.SECONDS))
            val ended = CountDownLatch(1)
            AsyncTask.SERIAL_EXECUTOR.execute(ended::countDown)
            assertTrue("SETUP: the classification does not end", ended.await(10, TimeUnit.SECONDS))
            SystemClock.sleep(600)
        }
        main.post { throw Over() }
        assertTrue("SETUP: the loop does not end", left.await(10, TimeUnit.SECONDS))
        assertTrue("SETUP: two taps started no classification, selected ${field.selectionStart} to ${field.selectionEnd}", began)
        return thrown
    }

    private fun touch(down: Long, action: Int, x: Float, y: Float) {
        val event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, x, y, 0)
        event.source = InputDevice.SOURCE_TOUCHSCREEN
        try {
            assertTrue("SETUP: the touch did not arrive", instrumentation.uiAutomation.injectInputEvent(event, true))
        } finally {
            event.recycle()
        }
    }

    /** Shows that the taps, the classification and its end are real: without a removal the menu opens. */
    @Test
    fun aFieldThatStaysOpensTheMenuOfTheSelection() {
        assertEquals(null, selectAndThen {})
        assertEquals("selected", 0 to 5, onMain { field.selectionStart to field.selectionEnd })
        assertTrue("the menu of the selection did not open", menus > 0)
    }

    @Test
    fun aFieldThatJavaScriptRemovesEndsNothing() {
        val thrown = selectAndThen { root.sendEvent("remove") }
        assertFalse("SETUP: the field is still in the window", onMain { field.isAttachedToWindow })
        assertEquals(null, thrown)
    }

    @Test
    fun aRootThatTheAppTakesOutEndsNothing() {
        val thrown = selectAndThen { window.removeView(root) }
        assertFalse("SETUP: the field is still in the window", onMain { field.isAttachedToWindow })
        assertEquals(null, thrown)
    }

    private companion object {
        val APP = """
            var b = __bn, root = b.root(), row = b.create(0), field = b.create(5);
            b.attr(field, "style", "width: 240px; height: 48px; font-size: 24px");
            b.attr(field, "value", "Seoul");
            b.insert(row, field, null);
            b.insert(root, row, null);
            globalThis.__bnHostEvent = function (name) {
              if (name === "remove") { b.remove(root, row); b.commit(); }
            };
            b.commit();
        """.trimIndent()
    }
}
