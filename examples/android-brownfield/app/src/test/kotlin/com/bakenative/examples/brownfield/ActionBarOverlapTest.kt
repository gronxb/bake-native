package com.bakenative.examples.brownfield

import org.junit.Assert.assertEquals
import org.junit.Test

class ActionBarOverlapTest {
    // A Pixel 8 at 2.625x: a 63 px status bar and a 147 px action bar, which ends 210 px down.

    @Test fun contentPlacedOneBarHeightDownIsCoveredByTheStatusBarsHeight() {
        // Android 11 to 14 with the window behind the system bars: the content starts at 147.
        assertEquals(63, actionBarOverlap(showing = true, statusBarTop = 63, barHeight = 147, viewTop = 147))
    }

    @Test fun contentBelowTheBarOrNoBarIsNotCovered() {
        assertEquals(0, actionBarOverlap(showing = true, statusBarTop = 63, barHeight = 147, viewTop = 210))
        assertEquals(0, actionBarOverlap(showing = false, statusBarTop = 63, barHeight = 147, viewTop = 0))
    }

    @Test fun contentAtTheWindowsTopIsCoveredByTheWholeBar() {
        assertEquals(210, actionBarOverlap(showing = true, statusBarTop = 63, barHeight = 147, viewTop = 0))
    }

    @Test fun beforeLayoutABarThatKeptTheStatusBarsInsetIsExpectedToCoverIt() {
        assertEquals(63, expectedActionBarOverlap(showing = true, statusBarTop = 63, insetsTop = 0))
        // The page got the status bar's inset: its own padding already clears it.
        assertEquals(0, expectedActionBarOverlap(showing = true, statusBarTop = 63, insetsTop = 63))
        assertEquals(0, expectedActionBarOverlap(showing = false, statusBarTop = 63, insetsTop = 0))
    }
}
