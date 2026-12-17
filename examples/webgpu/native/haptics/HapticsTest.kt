@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.haptics

import android.content.Context
import android.content.ContextWrapper
import android.os.VibrationEffect
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invoke
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * Haptics.kt's members as JS calls them (`invoke`), verifying predefined effect mapping,
 * graceful no-op when vibrator hardware or service is absent, and spec E_ARGUMENT enforcement.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class HapticsTest {
    private val context: Context = RuntimeEnvironment.getApplication()

    private fun code(block: () -> Unit) = assertThrows(BakeNativeModuleError::class.java, block).code

    @Test fun impactNotificationAndSelectionMapToPredefinedEffects() {
        val played = mutableListOf<Int>()
        val m = HapticsModule(null) { played += it }

        m.invoke("impact")
        m.invoke("impact", "light")
        m.invoke("impact", "soft")
        m.invoke("impact", "medium")
        m.invoke("impact", "rigid")
        m.invoke("impact", "heavy")
        m.invoke("notification")
        m.invoke("notification", "success")
        m.invoke("notification", "warning")
        m.invoke("notification", "error")
        m.invoke("selection")

        assertEquals(
            listOf(
                VibrationEffect.EFFECT_CLICK,
                VibrationEffect.EFFECT_TICK,
                VibrationEffect.EFFECT_TICK,
                VibrationEffect.EFFECT_CLICK,
                VibrationEffect.EFFECT_CLICK,
                VibrationEffect.EFFECT_HEAVY_CLICK,
                VibrationEffect.EFFECT_CLICK,
                VibrationEffect.EFFECT_CLICK,
                VibrationEffect.EFFECT_DOUBLE_CLICK,
                VibrationEffect.EFFECT_DOUBLE_CLICK,
                VibrationEffect.EFFECT_TICK,
            ),
            played,
        )
    }

    @Test fun missingVibratorOrContextIsASafeNoop() {
        val noContext = HapticsModule(null)
        noContext.invoke("impact", "heavy")
        noContext.invoke("notification", "error")
        noContext.invoke("selection")

        val noService = object : ContextWrapper(context) {
            @Suppress("DEPRECATION")
            override fun getSystemService(name: String): Any? =
                if (name == Context.VIBRATOR_MANAGER_SERVICE || name == Context.VIBRATOR_SERVICE) null
                else super.getSystemService(name)
        }
        val mod = HapticsModule(noService)
        mod.invoke("impact", "light")
        mod.invoke("notification", "warning")
        mod.invoke("selection")
    }

    @Test fun systemVibratorPathRunsWithoutThrowing() {
        val mod = HapticsModule(context)
        mod.invoke("impact", "medium")
        mod.invoke("notification", "success")
        mod.invoke("selection")
    }

    @Test fun badArgumentsFailClosed() {
        val m = HapticsModule(null) {}
        assertEquals("E_ARGUMENT", code { m.invoke("impact", "extreme") })
        assertEquals("E_ARGUMENT", code { m.invoke("impact", 123) })
        assertEquals("E_ARGUMENT", code { m.invoke("impact", "light", "extra") })
        assertEquals("E_ARGUMENT", code { m.invoke("notification", "info") })
        assertEquals("E_ARGUMENT", code { m.invoke("notification", false) })
        assertEquals("E_ARGUMENT", code { m.invoke("selection", "extra") })
    }
}
