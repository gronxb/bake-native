package com.bakenative

import android.app.Activity
import android.graphics.Bitmap
import android.util.Base64
import com.bakenative.batch.HostNodeKind
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream

/** An image of the first screen can load before Hermes starts. `onLoad` and `onError` still hear it, once. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], shadows = [ShadowNativeRoot::class], instrumentedPackages = ["com.bakenative"])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class EarlyImageLoadTest {
    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    private val looper = shadowOf(controller.get().mainLooper)
    private lateinit var root: BakeNativeRootView
    private val registry get() = root.host.batchRegistry

    @Before
    fun openRoot() {
        NativeCalls.reset()
        BakeImageLoader.bitmapCache.evictAll()
        BakeImageLoader.naturalSizeCache.clear()
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(controller.get())
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        root.holdHydration = true
    }

    @After
    fun closeRoot() {
        root.nativeHandle = 0L
        root.destroy()
        controller.pause().stop().destroy()
        NativeCalls.reset()
    }

    private fun png(width: Int, height: Int): String {
        val out = ByteArrayOutputStream()
        Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, out)
        return "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    private val image get() = root.host.resolveView(IMAGE) as BakeImageView

    /** Shows a first screen with one image, as its baked frame does. Hermes waits. */
    private fun showFirstScreen(source: String) {
        NativeCalls.inNextCommit = {
            registry.commit {
                registry.createView(IMAGE, HostNodeKind.Image, 0)
                registry.insertChild(1L, IMAGE, 0)
                registry.setHandlers(IMAGE, NODE, HANDLER_LOAD)
                image.applySource(source, 0)
            }
        }
        root.loadBundle(byteArrayOf(0), byteArrayOf(0), 300f, 200f)
        assertTrue("SETUP: no first screen", root.isSnapshotHeld)
    }

    private fun startHermes() {
        assertEquals("SETUP: Hermes has not started", emptyList<Any>(), NativeCalls.nodeEvents)
        root.startHermesIfNeeded()
        assertTrue("SETUP: Hermes did not start", root.isHydrated)
    }

    private fun heard() = NativeCalls.nodeEvents.map { it.first }

    private fun assertLoadedOnce(width: Double, height: Double) {
        assertEquals(listOf("load"), heard())
        val size = JSONObject(NativeCalls.nodeEvents.single().second as String)
        assertEquals(width to height, size.getDouble("naturalWidth") to size.getDouble("naturalHeight"))
    }

    /** The control: the same page hears a load that comes after Hermes. */
    @Test
    fun aLoadAfterHermesStartsIsHeard() {
        showFirstScreen(png(6, 4))
        startHermes()
        looper.idle()
        assertLoadedOnce(6.0, 4.0)
    }

    @Test
    fun aLoadBeforeHermesStartsIsHeardOnce() {
        showFirstScreen(png(6, 4))
        looper.idle()
        startHermes()
        looper.idle()
        assertLoadedOnce(6.0, 4.0)
        registry.setHandlers(IMAGE, NODE, HANDLER_LOAD)
        looper.idle()
        assertLoadedOnce(6.0, 4.0)
    }

    @Test
    fun anErrorBeforeHermesStartsIsHeardOnce() {
        showFirstScreen("asset://does-not-exist.png")
        looper.idle()
        startHermes()
        looper.idle()
        assertEquals(listOf("error"), heard())
    }

    /** The bundle binds the handlers of the image again while it takes the screen over. */
    @Test
    fun anEarlyLoadIsHeardOnceWhenTheBundleBindsItAgain() {
        showFirstScreen(png(6, 4))
        looper.idle()
        startHermes()
        registry.setHandlers(IMAGE, NODE, HANDLER_LOAD)
        looper.idle()
        assertLoadedOnce(6.0, 4.0)
    }

    @Test
    fun onlyThePictureOfTheMomentIsHeard() {
        showFirstScreen(png(6, 4))
        looper.idle()
        startHermes()
        image.applySource(png(9, 7), 0)
        looper.idle()
        assertLoadedOnce(9.0, 7.0)
    }

    /** The core releases the view only when JavaScript lets go of the image. This test does that itself. */
    @Test
    fun anImageThatIsGoneByThenIsNotHeard() {
        showFirstScreen(png(6, 4))
        looper.idle()
        registry.commit {
            registry.removeChild(1L, IMAGE)
            registry.releaseView(IMAGE)
        }
        startHermes()
        looper.idle()
        assertEquals(emptyList<String>(), heard())
    }

    /** A tap on the first screen comes first: the app hears it before the pictures. */
    @Test
    fun theEarlyInputIsHeardBeforeTheLoad() {
        showFirstScreen(png(6, 4))
        looper.idle()
        val target = root.host.handlerBinding(NODE)
        assertFalse("SETUP: the image has no binding", target == null)
        root.devState.pendingPreHermesEvents.addLast(QueuedPreHermesEvent(target!!, "press", 0.0, null))
        startHermes()
        looper.idle()
        assertEquals(listOf("press", "load"), heard())
    }

    private companion object {
        const val IMAGE = 2L
        const val NODE = 7L
    }
}
