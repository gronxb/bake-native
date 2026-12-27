package com.bakenative

import android.view.View
import android.view.ViewTreeObserver
import android.widget.ImageView
import kotlin.math.roundToInt

/** Android can set only one button contrast across the width of the navigation bar. */
private fun View.coversStrip(x: Float, y: Float, width: Int, height: Int, inset: Int): Boolean =
    x <= 0f && x + this.width >= width && y <= height - inset && y + this.height >= height

/** The strip is inside the rounded box if all four corners clear their respective quarter ellipses.
 * The distances are the amounts by which the translated box extends past the strip on each side.
 */
private fun BakeBoxVisual.coversCorners(left: Float, top: Float, right: Float, bottom: Float): Boolean =
    !hasAnyRadius || (radii.includesCorner(0, left, top) && radii.includesCorner(2, right, top) &&
        radii.includesCorner(4, right, bottom) && radii.includesCorner(6, left, bottom))

private fun FloatArray.includesCorner(index: Int, x: Float, y: Float): Boolean {
    val rx = this[index]
    val ry = this[index + 1]
    if (x >= rx || y >= ry) return true
    val dx = 1f - x / rx
    val dy = 1f - y / ry
    return dx * dx + dy * dy <= 1f
}

// Reading View.matrix materializes a Matrix in Robolectric. Only translations are supported here.
private fun View.onlyTranslated(): Boolean =
    scaleX == 1f && scaleY == 1f && rotation == 0f && rotationX == 0f && rotationY == 0f &&
        BakeStickyHelper.activeAnimationMatrix(this) == null

// Only opaque ARGB colors can win. Zero lets the next surface through, while this nonzero
// transparent value blocks the paint behind it and keeps the page's icons.
private const val UNKNOWN_PAINT = 1

/** Only the top modal owns these buttons. Resolve unknown paint after comparing siblings in Z order. */
internal fun ModalOverlayState.bottomStripColor(density: Float, visit: ((View) -> Unit)? = null): Int {
    val window = container ?: return 0
    val layer = hoistedModals.lastOrNull() ?: return 0
    if (!layer.isModal || lastInsetBottom <= 0f || window.width <= 0 || window.height <= 0) return 0
    val modal = layer.view as? BakeModalView ?: return 0
    if (modal.parent !== window) return 0
    val paint = modal.stripColor(0f, 0f, window.width, window.height, (lastInsetBottom * density).roundToInt(), visit)
    return if (paint == UNKNOWN_PAINT) 0 else paint
}

/** The frontmost covering child takes precedence over its parent's paint. Stop at scroll viewports:
 * moving rows must not decide the button contrast. Overflow auto/scroll also reaches us as BakeScroll.
 */
private fun View.stripColor(
    parentX: Float, parentY: Float, w: Int, h: Int, inset: Int, visit: ((View) -> Unit)?,
): Int {
    visit?.invoke(this)
    if (visibility != View.VISIBLE || alpha != 1f) return 0
    val y = parentY + top + translationY
    if (y >= h || y + height <= h - inset) return 0
    val x = parentX + left + translationX
    if (!coversStrip(x, y, w, h, inset) || !onlyTranslated()) return 0
    val paintBox = when (this) {
        is BakeNativeCustomView -> return UNKNOWN_PAINT
        is BakeView -> box
        is BakeText -> box
        is BakeImageView -> box
        is BakeRecyclerList -> (background as? BakeBoxDrawable)?.box ?: return 0
        is ImageView -> return if (drawable is BakePathIcon && background == null) 0 else UNKNOWN_PAINT
        else -> return UNKNOWN_PAINT
    }
    val covers = paintBox.coversCorners(-x, h - inset - y, x + width - w, y + height - h)
    if (this is BakeView) {
        if (groupAlpha != 255 || (!covers && box.overflowClip)) return 0
        if (this !is BakeScroll) {
            var color = 0
            var frontZ = Float.NEGATIVE_INFINITY
            // Android draws higher Z in front. At equal Z the later child wins, so visit it first.
            for (i in childCount - 1 downTo 0) {
                val child = getChildAt(i)
                if (color != 0 && child.z <= frontZ) continue
                val paint = child.stripColor(x, y, w, h, inset, visit)
                if (paint != 0) {
                    color = paint
                    frontZ = child.z
                }
            }
            if (color != 0) return color
        }
        if (this is BakeModalView) return 0
    }
    if (!covers) return 0
    if (paintBox.gradStopCount >= 2 || this is BakeImageView ||
        (this is BakeView && hasBackgroundImage) || (this is BakeText && bgImgDrawer?.hasSource == true)
    ) return UNKNOWN_PAINT
    return if (paintBox.hasBg && paintBox.bgArgb ushr 24 == 255) paintBox.bgArgb else 0
}

internal fun interface ModalIconWriter {
    fun set(icons: Int)
}

/** Direct ViewRef writes need no commit. Sample the modal only when Android is about to draw its window. */
internal class ModalStripWatch(
    private val state: ModalOverlayState,
    private val density: Float,
    private val writer: ModalIconWriter,
) : ViewTreeObserver.OnPreDrawListener, View.OnAttachStateChangeListener {
    private var observer: ViewTreeObserver? = null
    private var page = BakeBarIcons.WHITE
    private var strip = 0
    private var written = -1

    fun observe(container: View) {
        // show() can return before attachment. Android replaces the floating observer at attachment.
        container.addOnAttachStateChangeListener(this)
        if (container.isAttachedToWindow) onViewAttachedToWindow(container)
    }

    override fun onViewAttachedToWindow(v: View) = start(v.viewTreeObserver)

    override fun onViewDetachedFromWindow(v: View) = removeDrawListener()

    fun start(tree: ViewTreeObserver) {
        if (observer === tree) return
        removeDrawListener()
        observer = tree
        tree.addOnPreDrawListener(this)
    }

    fun stop() {
        state.container?.removeOnAttachStateChangeListener(this)
        removeDrawListener()
    }

    private fun removeDrawListener() {
        val tree = observer ?: return
        observer = null
        if (tree.isAlive) tree.removeOnPreDrawListener(this)
    }

    fun pageIcons(icons: Int) {
        if (page == icons && written != -1) return
        page = icons
        applyIcons()
    }

    override fun onPreDraw(): Boolean {
        val color = state.bottomStripColor(density)
        if (color != strip || written == -1) {
            strip = color
            applyIcons()
        }
        return true
    }

    private fun applyIcons() {
        val icons = if (strip == 0) page else BakeBarIcons.withNavigation(page, strip)
        if (icons == written) return
        written = icons
        writer.set(icons)
    }
}

internal fun ModalOverlayState.stopStripWatch() {
    stripWatch?.stop()
    stripWatch = null
}
