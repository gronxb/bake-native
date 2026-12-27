package com.bakenative

import android.content.Context
import android.graphics.Canvas
import android.graphics.Rect
import android.os.Build
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import java.io.File
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.max
import kotlin.math.min

/**
 * Direct-frame view contract driven by `bake-core` via the Android batch (zero Android measure/layout passes).
 */
interface BakeFramedView {
    fun applyFrame(l: Int, t: Int, r: Int, b: Int)
    fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int = 0,
        borderStyle: Int = 0,
    )
}

/**
 * Contract for app-registered custom native views (`customTypeId >= 100`) that accept JSON/string
 * payloads from JS (`customPayload`) and emit custom events back to JS listeners.
 */
interface BakeNativeCustomView {
    fun applyCustomPayload(payload: String)
    fun setCustomEventEmitter(emitter: ((event: String, payloadJson: String?) -> Unit)?)
    /** Optional intrinsic size reporter (in dp) for content-sized custom views (e.g. rich text / markdown). */
    fun setIntrinsicSizeReporter(reporter: ((wDp: Float, hDp: Float) -> Unit)?) {}
}

/**
 * Extensible CustomView(typeId) factory registry for `:views-video`, `:controls`, charts, and app native views.
 */
object BakeNativeCustomViewRegistry {
    private class Entry(val name: String?, val make: (Context) -> View)
    private val factories = ConcurrentHashMap<Int, Entry>()
    private val builtins = listOf("CameraView", "WebView").associateBy(::typeIdFor)

    /**
     * Deterministic CustomView type ID from a view name (FNV-1a 32-bit over UTF-8 bytes,
     * mapped into `[1000, 60999]`). Matches `customViewTypeId(name)` in JS, Swift, and Rust.
     */
    fun typeIdFor(name: String): Int = BakeTransformMath.customViewTypeId(name)

    fun register(typeId: Int, factory: (Context) -> View) {
        factories[typeId] = Entry(null, factory)
    }

    fun register(name: String, factory: (Context) -> View) {
        factories.compute(typeIdFor(name)) { id, entry ->
            val previous = entry?.name ?: builtins[id]
            require(previous == null || previous == name) { "Custom views $previous and $name share type ID $id" }
            Entry(name, factory)
        }
    }

    fun <V : View> register(view: NativeView<V>) {
        val definition = view.definition()
        register(definition.name) { context -> DefinedView(context, definition) }
    }

    fun unregister(typeId: Int) {
        factories.remove(typeId)
    }

    fun unregister(name: String) {
        factories.computeIfPresent(typeIdFor(name)) { _, entry ->
            if (entry.name == null || entry.name == name) null else entry
        }
    }

    /** Whether a view can be created now. An app may register views while the bundle runs. */
    internal fun isRegistered(typeId: Int): Boolean =
        factories.containsKey(typeId) || builtins.containsKey(typeId) ||
            typeId == BakeCameraView.CUSTOM_TYPE_ID || typeId == BakeWebView.CUSTOM_TYPE_ID

    fun create(typeId: Int, context: Context): View? = factories[typeId]?.make?.invoke(context)
}

/**
 * Android calls every view with a click listener clickable and focusable, and TalkBack stops on either. The core
 * decides that: a box with the role `none` hears a press and is no stop, and a label that presses its control is text.
 */
internal fun removeStop(host: View, info: AccessibilityNodeInfo) {
    if (!host.isClickable || host.isFocused) return
    info.isClickable = false
    info.isFocusable = false
    info.removeAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_CLICK)
    info.removeAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_FOCUS)
}

internal fun restoreOverflowBounds(host: View, info: AccessibilityNodeInfo) {
    // Android clips node bounds against every ancestor, even overflow-visible
    // anchors with zero height. Restore only the painted, on-screen portion.
    val bounds = Rect()
    // Services that include non-important views can still visit an aria-hidden subtree.
    // Never expose its rows as visible targets or restore their overflow bounds.
    var ancestor: View? = host
    while (ancestor != null) {
        if (ancestor.importantForAccessibility == View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS) {
            info.isVisibleToUser = false
            info.setBoundsInScreen(bounds)
            if (Build.VERSION.SDK_INT >= 34) info.setBoundsInWindow(bounds)
            return
        }
        ancestor = ancestor.parent as? View
    }
    info.getBoundsInScreen(bounds)
    val canOverflow = host is BakeView && host !is BakeScroll && !host.box.overflowClip
    if ((bounds.isEmpty || (canOverflow && !info.isVisibleToUser)) && host.isShown && host.alpha > 0f) {
        bounds.setEmpty()
        // A virtual list can scroll its anchor completely out of view while
        // absolutely positioned rows still paint inside the scroll viewport.
        val overflowOnly = !host.getGlobalVisibleRect(bounds) || bounds.isEmpty
        if (overflowOnly) bounds.setEmpty()
        if (overflowOnly && canOverflow) {
            val childBounds = Rect()
            for (i in 0 until host.childCount) {
                val child = host.getChildAt(i)
                if (child.isShown && child.alpha > 0f && child.getGlobalVisibleRect(childBounds)) {
                    bounds.union(childBounds)
                }
            }
        }
        var parent = host.parent
        while (!bounds.isEmpty && parent is BakeView) {
            if (parent.box.overflowClip || parent is BakeScroll) {
                val clip = Rect()
                if (!parent.getGlobalVisibleRect(clip) || !bounds.intersect(clip)) {
                    bounds.setEmpty()
                    break
                }
            }
            parent = parent.parent
        }
        if (!bounds.isEmpty) {
            if (overflowOnly) info.isVisibleToUser = true
            if (Build.VERSION.SDK_INT >= 34) info.setBoundsInWindow(bounds)
            val origin = IntArray(2)
            host.rootView.getLocationOnScreen(origin)
            bounds.offset(origin[0], origin[1])
            info.setBoundsInScreen(bounds)
        }
    }
}

open class BakeView(context: Context) : ViewGroup(context), BakeFramedView {
    // Moving an attached child must not clear focus or dispatch a window detach.
    internal fun move(child: View, index: Int) {
        val at = index.coerceIn(0, childCount - 1)
        if (getChildAt(at) === child) return
        detachViewFromParent(child)
        attachViewToParent(child, at, child.layoutParams)
        invalidate()
    }

    /** Takes [child] over from another parent in the same window. It never detaches from the window, so it keeps the focus. */
    internal fun adopt(child: View, from: BakeView, index: Int) {
        val focused = child.findFocus()
        from.detachViewFromParent(child)
        if (focused != null) from.clearChildFocus(child)
        from.invalidate()
        attachViewToParent(child, index.coerceIn(0, childCount), child.layoutParams)
        if (focused != null) requestChildFocus(child, focused)
        invalidate()
    }

    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0

    internal val box = BakeBoxVisual()

    /** View's own getter is public only from Android 10. */
    internal var hasAccessibilityDelegate = false
        private set

    override fun setAccessibilityDelegate(delegate: AccessibilityDelegate?) {
        super.setAccessibilityDelegate(delegate)
        hasAccessibilityDelegate = delegate != null
    }

    // Keep the platform slot for input, focus and late ViewRef promotion.
    // Eligible boxes record into the parent canvas without a child RenderNode.
    internal var flatPaint = false
        set(value) {
            if (field != value) {
                field = value
                (parent as? View)?.invalidate()
                invalidate()
            }
        }

    /** Whether the last recording of the parent has this view in it. [BakePaintGroup] sets it. */
    internal var drawnIntoParent = false

    override fun onVisibilityChanged(changedView: View, visibility: Int) {
        super.onVisibilityChanged(changedView, visibility)
        if (changedView === this) (parent as? BakePaintGroup)?.childShownOrHidden()
    }

    /** Each side's border width, px, when they differ (after `applyVisual`). */
    internal fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) {
        box.applyBorderWidths(top, right, bottom, left)
        invalidate()
    }

    private var bgImgDrawer: BakeBackgroundImageDrawer? = null
    internal var effectsOverlay: BakeEffectsOverlay? = null
    internal var backdropBlur: BakeBackdropBlurState? = null

    internal fun setBackdropBlurRadius(radiusDp: Float) {
        if (radiusDp <= 0.05f) {
            if (backdropBlur != null) {
                backdropBlur = null
                updateWillNotDraw()
                invalidate()
            }
            return
        }
        val state = backdropBlur
        if (state == null) {
            backdropBlur = BakeBackdropBlurState(radiusDp)
            updateWillNotDraw()
            invalidate()
        } else if (state.radiusDp != radiusDp) {
            state.radiusDp = radiusDp
            invalidate()
        }
    }


    private fun resyncGroupAlpha() {
        val current = alpha
        if (current > 0f && current < 1f) {
            alpha = 1f
            alpha = current
        }
    }

    internal fun applyEffectsBitmap(
        outsetLeftPx: Float,
        outsetTopPx: Float,
        outsetRightPx: Float,
        outsetBottomPx: Float,
        widthPx: Int,
        heightPx: Int,
        rgba: ByteBuffer,
    ) {
        val wasActive = effectsOverlay?.isActive == true
        val ov = effectsOverlay ?: BakeEffectsOverlay().also { effectsOverlay = it }
        ov.update(
            outsetLeftPx, outsetTopPx, outsetRightPx, outsetBottomPx,
            widthPx, heightPx, rgba,
        )
        if (elevation != 0f) elevation = 0f
        effectsChanged(wasActive != ov.isActive)
    }

    internal fun clearEffectsBitmap() {
        if (effectsOverlay?.clear() == true) effectsChanged(true)
    }

    private fun effectsChanged(activeChanged: Boolean) {
        if (activeChanged) resyncGroupAlpha()
        updateWillNotDraw()
        invalidate()
        (parent as? View)?.invalidate()
    }

    override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        // Anonymous containers have no accessibility delegate.
        restoreOverflowBounds(this, info)
        if (!hasAccessibilityDelegate) removeStop(this, info)
    }

    // Leave generic views that expose nothing out of the tree, as Chromium does (BakeA11yPrune).
    override fun addChildrenForAccessibility(outChildren: ArrayList<View>) {
        val from = outChildren.size
        super.addChildrenForAccessibility(outChildren)
        BakeA11yPrune.dropInert(outChildren, from)
    }

    internal var passesPointerThrough: Boolean = false
    private val touchDispatcher = BakeViewTouchDispatcher()

    override fun setOnTouchListener(l: OnTouchListener?) {
        touchDispatcher.touchListener = l
        super.setOnTouchListener(l)
    }

    // As ViewGroup does, but with the dispatcher's flag. ViewGroup clears its own only in the dispatch that ours replaces,
    // and with that flag still set it would not tell the parent in the next gesture.
    override fun requestDisallowInterceptTouchEvent(disallowIntercept: Boolean) {
        if (touchDispatcher.disallowIntercept == disallowIntercept) return
        touchDispatcher.disallowIntercept = disallowIntercept
        parent?.requestDisallowInterceptTouchEvent(disallowIntercept)
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean =
        touchDispatcher.dispatch(
            view = this,
            ev = ev,
            filterForSecurity = ::onFilterTouchEventForSecurity,
            intercept = ::onInterceptTouchEvent,
            handleOnTouchEvent = ::onTouchEvent,
        )

    /** Whether [backgroundArgb] is a colour that shows. Two answers, as an `Int?` would be an object on each commit. */
    internal val hasBackground: Boolean get() = box.hasBg

    /** Only with [hasBackground]: a view without a background holds black here. */
    internal val backgroundArgb: Int get() = box.bgArgb

    /** A pending image can cover the fill without another commit. */
    internal val hasBackgroundImage: Boolean get() = bgImgDrawer?.hasSource == true

    internal fun copyCornerRadii(out: FloatArray): Boolean {
        if (!box.hasAnyRadius || out.size < 8) return false
        System.arraycopy(box.radii, 0, out, 0, 8)
        return true
    }

    internal fun applyBackgroundImage(
        url: String,
        sizeMode: Int,
        repeatMode: Int,
        widthAuto: Boolean = true,
        heightAuto: Boolean = true,
        widthPct: Float = 0f,
        widthPx: Float = 0f,
        heightPct: Float = 0f,
        heightPx: Float = 0f,
        posXPct: Float = 0f,
        posXPx: Float = 0f,
        posYPct: Float = 0f,
        posYPx: Float = 0f,
        bundleAssetPrefix: String?,
        bundleDir: File?,
    ) {
        if (url.isEmpty() && bgImgDrawer == null) return
        val drawer = bgImgDrawer ?: BakeBackgroundImageDrawer().also { bgImgDrawer = it }
        drawer.apply(
            this, url, sizeMode, repeatMode, widthAuto, heightAuto,
            widthPct, widthPx, heightPct, heightPx, posXPct, posXPx, posYPct, posYPx,
            bundleAssetPrefix, bundleDir,
        ) {
            updateWillNotDraw()
            invalidate()
        }
    }

    init {
        setWillNotDraw(true)
        clipChildren = false
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (!isLaidOut && frameR > frameL && frameB > frameT) {
            reapplyLastFrame()
        }
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        val pageContainer = parent as? BakePageContainer
        if (pageContainer == null && isLaidOut && frameL == l && frameT == t && frameR == r && frameB == b && width == (r - l) && height == (b - t)) {
            return
        }
        val moved = frameL != l || frameT != t
        val resized = (frameR - frameL) != (r - l) || (frameB - frameT) != (b - t)
        frameL = l
        frameT = t
        frameR = r
        frameB = b
        reapplyLastFrame()
        if (resized) {
            BakeStickyHelper.reapplyPivot(this)
            if (box.gradStopCount >= 2) {
                box.invalidateGradient()
                invalidate()
            }
        }
        if (moved) (parent as? View)?.invalidate()
        if (groupAlpha != 255 && (moved || resized)) invalidate()
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        val prevOverflowClip = box.overflowClip
        box.applyVisual(bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle, overflowClip)
        // dispatchDraw clips overflowClip views once at the container level; keeping clipChildren=false
        // avoids Android HWUI forcing a per-child RenderNode clipToBounds scissor that breaks Skia batching.
        clipChildren = false
        val targetOpacity = BakeAlphaLogic.clampOpacity(opacity)
        val hasEffects = effectsOverlay?.isActive == true
        if (BakeAlphaLogic.needsAlphaModeResync(prevOverflowClip, overflowClip, hasEffects, hasEffects, alpha)) {
            if (alpha == targetOpacity) {
                // View.setAlpha short-circuits when the value is unchanged; toggle through 1f so
                // Android re-evaluates onSetAlpha and switches between groupAlpha and RenderNode alpha.
                alpha = 1f
            }
            alpha = targetOpacity
        } else if (alpha != targetOpacity) {
            alpha = targetOpacity
        }
        if (elevation != elevationPx) elevation = elevationPx
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
        updateWillNotDraw()
        if (box.hasDrawableContent || overflowClip || backdropBlur != null) {
            invalidate()
        }
    }

    fun applyGradient(
        angleDeg: Float,
        stopCount: Int,
        c0: Int,
        c1: Int,
        c2: Int,
        c3: Int,
        s0: Float,
        s1: Float,
        s2: Float,
        s3: Float,
    ) {
        if (!box.applyGradient(angleDeg, stopCount, c0, c1, c2, c3, s0, s1, s2, s3)) return
        updateWillNotDraw()
        invalidate()
    }

    internal fun applyShadow(
        colorArgb: Int,
        offsetXPx: Float,
        offsetYPx: Float,
        radiusPx: Float,
        opacity: Float,
    ) {
        if (!box.applyShadow(colorArgb, offsetXPx, offsetYPx, radiusPx, opacity)) return
        if (box.hasShadow && elevation != 0f) elevation = 0f
        updateWillNotDraw()
        invalidate()
        (parent as? View)?.invalidate()
    }

    // Android's implicit alpha layer ends at the view bounds, even with clipChildren=false.
    // Composite the group once in the parent clip so overflowing children remain visible.
    internal var groupAlpha = BakeAlphaLogic.OPAQUE
        private set

    /** Returns whether the view blends [alphaByte] itself. */
    private fun updateGroupAlpha(alphaByte: Int): Boolean {
        val next = BakeAlphaLogic.nextGroupAlpha(alphaByte, box.overflowClip, effectsOverlay?.isActive == true)
        if (groupAlpha != next) {
            groupAlpha = next
            updateWillNotDraw()
            invalidate()
        }
        return next != BakeAlphaLogic.OPAQUE
    }

    private fun syncGroupAlphaAfterAlphaChange() {
        updateGroupAlpha(BakeAlphaLogic.effectiveAlphaByte(alpha, BakeAndroid9Calls.transitionAlpha(this)))
    }

    // Hardware View.draw sends 255 to clear its drawing alpha after recording, even
    // for translucent views. Keep the effective alpha for the next recording because
    // Android calls setDisplayListProperties only after draw(Canvas) has finished.
    override fun onSetAlpha(alpha: Int): Boolean = updateGroupAlpha(
        if (alpha == 255) (this.alpha * BakeAndroid9Calls.transitionAlpha(this) * 255f).toInt() else alpha,
    )

    // Android can omit the effective alpha callback when a transition ends at 1.
    override fun setAlpha(alpha: Float) {
        super.setAlpha(BakeAlphaLogic.clampOpacity(alpha))
        syncGroupAlphaAfterAlphaChange()
    }

    override fun setTransitionAlpha(alpha: Float) {
        BakeAndroid9Calls.superSetTransitionAlpha(this, alpha) { super.setTransitionAlpha(alpha) }
        syncGroupAlphaAfterAlphaChange()
    }

    override fun draw(canvas: Canvas) {
        // RenderNode hides a zero-alpha recording and can reuse it when only the opacity changes.
        // A software capture has no such compositor and must omit the invisible view itself.
        if (BackdropCaptureSuppression.isHidden(this) || groupAlpha == 0 || (alpha <= 0f && !canvas.isHardwareAccelerated)) return
        if (groupAlpha == 255) {
            super.draw(canvas)
            return
        }
        val ov = effectsOverlay?.takeIf { it.isActive }
        val save = if (ov != null && (box.overflowClip || childCount == 0)) {
            val sx = scrollX.toFloat()
            val sy = scrollY.toFloat()
            canvas.saveLayerAlpha(
                sx - ov.outsetLeftPx,
                sy - ov.outsetTopPx,
                sx + width.toFloat() + ov.outsetRightPx,
                sy + height.toFloat() + ov.outsetBottomPx,
                groupAlpha,
            )
        } else if (box.overflowClip || childCount == 0) {
            canvas.saveLayerAlpha(null, groupAlpha)
        } else {
            // On a recording canvas getClipBounds() only covers this view's display list.
            val sx = scrollX.toFloat()
            val sy = scrollY.toFloat()
            val p = parent as? View
            val x0 = sx + (p?.scrollX ?: 0) - x
            val y0 = sy + (p?.scrollY ?: 0) - y
            val left = min(sx - (ov?.outsetLeftPx ?: 0f), x0)
            val top = min(sy - (ov?.outsetTopPx ?: 0f), y0)
            val right = max(sx + width.toFloat() + (ov?.outsetRightPx ?: 0f), x0 + (p?.width ?: 0))
            val bottom = max(sy + height.toFloat() + (ov?.outsetBottomPx ?: 0f), y0 + (p?.height ?: 0))
            canvas.saveLayerAlpha(left, top, right, bottom, groupAlpha)
        }
        super.draw(canvas)
        canvas.restoreToCount(save)
    }

    private var transitionGroupOverride: Boolean? = null

    override fun setTransitionGroup(isTransitionGroup: Boolean) {
        transitionGroupOverride = isTransitionGroup
        super.setTransitionGroup(isTransitionGroup)
    }

    // Android cannot see backgrounds painted in onDraw when grouping views for transitions.
    override fun isTransitionGroup(): Boolean =
        transitionGroupOverride ?: (super.isTransitionGroup() || hasVisualContent())

    private fun hasVisualContent() =
        backdropBlur != null || box.hasDrawableContent || bgImgDrawer?.hasBitmap == true || effectsOverlay?.isActive == true

    private fun updateWillNotDraw() {
        val needsDraw = groupAlpha != 255 || hasVisualContent()
        if (willNotDraw() == needsDraw) setWillNotDraw(!needsDraw)
    }

    internal fun frameWidthPx(): Int = max(0, frameR - frameL)

    internal fun frameHeightPx(): Int = max(0, frameB - frameT)

    internal fun reapplyLastFrame() {
        val pageContainer = parent as? BakePageContainer
        if (pageContainer != null) {
            pageContainer.layoutPageView(this, frameL, frameT, frameR, frameB)
        } else {
            layout(frameL, frameT, frameR, frameB)
        }
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(frameWidthPx(), frameHeightPx())
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        // Core positions children directly via setFrame.
    }

    override fun drawChild(canvas: Canvas, child: View, drawingTime: Long): Boolean =
        if (BackdropCaptureSuppression.capturing) drawCapturedChild(canvas, child, drawingTime)
        else super.drawChild(canvas, child, drawingTime)

    private fun drawCapturedChild(canvas: Canvas, child: View, drawingTime: Long): Boolean =
        if (child is BakeView) super.drawChild(canvas, child, drawingTime)
        else BackdropCaptureSuppression.drawNative(canvas, child) { super.drawChild(canvas, child, drawingTime) }

    override fun dispatchDraw(canvas: Canvas) {
        if (BackdropCaptureSuppression.isHidden(this)) return
        val clip = box.overflowClip
        if (clip && (width <= 0 || height <= 0)) return
        val save = if (clip) canvas.save() else 0
        if (clip) box.clipChildren(canvas, scrollX.toFloat(), scrollY.toFloat(), width.toFloat(), height.toFloat())
        val children = BackdropCaptureSuppression.childrenForCapture(this)
        if (children == null) {
            super.dispatchDraw(canvas)
        } else {
            val time = drawingTime
            for (child in children) drawCapturedChild(canvas, child, time)
        }
        if (clip) canvas.restoreToCount(save)
    }

    override fun onDraw(canvas: Canvas) {
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return
        val ov = effectsOverlay
        if (ov != null && ov.isActive) {
            backdropBlur?.draw(canvas, box, w, h)
            ov.draw(canvas)
            bgImgDrawer?.draw(canvas, box, w, h, resources.displayMetrics.density)
            return
        }
        box.drawShadow(canvas, w, h)
        backdropBlur?.draw(canvas, box, w, h)
        box.drawBackground(canvas, w, h)
        bgImgDrawer?.draw(canvas, box, w, h, resources.displayMetrics.density)
        box.drawBorder(canvas, w, h)
    }
}
