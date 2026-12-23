@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.haptics

import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ApplicationInfo
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invoke
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLog
import org.robolectric.shadows.ShadowVibrator
import org.robolectric.util.ReflectionHelpers

/**
 * Haptics.kt's members as JS calls them (`invoke`), verifying the feedback of each call,
 * graceful no-op when vibrator hardware or service is absent, and spec E_ARGUMENT enforcement.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class HapticsTest {
    private val context: Context = RuntimeEnvironment.getApplication()

    private fun code(block: () -> Unit) = assertThrows(BakeNativeModuleError::class.java, block).code

    @Test fun impactNotificationAndSelectionMapToAFeedback() {
        val played = mutableListOf<HapticsModule.Feedback>()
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
                HapticsModule.Feedback.CLICK,
                HapticsModule.Feedback.TICK,
                HapticsModule.Feedback.TICK,
                HapticsModule.Feedback.CLICK,
                HapticsModule.Feedback.CLICK,
                HapticsModule.Feedback.HEAVY_CLICK,
                HapticsModule.Feedback.CLICK,
                HapticsModule.Feedback.CLICK,
                HapticsModule.Feedback.DOUBLE_CLICK,
                HapticsModule.Feedback.DOUBLE_CLICK,
                HapticsModule.Feedback.TICK,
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

    @Suppress("DEPRECATION")
    private fun vibrator() = shadowOf(context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator)

    /** Predefined effects are public from API 29. Android 9 gets short fixed times. */
    @Test
    @Config(sdk = [28])
    fun android9VibratesForAFixedTime() {
        val mod = HapticsModule(context)
        val times = listOf("light" to 10L, "soft" to 10L, "medium" to 20L, "rigid" to 20L, "heavy" to 40L)
        for ((style, time) in times) {
            mod.invoke("impact", style)
            assertEquals(style, time, vibrator().milliseconds)
        }
        mod.invoke("selection")
        assertEquals(10L, vibrator().milliseconds)
        mod.invoke("notification", "success")
        assertEquals(20L, vibrator().milliseconds)
    }

    @Test
    @Config(sdk = [28])
    fun android9VibratesTwiceForAWarningAndAnError() {
        for (type in listOf("warning", "error")) {
            HapticsModule(context).invoke("notification", type)
            assertArrayEquals(type, longArrayOf(0, 30, 100, 30), vibrator().pattern)
            assertEquals(-1, vibrator().repeat)
        }
    }

    /** The one built-in effect played last. From API 31 Robolectric keeps it as a segment, not in `effectId`. */
    private fun playedEffect(): Int {
        if (Build.VERSION.SDK_INT < 31) return vibrator().effectId
        val segments: List<Any> =
            ReflectionHelpers.getStaticField(ShadowVibrator::class.java, "vibrationEffectSegments")
        return ReflectionHelpers.callInstanceMethod(segments.single(), "getEffectId")
    }

    @Test
    @Config(sdk = [29, 34])
    fun newerVersionsPlayTheEffectsOfTheSystem() {
        val mod = HapticsModule(context)
        val effects = listOf(
            "light" to VibrationEffect.EFFECT_TICK,
            "medium" to VibrationEffect.EFFECT_CLICK,
            "heavy" to VibrationEffect.EFFECT_HEAVY_CLICK,
        )
        for ((style, effect) in effects) {
            mod.invoke("impact", style)
            assertEquals(style, effect, playedEffect())
        }
        mod.invoke("notification", "error")
        assertEquals(VibrationEffect.EFFECT_DOUBLE_CLICK, playedEffect())
        mod.invoke("selection")
        assertEquals(VibrationEffect.EFFECT_TICK, playedEffect())
    }

    @Before
    fun aNewRunOfTheApp() {
        HapticsModule.missingVibrateWarned = false
    }

    private fun withoutPermission(debuggable: Boolean) = object : ContextWrapper(context) {
        @Suppress("DEPRECATION")
        override fun getSystemService(name: String): Any? =
            if (name == Context.VIBRATOR_MANAGER_SERVICE || name == Context.VIBRATOR_SERVICE) throw SecurityException("VIBRATE")
            else super.getSystemService(name)

        override fun getApplicationInfo() = ApplicationInfo(super.getApplicationInfo()).apply {
            flags = if (debuggable) flags or ApplicationInfo.FLAG_DEBUGGABLE else flags and ApplicationInfo.FLAG_DEBUGGABLE.inv()
        }
    }

    private fun warnings() = ShadowLog.getLogsForTag("BakeNative").map { it.msg }.filter { "VIBRATE" in it }

    /** An app without the permission gets no feedback and no error. A development build says once what to add. */
    @Test
    @Config(sdk = [28, 34])
    fun aDevelopmentBuildNamesTheMissingPermissionOnce() {
        val mod = HapticsModule(withoutPermission(debuggable = true))
        mod.invoke("impact", "light")
        mod.invoke("selection")
        assertEquals(1, warnings().size)
        val line = "<uses-permission android:name=\"android.permission.VIBRATE\" />"
        assertTrue(warnings().single(), line in warnings().single())
    }

    @Test
    fun aReleaseBuildDoesNotNameIt() {
        HapticsModule(withoutPermission(debuggable = false)).invoke("selection")
        assertEquals(emptyList<String>(), warnings())
    }

    @Test
    fun anAppWithThePermissionHearsNothing() {
        HapticsModule(context).invoke("selection")
        assertEquals(emptyList<String>(), warnings())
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
