package com.bakenative.newer

import android.content.Context
import android.os.Vibrator
import android.os.VibratorManager
import androidx.annotation.RequiresApi

@RequiresApi(31)
internal object Vibrator31 {
    @JvmStatic
    fun of(context: Context): Vibrator? =
        (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
}
