package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Test

/** Which color gives a window its navigation bar back. What Android draws for it is in NavigationStripDeviceTest. */
class BakeNavigationStripTest {
    private fun restored(told: Long, drawn: Long?, followed: Long?) =
        "%08x".format(navigationBarColorToRestore(told.toInt(), drawn?.toInt(), followed?.toInt()))

    @Test
    fun aWindowThatTellsItsColorGetsThatOne() = assertEquals("ff336699", restored(0xFF336699, 0xCC111111, 0xFFFFFFFF))

    @Test
    fun aStripWithTheColorOfTheWindowOrOfItsThemeComesBack() = assertEquals("cc101014", restored(0, 0xCC101014, null))

    @Test
    fun aShadeThatAndroidDrewForATransparentBarStaysTransparent() {
        assertEquals("light", "00000000", restored(0, 0xE6FFFFFF, 0xFFFFFFFF))
        assertEquals("dark", "00000000", restored(0, 0x66000000, null))
    }

    @Test
    fun withoutAStripTheBackgroundCountsOnlyWhereAndroidFollowsIt() {
        assertEquals("followed", "ffffffff", restored(0, null, 0xFFFFFFFF))
        assertEquals("not known", "00000000", restored(0, null, null))
    }
}
