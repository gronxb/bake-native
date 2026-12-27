package com.bakenative

import android.app.Activity
import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.view.ContextThemeWrapper
import android.widget.FrameLayout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The color scheme and the text size of a root are those of its own context, as for every other Android view. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], shadows = [ShadowNativeRoot::class], instrumentedPackages = ["com.bakenative"])
class RootColorSchemeTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val openRoots = mutableListOf<BakeNativeRootView>()

    @Before
    fun lightActivity() = setActivity(night = false)

    @After
    fun closeRoots() {
        for (root in openRoots) {
            root.nativeHandle = 0L
            root.destroy()
        }
        NativeCalls.reset()
    }

    private fun Configuration.setNight(night: Boolean) {
        val bit = if (night) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
        uiMode = (uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or bit
    }

    @Suppress("DEPRECATION")
    private fun setActivity(night: Boolean, fontScale: Float = 1f) {
        val next = Configuration(activity.resources.configuration)
        next.setNight(night)
        next.fontScale = fontScale
        activity.resources.updateConfiguration(next, activity.resources.displayMetrics)
    }

    private fun rootIn(context: Context): BakeNativeRootView {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(context)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 7L
        root.syncEnvironmentFromContext()
        return root.also { openRoots += it }
    }

    /** What the core heard since the last call. */
    private fun heard(): Pair<List<Boolean>, List<Float>> =
        (NativeCalls.dark.distinct() to NativeCalls.fontScales.distinct()).also {
            NativeCalls.dark.clear()
            NativeCalls.fontScales.clear()
        }

    private fun assertNoPagePaint(root: BakeNativeRootView) {
        val paint = root.background?.let { (it as ColorDrawable).color } ?: Color.TRANSPARENT
        assertEquals("the host shows through until a page paints", Color.TRANSPARENT, paint)
    }

    @Test
    fun aRootFollowsItsActivity() {
        val root = rootIn(activity)
        assertEquals("SETUP", listOf(false) to listOf(1f), heard())

        setActivity(night = true, fontScale = 1.5f)
        root.dispatchConfigurationChanged(activity.resources.configuration)

        assertEquals(listOf(true) to listOf(1.5f), heard())
        assertNoPagePaint(root)
    }

    /** A dark card in a light app. Android hands every view the configuration of the activity. */
    @Test
    fun aRootWithItsOwnSchemeKeepsItWhenTheActivityChanges() {
        val dark = ContextThemeWrapper(activity, android.R.style.Theme_DeviceDefault).apply {
            applyOverrideConfiguration(Configuration().apply { fontScale = 1.3f; uiMode = Configuration.UI_MODE_NIGHT_YES })
        }
        val root = rootIn(dark)
        assertEquals("SETUP", listOf(true) to listOf(1.3f), heard())

        root.dispatchConfigurationChanged(activity.resources.configuration)

        assertEquals("after a change of the activity", listOf(true) to listOf(1.3f), heard())
        assertNoPagePaint(root)
    }

    /** An app can make a root and load it before it adds it. Until then the root hears of no change. */
    @Test
    fun aRootMadeEarlyTakesTheSchemeOfTheMomentItIsAdded() {
        val parent = FrameLayout(activity).also(activity::setContentView)
        val (unchanged, changed) = rootIn(activity) to rootIn(activity)
        heard()

        parent.addView(unchanged)
        assertEquals("nothing changed", emptyList<Boolean>() to emptyList<Float>(), heard())

        setActivity(night = true)
        parent.addView(changed)
        assertEquals("the activity is dark now", listOf(true) to listOf(1f), heard())
        assertNoPagePaint(changed)
    }
}
