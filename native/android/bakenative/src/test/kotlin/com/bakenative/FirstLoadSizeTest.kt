package com.bakenative

import android.view.View
import android.widget.FrameLayout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * A host that does not know the size of its card loads with 0 x 0. The bundle then waits for the
 * first layout, so neither the first frame nor the app ever sees another size.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [34],
    qualifiers = "xhdpi",
    shadows = [ShadowNativeRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
class FirstLoadSizeTest {
    private val container = FrameLayout(RuntimeEnvironment.getApplication())
    private lateinit var root: BakeNativeRootView

    private fun newRoot(fitsContent: Boolean = false) {
        NativeCalls.reset()
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(container.context)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.fitsContent = fitsContent
        root.holdHydration = true
        root.nativeHandle = 1L
        container.addView(root)
    }

    private fun load(baked: ByteArray?, widthDp: Float = 0f, heightDp: Float = 0f) =
        root.loadBundle(baked, ByteArray(1), widthDp, heightDp)

    private fun layout(width: Int, height: Int, heightMode: Int = View.MeasureSpec.EXACTLY) {
        container.measure(
            View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(height, heightMode),
        )
        container.layout(0, 0, width, container.measuredHeight)
    }

    private fun calls(name: String) = NativeCalls.log.filter { it.startsWith(name) }

    @After
    fun tearDown() {
        root.nativeHandle = 0L
        root.destroy()
        NativeCalls.reset()
    }

    @Test
    fun aBakedFrameWithoutASizeLoadsOnceAtTheSizeOfTheFirstLayout() {
        newRoot()
        load(baked = ByteArray(1))
        layout(420, 0)
        assertEquals(emptyList<String>(), NativeCalls.take())

        layout(420, 260)
        assertEquals(1, calls("load").size)
        // The document may be sized before the load, but never with another size.
        assertEquals(listOf("commit 210.0 x 130.0"), calls("commit").distinct())

        layout(420, 600)
        assertEquals(1, calls("load").size)
    }

    @Test
    fun anAppWithoutABakedFrameStartsOnceAtTheSizeOfTheFirstLayout() {
        newRoot()
        load(baked = null)
        assertEquals(emptyList<String>(), calls("start"))

        layout(420, 260)
        layout(420, 600)
        assertEquals(listOf("start 210.0 x 130.0"), calls("start"))
    }

    /** In a scrolling parent such a card has no height until its content is loaded. */
    @Test
    fun aCardSizedByItsContentNeedsOnlyAWidth() {
        newRoot(fitsContent = true)
        load(baked = ByteArray(1))
        assertEquals(emptyList<String>(), NativeCalls.take())

        layout(420, 0, View.MeasureSpec.UNSPECIFIED)
        assertEquals(0, root.height)
        assertEquals(1, calls("load").size)
        assertEquals(listOf("210.0"), calls("commit").map { it.split(" ")[1] }.distinct())
    }

    @Test
    fun aRootDestroyedBeforeItsFirstLayoutLoadsNothing() {
        newRoot()
        load(baked = ByteArray(1))
        root.destroy()
        layout(420, 260)
        assertEquals(emptyList<String>(), calls("load"))
    }

    /** Guard: a host that knows the size can load before the layout. */
    @Test
    fun aKnownSizeLoadsAtOnce() {
        newRoot()
        load(baked = ByteArray(1), widthDp = 210f, heightDp = 130f)
        assertEquals(listOf("load", "commit 210.0 x 130.0"), NativeCalls.take())
        layout(420, 260)
        assertEquals(emptyList<String>(), calls("load"))
    }
}
