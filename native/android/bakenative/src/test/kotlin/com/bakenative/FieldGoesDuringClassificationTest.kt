package com.bakenative

import android.graphics.Color
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.textclassifier.TextClassifier
import android.view.textclassifier.TextSelection
import android.widget.FrameLayout
import androidx.fragment.app.FragmentActivity
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Android classifies a selected word in the background and then opens the selection's menu. The field can be gone by
 * then, or no longer be the one that the user is in.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 30, 33, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FieldGoesDuringClassificationTest {
    private val activity = Robolectric.buildActivity(FragmentActivity::class.java).setup().get()
    private val main = shadowOf(Looper.getMainLooper())
    private val host = createPointerTestHost(activity)
    private val window = FrameLayout(activity).also(activity::setContentView)
    private val root = FrameLayout(activity).also { window.addView(it, 400, 600) }
    private val asked = CountDownLatch(1)
    private val answer = CountDownLatch(1)

    /** A classification that waits for ever would hold up those of the next tests. */
    @After
    fun release() = answer.countDown()

    /** A page with one field, whose word is selected and is being classified. */
    private fun selecting(field: BakeTextInput = BakeTextInput(activity), page: BakeView = BakeView(activity)): BakeTextInput {
        if (page.parent == null) root.addView(page, 400, 600)
        host.batchRegistry.commit {
            host.setFrame(page, 0f, 0f, 400f, 600f)
            host.setFrame(field, 10f, 10f, 200f, 36f)
            host.setText(field, "", Color.BLACK, 15f, 400, 0, 0)
            field.applyControlValue("word", disabled = false)
            host.insertChild(page, field, 0)
        }
        field.setTextClassifier(object : TextClassifier {
            override fun suggestSelection(request: TextSelection.Request): TextSelection {
                asked.countDown()
                answer.await()
                return TextSelection.Builder(request.startIndex, request.endIndex).build()
            }
        })
        main.idle()
        assertTrue(field.requestFocus())
        main.idle()
        // Two taps without time between them are a double tap.
        repeat(2) {
            field.touch(MotionEvent.ACTION_DOWN)
            field.touch(MotionEvent.ACTION_UP)
        }
        assertEquals("SETUP: the selection", 0 to 4, field.selectionStart to field.selectionEnd)
        assertTrue("SETUP: no classification began", asked.await(10, TimeUnit.SECONDS))
        return field
    }

    private fun BakeTextInput.touch(action: Int) {
        val now = SystemClock.uptimeMillis()
        val event = MotionEvent.obtain(now, now, action, compoundPaddingLeft + 4f, height / 2f, 0)
        dispatchTouchEvent(event)
        event.recycle()
        main.idle()
    }

    /** The answer reaches the main thread, and an exception there would end the app. */
    private fun classified() {
        answer.countDown()
        val done = CountDownLatch(1)
        android.os.AsyncTask.SERIAL_EXECUTOR.execute(done::countDown)
        assertTrue("the classification does not end", done.await(10, TimeUnit.SECONDS))
        main.idle()
    }

    private fun assertGone(field: BakeTextInput) {
        assertFalse("SETUP: the field is still in the window", field.isAttachedToWindow)
        classified()
        assertFalse(field.isAttachedToWindow)
    }

    @Test
    fun aCommitRemovesTheField() {
        val field = selecting()
        val page = field.parent as BakeView
        host.batchRegistry.commit { host.removeChild(page, field) }
        main.idle()
        assertGone(field)
    }

    @Test
    fun aCommitRemovesTheFieldOfSeveralLines() {
        val field = selecting(BakeTextArea(activity))
        val page = field.parent as BakeView
        host.batchRegistry.commit { host.removeChild(page, field) }
        main.idle()
        assertGone(field)
    }

    @Test
    fun aCommitRemovesTheParentOfTheField() {
        val field = selecting()
        val page = field.parent as BakeView
        host.batchRegistry.commit { host.removeChild(root, page) }
        main.idle()
        assertGone(field)
    }

    @Test
    fun theAppTakesTheRootOutOfTheWindow() {
        val field = selecting()
        window.removeView(root)
        main.idle()
        assertGone(field)
    }

    @Test
    fun theScreenIsPopped() {
        val views = mutableMapOf<String, View>("bn-screen-0" to FrameLayout(activity).also { root.addView(it) })
        val popped = mutableListOf<String>()
        val stack = BakeScreenStack(activity, root, views::get, popped::add, {})
        val page = BakeView(activity).also { root.addView(it) }
        page.applyFrame(0, 0, 400, 600)
        views["page"] = page
        assertEquals("SETUP: push", true, stack.call("push", listOf("page", "default", emptyMap<String, Any>())))
        main.idleFor(1, TimeUnit.SECONDS)
        val field = selecting(page = page)
        stack.call("pop", emptyList())
        main.idleFor(1, TimeUnit.SECONDS)
        assertEquals("SETUP: popped", listOf("page"), popped)
        host.batchRegistry.commit { host.removeChild(root, page) }
        assertGone(field)
    }

    @Test
    fun theFocusGoesToAnotherField() {
        val field = selecting()
        val other = BakeTextInput(activity)
        host.batchRegistry.commit {
            host.setFrame(other, 10f, 60f, 200f, 36f)
            host.insertChild(field.parent as BakeView, other, 1)
        }
        assertTrue(other.requestFocus())
        main.idle()
        classified()
    }

    @Test
    fun theFieldIsHidden() {
        val field = selecting()
        field.visibility = View.GONE
        main.idle()
        classified()
        assertFalse(field.isFocused)
    }

    @Test
    fun theFieldIsDisabled() {
        val field = selecting()
        host.batchRegistry.commit { field.applyControlValue("word", disabled = true) }
        main.idle()
        classified()
    }
}
