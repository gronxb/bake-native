package bakenative.app.linking

import android.content.Intent
import android.provider.Settings
import com.bakenative.modules.BakeNativeModuleError
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

/** Linking.kt's intent choices, without a device (JVM unit test: Intent itself is a stub here). */
class LinkingTest {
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
        for (url in listOf("javascript:alert(1)", "DATA:text/plain,x", "blob:x", "about:blank", "/relative", "")) {
            val e = assertThrows(url, BakeNativeModuleError::class.java) { LinkingModule.viewIntent(url) }
            assertEquals("E_ARGUMENT", e.code)
        }
    }

    @Test fun noLaunchIntentNoInitialURL() {
        assertNull(LinkingModule.launchURL(null))
    }
}
