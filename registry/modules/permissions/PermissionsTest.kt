@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.permissions

import android.Manifest
import android.hardware.biometrics.BiometricManager
import android.os.Build
import com.bakenative.generated.PermissionName
import com.bakenative.generated.PermissionState
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invokeAsync
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Permissions.kt's members as JS calls them (`invokeAsync`), over a fake Android environment so
 * SDK-level branches, two-step background location requests, limited photos access, notification
 * manager availability, biometrics mapping, and E_ARGUMENT fail-closed checks run on the JVM.
 */
class PermissionsTest {
    class FakeEnv(override var sdkInt: Int = Build.VERSION_CODES.UPSIDE_DOWN_CAKE) : PermissionsModule.Environment {
        val granted = mutableSetOf<String>()
        val asked = mutableSetOf<String>()
        val rationale = mutableSetOf<String>()
        var notificationsEnabled: Boolean? = true
        var biometrics: PermissionState = PermissionState.GRANTED

        override fun isGranted(permission: String) = permission in granted
        override fun areNotificationsEnabled() = notificationsEnabled
        override fun biometricsStatus() = biometrics
        override fun shouldShowRationale(permission: String) = permission in rationale
        override fun wasAsked(permission: String) = permission in asked
        override fun markAsked(permission: String) {
            asked += permission
        }
    }

    private fun code(block: () -> Unit) = assertThrows(BakeNativeModuleError::class.java) { block() }.code

    @Test fun cameraLifecycleStatusRequestAndCanAskAgain() {
        val env = FakeEnv()
        val requested = mutableListOf<List<String>>()
        val m = PermissionsModule(
            context = null,
            requester = { perms ->
                requested += perms.toList()
                // First request denies; second grants.
                if (requested.size == 1) {
                    perms.associateWith { false }
                } else {
                    env.granted += perms
                    perms.associateWith { true }
                }
            },
            env = env,
        )

        assertEquals("undetermined", m.invokeAsync("status", "camera"))
        assertEquals(true, m.invokeAsync("canAskAgain", "camera"))

        // Denied with rationale -> canAskAgain = true
        env.rationale += Manifest.permission.CAMERA
        assertEquals("denied", m.invokeAsync("request", "camera"))
        assertEquals("denied", m.invokeAsync("status", "camera"))
        assertEquals(true, m.invokeAsync("canAskAgain", "camera"))

        // Permanently denied (rationale false after asked) -> canAskAgain = false
        env.rationale.remove(Manifest.permission.CAMERA)
        assertEquals(false, m.invokeAsync("canAskAgain", "camera"))

        // Grant -> status granted, canAskAgain false, subsequent request does not prompt again
        assertEquals("granted", m.invokeAsync("request", "camera"))
        assertEquals(false, m.invokeAsync("canAskAgain", "camera"))
        assertEquals("granted", m.invokeAsync("request", "camera"))
        assertEquals(2, requested.size)
    }

    @Test fun notificationsFailClosedWhenManagerMissingOrDisabled() {
        val env = FakeEnv(sdkInt = Build.VERSION_CODES.S)
        val m = PermissionsModule(context = null, env = env)

        // Pre-API 33: missing NotificationManager fails closed to restricted (not granted!)
        env.notificationsEnabled = null
        assertEquals("restricted", m.invokeAsync("status", "notifications"))
        assertEquals(false, m.invokeAsync("canAskAgain", "notifications"))

        env.notificationsEnabled = false
        assertEquals("denied", m.invokeAsync("status", "notifications"))

        env.notificationsEnabled = true
        assertEquals("granted", m.invokeAsync("status", "notifications"))

        // API 33+: requires POST_NOTIFICATIONS runtime permission AND enabled manager
        env.sdkInt = Build.VERSION_CODES.TIRAMISU
        assertEquals("undetermined", m.invokeAsync("status", "notifications"))
        assertEquals(true, m.invokeAsync("canAskAgain", "notifications"))

        env.granted += Manifest.permission.POST_NOTIFICATIONS
        env.notificationsEnabled = null
        assertEquals("restricted", m.invokeAsync("status", "notifications"))

        env.notificationsEnabled = false
        assertEquals("denied", m.invokeAsync("status", "notifications"))

        env.notificationsEnabled = true
        assertEquals("granted", m.invokeAsync("status", "notifications"))
    }

    @Test fun photosLimitedAccessOnApi34Plus() {
        val env = FakeEnv(sdkInt = Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
        val m = PermissionsModule(context = null, env = env)

        assertEquals("undetermined", m.invokeAsync("status", "photos"))
        env.granted += Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED
        assertEquals("limited", m.invokeAsync("status", "photos"))
        env.granted += Manifest.permission.READ_MEDIA_IMAGES
        assertEquals("granted", m.invokeAsync("status", "photos"))
    }

    @Test fun locationAlwaysRequestsForegroundBeforeBackgroundOnApi30Plus() {
        val env = FakeEnv(sdkInt = Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
        val calls = mutableListOf<List<String>>()
        val m = PermissionsModule(
            context = null,
            requester = { perms ->
                calls += perms.toList()
                env.granted += perms
                perms.associateWith { true }
            },
            env = env,
        )

        assertEquals("granted", m.invokeAsync("request", "locationAlways"))
        assertEquals(
            listOf(
                listOf(Manifest.permission.ACCESS_FINE_LOCATION),
                listOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION),
            ),
            calls,
        )

        // When foreground is denied, background is never requested.
        val env2 = FakeEnv(sdkInt = Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
        val calls2 = mutableListOf<List<String>>()
        val m2 = PermissionsModule(
            context = null,
            requester = { perms ->
                calls2 += perms.toList()
                perms.associateWith { false }
            },
            env = env2,
        )
        assertEquals("denied", m2.invokeAsync("request", "locationAlways"))
        assertEquals(listOf(listOf(Manifest.permission.ACCESS_FINE_LOCATION)), calls2)
    }

    @Test fun biometricsStatusNeverPrompts() {
        val env = FakeEnv()
        env.biometrics = PermissionState.UNDETERMINED
        var called = false
        val m = PermissionsModule(
            context = null,
            requester = {
                called = true
                emptyMap()
            },
            env = env,
        )
        assertEquals("undetermined", m.invokeAsync("status", "biometrics"))
        assertEquals("undetermined", m.invokeAsync("request", "biometrics"))
        assertEquals(false, m.invokeAsync("canAskAgain", "biometrics"))
        assertFalse(called)

        assertEquals(PermissionState.GRANTED, PermissionsModule.mapBiometricResult(BiometricManager.BIOMETRIC_SUCCESS))
        assertEquals(PermissionState.UNDETERMINED, PermissionsModule.mapBiometricResult(BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED))
        assertEquals(PermissionState.RESTRICTED, PermissionsModule.mapBiometricResult(BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE))
        assertEquals(PermissionState.RESTRICTED, PermissionsModule.mapBiometricResult(BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE))
        assertEquals(PermissionState.DENIED, PermissionsModule.mapBiometricResult(BiometricManager.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED))
    }

    @Test fun manifestPermissionsBySdkLevel() {
        assertEquals(listOf(Manifest.permission.CAMERA), PermissionsModule.manifestPermissions(PermissionName.CAMERA, 34).toList())
        assertEquals(listOf(Manifest.permission.RECORD_AUDIO), PermissionsModule.manifestPermissions(PermissionName.MICROPHONE, 34).toList())
        assertEquals(listOf(Manifest.permission.READ_EXTERNAL_STORAGE), PermissionsModule.manifestPermissions(PermissionName.PHOTOS, 32).toList())
        assertEquals(
            listOf(Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO),
            PermissionsModule.manifestPermissions(PermissionName.PHOTOS, 33).toList(),
        )
        assertEquals(listOf(Manifest.permission.ACCESS_FINE_LOCATION), PermissionsModule.manifestPermissions(PermissionName.BLUETOOTH, 30).toList())
        assertEquals(
            listOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT),
            PermissionsModule.manifestPermissions(PermissionName.BLUETOOTH, 31).toList(),
        )
        assertTrue(PermissionsModule.manifestPermissions(PermissionName.BIOMETRICS, 34).isEmpty())
    }

    @Test fun badArgumentsFailClosed() {
        val m = PermissionsModule(context = null, env = FakeEnv())
        assertEquals("E_ARGUMENT", code { m.invokeAsync("status", "unknown") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("status") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("request", 123) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("canAskAgain", "camera", "extra") })
    }
}
