@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.linking

import android.content.ContextWrapper
import android.content.Intent
import android.provider.Settings
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invoke
import com.bakenative.modules.invokeAsync
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

/** Linking.kt's URL validation, intent choices, and fail-closed contracts without a device. */
class LinkingTest {
    private fun code(block: () -> Unit) = assertThrows(BakeNativeModuleError::class.java, block).code

    @Test fun settingsActions() {
        assertEquals(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, LinkingModule.settingsAction(notifications = false))
        assertEquals(Settings.ACTION_APP_NOTIFICATION_SETTINGS, LinkingModule.settingsAction(notifications = true))
        assertEquals("android.settings.APPLICATION_DETAILS_SETTINGS", LinkingModule.settingsAction(notifications = false))
        assertEquals("android.settings.APP_NOTIFICATION_SETTINGS", LinkingModule.settingsAction(notifications = true))
    }

    @Test fun settingsIntentStartsNewTask() {
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK, LinkingModule.settingsIntentFlags())
    }

    @Test fun refusedAndRelativeURLs() {
        val bad = listOf(
            "javascript:alert(1)",
            "JavaScript:void(0)",
            "DATA:text/plain,x",
            "blob:https://example.com/1",
            "about:blank",
            "file:///a.txt",
            "FILE:///a.txt",
            "ABOUT:srcdoc",
            "/relative",
            "example.com/path",
            "",
            " https://example.com",
            "https://example.com/a b",
            "https://example.com/\r\nfoo",
            "https://example.com/\tbar",
            "https://example.com/\u0000baz",
            "123:bad-scheme",
        )
        for (url in bad) {
            assertEquals(url, "E_ARGUMENT", code { LinkingModule.validateURL(url) })
            assertEquals(url, "E_ARGUMENT", code { LinkingModule.viewIntent(url) })
        }
    }

    @Test fun validSchemesAreNormalized() {
        assertEquals("https", LinkingModule.validateURL("HTTPS://bake-native.com/docs"))
        assertEquals("mailto", LinkingModule.validateURL("mailto:hi@example.com"))
        assertEquals("tel", LinkingModule.validateURL("tel:+15551234567"))
        assertEquals("my-app+1.0", LinkingModule.validateURL("my-app+1.0://open"))
    }

    @Test fun noLaunchIntentNoInitialURL() {
        assertNull(LinkingModule.launchURL(null))
        // A ContextWrapper with null baseContext must not throw NPE during construction or initialURL reads.
        val m = LinkingModule(ContextWrapper(null))
        assertNull(m.invokeAsync("getInitialURL"))
        assertNull(m.invoke("getInitialURLSync"))
    }

    @Test fun specInvocationFailsClosedOnBadArgsAndRefusedURLs() {
        val m = LinkingModule(ContextWrapper(null))
        assertEquals("E_ARGUMENT", code { m.invokeAsync("openURL", "javascript:alert(1)") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("openURL", "/relative") })
        assertEquals(false, m.invokeAsync("canOpenURL", "javascript:alert(1)"))
        assertEquals(false, m.invokeAsync("canOpenURL", "/relative"))
        assertEquals("E_ARGUMENT", code { m.invokeAsync("openURL") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("openURL", 123) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("canOpenURL", 123) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("getInitialURL", "extra") })
        assertEquals("E_ARGUMENT", code { m.invoke("getInitialURLSync", "extra") })
        assertEquals("E_NATIVE", code { m.invoke("openURL", "https://bake-native.com") })
        assertEquals("E_NATIVE", code { m.invokeAsync("getInitialURLSync") })
        assertEquals("E_UNKNOWN_FUNCTION", code { m.invoke("noSuchMember") })
    }
}
