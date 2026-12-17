// Network on Android: ConnectivityManager, NetworkCapabilities and NetworkCallback. Spec:
// Network.native.ts next to this file. Copied into the app by `bake add network`
// (registry/modules/network); the app owns it.
//
// Add `<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />` to
// AndroidManifest.xml.
package bakenative.app.network

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import com.bakenative.generated.NetworkSpec
import com.bakenative.generated.NetworkState
import com.bakenative.generated.NetworkType
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.BakeNativeSubscription

/** `native.Network`. `context`: the view's context. `backend` replaces ConnectivityManager in tests. */
class NetworkModule(
    context: Context?,
    private val backend: Backend? = null,
) : NetworkSpec() {
    /** Injectable connectivity source for JVM unit tests. */
    interface Backend {
        fun currentState(): NetworkState
        fun observe(emit: (NetworkState) -> Unit): BakeNativeSubscription
    }

    private val appContext: Context? = context?.applicationContext ?: context
    private val connectivity: ConnectivityManager? =
        appContext?.getSystemService(ConnectivityManager::class.java)

    override suspend fun getState(): NetworkState = try {
        backend?.currentState() ?: currentState()
    } catch (_: SecurityException) {
        throw BakeNativeModuleError(
            "E_PERMISSION",
            "Network requires android.permission.ACCESS_NETWORK_STATE",
        )
    }

    override fun onChange(emit: (NetworkState) -> Unit): BakeNativeSubscription {
        if (backend != null) {
            return try {
                backend.observe(emit)
            } catch (_: SecurityException) {
                throw BakeNativeModuleError(
                    "E_PERMISSION",
                    "Network requires android.permission.ACCESS_NETWORK_STATE",
                )
            }
        }
        val cm = connectivity ?: return BakeNativeSubscription {}
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                try {
                    emit(stateFrom(cm.getNetworkCapabilities(network)))
                } catch (_: SecurityException) {
                }
            }

            override fun onLost(network: Network) {
                try {
                    emit(currentState())
                } catch (_: SecurityException) {
                }
            }

            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
                emit(stateFrom(capabilities))
            }
        }
        try {
            cm.registerDefaultNetworkCallback(callback)
        } catch (_: SecurityException) {
            throw BakeNativeModuleError(
                "E_PERMISSION",
                "Network requires android.permission.ACCESS_NETWORK_STATE",
            )
        } catch (_: RuntimeException) {
            return BakeNativeSubscription {}
        }
        return BakeNativeSubscription {
            try {
                cm.unregisterNetworkCallback(callback)
            } catch (_: RuntimeException) {
            }
        }
    }

    private fun currentState(): NetworkState {
        val cm = connectivity ?: return OFFLINE
        val active = cm.activeNetwork ?: return OFFLINE
        return stateFrom(cm.getNetworkCapabilities(active))
    }

    private fun stateFrom(caps: NetworkCapabilities?): NetworkState {
        if (caps == null) return OFFLINE
        return mapCapabilities(
            hasInternet = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET),
            validated = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED),
            wifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI),
            cellular = caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR),
            ethernet = caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET),
            other = caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) ||
                caps.hasTransport(NetworkCapabilities.TRANSPORT_BLUETOOTH),
        )
    }

    companion object {
        internal val OFFLINE = NetworkState(
            isConnected = false,
            isInternetReachable = false,
            connectionType = NetworkType.NONE,
        )

        internal fun mapCapabilities(
            hasInternet: Boolean,
            validated: Boolean,
            wifi: Boolean = false,
            cellular: Boolean = false,
            ethernet: Boolean = false,
            other: Boolean = false,
        ): NetworkState {
            val type = when {
                wifi -> NetworkType.WIFI
                cellular -> NetworkType.CELLULAR
                ethernet -> NetworkType.ETHERNET
                other -> NetworkType.OTHER
                hasInternet -> NetworkType.UNKNOWN
                else -> NetworkType.NONE
            }
            val connected = type != NetworkType.NONE && hasInternet
            return NetworkState(
                isConnected = connected,
                isInternetReachable = connected && validated,
                connectionType = if (connected) type else NetworkType.NONE,
            )
        }
    }
}
