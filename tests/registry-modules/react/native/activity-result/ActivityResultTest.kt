@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.activityresult

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invokeAsync
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * ActivityResult.kt's members as JS calls them (`invokeAsync`), over Robolectric intents,
 * injectable launcher, URL/redirect validation, and auth redirect settlement.
 */
@RunWith(RobolectricTestRunner::class)
class ActivityResultTest {
    private fun code(block: () -> Unit): String =
        assertThrows(BakeNativeModuleError::class.java) { block() }.code

    @Test fun urlRedirectAndOptionValidationFailClosed() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val m = ActivityResultModule(activity, launcher = null) { it() }

        for (badUrl in listOf("", "http:foo", "http://", "javascript:alert(1)", "file:///etc/passwd", "https://example.com/a b")) {
            assertEquals("E_ARGUMENT", code { m.invokeAsync("openBrowser", badUrl) })
            assertEquals("E_ARGUMENT", code { m.invokeAsync("openAuthSession", badUrl, "myapp://cb") })
        }
        for (badRedirect in listOf("", "no-scheme", "javascript:alert(1)", "data:text/html,hi", "blob:https://x/1", "about:blank", "123bad://x", "myapp://a b")) {
            assertEquals("E_ARGUMENT", code { m.invokeAsync("openAuthSession", "https://auth.example/login", badRedirect) })
        }

        assertEquals("E_ARGUMENT", code { m.invokeAsync("pickMedia", mapOf("selectionLimit" to 0)) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("pickMedia", mapOf("quality" to 1.5)) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("captureMedia", mapOf("quality" to -0.1)) })
    }

    @Test fun withoutActivityAndNoLauncherFailsClosedWithEUnavailable() {
        val app = RuntimeEnvironment.getApplication()
        val m = ActivityResultModule(app, launcher = null) { it() }
        assertEquals("E_UNAVAILABLE", code { m.invokeAsync("pickMedia") })
        assertEquals("E_UNAVAILABLE", code { m.invokeAsync("captureMedia") })
        assertEquals("E_UNAVAILABLE", code { m.invokeAsync("pickDocument") })
    }

    @Test fun pickMediaCaptureAndPickDocumentWithLauncher() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val sampleFile = File(activity.cacheDir, "sample.txt").apply { writeText("hello-doc") }
        val sampleUri = Uri.fromFile(sampleFile)

        // Multi-select media with selectionLimit = 1 truncates to 1 asset
        val clipIntent = Intent().apply {
            clipData = ClipData.newRawUri("media", Uri.parse("content://media/1")).apply {
                addItem(ClipData.Item(Uri.parse("content://media/2")))
            }
        }
        val m = ActivityResultModule(activity, launcher = { intent ->
            when (intent.action) {
                Intent.ACTION_OPEN_DOCUMENT -> Pair(Activity.RESULT_OK, Intent().setData(sampleUri))
                else -> Pair(Activity.RESULT_OK, clipIntent)
            }
        }) { it() }

        @Suppress("UNCHECKED_CAST")
        val media = m.invokeAsync(
            "pickMedia",
            mapOf("kind" to "images", "multiple" to true, "selectionLimit" to 1, "quality" to 0.8),
        ) as Map<String, Any?>
        assertEquals(false, media["canceled"])
        assertEquals(1, (media["assets"] as List<*>).size)

        @Suppress("UNCHECKED_CAST")
        val doc = m.invokeAsync(
            "pickDocument",
            mapOf("mimeTypes" to listOf("text/plain"), "copyToCache" to true),
        ) as Map<String, Any?>
        assertEquals(false, doc["canceled"])
        @Suppress("UNCHECKED_CAST")
        val firstDoc = (doc["assets"] as List<Map<String, Any?>>).first()
        assertTrue((firstDoc["uri"] as String).startsWith("file://${activity.cacheDir}/"))
        assertEquals(9.0, firstDoc["size"])

        // Canceled picker returns canceled = true
        val cancelMod = ActivityResultModule(activity, launcher = { Pair(Activity.RESULT_CANCELED, null) }) { it() }
        @Suppress("UNCHECKED_CAST")
        val canceled = cancelMod.invokeAsync("captureMedia", mapOf("kind" to "photo", "camera" to "front")) as Map<String, Any?>
        assertEquals(true, canceled["canceled"])
        assertEquals(emptyList<Any?>(), canceled["assets"])
    }

    @Test fun openBrowserAndAuthSessionSettlement() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val m = ActivityResultModule(activity, launcher = null) { it() }

        @Suppress("UNCHECKED_CAST")
        val browser = m.invokeAsync("openBrowser", "https://bake-native.com", mapOf("toolbarColor" to "#112233")) as Map<String, Any?>
        assertEquals("opened", browser["type"])

        val exec = Executors.newSingleThreadExecutor()
        try {
            val future = exec.submit<Any?> {
                m.invokeAsync("openAuthSession", "https://auth.example/login", "myapp://cb")
            }
            // Wait briefly for pendingAuth to register, then settle via onAuthRedirect
            var settled = false
            for (i in 0 until 50) {
                if (ActivityResultModule.onAuthRedirect("myapp://cb?code=ok")) {
                    settled = true
                    break
                }
                Thread.sleep(20)
            }
            assertTrue("expected pendingAuth to be settled", settled)
            @Suppress("UNCHECKED_CAST")
            val auth = future.get(5, TimeUnit.SECONDS) as Map<String, Any?>
            assertEquals("success", auth["type"])
            assertEquals("myapp://cb?code=ok", auth["url"])
        } finally {
            exec.shutdownNow()
        }
    }
}
