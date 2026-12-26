package com.bakenative

import android.view.MotionEvent
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction

/** What the reader does to a list, read from the events of Android. */
internal object BakeListReader {
    /** A wheel or a touchpad moves a list of this direction. */
    fun turnsWheel(event: MotionEvent, horizontal: Boolean): Boolean {
        val axis = if (horizontal) MotionEvent.AXIS_HSCROLL else MotionEvent.AXIS_VSCROLL
        return event.actionMasked == MotionEvent.ACTION_SCROLL &&
            (event.getAxisValue(axis) != 0f || event.getAxisValue(MotionEvent.AXIS_SCROLL) != 0f)
    }

    fun liftsLastFinger(event: MotionEvent): Boolean =
        event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL

    /** A screen reader scrolls by one of these. */
    fun scrolls(accessibilityAction: Int): Boolean = accessibilityAction in SCROLL_ACTIONS

    private val SCROLL_ACTIONS = intArrayOf(
        AccessibilityAction.ACTION_SCROLL_FORWARD.id, AccessibilityAction.ACTION_SCROLL_BACKWARD.id,
        AccessibilityAction.ACTION_SCROLL_UP.id, AccessibilityAction.ACTION_SCROLL_DOWN.id,
        AccessibilityAction.ACTION_SCROLL_LEFT.id, AccessibilityAction.ACTION_SCROLL_RIGHT.id,
        AccessibilityAction.ACTION_SCROLL_TO_POSITION.id,
    )
}
