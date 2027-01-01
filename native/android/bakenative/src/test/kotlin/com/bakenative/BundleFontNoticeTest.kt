package com.bakenative

import android.app.Activity
import android.os.Looper
import android.widget.FrameLayout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val WORDS = "mmmm iiii"

/** A bundle that opens in one root can change the fonts of the pages in the others. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], shadows = [ShadowNativeRoot::class], instrumentedPackages = ["com.bakenative"])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BundleFontNoticeTest {
    @get:Rule val core = CoreFontAnswers()

    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    private val activity = controller.get()
    private val window = FrameLayout(activity).also { activity.setContentView(it) }
    private val roots = ArrayList<FontRoot>()

    @After
    fun tearDown() {
        roots.forEach { it.close() }
        BakeFontRegistry.replaceManifestFontFaces(emptyList())
        controller.pause().stop().destroy()
        NativeCalls.reset()
    }

    private fun open(bundle: java.io.File) = FontRoot(activity, window).also {
        roots += it
        it.root.nativeHandle = roots.size.toLong()
        it.load(bundle)
    }

    /** The roots that were told of other fonts since the last time. */
    private fun told(): List<Long> {
        shadowOf(Looper.getMainLooper()).idle()
        return NativeCalls.fontsChanged.toList().also { NativeCalls.fontsChanged.clear() }
    }

    private fun width(look: TextLook) = Float.fromBits((look.size ushr 32).toInt())

    @Test
    fun aRootWhoseFontChangedHearsOfIt() {
        val bold = repositoryFile("tests/e2e/parity5/fonts/BakeParitySans-Bold.ttf")
        val first = open(fontBundle(BundleFace("Brand", parityFontFile("Sans")))).show(WORDS, "Brand")
        told()
        val before = first.look(WORDS, "Brand")
        open(fontBundle(BundleFace("Brand", bold)))
        val told = told()
        val after = first.look(WORDS, "Brand")
        println("BUNDLE FONT width ${width(before)} to ${width(after)}, same picture ${before.plainPixels == after.plainPixels}, told $told")
        assertNotEquals("SETUP: the other bundle gives the text of the first root the same width", before.size, after.size)
        assertEquals("the text of the first root has another width now", listOf(1L), told)
    }

    @Test
    fun theOtherRootsHearOfABundleWithOtherFontsOnce() {
        val sans = fontBundle(BundleFace("Brand", parityFontFile("Sans")))
        open(sans)
        assertEquals("a root knows the fonts it opened with", emptyList<Long>(), told())
        open(sans)
        assertEquals("the same bundle has the same fonts", emptyList<Long>(), told())
        open(fontBundle(BundleFace("Brand", parityFontFile("Sans")), BundleFace("Other", parityFontFile("Hebrew"))))
        assertEquals(listOf(1L, 2L), told().sorted())
        BakeNativeRootView.setDefaultFontFamily("Brand")
        assertEquals("a change of the app goes to every root", listOf(1L, 2L, 3L), told().sorted())
        BakeNativeRootView.setDefaultFontFamily(null)
    }
}
