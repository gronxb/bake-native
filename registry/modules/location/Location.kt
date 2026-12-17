// Location on Android: platform LocationManager and LocationListener. Spec: Location.native.ts
// next to this file. Copied into the app by `bake add location` (registry/modules/location);
// the app owns it.
//
// Add `ACCESS_FINE_LOCATION` and/or `ACCESS_COARSE_LOCATION` to AndroidManifest.xml and request
// location permission before calling these methods.
package bakenative.app.location

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import com.bakenative.generated.LocationAccuracy
import com.bakenative.generated.LocationCoords
import com.bakenative.generated.LocationOptions
import com.bakenative.generated.LocationSpec
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.BakeNativeSubscription
import java.util.concurrent.Executor
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.coroutines.suspendCoroutine

/** `native.Location`. `context`: the view's context. `backend` replaces Android LocationManager in tests. */
class LocationModule(
    context: Context?,
    private val backend: Backend? = null,
) : LocationSpec() {
    /** Injectable location source for JVM unit tests. */
    interface Backend {
        val hasManager: Boolean
        fun isProviderEnabled(provider: String): Boolean
        fun hasLocationPermission(): Boolean
        fun getCurrentPosition(provider: String): LocationCoords?
        fun watch(
            provider: String,
            minTimeMs: Long,
            minDistanceM: Float,
            emit: (LocationCoords) -> Unit,
        ): BakeNativeSubscription
    }

    private val appContext: Context? = context?.applicationContext ?: context
    private val manager: LocationManager? = appContext?.getSystemService(LocationManager::class.java)
    private val mainHandler by lazy { Handler(Looper.getMainLooper()) }
    private val mainExecutor = Executor { command -> mainHandler.post(command) }

    @Volatile
    private var watchOptions: LocationOptions? = null

    @SuppressLint("MissingPermission")
    override suspend fun getCurrentPosition(options: LocationOptions?): LocationCoords {
        validateOptions(options, "getCurrentPosition")
        if (backend != null) {
            if (!backend.hasManager) {
                throw BakeNativeModuleError("E_UNAVAILABLE", "LocationManager is unavailable")
            }
            val provider = selectProvider(options?.accuracy) { backend.isProviderEnabled(it) }
                ?: throw BakeNativeModuleError("E_UNAVAILABLE", "No enabled location provider is available")
            return try {
                backend.getCurrentPosition(provider)
                    ?: throw BakeNativeModuleError("E_FAILED", "Location fix returned null")
            } catch (e: BakeNativeModuleError) {
                throw e
            } catch (e: SecurityException) {
                throw BakeNativeModuleError("E_PERMISSION", e.message ?: "Location permission not granted")
            } catch (e: RuntimeException) {
                throw BakeNativeModuleError("E_FAILED", e.message ?: "Location.getCurrentPosition failed")
            }
        }
        val lm = manager ?: throw BakeNativeModuleError("E_UNAVAILABLE", "LocationManager is unavailable")
        val provider = selectProvider(options?.accuracy) { p ->
            try {
                lm.isProviderEnabled(p)
            } catch (_: RuntimeException) {
                false
            }
        } ?: throw BakeNativeModuleError("E_UNAVAILABLE", "No enabled location provider is available")

        return suspendCoroutine { cont ->
            var settled = false
            fun succeed(loc: Location) {
                if (!settled) {
                    settled = true
                    cont.resume(toCoords(loc))
                }
            }
            fun fail(code: String, message: String) {
                if (!settled) {
                    settled = true
                    cont.resumeWithException(BakeNativeModuleError(code, message))
                }
            }

            mainHandler.post {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        lm.getCurrentLocation(provider, CancellationSignal(), mainExecutor) { loc ->
                            if (loc != null) succeed(loc)
                            else fail("E_FAILED", "Location fix returned null")
                        }
                    } else {
                        val last = lm.getLastKnownLocation(provider)
                        if (last != null) {
                            succeed(last)
                        } else {
                            @Suppress("DEPRECATION")
                            lm.requestSingleUpdate(
                                provider,
                                object : LocationListener {
                                    override fun onLocationChanged(location: Location) = succeed(location)
                                    @Deprecated("Deprecated in Android API")
                                    override fun onStatusChanged(p: String?, status: Int, extras: Bundle?) {}
                                    override fun onProviderEnabled(p: String) {}
                                    override fun onProviderDisabled(p: String) {
                                        fail("E_UNAVAILABLE", "Location provider $p was disabled")
                                    }
                                },
                                Looper.getMainLooper(),
                            )
                        }
                    }
                } catch (e: SecurityException) {
                    fail("E_PERMISSION", e.message ?: "Location permission not granted")
                } catch (e: RuntimeException) {
                    fail("E_FAILED", e.message ?: "Location.getCurrentPosition failed")
                }
            }
        }
    }

    override suspend fun configureWatch(options: LocationOptions) {
        validateOptions(options, "configureWatch")
        watchOptions = options
    }

    @SuppressLint("MissingPermission")
    override fun onLocation(emit: (LocationCoords) -> Unit): BakeNativeSubscription {
        val options = watchOptions
        val minTimeMs = (options?.timeIntervalMs ?: 1000L).coerceAtLeast(0L)
        val minDistanceM = (options?.distanceInterval ?: 0.0).toFloat().coerceAtLeast(0f)

        if (backend != null) {
            if (!backend.hasManager) {
                throw BakeNativeModuleError("E_UNAVAILABLE", "LocationManager is unavailable")
            }
            if (!backend.hasLocationPermission()) {
                throw BakeNativeModuleError("E_PERMISSION", "Location.onLocation requires location permission")
            }
            val provider = selectProvider(options?.accuracy) { backend.isProviderEnabled(it) }
                ?: throw BakeNativeModuleError("E_UNAVAILABLE", "No enabled location provider is available")
            return try {
                backend.watch(provider, minTimeMs, minDistanceM, emit)
            } catch (e: SecurityException) {
                throw BakeNativeModuleError("E_PERMISSION", e.message ?: "Location permission not granted")
            }
        }

        val lm = manager ?: throw BakeNativeModuleError("E_UNAVAILABLE", "LocationManager is unavailable")
        val hasFine = appContext?.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        val hasCoarse = appContext?.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        if (!hasFine && !hasCoarse) {
            throw BakeNativeModuleError("E_PERMISSION", "Location.onLocation requires location permission")
        }
        val provider = selectProvider(options?.accuracy) { p ->
            try {
                lm.isProviderEnabled(p)
            } catch (_: RuntimeException) {
                false
            }
        } ?: throw BakeNativeModuleError("E_UNAVAILABLE", "No enabled location provider is available")

        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                emit(toCoords(location))
            }

            @Deprecated("Deprecated in Android API")
            override fun onStatusChanged(p: String?, status: Int, extras: Bundle?) {}
            override fun onProviderEnabled(p: String) {}
            override fun onProviderDisabled(p: String) {}
        }

        mainHandler.post {
            try {
                lm.requestLocationUpdates(provider, minTimeMs, minDistanceM, listener, Looper.getMainLooper())
            } catch (_: SecurityException) {
            } catch (_: RuntimeException) {
            }
        }

        return BakeNativeSubscription {
            mainHandler.post {
                try {
                    lm.removeUpdates(listener)
                } catch (_: RuntimeException) {
                }
            }
        }
    }

    private fun validateOptions(options: LocationOptions?, method: String) {
        val dist = options?.distanceInterval
        if (dist != null && (!dist.isFinite() || dist < 0.0)) {
            throw BakeNativeModuleError(
                "E_ARGUMENT",
                "Location.$method: distanceInterval must be finite and >= 0",
            )
        }
        val timeMs = options?.timeIntervalMs
        if (timeMs != null && timeMs < 0L) {
            throw BakeNativeModuleError(
                "E_ARGUMENT",
                "Location.$method: timeIntervalMs must be >= 0",
            )
        }
    }

    private fun toCoords(loc: Location): LocationCoords = LocationCoords(
        latitude = loc.latitude,
        longitude = loc.longitude,
        altitude = if (loc.hasAltitude()) loc.altitude else null,
        accuracy = if (loc.hasAccuracy()) loc.accuracy.toDouble() else null,
        heading = if (loc.hasBearing()) loc.bearing.toDouble() else null,
        speed = if (loc.hasSpeed()) loc.speed.toDouble() else null,
        timestamp = loc.time.toDouble(),
    )

    companion object {
        internal fun selectProvider(
            accuracy: LocationAccuracy?,
            isEnabled: (String) -> Boolean,
        ): String? {
            val preferGps = accuracy == LocationAccuracy.HIGH || accuracy == LocationAccuracy.BEST
            val order = if (preferGps) {
                listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER)
            } else {
                listOf(LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER, LocationManager.PASSIVE_PROVIDER)
            }
            return order.firstOrNull(isEnabled)
        }
    }
}
