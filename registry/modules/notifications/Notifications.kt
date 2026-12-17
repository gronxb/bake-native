// Notifications on Android: platform NotificationManager, NotificationChannel, and
// Notification.Builder (API 29+). Spec: Notifications.native.ts next to this file. Copied into
// the app by `bake add notifications` (registry/modules/notifications); the app owns it.
//
// Add `<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />` on Android 13+.
package bakenative.app.notifications

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import com.bakenative.generated.DevicePushToken
import com.bakenative.generated.LocalNotificationRequest
import com.bakenative.generated.NotificationPayload
import com.bakenative.generated.NotificationsSpec
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.BakeNativeSubscription
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/** `native.Notifications`. `context`: the view's context. `backend` replaces Android NotificationManager in tests. */
class NotificationsModule(
    context: Context?,
    private val backend: Backend? = null,
) : NotificationsSpec() {
    /** Injectable notification platform backend for JVM unit tests. */
    interface Backend {
        val hasManager: Boolean
        val hasPostPermission: Boolean
        val appId: String
        val installationId: String
        fun post(id: String, title: String, request: LocalNotificationRequest)
        fun cancel(id: String)
        fun cancelAll()
    }

    private val appContext: Context? = context?.applicationContext ?: context
    private val manager: NotificationManager? =
        appContext?.getSystemService(NotificationManager::class.java)
    private val scheduler = Executors.newSingleThreadScheduledExecutor { r ->
        Thread(r, "bakenative-notifications").apply { isDaemon = true }
    }
    private val pending = ConcurrentHashMap<String, ScheduledFuture<*>>()

    override suspend fun scheduleLocal(request: LocalNotificationRequest): String {
        val title = request.title.trim()
        if (title.isEmpty()) {
            throw BakeNativeModuleError("E_ARGUMENT", "Notifications.scheduleLocal: title must not be empty")
        }
        val delaySeconds = request.delaySeconds ?: 0.0
        if (!delaySeconds.isFinite() || delaySeconds < 0.0) {
            throw BakeNativeModuleError(
                "E_ARGUMENT",
                "Notifications.scheduleLocal: delaySeconds must be finite and >= 0",
            )
        }
        val badge = request.badge
        if (badge != null && badge < 0L) {
            throw BakeNativeModuleError("E_ARGUMENT", "Notifications.scheduleLocal: badge must be >= 0")
        }
        if (backend != null) {
            if (!backend.hasManager) {
                throw BakeNativeModuleError("E_UNAVAILABLE", "NotificationManager is unavailable")
            }
            if (!backend.hasPostPermission) {
                throw BakeNativeModuleError(
                    "E_PERMISSION",
                    "Notifications.scheduleLocal requires android.permission.POST_NOTIFICATIONS",
                )
            }
        } else {
            val nm = manager ?: throw BakeNativeModuleError("E_UNAVAILABLE", "NotificationManager is unavailable")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val granted = appContext?.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
                    PackageManager.PERMISSION_GRANTED
                if (!granted) {
                    throw BakeNativeModuleError(
                        "E_PERMISSION",
                        "Notifications.scheduleLocal requires android.permission.POST_NOTIFICATIONS",
                    )
                }
            }
            ensureChannel(nm)
        }
        val id = request.id?.takeIf { it.isNotEmpty() } ?: UUID.randomUUID().toString()
        val delayMs = (delaySeconds * 1000.0).toLong()

        pending.remove(id)?.cancel(false)
        if (delayMs > 0L) {
            val deliver = Runnable {
                pending.remove(id)
                try {
                    deliverNotification(id, title, request)
                } catch (_: BakeNativeModuleError) {
                    // Permission revoked between schedule and fire time.
                }
            }
            pending[id] = scheduler.schedule(deliver, delayMs, TimeUnit.MILLISECONDS)
        } else {
            deliverNotification(id, title, request)
        }
        return id
    }

    override suspend fun cancel(id: String) {
        pending.remove(id)?.cancel(false)
        if (backend != null) {
            backend.cancel(id)
        } else {
            manager?.cancel(id, id.hashCode())
        }
    }

    override suspend fun cancelAll() {
        for ((_, future) in pending) {
            future.cancel(false)
        }
        pending.clear()
        if (backend != null) {
            backend.cancelAll()
        } else {
            manager?.cancelAll()
        }
    }

    override suspend fun getBadgeCount(): Long = badgeCount.get().toLong()

    override suspend fun setBadgeCount(count: Long) {
        if (count < 0L) {
            throw BakeNativeModuleError("E_ARGUMENT", "Notifications.setBadgeCount: count must be >= 0")
        }
        badgeCount.set(count.coerceAtMost(Int.MAX_VALUE.toLong()).toInt())
    }

    override suspend fun getPushToken(): String? = pushToken

    override suspend fun getDevicePushToken(): DevicePushToken? {
        val token = tokenProvider?.invoke() ?: pushToken ?: return null
        setPushToken(token)
        val installId = backend?.installationId ?: appContext?.let { installationId(it) } ?: return null
        val appId = backend?.appId ?: appContext?.packageName ?: return null
        return DevicePushToken("fcm", token, installId, appId, false)
    }

    override fun onTokenChange(emit: (String) -> Unit): BakeNativeSubscription {
        val key = UUID.randomUUID()
        tokenListeners[key] = emit
        return BakeNativeSubscription { tokenListeners.remove(key) }
    }

    override suspend fun getInitialResponse(): NotificationPayload? = synchronized(responseListeners) {
        pendingResponse.also { pendingResponse = null }
    }

    override fun onReceive(emit: (NotificationPayload) -> Unit): BakeNativeSubscription {
        val key = UUID.randomUUID()
        receiveListeners[key] = emit
        return BakeNativeSubscription {
            receiveListeners.remove(key)
        }
    }

    override fun onResponse(emit: (NotificationPayload) -> Unit): BakeNativeSubscription {
        val key = UUID.randomUUID()
        synchronized(responseListeners) { responseListeners[key] = emit }
        return BakeNativeSubscription {
            synchronized(responseListeners) { responseListeners.remove(key) }
        }
    }

    private fun deliverNotification(id: String, title: String, request: LocalNotificationRequest) {
        if (backend != null) {
            request.badge?.let {
                badgeCount.set(it.coerceAtMost(Int.MAX_VALUE.toLong()).toInt())
            }
            try {
                backend.post(id, title, request)
                dispatchReceive(
                    NotificationPayload(
                        id = id,
                        title = title,
                        body = request.body,
                        data = request.data,
                    )
                )
            } catch (e: SecurityException) {
                throw BakeNativeModuleError(
                    "E_PERMISSION",
                    e.message ?: "Notifications requires android.permission.POST_NOTIFICATIONS",
                )
            }
            return
        }
        val nm = manager ?: throw BakeNativeModuleError("E_UNAVAILABLE", "NotificationManager is unavailable")
        postNotification(nm, id, title, request)
    }

    private fun ensureChannel(nm: NotificationManager) {
        if (nm.getNotificationChannel(DEFAULT_CHANNEL_ID) == null) {
            val channel = NotificationChannel(
                DEFAULT_CHANNEL_ID,
                "Default",
                NotificationManager.IMPORTANCE_DEFAULT,
            )
            nm.createNotificationChannel(channel)
        }
    }

    private fun postNotification(
        nm: NotificationManager,
        id: String,
        title: String,
        request: LocalNotificationRequest,
    ) {
        val ctx = appContext ?: throw BakeNativeModuleError("E_UNAVAILABLE", "NotificationManager is unavailable")
        val extras = Bundle()
        request.data?.forEach { (k, v) -> extras.putString(k, v) }
        val builder = Notification.Builder(ctx, DEFAULT_CHANNEL_ID)
            .setContentTitle(title)
            .setSmallIcon(ctx.applicationInfo.icon)
            .setAutoCancel(true)
            .addExtras(extras)
        request.body?.let { builder.setContentText(it) }
        request.badge?.let {
            val next = it.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
            badgeCount.set(next)
            builder.setNumber(next)
        }
        try {
            nm.notify(id, id.hashCode(), builder.build())
            dispatchReceive(
                NotificationPayload(
                    id = id,
                    title = title,
                    body = request.body,
                    data = request.data,
                )
            )
        } catch (e: SecurityException) {
            throw BakeNativeModuleError(
                "E_PERMISSION",
                e.message ?: "Notifications requires android.permission.POST_NOTIFICATIONS",
            )
        }
    }

    companion object {
        private const val DEFAULT_CHANNEL_ID = "bakenative.default"
        private val badgeCount = AtomicInteger(0)
        @Volatile private var pushToken: String? = null
        private val receiveListeners = ConcurrentHashMap<UUID, (NotificationPayload) -> Unit>()
        private val responseListeners = ConcurrentHashMap<UUID, (NotificationPayload) -> Unit>()

        private var pendingResponse: NotificationPayload? = null
        private val tokenListeners = ConcurrentHashMap<UUID, (String) -> Unit>()
        @Volatile var tokenProvider: (suspend () -> String)? = null

        internal fun resetForTests() {
            badgeCount.set(0)
            pushToken = null
            tokenProvider = null
            receiveListeners.clear()
            synchronized(responseListeners) {
                responseListeners.clear()
                pendingResponse = null
            }
            tokenListeners.clear()
        }

        @Synchronized private fun installationId(context: Context): String {
            val prefs = context.getSharedPreferences("bakenative.push", Context.MODE_PRIVATE)
            return prefs.getString("installation", null) ?: UUID.randomUUID().toString().also {
                prefs.edit().putString("installation", it).apply()
            }
        }

        /** Stores the FCM/push token supplied by the host app's messaging service. */
        fun setPushToken(token: String?) {
            val previous = pushToken
            pushToken = token
            if (token != null && previous != null && token != previous) {
                tokenListeners.values.forEach { it(token) }
            }
        }

        /** Forwards an incoming notification to active JS `onReceive` listeners. */
        fun dispatchReceive(payload: NotificationPayload) {
            receiveListeners.values.forEach { it(payload) }
        }

        /** Forwards a tapped notification to active JS `onResponse` listeners. */
        fun dispatchResponse(payload: NotificationPayload) {
            val listeners = synchronized(responseListeners) {
                if (responseListeners.isEmpty()) pendingResponse = payload
                responseListeners.values.toList()
            }
            listeners.forEach { it(payload) }
        }
    }
}
