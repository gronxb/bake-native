package com.bakenative

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ApplicationInfo
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLog
import org.robolectric.shadows.ShadowVibrator
import org.robolectric.util.ReflectionHelpers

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

    /** The one built-in effect played last. From API 31 Robolectric keeps it as a segment, not in `effectId`. */
    private fun playedEffect(): Int {
        if (Build.VERSION.SDK_INT < 31) return vibrator.effectId
        val segments: List<Any> =
            ReflectionHelpers.getStaticField(ShadowVibrator::class.java, "vibrationEffectSegments")
        return ReflectionHelpers.callInstanceMethod(segments.single(), "getEffectId")
    }

    @Test
    @Config(sdk = [29, 34])
    fun newerVersionsPlayTheEffectsOfTheSystem() {
        play("selection")
        assertEquals(VibrationEffect.EFFECT_TICK, playedEffect())
        play("impact")
        assertEquals(VibrationEffect.EFFECT_CLICK, playedEffect())
        play("notification")
        assertEquals(VibrationEffect.EFFECT_DOUBLE_CLICK, playedEffect())
    }

    private fun failing(error: RuntimeException, debuggable: Boolean = true) = object : ContextWrapper(activity) {
        override fun getSystemService(name: String): Any? =
            if (name == Context.VIBRATOR_SERVICE) throw error else super.getSystemService(name)

        override fun getApplicationInfo() = ApplicationInfo(super.getApplicationInfo()).apply {
            flags = if (debuggable) flags or ApplicationInfo.FLAG_DEBUGGABLE else flags and ApplicationInfo.FLAG_DEBUGGABLE.inv()
        }
    }

    private fun warnings() = ShadowLog.getLogsForTag("BakeNative").map { it.msg }.filter { "VIBRATE" in it }

    @Before
    fun aNewRunOfTheApp() {
        missingVibrateWarned = false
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

    /** Silence is hard to find: a development build says once what is missing, with the line to add. */
    @Test
    fun aDevelopmentBuildNamesTheMissingPermissionOnce() {
        val context = failing(SecurityException("VIBRATE"))
        for (method in listOf("impact", "selection", "notification")) play(method, context)
        assertEquals(1, warnings().size)
        val line = "<uses-permission android:name=\"android.permission.VIBRATE\" />"
        assertTrue(warnings().single(), line in warnings().single())
    }

    @Test
    fun aReleaseBuildDoesNotNameIt() {
        play("impact", failing(SecurityException("VIBRATE"), debuggable = false))
        assertEquals(emptyList<String>(), warnings())
    }

    @Test
    fun anAppWithThePermissionHearsNothing() {
        play("impact")
        assertEquals(emptyList<String>(), warnings())
    }
}
