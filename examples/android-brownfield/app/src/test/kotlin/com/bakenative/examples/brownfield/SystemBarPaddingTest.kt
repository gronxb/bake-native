package com.bakenative.examples.brownfield

import android.app.Activity
import android.app.Application
import android.graphics.Insets
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.FrameLayout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer
import java.time.Duration

/** Laid out behind the system bars with a platform action bar, as [ExampleActivity] is. */
internal class ActionBarActivity : Activity() {
    val heights = mutableListOf<Int>()

    override fun onCreate(savedInstanceState: Bundle?) {
        setTheme(android.R.style.Theme_DeviceDefault)
        super.onCreate(savedInstanceState)
        window.setDecorFitsSystemWindows(false)
        val page = object : View(this) {
            override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
                heights.add(h)
            }
        }
        val container = FrameLayout(this).apply { addView(page) }
        setContentView(container)
        keepClearOfBars(container)
        window.decorView.setOnApplyWindowInsetsListener { v, _ ->
            v.onApplyWindowInsets(
                WindowInsets.Builder()
                    .setInsets(WindowInsets.Type.statusBars(), Insets.of(0, 48, 0, 0))
                    .setInsets(WindowInsets.Type.navigationBars(), Insets.of(0, 0, 0, 96))
                    .build(),
            )
        }
    }
}

// Android 11 to 14 start the content one bar height down, 24dp under a bar below the status bar.
// On Android 15 the bar itself includes the status bar. The page ends up at the same place.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34, 35], qualifiers = "w360dp-h860dp-xhdpi", application = Application::class)
class SystemBarPaddingTest {
    private val controller = Robolectric.buildActivity(ActionBarActivity::class.java).setup().postResume()
    private val activity = controller.get()

    private fun frames(ms: Long) = repeat((ms / 16).toInt()) {
        shadowOf(activity.mainLooper).idleFor(Duration.ofMillis(16))
    }

    @After
    fun tearDown() {
        controller.pause().stop().destroy()
    }

    @Test
    fun hidingAndShowingTheActionBarResizesThePageOnce() {
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
        activity.window.decorView.requestApplyInsets()
        frames(400)
        // 860dp minus the 24dp status bar, the 48dp navigation bar and, when shown, the 56dp bar.
        val hidden = (860 - 24 - 48) * 2
        val shown = hidden - 56 * 2
        assertEquals(shown, activity.heights.last())
        val steps = mutableListOf<Pair<String, List<Int>>>()
        for (mode in listOf("hide", "show", "hide", "show")) {
            activity.heights.clear()
            if (mode == "hide") activity.actionBar!!.hide() else activity.actionBar!!.show()
            // The page lays out its new header while the bar still moves.
            activity.findViewById<View>(android.R.id.content).let { (it as ViewGroup).getChildAt(0).requestLayout() }
            frames(500)
            steps.add(mode to activity.heights.toList())
        }
        assertEquals(
            listOf("hide" to listOf(hidden), "show" to listOf(shown), "hide" to listOf(hidden), "show" to listOf(shown)),
            steps,
        )
    }
}
