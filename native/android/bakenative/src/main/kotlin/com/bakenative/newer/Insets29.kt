package com.bakenative.newer

import android.view.WindowInsets
import androidx.annotation.RequiresApi

@RequiresApi(29)
internal object Insets29 {
    @JvmStatic
    fun inset(insets: WindowInsets, by: IntArray): WindowInsets = insets.inset(by[0], by[1], by[2], by[3])
}
