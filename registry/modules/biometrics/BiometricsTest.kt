@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.biometrics

import android.content.Context
import android.content.pm.PackageManager
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.CancellationSignal
import android.os.Looper
import com.bakenative.generated.BiometricAuthResult
import com.bakenative.generated.BiometricErrorCode
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invokeAsync
import java.util.concurrent.Callable
import java.util.concurrent.Executor
import java.util.concurrent.FutureTask
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowFingerprintManager

/**
 * Biometrics.kt's members as JS calls them (`invokeAsync`), over a fake Android backend so
 * hardware/enrollment queries, feature flags, prompt options, BiometricPrompt error code mapping,
 * and E_ARGUMENT fail-closed checks run deterministically on the JVM.
 */
class BiometricsTest {
    class FakeBackend(
        var authStatus: Int = BiometricManager.BIOMETRIC_SUCCESS,
        val features: MutableSet<String> = mutableSetOf(PackageManager.FEATURE_FINGERPRINT),
        var nextResult: BiometricAuthResult = BiometricAuthResult(true, null, null),
        var throwRuntime: Boolean = false,
    ) : BiometricsModule.Backend {
        var lastPrompt: String? = null
        var lastAllowFallback: Boolean? = null
        var lastCancelLabel: String? = null

        override fun canAuthenticate() = authStatus
        override fun hasFeature(feature: String) = feature in features
        override fun authenticate(
            promptMessage: String,
            allowFallback: Boolean,
            cancelLabel: String,
        ): BiometricAuthResult {
            lastPrompt = promptMessage
            lastAllowFallback = allowFallback
            lastCancelLabel = cancelLabel
            if (throwRuntime) throw IllegalStateException("prompt error")
            return nextResult
        }
    }

    private fun code(block: () -> Unit) = assertThrows(BakeNativeModuleError::class.java) { block() }.code

    @Test fun availabilityEnrollmentAndSupportedTypes() {
        val backend = FakeBackend(
            authStatus = BiometricManager.BIOMETRIC_SUCCESS,
            features = mutableSetOf(PackageManager.FEATURE_FINGERPRINT, PackageManager.FEATURE_FACE),
        )
        val m = BiometricsModule(null, backend)

        assertEquals(true, m.invokeAsync("isAvailable"))
        assertEquals(true, m.invokeAsync("isEnrolled"))
        assertEquals(listOf("fingerprint", "face"), m.invokeAsync("supportedTypes"))

        backend.authStatus = BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED
        assertEquals(true, m.invokeAsync("isAvailable"))
        assertEquals(false, m.invokeAsync("isEnrolled"))

        backend.authStatus = BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE
        backend.features.clear()
        assertEquals(false, m.invokeAsync("isAvailable"))
        assertEquals(false, m.invokeAsync("isEnrolled"))
        assertEquals(emptyList<String>(), m.invokeAsync("supportedTypes"))

        // Bare null context fails closed without crashing
        val bare = BiometricsModule(null)
        assertEquals(false, bare.invokeAsync("isAvailable"))
        assertEquals(false, bare.invokeAsync("isEnrolled"))
        assertEquals(emptyList<String>(), bare.invokeAsync("supportedTypes"))
    }

    @Test fun authenticatePassesOptionsSanitizesCancelLabelAndHandlesErrors() {
        val backend = FakeBackend()
        val m = BiometricsModule(null, backend)

        @Suppress("UNCHECKED_CAST")
        val ok = m.invokeAsync(
            "authenticate",
            mapOf("promptMessage" to "  Unlock  ", "disableDeviceFallback" to true, "cancelLabel" to "   "),
        ) as Map<String, Any?>
        assertEquals(true, ok["success"])
        assertEquals("Unlock", backend.lastPrompt)
        assertEquals(false, backend.lastAllowFallback)
        assertEquals("Cancel", backend.lastCancelLabel)

        backend.nextResult = BiometricAuthResult(false, BiometricErrorCode.LOCKOUT, "Too many attempts")
        @Suppress("UNCHECKED_CAST")
        val locked = m.invokeAsync(
            "authenticate",
            mapOf("promptMessage" to "Sign", "cancelLabel" to "Dismiss"),
        ) as Map<String, Any?>
        assertEquals(false, locked["success"])
        assertEquals("lockout", locked["code"])
        assertEquals(true, backend.lastAllowFallback)
        assertEquals("Dismiss", backend.lastCancelLabel)

        backend.throwRuntime = true
        @Suppress("UNCHECKED_CAST")
        val failed = m.invokeAsync("authenticate", mapOf("promptMessage" to "Sign")) as Map<String, Any?>
        assertEquals(false, failed["success"])
        assertEquals("failed", failed["code"])
    }

    @Test fun platformErrorCodesMapAccurately() {
        assertEquals(BiometricErrorCode.CANCELLED, BiometricsModule.mapErrorCode(BiometricPrompt.BIOMETRIC_ERROR_CANCELED))
        assertEquals(BiometricErrorCode.CANCELLED, BiometricsModule.mapErrorCode(BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED))
        assertEquals(BiometricErrorCode.LOCKOUT, BiometricsModule.mapErrorCode(BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT))
        assertEquals(BiometricErrorCode.LOCKOUT, BiometricsModule.mapErrorCode(BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT_PERMANENT))
        assertEquals(BiometricErrorCode.NOT_ENROLLED, BiometricsModule.mapErrorCode(BiometricPrompt.BIOMETRIC_ERROR_NO_BIOMETRICS))
        assertEquals(BiometricErrorCode.NOT_ENROLLED, BiometricsModule.mapErrorCode(BiometricPrompt.BIOMETRIC_ERROR_NO_DEVICE_CREDENTIAL))
        assertEquals(BiometricErrorCode.UNAVAILABLE, BiometricsModule.mapErrorCode(BiometricPrompt.BIOMETRIC_ERROR_HW_NOT_PRESENT))
        assertEquals(BiometricErrorCode.UNAVAILABLE, BiometricsModule.mapErrorCode(BiometricPrompt.BIOMETRIC_ERROR_HW_UNAVAILABLE))
        assertEquals(BiometricErrorCode.FAILED, BiometricsModule.mapErrorCode(BiometricPrompt.BIOMETRIC_ERROR_TIMEOUT))
    }

    @Test fun badArgumentsFailClosed() {
        val m = BiometricsModule(null, FakeBackend())
        assertEquals("E_ARGUMENT", code { m.invokeAsync("authenticate", mapOf("promptMessage" to "")) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("authenticate", mapOf("promptMessage" to "   ")) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("authenticate") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("isAvailable", "extra") })
    }
}

/**
 * Android 9 has BiometricPrompt, but neither BiometricManager nor a prompt that also takes the PIN. The module runs
 * here without a fake backend, against the system classes of API 28.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class BiometricsAndroid9Test {
    private val context: Context = RuntimeEnvironment.getApplication()
    private val module = BiometricsModule(context)

    private fun phone(hasSensor: Boolean, isEnrolled: Boolean) {
        shadowOf(context.packageManager).setSystemFeature(PackageManager.FEATURE_FINGERPRINT, hasSensor)
        val sensor = Shadow.extract<ShadowFingerprintManager>(context.getSystemService("fingerprint"))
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

    private fun codeOf(options: Map<String, Any?>): Any? {
        val call = authenticate(options + ("promptMessage" to "Unlock"))
        assertTrue("$options settles", call.isDone)
        return (call.get() as Map<*, *>)["code"]
    }

    @Test fun withoutAFingerprintTheReasonIsNotEnrolled() {
        phone(hasSensor = true, isEnrolled = false)
        assertEquals("notEnrolled", codeOf(emptyMap()))
        assertEquals("notEnrolled", codeOf(mapOf("disableDeviceFallback" to true)))
    }

    @Test fun withoutASensorTheReasonIsUnavailable() {
        phone(hasSensor = false, isEnrolled = false)
        assertEquals("unavailable", codeOf(emptyMap()))
        assertEquals("unavailable", codeOf(mapOf("disableDeviceFallback" to true)))
    }

    /** There is no PIN as a way out, so the call has to end by itself. */
    @Test
    @Config(shadows = [LockingPrompt::class])
    fun tooManyWrongFingersEndInLockout() {
        phone(hasSensor = true, isEnrolled = true)
        for (error in listOf(BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT, BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT_PERMANENT)) {
            LockingPrompt.error = error
            assertEquals("error $error", "lockout", codeOf(emptyMap()))
        }
    }

    /** An app that asks for the PIN by name must not get a prompt that has none. */
    @Test fun askingForThePinIsUnavailable() {
        phone(hasSensor = true, isEnrolled = true)
        assertEquals("unavailable", codeOf(mapOf("disableDeviceFallback" to false)))
    }
}

/** The system's prompt after five wrong fingers: it reports each, then that the sensor is locked. */
@Implements(BiometricPrompt::class)
class LockingPrompt {
    @Implementation
    protected fun authenticate(cancel: CancellationSignal, executor: Executor, callback: BiometricPrompt.AuthenticationCallback) {
        repeat(5) { executor.execute { callback.onAuthenticationFailed() } }
        executor.execute { callback.onAuthenticationError(error, "Too many attempts") }
    }

    companion object {
        var error = 0
    }
}
