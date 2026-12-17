@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.biometrics

import android.content.pm.PackageManager
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import com.bakenative.generated.BiometricAuthResult
import com.bakenative.generated.BiometricErrorCode
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invokeAsync
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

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
