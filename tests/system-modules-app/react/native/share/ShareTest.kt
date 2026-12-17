@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.share

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invokeAsync
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * Share.kt's members as JS calls them (`invokeAsync`), replacing `start` and `post` so no real
 * Android chooser activity launches during JVM tests.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ShareTest {
    private val appContext: Context = RuntimeEnvironment.getApplication()

    private fun code(block: () -> Unit) = assertThrows(BakeNativeModuleError::class.java, block).code

    @Test fun sharesTextUrlAndTitleThroughChooserIntent() {
        var launchedContext: Context? = null
        var launchedIntent: Intent? = null
        val m = ShareModule(
            context = appContext,
            start = { c, i ->
                launchedContext = c
                launchedIntent = i
            },
            post = { it.run() },
        )

        @Suppress("UNCHECKED_CAST")
        val out = m.invokeAsync(
            "share",
            mapOf("title" to "BakeNative", "text" to "Look", "url" to "https://bake-native.com/docs"),
        ) as Map<String, Any?>

        assertEquals("shared", out["action"])
        assertNotNull(launchedContext)
        val chooser = launchedIntent!!
        assertEquals(Intent.ACTION_CHOOSER, chooser.action)
        // Non-Activity context must receive FLAG_ACTIVITY_NEW_TASK.
        assertTrue((chooser.flags and Intent.FLAG_ACTIVITY_NEW_TASK) != 0)
        assertEquals("BakeNative", chooser.getCharSequenceExtra(Intent.EXTRA_TITLE))

        @Suppress("DEPRECATION")
        val target = chooser.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)!!
        assertEquals(Intent.ACTION_SEND, target.action)
        assertEquals("text/plain", target.type)
        assertEquals("Look\nhttps://bake-native.com/docs", target.getStringExtra(Intent.EXTRA_TEXT))
        assertEquals("BakeNative", target.getStringExtra(Intent.EXTRA_SUBJECT))
        assertEquals("BakeNative", target.getStringExtra(Intent.EXTRA_TITLE))
    }

    @Test fun activityContextDoesNotAddNewTaskFlag() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().get()
        var launchedContext: Context? = null
        var launchedIntent: Intent? = null
        val m = ShareModule(
            context = activity,
            start = { c, i ->
                launchedContext = c
                launchedIntent = i
            },
            post = { it.run() },
        )

        m.invokeAsync("share", mapOf("text" to "hi"))
        assertEquals(activity, launchedContext)
        assertEquals(0, launchedIntent!!.flags and Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    @Test fun mapsActivityNotFoundAndRuntimeFailuresToErrorCodes() {
        val noApp = ShareModule(appContext, start = { _, _ -> throw ActivityNotFoundException("none") }, post = { it.run() })
        assertEquals("E_UNAVAILABLE", code { noApp.invokeAsync("share", mapOf("text" to "x")) })

        val failed = ShareModule(appContext, start = { _, _ -> throw SecurityException("blocked") }, post = { it.run() })
        assertEquals("E_FAILED", code { failed.invokeAsync("share", mapOf("text" to "x")) })
    }

    @Test fun emptyPayloadInvalidUrlAndBadArgumentsFailClosed() {
        var started = false
        val m = ShareModule(appContext, start = { _, _ -> started = true }, post = { it.run() })

        assertEquals("E_ARGUMENT", code { m.invokeAsync("share", emptyMap<String, Any?>()) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("share", mapOf("title" to "Only title")) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("share", mapOf("text" to "", "url" to "")) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("share", mapOf("url" to "/relative")) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("share", mapOf("text" to "hi", "url" to "not a url")) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("share", mapOf("url" to "https://")) })

        // Spec-level type mismatches
        assertEquals("E_ARGUMENT", code { m.invokeAsync("share") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("share", "plain") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("share", mapOf("url" to 5)) })
        assertTrue(!started)
    }
}
