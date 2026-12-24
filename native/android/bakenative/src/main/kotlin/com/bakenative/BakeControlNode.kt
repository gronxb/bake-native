package com.bakenative

import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import android.view.accessibility.AccessibilityNodeInfo.RangeInfo
import android.view.accessibility.AccessibilityNodeProvider
import kotlin.math.max
import kotlin.math.round

/** A slider in the page's units. [lower] and [raise] are the values one move away, `null` where there is none. */
internal data class BakeSliderRange(
    val min: Double,
    val max: Double,
    val step: Double,
    val now: Double,
    val lower: Double?,
    val raise: Double?,
)

/** Android's own seek bar moves by a twentieth of its range. Here that is a whole number of the page's steps. */
internal fun sliderRange(min: Double, max: Double, step: Double, now: Double): BakeSliderRange {
    val twentieth = (max - min) / 20
    val by = if (step > 0.0) max(1.0, round(twentieth / step)) * step else twentieth
    val lower = BakeControlLogic.quantizeSliderValue(now - by, min, max, step)
    val raise = BakeControlLogic.quantizeSliderValue(now + by, min, max, step)
    return BakeSliderRange(min, max, step, now, lower.takeIf { it < now }, raise.takeIf { it > now })
}

/** The value an accessibility action asks for, or `null`. */
internal fun BakeSliderRange.valueAfter(action: Int, arguments: Bundle?): Double? = when (action) {
    AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD -> lower
    AccessibilityNodeInfo.ACTION_SCROLL_FORWARD -> raise
    android.R.id.accessibilityActionSetProgress -> {
        val asked = arguments?.getFloat(AccessibilityNodeInfo.ACTION_ARGUMENT_PROGRESS_VALUE, Float.NaN) ?: Float.NaN
        if (asked.isFinite()) BakeControlLogic.quantizeSliderValue(asked.toDouble(), min, max, step) else null
    }
    else -> null
}

/** The actions a control leaves to its widget. The others, such as the screen reader's own focus, are the view's. */
private val WIDGET_ACTIONS = listOf(
    AccessibilityAction.ACTION_CLICK,
    AccessibilityAction.ACTION_SCROLL_BACKWARD,
    AccessibilityAction.ACTION_SCROLL_FORWARD,
    AccessibilityAction.ACTION_SET_PROGRESS,
)

internal fun isWidgetAction(action: Int): Boolean = WIDGET_ACTIONS.any { it.id == action }

/**
 * Adds what only the platform's [widget] knows. The name, role, checked and disabled state stay the core's.
 * [rawValue] is the core's value ("dark", "0.4"), which the widget says as the user sees it. `null`: the page has its
 * own text for the value, and that stays.
 */
internal fun AccessibilityNodeInfo.takeFromWidget(widget: View, rawValue: String?) {
    @Suppress("DEPRECATION")
    val own = AccessibilityNodeInfo.obtain()
    widget.onInitializeAccessibilityNodeInfo(own)
    for (action in own.actionList) {
        if (action in WIDGET_ACTIONS || action == AccessibilityAction.ACTION_FOCUS ||
            action == AccessibilityAction.ACTION_CLEAR_FOCUS
        ) {
            addAction(action)
        }
    }
    if (own.isClickable) isClickable = true
    if (own.canOpenPopup()) setCanOpenPopup(true)
    if (own.rangeInfo != null) rangeInfo = own.rangeInfo
    if (rawValue == null) return
    val shown = own.text?.takeIf { it.isNotEmpty() } ?: own.contentDescription
    if (shown != null || text?.toString() == rawValue) text = shown
    if (Build.VERSION.SDK_INT >= 30) {
        val state = own.stateDescription
        if (state != null || stateDescription?.toString() == rawValue) stateDescription = state
    }
}

internal fun AccessibilityNodeInfo.showRange(range: BakeSliderRange, enabled: Boolean) {
    @Suppress("DEPRECATION")
    rangeInfo = RangeInfo.obtain(
        RangeInfo.RANGE_TYPE_FLOAT,
        range.min.toFloat(),
        range.max.toFloat(),
        range.now.toFloat(),
    )
    // The bar has a thousand positions of its own, so its ends are not always the ends of the page's steps.
    if (!enabled || range.lower == null) removeAction(AccessibilityAction.ACTION_SCROLL_BACKWARD)
    if (!enabled || range.raise == null) removeAction(AccessibilityAction.ACTION_SCROLL_FORWARD)
}

/** Answers for a widget with the node of its [control]: a service can ask for the view with the keyboard focus. */
internal class BakeWidgetNode(private val control: View) : View.AccessibilityDelegate() {
    private val provider = object : AccessibilityNodeProvider() {
        override fun createAccessibilityNodeInfo(virtualViewId: Int): AccessibilityNodeInfo =
            control.createAccessibilityNodeInfo()

        override fun performAction(virtualViewId: Int, action: Int, arguments: Bundle?): Boolean =
            control.performAccessibilityAction(action, arguments)
    }

    override fun getAccessibilityNodeProvider(host: View): AccessibilityNodeProvider = provider
}

internal fun isStateChange(event: AccessibilityEvent): Boolean =
    Build.VERSION.SDK_INT >= 30 && event.eventType == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED &&
        event.contentChangeTypes == AccessibilityEvent.CONTENT_CHANGE_TYPE_STATE_DESCRIPTION

/** Tells services that the text of this view's value is new. */
internal fun View.sendStateChanged() {
    if (Build.VERSION.SDK_INT < 30) return
    if (!context.getSystemService(AccessibilityManager::class.java).isEnabled) return
    @Suppress("DEPRECATION")
    val event = AccessibilityEvent.obtain(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED)
    event.contentChangeTypes = AccessibilityEvent.CONTENT_CHANGE_TYPE_STATE_DESCRIPTION
    sendAccessibilityEventUnchecked(event)
}
