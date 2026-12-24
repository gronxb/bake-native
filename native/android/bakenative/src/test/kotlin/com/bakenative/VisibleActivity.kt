package com.bakenative

import android.app.Activity
import android.view.View
import org.junit.Assert.assertEquals
import org.robolectric.Robolectric
import org.robolectric.android.controller.ActivityController

private const val VISIBLE_WINDOWS = "robolectric.areWindowsMarkedVisible"

/** A visible window lays itself out at the size of the screen, so the screen has the size that the tests lay out by hand. */
internal const val WINDOW_400_BY_800 = "w400dp-h800dp-mdpi"

/**
 * The user sees every window that [add] adds, as on a device. Without the property Robolectric's window
 * session answers "the app is hidden", and no view in the window ever gets `onVisibilityAggregated(true)`.
 */
internal fun <T> withVisibleWindows(add: () -> T): T {
    val before = System.getProperty(VISIBLE_WINDOWS)
    System.setProperty(VISIBLE_WINDOWS, "true")
    try {
        return add()
    } finally {
        if (before == null) System.clearProperty(VISIBLE_WINDOWS) else System.setProperty(VISIBLE_WINDOWS, before)
    }
}

/** A resumed activity whose window the user sees. */
internal fun visibleActivity(): ActivityController<Activity> =
    withVisibleWindows { Robolectric.buildActivity(Activity::class.java).setup() }
        .also { assertVisible(it.get().window.decorView) }

/** [view] is in its window from the first frame on. */
internal fun assertVisible(view: View) = assertEquals("the window is hidden", View.VISIBLE, view.windowVisibility)
