@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.biometrics

import android.content.Context
import android.content.pm.PackageManager
import android.hardware.fingerprint.FingerprintManager
import android.os.Looper
import com.bakenative.modules.invokeAsync
import java.util.concurrent.Callable
import java.util.concurrent.FutureTask
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * Android 9 has BiometricPrompt, but neither BiometricManager nor a prompt that also takes the PIN. The module runs
 * here without a fake backend, against the system classes of API 28.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
@Suppress("DEPRECATION")
class BiometricsAndroid9Test {
    private val context: Context = RuntimeEnvironment.getApplication()
    private val module = BiometricsModule(context)

    private fun phone(hasSensor: Boolean, isEnrolled: Boolean) {
        shadowOf(context.packageManager).setSystemFeature(PackageManager.FEATURE_FINGERPRINT, hasSensor)
        val sensor = shadowOf(context.getSystemService(Context.FINGERPRINT_SERVICE) as FingerprintManager)
        sensor.setIsHardwareDetected(hasSensor)
        sensor.setDefaultFingerprints(if (isEnrolled) 1 else 0)
    }

    /** Calls from a thread of its own, as JS does. An error on the main thread, which would end the app, fails the test. */
    private fun authenticate(options: Map<String, Any?>): FutureTask<Any?> {
        val call = FutureTask(Callable { module.invokeAsync("authenticate", options) })
        Thread(call).apply { isDaemon = true }.start()
        val end = System.nanoTime() + 1_000_000_000
        while (!call.isDone && System.nanoTime() < end) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
        return call
    }

    @Test fun theSensorAndItsFingerprintsAreReported() {
        for ((hasSensor, isEnrolled) in listOf(true to true, true to false, false to false)) {
            phone(hasSensor, isEnrolled)
            assertEquals("sensor=$hasSensor", hasSensor, module.invokeAsync("isAvailable"))
            assertEquals("fingerprint=$isEnrolled", isEnrolled, module.invokeAsync("isEnrolled"))
        }
    }

    @Test fun thePromptOpensWithTheDefaultOptions() {
        phone(hasSensor = true, isEnrolled = true)
        assertFalse("the prompt waits for the user", authenticate(mapOf("promptMessage" to "Unlock")).isDone)
    }

    @Test fun thePromptOpensForAFingerprintOnly() {
        phone(hasSensor = true, isEnrolled = true)
        val options = mapOf("promptMessage" to "Unlock", "disableDeviceFallback" to true)
        assertFalse("the prompt waits for the user", authenticate(options).isDone)
    }

    @Test fun withoutAFingerprintAndWithoutAPinTheReasonIsNotEnrolled() {
        phone(hasSensor = true, isEnrolled = false)
        for (options in listOf(emptyMap(), mapOf("disableDeviceFallback" to true))) {
            val call = authenticate(options + ("promptMessage" to "Unlock"))
            assertTrue("$options settles", call.isDone)
            assertEquals("$options", "notEnrolled", (call.get() as Map<*, *>)["code"])
        }
    }
}
