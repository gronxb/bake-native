package com.bakenative

import android.view.View
import android.widget.FrameLayout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** A root runs one bundle in its life. A second load after the app has started must not reach the app's document. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "xhdpi", shadows = [ShadowNativeRoot::class], instrumentedPackages = ["com.bakenative"])
class SecondLoadTest {
    private val container = FrameLayout(RuntimeEnvironment.getApplication())
    private lateinit var root: BakeNativeRootView

    private fun openRunningApp() {
        NativeCalls.reset()
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(container.context)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        container.addView(root)
        container.measure(
            View.MeasureSpec.makeMeasureSpec(420, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(260, View.MeasureSpec.EXACTLY),
        )
        container.layout(0, 0, 420, 260)
        root.loadBundle(null, ByteArray(1), 210f, 130f)
        assertTrue("SETUP", root.hermesStarted)
        assertFalse("SETUP", root.host.waitsForJs)
        NativeCalls.take()
    }

    @After
    fun tearDown() {
        if (!::root.isInitialized) return
        root.nativeHandle = 0L
        root.destroy()
        NativeCalls.reset()
    }

    /** What the native side hears: a load puts the other app's boxes into the document of the running one. */
    @Test
    fun aSecondLoadLeavesTheRunningAppAlone() {
        val wrong = mutableListOf<String>()
        for (baked in listOf(ByteArray(1), null)) {
            openRunningApp()
            val viewport = root.viewportDpForTest
            root.loadBundle(baked, ByteArray(2), 100f, 50f)
            val seen = "calls ${NativeCalls.take()}, viewport ${root.viewportDpForTest}, waits ${root.host.waitsForJs}"
            println("SECOND LOAD baked=${baked != null}: $seen")
            val want = "calls [], viewport $viewport, waits false"
            if (seen != want) wrong += "baked=${baked != null}: $seen, not $want"
        }
        assertEquals(emptyList<String>(), wrong)
    }
}
