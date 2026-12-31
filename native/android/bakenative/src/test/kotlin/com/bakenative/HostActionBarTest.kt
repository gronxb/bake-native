package com.bakenative

import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The two methods of AppCompat that the host looks for by name. */
class NamedBar {
    var shows = true
    fun isShowing() = shows
}

class NamedBarActivity : ComponentActivity() {
    var bar: NamedBar? = null
    fun getSupportActionBar() = bar
}

/** A root that colours the window stops while the app shows an action bar of AppCompat, which can come and go. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], shadows = [ShadowRootWithFirstScreen::class], instrumentedPackages = ["com.bakenative"])
class HostActionBarTest {
    @Test
    fun theWindowFollowsThePageOnlyWhileNoActionBarShows() {
        val controller = Robolectric.buildActivity(NamedBarActivity::class.java).setup()
        val activity = controller.get()
        activity.actionBar?.hide()
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        // The root is smaller than the window and not at its top.
        val page = FrameLayout(activity)
        page.addView(root, FrameLayout.LayoutParams(420, 260).apply { topMargin = 60 })
        activity.setContentView(page)
        root.syncsHostWindowChrome = true
        fun windowWith(color: Int): Int {
            root.syncSystemBarsToPageBackground(color)
            return (activity.window.decorView.background as ColorDrawable).color
        }
        val bar = NamedBar()
        assertEquals("no bar yet", Color.BLACK, windowWith(Color.BLACK))
        activity.bar = bar
        assertEquals("a bar came", Color.BLACK, windowWith(Color.RED))
        bar.shows = false
        assertEquals("it hides", Color.BLUE, windowWith(Color.BLUE))
        bar.shows = true
        assertEquals("it shows again", Color.BLUE, windowWith(Color.RED))
        activity.bar = null
        assertEquals("it is gone", Color.GREEN, windowWith(Color.GREEN))
        root.destroy()
        controller.pause().stop().destroy()
    }

    /** The app may bring another AppCompat than the one the host knows, and that must not stop it. */
    @Test
    fun aBarWithoutTheMethodsOfAHeaderIsNoBarForTheHeader() {
        val controller = Robolectric.buildActivity(NamedBarActivity::class.java).setup()
        val activity = controller.get()
        activity.actionBar?.hide()
        activity.bar = NamedBar()
        assertTrue("it shows", hasHostActionBar(activity))
        assertNull(BakeHostHeaderBar.find(FrameLayout(activity), null) {})
        controller.pause().stop().destroy()
    }
}
