package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Test

/** On a device the core itself says where a line-through goes, through JNI. The JVM tests bring the rule themselves. */
class LineThroughDeviceTest {
    @Test
    fun theLibraryGivesChromiumsNumbers() {
        // Font size, ascent -> top and thickness for a baseline at 100: Chromium 159 with Bake Parity Sans and Ahem.
        val cases = listOf(
            listOf(16f, 19f, 93f, 1f), listOf(20f, 23f, 91f, 2f), listOf(40f, 46f, 83f, 4f), listOf(40f, 32f, 87f, 4f),
        )
        for ((size, ascent, top, thickness) in cases) {
            for (density in listOf(1f, 2.625f, 3f)) {
                BakeLineThrough.px(100f * density, size * density, ascent * density, density) { from, to ->
                    assertEquals("top at $size px, density $density", top * density, from, 0.01f)
                    assertEquals("bottom at $size px, density $density", (top + thickness) * density, to, 0.01f)
                }
            }
        }
    }
}
