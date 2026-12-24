package com.bakenative

import android.app.Activity
import android.content.Context
import android.content.res.Configuration
import android.os.LocaleList
import android.view.ContextThemeWrapper
import android.widget.FrameLayout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Android picks the font of a Chinese character by the languages of the paint. English has no opinion, so the paint
 * needs the user's second language too. Measuring and drawing need the same ones.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], shadows = [ShadowNativeRoot::class], instrumentedPackages = ["com.bakenative"])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeTextLanguagesTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val english = LocaleList.forLanguageTags("en-US")
    private val englishThenKorean = LocaleList.forLanguageTags("en-US,ko-KR")
    private val openRoots = mutableListOf<BakeNativeRootView>()

    @After
    fun closeRoots() {
        for (root in openRoots) {
            root.nativeHandle = 0L
            root.destroy()
        }
        NativeCalls.reset()
    }

    private fun configuration(languages: LocaleList) =
        Configuration(activity.resources.configuration).apply { setLocales(languages) }

    /** The user changes the languages of the phone. */
    @Suppress("DEPRECATION")
    private fun setLanguages(languages: LocaleList) =
        activity.resources.updateConfiguration(configuration(languages), activity.resources.displayMetrics)

    private fun rootIn(context: Context): BakeNativeRootView {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(context)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 7L
        return root.also { openRoots += it }
    }

    private fun textIn(root: BakeNativeRootView) =
        (root.host.createView(VIEW_KIND_TEXT) as BakeText).also { root.addView(it) }

    private fun assertBothPaints(message: String, languages: LocaleList, root: BakeNativeRootView, text: BakeText) {
        assertEquals("$message: measuring", languages, root.host.measurer.paint.textLocales)
        assertEquals("$message: drawing", languages, text.paint.textLocales)
    }

    @Test
    fun theSecondLanguageReachesBothPaints() {
        for (languages in listOf(englishThenKorean, english)) {
            val root = rootIn(activity.createConfigurationContext(configuration(languages)))
            assertBothPaints("$languages", languages, root, textIn(root))
        }
    }

    @Test
    fun aChangedSecondLanguageReachesTheTextOnScreenAndTheCore() {
        setLanguages(english)
        val root = rootIn(activity)
        val text = textIn(root)
        text.layoutDirty = false
        NativeCalls.textLanguages.clear()

        setLanguages(englishThenKorean)
        root.dispatchConfigurationChanged(activity.resources.configuration)

        assertBothPaints("after the change", englishThenKorean, root, text)
        assertEquals("the text is laid out again", true, text.layoutDirty)
        // The core measures every text again when this value changes.
        assertEquals(listOf("en-US,ko-KR"), NativeCalls.textLanguages)
    }

    /** What the docs tell a Korean app to do on a phone set to English. Android hands over the activity's configuration. */
    @Test
    fun aRootWithItsOwnLanguageKeepsItWhenTheActivityChanges() {
        setLanguages(english)
        val korean = LocaleList.forLanguageTags("ko-KR")
        val context = ContextThemeWrapper(activity, android.R.style.Theme_DeviceDefault).apply {
            applyOverrideConfiguration(Configuration().apply { fontScale = 0f; setLocales(korean) })
        }
        val root = rootIn(context)
        val text = textIn(root)
        assertBothPaints("SETUP", korean, root, text)

        root.dispatchConfigurationChanged(configuration(englishThenKorean))

        assertBothPaints("after the change", korean, root, text)
        assertEquals(listOf("ko-KR"), NativeCalls.textLanguages.distinct())
    }

    /** A view outside the window hears of no change. */
    @Test
    fun aRootThatComesBackTakesTheLanguagesOfNow() {
        setLanguages(english)
        val parent = FrameLayout(activity).also(activity::setContentView)
        val root = rootIn(activity)
        val text = textIn(root)
        parent.addView(root)
        assertBothPaints("SETUP", english, root, text)

        parent.removeView(root)
        setLanguages(englishThenKorean)
        parent.addView(root)

        assertBothPaints("back in the window", englishThenKorean, root, text)
    }
}
