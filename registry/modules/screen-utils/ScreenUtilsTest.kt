@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.screenutils

import android.app.Activity
import android.content.pm.ActivityInfo
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import com.bakenative.modules.BakeNativeModule
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invokeAsync
import com.bakenative.modules.subscribe
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * ScreenUtils.kt's members as JS calls them (`invokeAsync` / `subscribe`), running against a
 * real Robolectric Activity window and non-Activity Application context.
 */
@RunWith(RobolectricTestRunner::class)
class ScreenUtilsTest {
    private fun invokeAsyncOnMainLooper(m: BakeNativeModule, name: String, vararg args: Any?): Any? {
        val exec = Executors.newSingleThreadExecutor()
        try {
            val future = exec.submit<Any?> { m.invokeAsync(name, *args) }
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
            while (!future.isDone && System.nanoTime() < deadline) {
                shadowOf(Looper.getMainLooper()).idle()
                Thread.sleep(5)
            }
            return try {
                future.get(1, TimeUnit.SECONDS)
            } catch (e: ExecutionException) {
                throw e.cause ?: e
            }
        } finally {
            exec.shutdownNow()
        }
    }

    private fun code(block: () -> Unit): String =
        assertThrows(BakeNativeModuleError::class.java) { block() }.code

    @Test fun keepAwakeAsksThroughAViewAndPreventScreenCaptureTogglesItsFlag() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val m = ScreenUtilsModule(activity)

        // Android keeps the screen on while a visible view of the window asks for it.
        val decor = activity.window.decorView as ViewGroup
        fun asking() = (0 until decor.childCount).map(decor::getChildAt)
            .count { it.keepScreenOn && it.visibility == View.VISIBLE && it.isAttachedToWindow }
        invokeAsyncOnMainLooper(m, "setKeepAwake", true)
        invokeAsyncOnMainLooper(m, "setKeepAwake", true)
        assertEquals(1, asking())
        invokeAsyncOnMainLooper(m, "setKeepAwake", false)
        assertEquals(0, asking())
        // The window's own flag is the host app's.
        assertEquals(0, activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        invokeAsyncOnMainLooper(m, "preventScreenCapture", true)
        assertNotEquals(0, activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE)
        invokeAsyncOnMainLooper(m, "preventScreenCapture", false)
        assertEquals(0, activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE)
    }

    @Test fun brightnessReadWriteAndBoundsValidation() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val m = ScreenUtilsModule(activity)

        val initial = invokeAsyncOnMainLooper(m, "getBrightness") as Double
        assertTrue("initial brightness in [0,1]: $initial", initial in 0.0..1.0)

        invokeAsyncOnMainLooper(m, "setBrightness", 0.75)
        assertEquals(0.75, invokeAsyncOnMainLooper(m, "getBrightness") as Double, 0.01)

        invokeAsyncOnMainLooper(m, "setBrightness", 0.0)
        assertEquals(0.0, invokeAsyncOnMainLooper(m, "getBrightness") as Double, 0.01)

        invokeAsyncOnMainLooper(m, "setBrightness", 1.0)
        assertEquals(1.0, invokeAsyncOnMainLooper(m, "getBrightness") as Double, 0.01)

        for (bad in listOf(-0.01, 1.01, Double.NaN, Double.POSITIVE_INFINITY)) {
            assertEquals("E_ARGUMENT", code { invokeAsyncOnMainLooper(m, "setBrightness", bad) })
        }
    }

    @Test fun orientationLockMappingAndUnlock() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val m = ScreenUtilsModule(activity) { it() }

        val expected = mapOf(
            "default" to ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED,
            "all" to ActivityInfo.SCREEN_ORIENTATION_FULL_USER,
            "portrait" to ActivityInfo.SCREEN_ORIENTATION_PORTRAIT,
            "landscape" to ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE,
            "landscapeLeft" to ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE,
            "landscapeRight" to ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE,
        )
        for ((lock, androidConst) in expected) {
            m.invokeAsync("lockOrientation", lock)
            assertEquals("lock=$lock", androidConst, activity.requestedOrientation)
        }
        m.invokeAsync("unlockOrientation")
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, activity.requestedOrientation)

        assertEquals("E_ARGUMENT", code { m.invokeAsync("lockOrientation", "bogus") })

        val ori = m.invokeAsync("getOrientation") as String
        assertTrue(ori in setOf("portrait", "portraitUpsideDown", "landscapeLeft", "landscapeRight", "unknown"))

        val sub = m.subscribe("onOrientationChange") {}
        sub.cancel()
    }

    @Test fun withoutActivityFailsClosedWithEUnavailable() {
        val app = RuntimeEnvironment.getApplication()
        val m = ScreenUtilsModule(app) { it() }

        assertEquals("E_UNAVAILABLE", code { m.invokeAsync("setKeepAwake", true) })
        assertEquals("E_UNAVAILABLE", code { m.invokeAsync("setBrightness", 0.5) })
        assertEquals("E_UNAVAILABLE", code { m.invokeAsync("lockOrientation", "portrait") })
        assertEquals("E_UNAVAILABLE", code { m.invokeAsync("unlockOrientation") })
        assertEquals("E_UNAVAILABLE", code { m.invokeAsync("preventScreenCapture", true) })
        // Out-of-range brightness still fails with E_ARGUMENT before checking Activity.
        assertEquals("E_ARGUMENT", code { m.invokeAsync("setBrightness", 2.0) })
    }
}
