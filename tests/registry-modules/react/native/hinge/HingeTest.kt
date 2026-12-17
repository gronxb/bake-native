@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.hinge

import android.app.Activity
import androidx.window.layout.FoldingFeature
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invoke
import com.bakenative.modules.subscribe
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * Tests for Hinge.kt via JS-facing `invoke` / `subscribe` and deterministic sensor/posture transitions.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class HingeTest {
    @Test fun availabilityAndInitialNullState() {
        val m = HingeModule(RuntimeEnvironment.getApplication())
        assertEquals(true, m.invoke("isAvailable"))
        assertNull(m.invoke("getState"))
    }

    @Test fun angleClampingDeduplicationAndNonFiniteRejection() {
        val m = HingeModule(RuntimeEnvironment.getApplication())
        val seen = mutableListOf<Any?>()
        val sub = m.subscribe("onChange") { seen.add(it) }

        m.handleAngle(-15.0)
        m.handleAngle(0.0) // duplicate after clamp -> ignored
        m.handleAngle(Double.NaN) // non-finite -> ignored
        m.handleAngle(Double.POSITIVE_INFINITY) // non-finite -> ignored
        m.handleAngle(Double.NEGATIVE_INFINITY) // non-finite -> ignored
        m.handleAngle(92.5)
        m.handleAngle(240.0) // clamped to 180.0

        assertEquals(3, seen.size)
        assertEquals(mapOf("angle" to 0.0, "status" to "unknown"), seen[0])
        assertEquals(mapOf("angle" to 92.5, "status" to "unknown"), seen[1])
        assertEquals(mapOf("angle" to 180.0, "status" to "unknown"), seen[2])
        assertEquals(mapOf("angle" to 180.0, "status" to "unknown"), m.invoke("getState"))

        sub.cancel()
        sub.cancel() // idempotent
        m.handleAngle(45.0)
        assertEquals(3, seen.size)
    }

    @Test fun foldStateUpdatesStatusAndPauseClearsSample() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().get()
        val m = HingeModule(activity)
        val seen = mutableListOf<Any?>()
        val sub = m.subscribe("onChange") { seen.add(it) }

        // Status change before any angle sample stays null and does not emit duplicate null.
        m.handleFoldState(FoldingFeature.State.HALF_OPENED)
        assertEquals(0, seen.size)

        // First angle inherits current HALF_OPENED status.
        m.handleAngle(110.0)
        assertEquals(listOf<Any?>(mapOf("angle" to 110.0, "status" to "partiallyOpen")), seen)

        // Transitioning to FLAT republishes updated status with same angle.
        m.handleFoldState(FoldingFeature.State.FLAT)
        assertEquals(mapOf("angle" to 110.0, "status" to "fullyOpen"), seen.last())

        // Pausing clears reading and notifies active subscribers with null.
        m.onActivityPaused(activity)
        assertNull(seen.last())
        assertNull(m.invoke("getState"))

        // Destroying clears listeners so subsequent samples emit nothing.
        m.onActivityDestroyed(activity)
        val countAfterDestroy = seen.size
        m.handleAngle(90.0)
        assertEquals(countAfterDestroy, seen.size)
        sub.cancel()
    }

    @Test fun duplicateListenerReferenceDoubleCancelDoesNotDropOtherSubscription() {
        val m = HingeModule(RuntimeEnvironment.getApplication())
        val seen = mutableListOf<Any?>()
        val emit: (Any?) -> Unit = { seen.add(it) }
        val sub1 = m.subscribe("onChange", emit)
        val sub2 = m.subscribe("onChange", emit)

        sub1.cancel()
        sub1.cancel() // must not remove sub2
        m.handleAngle(75.0)
        assertEquals(1, seen.size)
        assertEquals(mapOf("angle" to 75.0, "status" to "unknown"), seen[0])

        sub2.cancel()
    }

    @Test fun unknownAndInvalidCallsFailClosed() {
        val m = HingeModule(RuntimeEnvironment.getApplication())
        assertEquals("E_UNKNOWN_FUNCTION", assertThrows(BakeNativeModuleError::class.java) { m.invoke("nope") }.code)
        assertEquals("E_NATIVE", assertThrows(BakeNativeModuleError::class.java) { m.invoke("onChange") }.code)
        assertEquals("E_NATIVE", assertThrows(BakeNativeModuleError::class.java) { m.subscribe("getState") {} }.code)
        assertEquals("E_ARGUMENT", assertThrows(BakeNativeModuleError::class.java) { m.invoke("isAvailable", true) }.code)
        assertEquals("E_ARGUMENT", assertThrows(BakeNativeModuleError::class.java) { m.invoke("getState", 1) }.code)
    }
}
