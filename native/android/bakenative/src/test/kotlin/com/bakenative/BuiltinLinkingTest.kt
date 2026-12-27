package com.bakenative

import android.app.Application
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** The `Linking` of every Android host, for an app that installs no copy of the module. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BuiltinLinkingTest {
    private val app: Application = RuntimeEnvironment.getApplication()
    private val host = BakeViewHost(
        context = app,
        onDispatchEvent = { _, _, _, _ -> },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )

    @Test
    fun refusedLinksReachNoApp() {
        for (link in listOf("javascript:void(0)", "data:text/plain,a", "blob:a", "about:blank", "file:///a.txt", "FILE:///a.txt")) {
            assertEquals(link, false, host.invokeModule("Linking", "canOpenURL", listOf(link)))
            val error = assertThrows(link, IllegalStateException::class.java) {
                host.invokeModule("Linking", "openURL", listOf(link))
            }
            assertEquals("E_ARGUMENT: refused URL scheme: $link", error.message)
            assertNull(link, shadowOf(app).nextStartedActivity)
        }
    }

    @Test
    fun aLinkWithoutASchemeIsAnArgumentError() {
        for (link in listOf("", "example.com", "/a", "-a")) {
            val error = assertThrows(link, IllegalStateException::class.java) {
                host.invokeModule("Linking", "openURL", listOf(link))
            }
            assertEquals("E_ARGUMENT: invalid URL: $link", error.message)
            assertNull(link, shadowOf(app).nextStartedActivity)
        }
    }

    @Test
    fun aLinkThatNoAppOpensIsUnavailable() {
        // Like a device: starting an activity that no app has is an error.
        shadowOf(app).checkActivities(true)
        val error = assertThrows(IllegalStateException::class.java) {
            host.invokeModule("Linking", "openURL", listOf("shop://cart/7"))
        }
        assertEquals("E_UNAVAILABLE: no app opens shop://cart/7", error.message)
    }

    @Test
    fun aWebLinkReachesTheSystem() {
        host.invokeModule("Linking", "openURL", listOf("https://example.com/?a=1&b=2"))
        assertEquals("https://example.com/?a=1&b=2", shadowOf(app).nextStartedActivity.dataString)
    }
}
