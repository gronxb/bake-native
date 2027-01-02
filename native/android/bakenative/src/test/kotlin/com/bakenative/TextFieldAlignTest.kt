package com.bakenative

import android.content.pm.ApplicationInfo
import android.view.Gravity
import android.view.View
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * `bake-core` sends 0 for the start of the CSS direction and 2 for its end. A text field stands on that side,
 * also in an app whose language reads the other way.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class TextFieldAlignTest {
    private val host = BakeViewHost(
        context = RuntimeEnvironment.getApplication(),
        onDispatchEvent = { _, _, _, _ -> },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )

    private fun side(field: BakeTextInput, align: Int, direction: Int): Int {
        host.setText(
            view = field, utf8 = "", argb = 0xFF112233.toInt(), fontSizeDp = 16f, weight = 400,
            maxLines = 1, textAlign = align, direction = direction,
        )
        return Gravity.getAbsoluteGravity(field.gravity, field.layoutDirection) and Gravity.HORIZONTAL_GRAVITY_MASK
    }

    @Test
    fun theSideFollowsTheCssDirectionAndNotTheLanguageOfTheApp() {
        // Android gives a view the right-to-left direction only in an app that declares it.
        val app = RuntimeEnvironment.getApplication().applicationInfo
        app.flags = app.flags or ApplicationInfo.FLAG_SUPPORTS_RTL
        for (language in listOf(View.LAYOUT_DIRECTION_LTR, View.LAYOUT_DIRECTION_RTL)) {
            for (multiline in listOf(false, true)) {
                val field = BakeTextInput(RuntimeEnvironment.getApplication(), multiline)
                field.layoutDirection = language
                assertEquals("the language is set", language, field.layoutDirection)
                val at = "language $language, multiline $multiline"
                assertEquals("start in ltr, $at", Gravity.LEFT, side(field, align = 0, direction = 0))
                assertEquals("end in ltr, $at", Gravity.RIGHT, side(field, align = 2, direction = 0))
                // The same field, after its direction has changed.
                assertEquals("start in rtl, $at", Gravity.RIGHT, side(field, align = 0, direction = 1))
                assertEquals("end in rtl, $at", Gravity.LEFT, side(field, align = 2, direction = 1))
                val end = if (language == View.LAYOUT_DIRECTION_RTL) Gravity.LEFT else Gravity.RIGHT
                for (direction in 0..1) {
                    assertEquals("right or end of older JavaScript, $direction, $at", end, side(field, align = 4, direction = direction))
                }
                val start = if (language == View.LAYOUT_DIRECTION_RTL) Gravity.RIGHT else Gravity.LEFT
                for (direction in 0..1) {
                    assertEquals("left or start of older JavaScript, $direction, $at", start, side(field, align = 5, direction = direction))
                }
                assertEquals("center, $at", Gravity.CENTER_HORIZONTAL, side(field, align = 1, direction = 1))
            }
        }
    }
}
