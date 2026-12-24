package com.bakenative.newer

import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.text.TextRunShaper
import androidx.annotation.RequiresApi
import java.nio.ByteBuffer

@RequiresApi(31)
internal object Text31 {
    /** The file of the font that draws [character], or null when none does. */
    @JvmStatic
    fun fontOf(character: Char, typeface: Typeface): ByteBuffer? {
        val paint = Paint().also { it.typeface = typeface }
        val glyphs = TextRunShaper.shapeTextRun(charArrayOf(character), 0, 1, 0, 1, 0f, 0f, false, paint)
        return if (glyphs.glyphCount() == 0) null else glyphs.getFont(0).buffer
    }
}
