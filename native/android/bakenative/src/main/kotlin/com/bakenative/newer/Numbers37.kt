package com.bakenative.newer

import android.icu.number.LocalizedNumberFormatter
import android.icu.number.NumberFormatter
import android.icu.util.ULocale
import androidx.annotation.RequiresApi
import java.text.AttributedCharacterIterator

@RequiresApi(37)
internal object Numbers37 {
    /** A formatter for [format]. */
    @JvmStatic
    fun formatter(skeleton: String, locale: ULocale): Any = NumberFormatter.forSkeleton(skeleton).locale(locale)

    @JvmStatic
    fun format(formatter: Any, x: Double): AttributedCharacterIterator =
        (formatter as LocalizedNumberFormatter).format(x).toCharacterIterator()
}
