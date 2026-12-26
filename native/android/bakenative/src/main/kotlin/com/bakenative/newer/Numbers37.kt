package com.bakenative.newer

import android.icu.number.NumberFormatter
import android.icu.util.ULocale
import androidx.annotation.RequiresApi

@RequiresApi(37)
internal object Numbers37 {
    /** A formatter for [Numbers31.format]. */
    @JvmStatic
    fun formatter(skeleton: String, locale: ULocale): Any = NumberFormatter.forSkeleton(skeleton).locale(locale)
}
