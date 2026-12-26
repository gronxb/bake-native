package com.bakenative

import android.app.Activity
import android.provider.Settings
import android.view.InputDevice
import android.widget.FrameLayout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper

/** `prefers-reduced-motion`, `hover` and `pointer`: what the core hears, and when. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], shadows = [ShadowNativeRoot::class], instrumentedPackages = ["com.bakenative"])
class DeviceMediaTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val resolver = activity.contentResolver
    private val scale = Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE)
    private val openRoots = mutableListOf<BakeNativeRootView>()

    @After
    fun closeRoots() {
        for (root in openRoots) close(root)
        NativeCalls.reset()
    }

    private fun close(root: BakeNativeRootView) {
        root.nativeHandle = 0L
        root.destroy()
    }

    private fun attachedRoot(): BakeNativeRootView = newRoot().also { root ->
        activity.setContentView(FrameLayout(activity).apply { addView(root) })
    }

    private fun newRoot(): BakeNativeRootView {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 7L
        openRoots += root
        return root
    }

    private fun setAnimations(scaleNow: Float) {
        Settings.Global.putFloat(resolver, Settings.Global.ANIMATOR_DURATION_SCALE, scaleNow)
        resolver.notifyChange(scale, null)
        ShadowLooper.idleMainLooper()
    }

    /** Whether the core heard "reduced motion" with each call since the last question. */
    private fun heard(): List<Boolean> = NativeCalls.media.map { it and 1 != 0 }.also { NativeCalls.media.clear() }

    @Test
    fun aRunningRootHearsThatAnimationsWentOffAndOn() {
        attachedRoot()
        assertEquals("SETUP", listOf(false), heard().distinct())

        setAnimations(0f)
        assertEquals("off", listOf(true), heard())
        resolver.notifyChange(scale, null)
        ShadowLooper.idleMainLooper()
        assertEquals("the same value", emptyList<Boolean>(), heard())
        setAnimations(0.5f)
        assertEquals("faster is not off", listOf(false), heard())
    }

    @Test
    fun noObserverStaysAfterTheRootIsGone() {
        fun observers() = shadowOf(resolver).getContentObservers(scale).size
        val before = observers()
        val root = attachedRoot()
        assertEquals("one for each root", before + 1, observers())
        (root.parent as FrameLayout).removeView(root)
        assertEquals("detached", before, observers())

        val closed = attachedRoot()
        close(closed)
        assertEquals("closed", before, observers())
    }

    @Test
    fun twoRootsAndOneInsideAnotherEachHearOnceAndLeaveNoObserver() {
        fun observers() = shadowOf(resolver).getContentObservers(scale).size
        val before = observers()
        val first = newRoot()
        val second = newRoot()
        val inside = newRoot()
        val page = FrameLayout(activity)
        page.addView(first)
        page.addView(second)
        first.addView(inside)
        activity.setContentView(page)
        assertEquals("one for each root", before + 3, observers())
        heard()
        setAnimations(0f)
        assertEquals("each hears it once", listOf(true, true, true), heard())

        close(second)
        assertEquals("the others stay", before + 2, observers())
        setAnimations(1f)
        assertEquals("a closed root hears nothing", listOf(false, false), heard())
        page.removeView(first)
        assertEquals("it takes the one inside with it", before, observers())
        page.addView(first)
        assertEquals("back in the window", before + 2, observers())
        close(inside)
        close(first)
        assertEquals("closed", before, observers())
    }

    @Test
    fun thePointersAreThoseThatChromiumReports() {
        fun bits(desk: Boolean, vararg devices: PointerSource) = deviceMediaBits(false, desk, devices.toList())
        val touch = PointerSource(InputDevice.SOURCE_TOUCHSCREEN, real = true)
        val mouse = PointerSource(InputDevice.SOURCE_MOUSE, real = true)
        val noMouse = PointerSource(InputDevice.SOURCE_MOUSE, real = false)
        val pen = PointerSource(InputDevice.SOURCE_TOUCHSCREEN or InputDevice.SOURCE_STYLUS, real = true)
        val keys = PointerSource(InputDevice.SOURCE_KEYBOARD, real = true)

        assertEquals("a phone", 8 or 64, bits(false, touch, keys))
        assertEquals("a phone with a mouse", 8 or 16 or 32 or 64, bits(false, touch, mouse))
        assertEquals("a phone with a device that is no mouse", 8 or 32 or 64, bits(false, touch, noMouse))
        assertEquals("a pen does not hover", 8 or 32 or 64, bits(false, pen))
        assertEquals("on a desk", 2 or 4 or 16 or 32 or 64, bits(true, touch, mouse))
        assertEquals("a mouse alone", 2 or 4 or 16 or 32, bits(false, mouse))
        assertEquals("a television", 0, bits(false, keys))
    }
}
