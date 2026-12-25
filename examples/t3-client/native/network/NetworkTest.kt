@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.network

import com.bakenative.generated.NetworkState
import com.bakenative.generated.NetworkType
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.BakeNativeSubscription
import com.bakenative.modules.invokeAsync
import com.bakenative.modules.subscribe
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Network.kt's members as JS calls them (`invokeAsync`, `subscribe`), capability mapping,
 * E_PERMISSION propagation, and E_ARGUMENT fail-closed checks.
 */
class NetworkTest {
    class FakeBackend(
        var state: NetworkState = NetworkModule.OFFLINE,
        var throwPermission: Boolean = false,
    ) : NetworkModule.Backend {
        var emitter: ((NetworkState) -> Unit)? = null
        var cancelled = false

        override fun currentState(): NetworkState {
            if (throwPermission) throw SecurityException("denied")
            return state
        }

        override fun observe(emit: (NetworkState) -> Unit): BakeNativeSubscription {
            if (throwPermission) throw SecurityException("denied")
            emitter = emit
            return BakeNativeSubscription { cancelled = true }
        }
    }

    private fun code(block: () -> Unit) = assertThrows(BakeNativeModuleError::class.java) { block() }.code

    @Test fun getStateAndOfflineFallbackWithoutContext() {
        val bare = NetworkModule(null)
        assertEquals(
            mapOf("isConnected" to false, "isInternetReachable" to false, "connectionType" to "none"),
            bare.invokeAsync("getState"),
        )

        val backend = FakeBackend(
            NetworkState(isConnected = true, isInternetReachable = true, connectionType = NetworkType.WIFI)
        )
        val m = NetworkModule(null, backend)
        assertEquals(
            mapOf("isConnected" to true, "isInternetReachable" to true, "connectionType" to "wifi"),
            m.invokeAsync("getState"),
        )
    }

    @Test fun securityExceptionMapsToPermissionError() {
        val backend = FakeBackend(throwPermission = true)
        val m = NetworkModule(null, backend)
        assertEquals("E_PERMISSION", code { m.invokeAsync("getState") })
        assertEquals("E_PERMISSION", code { m.subscribe("onChange") {} })
    }

    @Test fun onChangeDeliversEventsAndStopsOnCancel() {
        val backend = FakeBackend()
        val m = NetworkModule(null, backend)
        val seen = mutableListOf<Any?>()
        val sub = m.subscribe("onChange") { seen += it }

        backend.emitter?.invoke(NetworkState(true, false, NetworkType.CELLULAR))
        backend.emitter?.invoke(NetworkState(false, false, NetworkType.NONE))
        sub.cancel()
        backend.emitter?.invoke(NetworkState(true, true, NetworkType.ETHERNET))

        assertTrue(backend.cancelled)
        assertEquals(2, seen.size)
        assertEquals(
            mapOf("isConnected" to true, "isInternetReachable" to false, "connectionType" to "cellular"),
            seen[0],
        )
        assertEquals(
            mapOf("isConnected" to false, "isInternetReachable" to false, "connectionType" to "none"),
            seen[1],
        )
    }

    @Test fun capabilityMappingCoversAllTransportsAndValidation() {
        assertEquals(
            NetworkState(true, true, NetworkType.WIFI),
            NetworkModule.mapCapabilities(hasInternet = true, validated = true, wifi = true),
        )
        assertEquals(
            NetworkState(true, false, NetworkType.CELLULAR),
            NetworkModule.mapCapabilities(hasInternet = true, validated = false, cellular = true),
        )
        assertEquals(
            NetworkState(true, true, NetworkType.ETHERNET),
            NetworkModule.mapCapabilities(hasInternet = true, validated = true, ethernet = true),
        )
        assertEquals(
            NetworkState(true, true, NetworkType.OTHER),
            NetworkModule.mapCapabilities(hasInternet = true, validated = true, other = true),
        )
        assertEquals(
            NetworkState(true, false, NetworkType.UNKNOWN),
            NetworkModule.mapCapabilities(hasInternet = true, validated = false),
        )
        // Transport without NET_CAPABILITY_INTERNET is not connected.
        assertEquals(
            NetworkState(false, false, NetworkType.NONE),
            NetworkModule.mapCapabilities(hasInternet = false, validated = false, wifi = true),
        )
    }

    @Test fun badArgumentsFailClosed() {
        val m = NetworkModule(null, FakeBackend())
        assertEquals("E_ARGUMENT", code { m.invokeAsync("getState", "extra") })
    }
}
