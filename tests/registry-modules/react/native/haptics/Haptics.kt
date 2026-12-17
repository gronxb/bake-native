// Haptics on Android: the system's haptic feedback constants through the Vibrator service (no
// VIBRATE permission is needed for predefined effects played this way on API 29+). Spec:
// Haptics.native.ts next to this file. Copied into the app by `bake add haptics`
// (registry/modules/haptics); the app owns it.
package bakenative.app.haptics

import android.content.Context
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.os.Build
import com.bakenative.generated.HapticsSpec
import com.bakenative.generated.ImpactStyle
import com.bakenative.generated.NotificationType

/** `Haptics.impact(style?)`, `.notification(type?)`, `.selection()`. `player` replaces Vibrator in tests. */
class HapticsModule(
    private val context: Context?,
    private val player: ((Int) -> Unit)? = null,
) : HapticsSpec() {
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

    private fun play(effect: Int) {
        if (player != null) {
            player.invoke(effect)
            return
        }
        val v = vibrator ?: return
        if (!v.hasVibrator()) return
        try { v.vibrate(VibrationEffect.createPredefined(effect)) } catch (_: RuntimeException) {}
    }

    // Sync members, on the JS thread: the Vibrator service takes the call from any thread.
    override fun impact(style: ImpactStyle?) = play(when (style ?: ImpactStyle.MEDIUM) {
        ImpactStyle.LIGHT, ImpactStyle.SOFT -> VibrationEffect.EFFECT_TICK
        ImpactStyle.MEDIUM, ImpactStyle.RIGID -> VibrationEffect.EFFECT_CLICK
        ImpactStyle.HEAVY -> VibrationEffect.EFFECT_HEAVY_CLICK
    })

    override fun notification(type: NotificationType?) =
        play(if ((type ?: NotificationType.SUCCESS) == NotificationType.SUCCESS) VibrationEffect.EFFECT_CLICK else VibrationEffect.EFFECT_DOUBLE_CLICK)

    override fun selection() = play(VibrationEffect.EFFECT_TICK)
}
