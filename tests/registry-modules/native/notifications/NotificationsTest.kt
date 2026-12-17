@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.notifications

import com.bakenative.generated.LocalNotificationRequest
import com.bakenative.generated.NotificationPayload
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invokeAsync
import com.bakenative.modules.subscribe
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Notifications.kt's members as JS calls them (`invokeAsync`, `subscribe`), over a fake backend
 * standing in for Android NotificationManager so permission, availability, scheduling, badge,
 * push token, and event paths run deterministically on the JVM.
 */
class NotificationsTest {
    class FakeBackend(
        override var hasManager: Boolean = true,
        override var hasPostPermission: Boolean = true,
        override var appId: String = "com.example.app",
        override var installationId: String = "install-123",
    ) : NotificationsModule.Backend {
        val posted = CopyOnWriteArrayList<Pair<String, String>>()
        val cancelled = CopyOnWriteArrayList<String>()
        var cancelAllCount = 0

        override fun post(id: String, title: String, request: LocalNotificationRequest) {
            posted += id to title
        }

        override fun cancel(id: String) {
            cancelled += id
        }

        override fun cancelAll() {
            cancelAllCount += 1
        }
    }

    private fun code(block: () -> Unit) = assertThrows(BakeNativeModuleError::class.java) { block() }.code

    @Before fun resetBefore() {
        NotificationsModule.resetForTests()
    }

    @After fun resetAfter() {
        NotificationsModule.resetForTests()
    }

    @Test fun scheduleImmediateCancelAndBadgeCount() {
        val backend = FakeBackend()
        val m = NotificationsModule(null, backend)
        val received = CopyOnWriteArrayList<Any?>()
        val sub = m.subscribe("onReceive") { received += it }

        val id = m.invokeAsync(
            "scheduleLocal",
            mapOf(
                "id" to "n-1",
                "title" to "  Hello  ",
                "body" to "World",
                "badge" to 3,
                "data" to mapOf("k" to "v"),
            ),
        )
        assertEquals("n-1", id)
        assertEquals(listOf("n-1" to "Hello"), backend.posted)
        assertEquals(3.0, m.invokeAsync("getBadgeCount"))
        assertEquals(1, received.size)

        @Suppress("UNCHECKED_CAST")
        val payload = received[0] as Map<String, Any?>
        assertEquals("n-1", payload["id"])
        assertEquals("Hello", payload["title"])
        assertEquals("World", payload["body"])
        assertEquals(mapOf("k" to "v"), payload["data"])

        sub.cancel()
        m.invokeAsync("cancel", "n-1")
        m.invokeAsync("cancelAll")
        assertEquals(listOf("n-1"), backend.cancelled)
        assertEquals(1, backend.cancelAllCount)

        m.invokeAsync("setBadgeCount", 0)
        assertEquals(0.0, m.invokeAsync("getBadgeCount"))
    }

    @Test fun delayedScheduleFiresAndCanBeCancelled() {
        val backend = FakeBackend()
        val m = NotificationsModule(null, backend)
        val latch = CountDownLatch(1)
        val sub = m.subscribe("onReceive") { latch.countDown() }

        val cancelId = m.invokeAsync(
            "scheduleLocal",
            mapOf("id" to "drop-me", "title" to "Dropped", "delaySeconds" to 0.25),
        ) as String
        m.invokeAsync("cancel", cancelId)

        m.invokeAsync(
            "scheduleLocal",
            mapOf("id" to "fire-me", "title" to "Fired", "delaySeconds" to 0.03),
        )
        assertTrue(latch.await(3, TimeUnit.SECONDS))
        sub.cancel()
        assertEquals(listOf("fire-me" to "Fired"), backend.posted)
    }

    @Test fun missingManagerAndMissingPermissionFailClosed() {
        val noMgr = NotificationsModule(null, FakeBackend(hasManager = false))
        assertEquals("E_UNAVAILABLE", code { noMgr.invokeAsync("scheduleLocal", mapOf("title" to "Hi")) })

        val noPerm = NotificationsModule(null, FakeBackend(hasPostPermission = false))
        assertEquals("E_PERMISSION", code { noPerm.invokeAsync("scheduleLocal", mapOf("title" to "Hi")) })
    }

    @Test fun tokensDevicePushTokenAndInitialResponse() {
        val backend = FakeBackend()
        val m = NotificationsModule(null, backend)
        assertNull(m.invokeAsync("getPushToken"))
        assertNull(m.invokeAsync("getDevicePushToken"))

        val rotated = CopyOnWriteArrayList<Any?>()
        val tokSub = m.subscribe("onTokenChange") { rotated += it }

        NotificationsModule.tokenProvider = { "fcm-token-1" }
        @Suppress("UNCHECKED_CAST")
        val device = m.invokeAsync("getDevicePushToken") as Map<String, Any?>
        assertEquals("fcm", device["transport"])
        assertEquals("fcm-token-1", device["data"])
        assertEquals("install-123", device["installationId"])
        assertEquals("com.example.app", device["appId"])
        assertEquals(false, device["development"])
        assertEquals("fcm-token-1", m.invokeAsync("getPushToken"))
        assertTrue(rotated.isEmpty())

        NotificationsModule.setPushToken("fcm-token-2")
        assertEquals(listOf("fcm-token-2"), rotated)
        tokSub.cancel()

        // Tap before subscriber -> buffered in getInitialResponse (consume-once)
        NotificationsModule.dispatchResponse(NotificationPayload("cold-1", "Tap", null, null))
        @Suppress("UNCHECKED_CAST")
        val initial = m.invokeAsync("getInitialResponse") as Map<String, Any?>
        assertNotNull(initial)
        assertEquals("cold-1", initial["id"])
        assertNull(m.invokeAsync("getInitialResponse"))

        val liveResponses = CopyOnWriteArrayList<Any?>()
        val respSub = m.subscribe("onResponse") { liveResponses += it }
        NotificationsModule.dispatchResponse(NotificationPayload("live-1", "Live", null, null))
        respSub.cancel()
        assertEquals(1, liveResponses.size)
        assertNull(m.invokeAsync("getInitialResponse"))
    }

    @Test fun badArgumentsFailClosed() {
        val m = NotificationsModule(null, FakeBackend())
        assertEquals("E_ARGUMENT", code { m.invokeAsync("scheduleLocal", mapOf("title" to "   ")) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("scheduleLocal", mapOf("title" to "ok", "delaySeconds" to -1.0)) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("scheduleLocal", mapOf("title" to "ok", "delaySeconds" to Double.NaN)) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("scheduleLocal", mapOf("title" to "ok", "badge" to -1)) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("setBadgeCount", -2) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("cancel", 123) })
    }
}
