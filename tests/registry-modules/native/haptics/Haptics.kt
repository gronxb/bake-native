// Haptics on Android: the system's predefined effects through the Vibrator service from API 29, and
// short fixed times on Android 9. The app needs the android.permission.VIBRATE permission. Spec:
// Haptics.native.ts next to this file. Copied into the app by `bake add haptics`
// (registry/modules/haptics); the app owns it.
package bakenative.app.haptics

import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.os.Build
import android.util.Log
import com.bakenative.generated.HapticsSpec
import com.bakenative.generated.ImpactStyle
import com.bakenative.generated.NotificationType

/** `Haptics.impact(style?)`, `.notification(type?)`, `.selection()`. `player` replaces Vibrator in tests. */
class HapticsModule(
    private val context: Context?,
    private val player: ((Feedback) -> Unit)? = null,
) : HapticsSpec() {
    enum class Feedback { TICK, CLICK, HEAVY_CLICK, DOUBLE_CLICK }

    private val vibrator: Vibrator?
        get() {
            val ctx = context ?: return null
            return if (Build.VERSION.SDK_INT >= 31) {
                (ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                ctx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
        }

    private fun effect(feedback: Feedback): VibrationEffect {
        if (Build.VERSION.SDK_INT >= 29) {
            return VibrationEffect.createPredefined(
                when (feedback) {
                    Feedback.TICK -> VibrationEffect.EFFECT_TICK
                    Feedback.CLICK -> VibrationEffect.EFFECT_CLICK
                    Feedback.HEAVY_CLICK -> VibrationEffect.EFFECT_HEAVY_CLICK
                    Feedback.DOUBLE_CLICK -> VibrationEffect.EFFECT_DOUBLE_CLICK
                },
            )
        }
        val milliseconds = when (feedback) {
            Feedback.TICK -> 10L
            Feedback.CLICK -> 20L
            Feedback.HEAVY_CLICK -> 40L
            Feedback.DOUBLE_CLICK -> return VibrationEffect.createWaveform(longArrayOf(0, 30, 100, 30), -1)
        }
        return VibrationEffect.createOneShot(milliseconds, VibrationEffect.DEFAULT_AMPLITUDE)
    }

    private fun play(feedback: Feedback) {
        if (player != null) {
            player.invoke(feedback)
            return
        }
        try {
            val v = vibrator ?: return
            if (v.hasVibrator()) v.vibrate(effect(feedback))
        } catch (_: SecurityException) {
            warnMissingVibrate()
        }
    }

    /** An app without the permission gets no feedback and no error. A development build says so once. */
    private fun warnMissingVibrate() {
        val flags = context?.applicationInfo?.flags ?: return
        if (missingVibrateWarned || (flags and ApplicationInfo.FLAG_DEBUGGABLE) == 0) return
        missingVibrateWarned = true
        Log.w(
            "BakeNative",
            "Haptics: nothing vibrates, because the app has no VIBRATE permission. Add " +
                "<uses-permission android:name=\"android.permission.VIBRATE\" /> to AndroidManifest.xml, or " +
                "'android.permission.VIBRATE' to usesPermissions in bake.config.ts.",
        )
    }

    // Sync members, on the JS thread: the Vibrator service takes the call from any thread.
    override fun impact(style: ImpactStyle?) = play(when (style ?: ImpactStyle.MEDIUM) {
        ImpactStyle.LIGHT, ImpactStyle.SOFT -> Feedback.TICK
        ImpactStyle.MEDIUM, ImpactStyle.RIGID -> Feedback.CLICK
        ImpactStyle.HEAVY -> Feedback.HEAVY_CLICK
    })

    override fun notification(type: NotificationType?) =
        play(if ((type ?: NotificationType.SUCCESS) == NotificationType.SUCCESS) Feedback.CLICK else Feedback.DOUBLE_CLICK)

    override fun selection() = play(Feedback.TICK)

    companion object {
        /** Whether this run of the app named the missing permission. Only tests set it back. */
        internal var missingVibrateWarned = false
    }
}
