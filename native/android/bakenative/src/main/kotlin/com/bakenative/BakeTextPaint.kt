package com.bakenative

import android.graphics.Paint

/**
 * Letters stand at their exact width, as in Chromium. A new paint of Android rounds the width of each letter to whole px,
 * so a line ends too early or too late, and most in Korean. The one definition for `<Text>`, its measuring and text fields.
 */
internal fun Paint.placeLettersExactly() {
    flags = flags or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG
    hinting = Paint.HINTING_OFF
}
