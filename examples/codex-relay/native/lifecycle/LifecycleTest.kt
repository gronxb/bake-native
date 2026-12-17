@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.lifecycle

import android.app.Activity
import android.content.ContextWrapper
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invoke
import com.bakenative.modules.subscribe
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner

/**
 * Lifecycle.kt's members as JS calls them (`invoke` / `subscribe`), driven by real Robolectric
 * Activity lifecycle transitions (`create -> start -> resume -> pause -> stop -> restart`).
 */
@RunWith(RobolectricTestRunner::class)
class LifecycleTest {
    @Test fun activityLifecycleTransitionsAndUnsubscribe() {
        val controller = Robolectric.buildActivity(Activity::class.java).create().start().resume()
        val m = LifecycleModule(ContextWrapper(controller.get()))
        assertEquals("active", m.invoke("getState"))

        val seen = mutableListOf<String>()
        val sub = m.subscribe("onStateChange") { v -> if (v is String) seen.add(v) }

        controller.pause()
        assertEquals("inactive", m.invoke("getState"))

        controller.stop()
        assertEquals("background", m.invoke("getState"))

        controller.start()
        assertEquals("inactive", m.invoke("getState"))

        controller.resume()
        assertEquals("active", m.invoke("getState"))

        sub.cancel()
        controller.pause()
        assertEquals("inactive", m.invoke("getState"))
        assertEquals(listOf("inactive", "background", "inactive", "active"), seen)
    }

    @Test fun excessArgumentFailsClosedWithEArgument() {
        val controller = Robolectric.buildActivity(Activity::class.java).setup()
        val m = LifecycleModule(controller.get())
        val err = assertThrows(BakeNativeModuleError::class.java) { m.invoke("getState", "extra") }
        assertEquals("E_ARGUMENT", err.code)
    }
}
