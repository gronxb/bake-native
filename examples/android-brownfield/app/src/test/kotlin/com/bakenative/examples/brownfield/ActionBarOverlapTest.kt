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

    @Test fun android15ActionBarContainerAlreadyIncludesStatusBarHeight() {
        // Android 15+/17: action_bar_container spans 0..289 (142 status bar + 147 toolbar),
        // container starts at viewTop = 0, insetsTop = 142 -> pad exactly 289 (not 142 + 289 = 431).
        assertEquals(
            289,
            containerTopPadding(showing = true, barBottom = 289, viewTop = 0, insetsTop = 142),
        )
        // If framework already placed container below the bar (viewTop = 289), pad 0.
        assertEquals(
            0,
            containerTopPadding(showing = true, barBottom = 289, viewTop = 289, insetsTop = 142),
        )
        assertEquals(
            142,
            expectedContainerTopPadding(showing = true, statusBarTop = 142, insetsTop = 142, sdkInt = 35),
        )
    }

    @Test fun containerOverlappedByActionBarOrWithoutBarPadsExactlyTheCoveredBand() {
        // Android 11-14: action_bar_container spans 63..210, container starts at viewTop = 147.
        assertEquals(
            63,
            containerTopPadding(showing = true, barBottom = 210, viewTop = 147, insetsTop = 0),
        )
        assertEquals(
            63,
            expectedContainerTopPadding(showing = true, statusBarTop = 63, insetsTop = 0, sdkInt = 34),
        )
        // Overlay action bar (viewTop = 0): pad full barBottom = 210.
        assertEquals(
            210,
            containerTopPadding(showing = true, barBottom = 210, viewTop = 0, insetsTop = 63),
        )
        // No action bar: pad only the status bar / cutout inset.
        assertEquals(
            142,
            containerTopPadding(showing = false, barBottom = 0, viewTop = 0, insetsTop = 142),
        )
        assertEquals(
            142,
            expectedContainerTopPadding(showing = false, statusBarTop = 142, insetsTop = 142, sdkInt = 36),
        )
    }

    @Test fun aLayoutPassStartsWithThePaddingTheLastOneMeasured() {
        val measured = MeasuredTopPadding(statusBarTop = 142, insetsTop = 142, top = 289)
        fun top(barTakesSpace: Boolean, statusBarTop: Int) =
            topPaddingBeforeLayout(barTakesSpace, statusBarTop, statusBarTop, sdkInt = 35, measured)
        assertEquals(289, top(barTakesSpace = true, statusBarTop = 142))
        // The bar is gone, or the window turned: the measurement does not apply.
        assertEquals(142, top(barTakesSpace = false, statusBarTop = 142))
        assertEquals(80, top(barTakesSpace = true, statusBarTop = 80))
    }
}
