package com.bakenative

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.os.VibrationEffect
import android.os.Vibrator
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** `Haptics.*` of an app without its own Haptics module. Predefined effects are public from API 29. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class BakeHapticsTest {
    private val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()

    @Suppress("DEPRECATION")
    private val vibrator = shadowOf(activity.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator)

    private fun play(method: String, context: Context = activity): Array<Any?> {
        val host = BakeViewHost(
            context = context,
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        )
        return host.invokeModuleWithReqId(1, "Haptics", method)
    }

    @Test
    fun aSelectionAndAnImpactVibrateOnceOnAndroid9() {
        play("selection")
        assertTrue(vibrator.isVibrating)
        assertEquals(10L, vibrator.milliseconds)
        play("impact")
        assertEquals(20L, vibrator.milliseconds)
    }

    @Test
    fun aNotificationVibratesTwiceOnAndroid9() {
        play("notification")
        assertTrue(vibrator.isVibrating)
        assertArrayEquals(longArrayOf(0, 30, 100, 30), vibrator.pattern)
        assertEquals(-1, vibrator.repeat)
    }

    @Test
    @Config(sdk = [29, 34])
    fun newerVersionsPlayTheEffectsOfTheSystem() {
        play("selection")
        assertEquals(VibrationEffect.EFFECT_TICK, vibrator.effectId)
        play("impact")
        assertEquals(VibrationEffect.EFFECT_CLICK, vibrator.effectId)
        play("notification")
        assertEquals(VibrationEffect.EFFECT_DOUBLE_CLICK, vibrator.effectId)
    }

    private fun failing(error: RuntimeException) = object : ContextWrapper(activity) {
        override fun getSystemService(name: String): Any? =
            if (name == Context.VIBRATOR_SERVICE) throw error else super.getSystemService(name)
    }

    /** An app without the VIBRATE permission gets no feedback and no error. */
    @Test
    fun aMissingPermissionIsNoError() {
        assertArrayEquals(arrayOf<Any?>(1, null), play("impact", failing(SecurityException("VIBRATE"))))
    }

    /** Only the missing permission is expected. JavaScript hears of anything else. */
    @Test
    fun anotherFailureReachesJavaScript() {
        val result = play("impact", failing(IllegalStateException("broken")))
        assertEquals(-1, result[0])
        assertTrue("${result[1]}", "${result[1]}".contains("broken"))
    }
}
