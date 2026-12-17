// Biometrics on Android: platform BiometricManager and BiometricPrompt (API 29+). Spec:
// Biometrics.native.ts next to this file. Copied into the app by `bake add biometrics`
// (registry/modules/biometrics); the app owns it.
//
// Add `<uses-permission android:name="android.permission.USE_BIOMETRIC" />` to AndroidManifest.xml.
package bakenative.app.biometrics

import android.content.Context
import android.content.pm.PackageManager
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import com.bakenative.generated.BiometricAuthResult
import com.bakenative.generated.BiometricErrorCode
import com.bakenative.generated.BiometricPromptOptions
import com.bakenative.generated.BiometricsSpec
import com.bakenative.generated.BiometryType
import com.bakenative.modules.BakeNativeModuleError
import java.util.concurrent.Executor
import kotlin.coroutines.resume
import kotlin.coroutines.suspendCoroutine

/** `native.Biometrics`. `context`: the view's context. `backend` replaces Android BiometricManager/Prompt in tests. */
class BiometricsModule(
    private val context: Context?,
    private val backend: Backend? = null,
) : BiometricsSpec() {
    /** Injectable biometrics backend for JVM unit tests. */
    interface Backend {
        fun canAuthenticate(): Int
        fun hasFeature(feature: String): Boolean
        fun authenticate(
            promptMessage: String,
            allowFallback: Boolean,
            cancelLabel: String,
        ): BiometricAuthResult
    }

    private val appContext: Context? = context?.applicationContext ?: context
    private val mainHandler by lazy { Handler(Looper.getMainLooper()) }
    private val mainExecutor = Executor { command -> mainHandler.post(command) }

    private fun canAuthenticate(): Int {
        if (backend != null) return backend.canAuthenticate()
        val manager = appContext?.getSystemService(BiometricManager::class.java)
            ?: return BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK)
        } else {
            @Suppress("DEPRECATION")
            manager.canAuthenticate()
        }
    }

    override suspend fun isAvailable(): Boolean = when (canAuthenticate()) {
        BiometricManager.BIOMETRIC_SUCCESS,
        BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED -> true
        else -> false
    }

    override suspend fun isEnrolled(): Boolean =
        canAuthenticate() == BiometricManager.BIOMETRIC_SUCCESS

    override suspend fun supportedTypes(): List<BiometryType> {
        val hasFeature: (String) -> Boolean = if (backend != null) {
            backend::hasFeature
        } else {
            val pm = appContext?.packageManager ?: return emptyList()
            pm::hasSystemFeature
        }
        val types = mutableListOf<BiometryType>()
        if (hasFeature(PackageManager.FEATURE_FINGERPRINT)) {
            types.add(BiometryType.FINGERPRINT)
        }
        if (hasFeature(PackageManager.FEATURE_FACE)) {
            types.add(BiometryType.FACE)
        }
        if (hasFeature(PackageManager.FEATURE_IRIS)) {
            types.add(BiometryType.IRIS)
        }
        return types
    }

    override suspend fun authenticate(options: BiometricPromptOptions): BiometricAuthResult {
        val promptMessage = options.promptMessage.trim()
        if (promptMessage.isEmpty()) {
            throw BakeNativeModuleError("E_ARGUMENT", "Biometrics.authenticate: promptMessage must not be empty")
        }
        val allowFallback = options.disableDeviceFallback != true
        val cancelLabel = options.cancelLabel?.takeIf { it.isNotBlank() } ?: "Cancel"
        if (backend != null) {
            return try {
                backend.authenticate(promptMessage, allowFallback, cancelLabel)
            } catch (e: RuntimeException) {
                BiometricAuthResult(
                    success = false,
                    code = BiometricErrorCode.FAILED,
                    error = e.message ?: "Biometric authentication failed",
                )
            }
        }
        val ctx = context ?: return BiometricAuthResult(
            success = false,
            code = BiometricErrorCode.UNAVAILABLE,
            error = "Biometric authentication requires an Android Context",
        )
        return suspendCoroutine { cont ->
            var settled = false
            fun finish(result: BiometricAuthResult) {
                if (!settled) {
                    settled = true
                    cont.resume(result)
                }
            }

            mainHandler.post {
                try {
                    val builder = BiometricPrompt.Builder(ctx)
                        .setTitle(promptMessage)

                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        val authenticators = if (allowFallback) {
                            BiometricManager.Authenticators.BIOMETRIC_WEAK or
                                BiometricManager.Authenticators.DEVICE_CREDENTIAL
                        } else {
                            BiometricManager.Authenticators.BIOMETRIC_WEAK
                        }
                        builder.setAllowedAuthenticators(authenticators)
                        if (!allowFallback) {
                            builder.setNegativeButton(
                                cancelLabel,
                                mainExecutor
                            ) { _, _ ->
                                finish(
                                    BiometricAuthResult(
                                        success = false,
                                        code = BiometricErrorCode.CANCELLED,
                                        error = "Authentication cancelled",
                                    )
                                )
                            }
                        }
                    } else {
                        @Suppress("DEPRECATION")
                        if (allowFallback) {
                            builder.setDeviceCredentialAllowed(true)
                        } else {
                            builder.setNegativeButton(
                                cancelLabel,
                                mainExecutor
                            ) { _, _ ->
                                finish(
                                    BiometricAuthResult(
                                        success = false,
                                        code = BiometricErrorCode.CANCELLED,
                                        error = "Authentication cancelled",
                                    )
                                )
                            }
                        }
                    }

                    val prompt = builder.build()
                    val signal = CancellationSignal()
                    prompt.authenticate(
                        signal,
                        mainExecutor,
                        object : BiometricPrompt.AuthenticationCallback() {
                            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                                finish(BiometricAuthResult(success = true, code = null, error = null))
                            }

                            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                                finish(
                                    BiometricAuthResult(
                                        success = false,
                                        code = mapErrorCode(errorCode),
                                        error = errString.toString(),
                                    )
                                )
                            }

                            override fun onAuthenticationFailed() {
                                // Prompt remains open for retry until user succeeds, cancels, or locks out.
                            }
                        }
                    )
                } catch (e: RuntimeException) {
                    finish(
                        BiometricAuthResult(
                            success = false,
                            code = BiometricErrorCode.FAILED,
                            error = e.message ?: "Biometric authentication failed",
                        )
                    )
                }
            }
        }
    }

    companion object {
        internal fun mapErrorCode(errorCode: Int): BiometricErrorCode = when (errorCode) {
            BiometricPrompt.BIOMETRIC_ERROR_CANCELED,
            BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED -> BiometricErrorCode.CANCELLED
            BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT,
            BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT_PERMANENT -> BiometricErrorCode.LOCKOUT
            BiometricPrompt.BIOMETRIC_ERROR_NO_BIOMETRICS,
            BiometricPrompt.BIOMETRIC_ERROR_NO_DEVICE_CREDENTIAL -> BiometricErrorCode.NOT_ENROLLED
            BiometricPrompt.BIOMETRIC_ERROR_HW_NOT_PRESENT,
            BiometricPrompt.BIOMETRIC_ERROR_HW_UNAVAILABLE -> BiometricErrorCode.UNAVAILABLE
            else -> BiometricErrorCode.FAILED
        }
    }
}
