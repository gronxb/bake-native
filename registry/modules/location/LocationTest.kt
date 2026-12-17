@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.location

import android.location.LocationManager
import com.bakenative.generated.LocationAccuracy
import com.bakenative.generated.LocationCoords
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.BakeNativeSubscription
import com.bakenative.modules.invokeAsync
import com.bakenative.modules.subscribe
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Location.kt's members as JS calls them (`invokeAsync`, `subscribe`), provider selection order,
 * E_UNAVAILABLE / E_PERMISSION / E_FAILED / E_ARGUMENT fail-closed behavior.
 */
class LocationTest {
    class FakeBackend(
        override var hasManager: Boolean = true,
        val enabledProviders: MutableSet<String> = mutableSetOf(
            LocationManager.GPS_PROVIDER,
            LocationManager.NETWORK_PROVIDER,
        ),
        var permitted: Boolean = true,
        var fix: LocationCoords? = LocationCoords(
            latitude = 37.5665,
            longitude = 126.9780,
            altitude = 38.0,
            accuracy = 6.0,
            heading = 180.0,
            speed = 2.5,
            timestamp = 1700000000000.0,
        ),
        var throwSecurity: Boolean = false,
        var throwRuntime: Boolean = false,
    ) : LocationModule.Backend {
        var lastProvider: String? = null
        var lastMinTimeMs: Long? = null
        var lastMinDistanceM: Float? = null
        var watchEmitter: ((LocationCoords) -> Unit)? = null
        var watchCancelled = false

        override fun isProviderEnabled(provider: String) = provider in enabledProviders
        override fun hasLocationPermission() = permitted

        override fun getCurrentPosition(provider: String): LocationCoords? {
            lastProvider = provider
            if (throwSecurity) throw SecurityException("no location permission")
            if (throwRuntime) throw IllegalStateException("provider error")
            return fix
        }

        override fun watch(
            provider: String,
            minTimeMs: Long,
            minDistanceM: Float,
            emit: (LocationCoords) -> Unit,
        ): BakeNativeSubscription {
            lastProvider = provider
            lastMinTimeMs = minTimeMs
            lastMinDistanceM = minDistanceM
            watchEmitter = emit
            return BakeNativeSubscription { watchCancelled = true }
        }
    }

    private fun code(block: () -> Unit) = assertThrows(BakeNativeModuleError::class.java) { block() }.code

    @Test fun getCurrentPositionSelectsProviderByAccuracyAndReturnsCoords() {
        val backend = FakeBackend()
        val m = LocationModule(null, backend)

        @Suppress("UNCHECKED_CAST")
        val high = m.invokeAsync("getCurrentPosition", mapOf("accuracy" to "high")) as Map<String, Any?>
        assertEquals(LocationManager.GPS_PROVIDER, backend.lastProvider)
        assertEquals(37.5665, high["latitude"])
        assertEquals(126.9780, high["longitude"])
        assertEquals(38.0, high["altitude"])
        assertEquals(6.0, high["accuracy"])
        assertEquals(180.0, high["heading"])
        assertEquals(2.5, high["speed"])

        m.invokeAsync("getCurrentPosition", mapOf("accuracy" to "balanced"))
        assertEquals(LocationManager.NETWORK_PROVIDER, backend.lastProvider)
    }

    @Test fun providerSelectionOrderAndFallback() {
        assertEquals(
            LocationManager.GPS_PROVIDER,
            LocationModule.selectProvider(LocationAccuracy.BEST) { true },
        )
        assertEquals(
            LocationManager.NETWORK_PROVIDER,
            LocationModule.selectProvider(LocationAccuracy.LOW) { true },
        )
        assertEquals(
            LocationManager.PASSIVE_PROVIDER,
            LocationModule.selectProvider(LocationAccuracy.HIGH) { it == LocationManager.PASSIVE_PROVIDER },
        )
        assertNull(LocationModule.selectProvider(LocationAccuracy.HIGH) { false })
    }

    @Test fun configureWatchAndOnLocationDeliverAndCancel() {
        val backend = FakeBackend()
        val m = LocationModule(null, backend)
        m.invokeAsync(
            "configureWatch",
            mapOf("accuracy" to "best", "distanceInterval" to 25.0, "timeIntervalMs" to 2500),
        )
        val received = mutableListOf<Any?>()
        val sub = m.subscribe("onLocation") { received += it }

        assertEquals(LocationManager.GPS_PROVIDER, backend.lastProvider)
        assertEquals(2500L, backend.lastMinTimeMs)
        assertEquals(25.0f, backend.lastMinDistanceM)

        backend.watchEmitter?.invoke(LocationCoords(1.0, 2.0, null, null, null, null, 1000.0))
        sub.cancel()
        backend.watchEmitter?.invoke(LocationCoords(3.0, 4.0, null, null, null, null, 2000.0))

        assertTrue(backend.watchCancelled)
        assertEquals(1, received.size)
        assertEquals(mapOf("latitude" to 1.0, "longitude" to 2.0, "timestamp" to 1000.0), received[0])
    }

    @Test fun errorsAndMissingPermissionsFailClosed() {
        assertEquals("E_UNAVAILABLE", code { LocationModule(null, FakeBackend(hasManager = false)).invokeAsync("getCurrentPosition") })
        assertEquals("E_UNAVAILABLE", code { LocationModule(null, FakeBackend(enabledProviders = mutableSetOf())).invokeAsync("getCurrentPosition") })
        assertEquals("E_FAILED", code { LocationModule(null, FakeBackend(fix = null)).invokeAsync("getCurrentPosition") })
        assertEquals("E_PERMISSION", code { LocationModule(null, FakeBackend(throwSecurity = true)).invokeAsync("getCurrentPosition") })
        assertEquals("E_FAILED", code { LocationModule(null, FakeBackend(throwRuntime = true)).invokeAsync("getCurrentPosition") })

        // onLocation fails closed with E_PERMISSION when permission is not granted (never swallows silently).
        assertEquals("E_PERMISSION", code { LocationModule(null, FakeBackend(permitted = false)).subscribe("onLocation") {} })
        assertEquals("E_UNAVAILABLE", code { LocationModule(null, FakeBackend(hasManager = false)).subscribe("onLocation") {} })
        assertEquals("E_UNAVAILABLE", code { LocationModule(null, FakeBackend(enabledProviders = mutableSetOf())).subscribe("onLocation") {} })
    }

    @Test fun badArgumentsFailClosed() {
        val m = LocationModule(null, FakeBackend())
        assertEquals("E_ARGUMENT", code { m.invokeAsync("configureWatch", mapOf("distanceInterval" to -1.0)) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("configureWatch", mapOf("distanceInterval" to Double.NaN)) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("configureWatch", mapOf("timeIntervalMs" to -10)) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("getCurrentPosition", mapOf("accuracy" to "invalid")) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("configureWatch") })
    }
}
