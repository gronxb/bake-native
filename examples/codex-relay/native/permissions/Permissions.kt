// Permissions on Android: runtime permission checks, NotificationManager, BiometricManager and
// Activity permission request dispatch. Spec: Permissions.native.ts next to this file.
// Copied into the app by `bake add permissions` (registry/modules/permissions); the app owns it.
package bakenative.app.permissions

import android.Manifest
import android.app.Activity
import android.app.NotificationManager
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.PackageManager
import android.hardware.biometrics.BiometricManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.bakenative.generated.PermissionName
import com.bakenative.generated.PermissionState
import com.bakenative.generated.PermissionsSpec
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import kotlin.coroutines.Continuation
import kotlin.coroutines.resume
import kotlin.coroutines.suspendCoroutine

/**
 * `native.Permissions` on Android.
 *
 * `context`: the view's context (an Activity or ContextWrapper of one).
 * `requester`: optional custom permission requester (used by host ActivityResultLaunchers or tests).
 * When `requester` is null, `request` invokes `Activity.requestPermissions` and waits for
 * [onRequestPermissionsResult] to be forwarded from the host Activity.
 */
class PermissionsModule(
    private val context: Context?,
    private val requester: (suspend (Array<String>) -> Map<String, Boolean>)? = null,
    private val env: Environment? = null,
) : PermissionsSpec() {
    /** Injectable Android environment for JVM unit tests. */
    interface Environment {
        val sdkInt: Int
        fun isGranted(permission: String): Boolean
        fun areNotificationsEnabled(): Boolean?
        fun biometricsStatus(): PermissionState
        fun shouldShowRationale(permission: String): Boolean
        fun wasAsked(permission: String): Boolean
        fun markAsked(permission: String)
    }

    private val prefs by lazy { context?.getSharedPreferences(PREFS_FILE, Context.MODE_PRIVATE) }

    private fun sdkInt(): Int = env?.sdkInt ?: Build.VERSION.SDK_INT

    private fun isGranted(permission: String): Boolean =
        env?.isGranted(permission)
            ?: (context?.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED)

    private fun areNotificationsEnabled(): Boolean? =
        if (env != null) env.areNotificationsEnabled()
        else context?.getSystemService(NotificationManager::class.java)?.areNotificationsEnabled()

    private fun shouldShowRationale(permission: String): Boolean =
        env?.shouldShowRationale(permission)
            ?: (context?.activity()?.shouldShowRequestPermissionRationale(permission) ?: false)

    override suspend fun status(name: PermissionName): PermissionState {
        if (name == PermissionName.BIOMETRICS) {
            return env?.biometricsStatus() ?: biometricsStatus()
        }
        val sdk = sdkInt()
        if (name == PermissionName.NOTIFICATIONS) {
            val enabled = areNotificationsEnabled()
            if (sdk < Build.VERSION_CODES.TIRAMISU) {
                return when (enabled) {
                    true -> PermissionState.GRANTED
                    false -> PermissionState.DENIED
                    null -> PermissionState.RESTRICTED
                }
            }
            if (isGranted(Manifest.permission.POST_NOTIFICATIONS)) {
                return when (enabled) {
                    true -> PermissionState.GRANTED
                    false -> PermissionState.DENIED
                    null -> PermissionState.RESTRICTED
                }
            }
            return deniedOrUndetermined(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (name == PermissionName.PHOTOS && sdk >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            if (isGranted(Manifest.permission.READ_MEDIA_IMAGES)) return PermissionState.GRANTED
            if (isGranted(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)) return PermissionState.LIMITED
            return deniedOrUndetermined(Manifest.permission.READ_MEDIA_IMAGES)
        }
        val perms = manifestPermissions(name, sdk)
        if (perms.isEmpty()) return PermissionState.GRANTED
        val missing = perms.firstOrNull { !isGranted(it) } ?: return PermissionState.GRANTED
        return deniedOrUndetermined(missing)
    }

    override suspend fun request(name: PermissionName): PermissionState {
        val current = status(name)
        if (current == PermissionState.GRANTED || name == PermissionName.BIOMETRICS) {
            return current
        }
        val sdk = sdkInt()
        // Android 11+ (API 30) forbids requesting foreground and background location together;
        // request foreground location first, then background location only if foreground was granted.
        if (name == PermissionName.LOCATION_ALWAYS && sdk >= Build.VERSION_CODES.R) {
            val fg = Manifest.permission.ACCESS_FINE_LOCATION
            val bg = Manifest.permission.ACCESS_BACKGROUND_LOCATION
            var fgGranted = isGranted(fg)
            if (!fgGranted) {
                val fgResults = requestPermissionsList(arrayOf(fg))
                fgGranted = fgResults[fg] == true || isGranted(fg)
                if (!fgGranted) return status(name)
            }
            if (!isGranted(bg)) {
                val bgResults = requestPermissionsList(arrayOf(bg))
                if (bgResults[bg] == true) return PermissionState.GRANTED
            }
            return status(name)
        }
        val perms = manifestPermissions(name, sdk)
        if (perms.isEmpty()) return status(name)
        val results = requestPermissionsList(perms)
        if (perms.all { results[it] == true }) return PermissionState.GRANTED
        return status(name)
    }

    override suspend fun canAskAgain(name: PermissionName): Boolean {
        val current = status(name)
        if (current == PermissionState.GRANTED ||
            current == PermissionState.RESTRICTED ||
            name == PermissionName.BIOMETRICS
        ) {
            return false
        }
        val perms = manifestPermissions(name, sdkInt())
        if (perms.isEmpty()) return false
        val primary = perms.firstOrNull { !isGranted(it) } ?: return false
        if (!wasAsked(primary)) return true
        return shouldShowRationale(primary)
    }

    private suspend fun requestPermissionsList(perms: Array<String>): Map<String, Boolean> {
        perms.forEach { markAsked(it) }
        val custom = requester
        if (custom != null) {
            return custom(perms)
        }
        val activity = context?.activity() ?: return emptyMap()
        val requestCode = nextCode.getAndIncrement()
        return suspendCoroutine { cont ->
            pending[requestCode] = cont
            main.post {
                try {
                    activity.requestPermissions(perms, requestCode)
                } catch (_: RuntimeException) {
                    pending.remove(requestCode)?.resume(emptyMap())
                }
            }
        }
    }

    private fun deniedOrUndetermined(permission: String): PermissionState {
        if (!wasAsked(permission)) return PermissionState.UNDETERMINED
        return PermissionState.DENIED
    }

    private fun wasAsked(permission: String): Boolean =
        env?.wasAsked(permission) ?: (prefs?.getBoolean(permission, false) ?: false)

    private fun markAsked(permission: String) {
        if (env != null) {
            env.markAsked(permission)
        } else {
            prefs?.edit()?.putBoolean(permission, true)?.apply()
        }
    }

    private fun biometricsStatus(): PermissionState {
        val ctx = context ?: return PermissionState.RESTRICTED
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val bm = ctx.getSystemService(BiometricManager::class.java) ?: return PermissionState.RESTRICTED
            @Suppress("DEPRECATION")
            val result = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK)
            } else {
                bm.canAuthenticate()
            }
            return mapBiometricResult(result)
        }
        val hasFingerprint = ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_FINGERPRINT)
        return if (hasFingerprint) PermissionState.GRANTED else PermissionState.RESTRICTED
    }

    companion object {
        private const val PREFS_FILE = "bakenative.permissions.asked"
        private val main by lazy { Handler(Looper.getMainLooper()) }
        private val nextCode = AtomicInteger(9100)
        private val pending = ConcurrentHashMap<Int, Continuation<Map<String, Boolean>>>()

        internal fun mapBiometricResult(result: Int): PermissionState = when (result) {
            BiometricManager.BIOMETRIC_SUCCESS -> PermissionState.GRANTED
            BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED -> PermissionState.UNDETERMINED
            BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE,
            BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE -> PermissionState.RESTRICTED
            else -> PermissionState.DENIED
        }

        /** Forward from the host Activity's `onRequestPermissionsResult` to settle pending requests. */
        @JvmStatic
        fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray): Boolean {
            val cont = pending.remove(requestCode) ?: return false
            val map = buildMap {
                permissions.forEachIndexed { i, p ->
                    put(p, grantResults.getOrNull(i) == PackageManager.PERMISSION_GRANTED)
                }
            }
            cont.resume(map)
            return true
        }

        /** The Android manifest permissions corresponding to [name] for the given SDK level. */
        fun manifestPermissions(name: PermissionName, sdkInt: Int = Build.VERSION.SDK_INT): Array<String> = when (name) {
            PermissionName.CAMERA -> arrayOf(Manifest.permission.CAMERA)
            PermissionName.MICROPHONE -> arrayOf(Manifest.permission.RECORD_AUDIO)
            PermissionName.PHOTOS -> when {
                sdkInt >= Build.VERSION_CODES.TIRAMISU -> arrayOf(
                    Manifest.permission.READ_MEDIA_IMAGES,
                    Manifest.permission.READ_MEDIA_VIDEO,
                )
                else -> arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
            }
            PermissionName.LOCATION -> arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
            PermissionName.LOCATION_ALWAYS -> when {
                sdkInt >= Build.VERSION_CODES.Q -> arrayOf(
                    Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_BACKGROUND_LOCATION,
                )
                else -> arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
            }
            PermissionName.NOTIFICATIONS -> when {
                sdkInt >= Build.VERSION_CODES.TIRAMISU -> arrayOf(Manifest.permission.POST_NOTIFICATIONS)
                else -> emptyArray()
            }
            PermissionName.BIOMETRICS -> emptyArray()
            PermissionName.CONTACTS -> arrayOf(Manifest.permission.READ_CONTACTS)
            PermissionName.CALENDARS -> arrayOf(Manifest.permission.READ_CALENDAR)
            PermissionName.BLUETOOTH -> when {
                sdkInt >= Build.VERSION_CODES.S -> arrayOf(
                    Manifest.permission.BLUETOOTH_SCAN,
                    Manifest.permission.BLUETOOTH_CONNECT,
                )
                else -> arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
            }
        }

        private tailrec fun Context.activity(): Activity? = when (this) {
            is Activity -> this
            is ContextWrapper -> baseContext.activity()
            else -> null
        }
    }
}
