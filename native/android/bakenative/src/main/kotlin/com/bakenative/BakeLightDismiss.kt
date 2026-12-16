package com.bakenative

/**
 * HTML's light dismiss on a touch screen: a tap outside the top auto popover, and outside the
 * element that showed it, closes the popover, and the tap still goes on to what is under it.
 *
 * A popover with a visible `::backdrop` has a scrim that takes the tap itself
 * (`BakeOverlayScrimView`); this serves the one whose backdrop is transparent, which lets every
 * press through. The core decides which popover a tap closes (`dismissAt`, the rule the desktop
 * and iOS hosts use); this converts the tap to the page's CSS pixels and tells the page.
 */
internal class BakeLightDismiss<P : Any>(
    /** The open popover a tap through the page may close (no scrim, no modal), if any. */
    private val openPopover: () -> P?,
    /** Closes the popover a tap at viewport `(x, y)` in CSS px dismisses; whether it closed one. */
    private val dismissAt: (xDp: Float, yDp: Float) -> Boolean,
    /** After `popover` closed: the page hears it and the screen commits without it. */
    private val dismissed: (popover: P) -> Unit,
) {
    /** The popover that was open when the current press began, if any. */
    private var pressedOver: P? = null

    /**
     * A press begins. Only a popover already open now can be closed by this press: one the press
     * itself opens (a long press that shows a context menu) stays open when the finger lifts, as
     * on the web, where the pointerdown's popover target must match the pointerup's.
     * Returns whether a popover is open that the press could close.
     */
    fun down(): Boolean {
        pressedOver = openPopover()
        return pressedOver != null
    }

    /**
     * A tap (no drag) ends at `(xPx, yPx)` in the root view, whose page viewport starts at
     * `(originXPx, originYPx)`. Returns whether it closed a popover.
     */
    fun tap(xPx: Float, yPx: Float, originXPx: Float, originYPx: Float, density: Float): Boolean {
        val atDown = pressedOver
        pressedOver = null
        if (density <= 0f || atDown == null) return false
        val popover = openPopover() ?: return false
        if (popover != atDown) return false
        if (!dismissAt((xPx - originXPx) / density, (yPx - originYPx) / density)) return false
        dismissed(popover)
        return true
    }
}

/**
 * Whether the root view keeps a press no view took (`ACTION_DOWN` unhandled). Android sends the
 * rest of such a gesture to no one, so the root would never see the tap end; it keeps the press
 * when the tap's end has work: a focused text field the tap may blur (on the web a press outside
 * a field moves focus off it), or an open popover the tap may light-dismiss.
 */
internal fun keepsUnclaimedPress(down: Boolean, handled: Boolean, focusedField: Boolean, popoverOpen: Boolean): Boolean =
    down && !handled && (focusedField || popoverOpen)
