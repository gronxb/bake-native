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
 * Direct-frame view contract driven by `bake-core` via cached JNI callbacks (zero Android measure/layout passes).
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

    fun create(typeId: Int, context: Context): View? = factories[typeId]?.make?.invoke(context)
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
    if (bounds.isEmpty && host.isShown && host.alpha > 0f) {
        bounds.setEmpty()
        // Accessibility services prune zero-sized containers before visiting
        // their children. Include the overflow of an unclipped anchor.
        if (host is BakeView && host !is BakeScroll && !host.box.overflowClip &&
            (host.width == 0 || host.height == 0)
        ) {
            val childBounds = Rect()
            for (i in 0 until host.childCount) {
                val child = host.getChildAt(i)
                if (child.isShown && child.alpha > 0f && child.getGlobalVisibleRect(childBounds)) {
                    bounds.union(childBounds)
                }
            }
        } else if (!host.getGlobalVisibleRect(bounds)) {
            bounds.setEmpty()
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
            if (host.width == 0 || host.height == 0) info.isVisibleToUser = true
            if (Build.VERSION.SDK_INT >= 34) info.setBoundsInWindow(bounds)
            val origin = IntArray(2)
            host.rootView.getLocationOnScreen(origin)
            bounds.offset(origin[0], origin[1])
            info.setBoundsInScreen(bounds)
        }
    }
}

open class BakeView(context: Context) : ViewGroup(context), BakeFramedView {
    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0

    internal val box = BakeBoxVisual()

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
        suppressChildren: Boolean,
    ) {
        val wasActive = effectsOverlay?.isActive == true
        val ov = effectsOverlay ?: BakeEffectsOverlay().also { effectsOverlay = it }
        ov.update(
            outsetLeftPx, outsetTopPx, outsetRightPx, outsetBottomPx,
            widthPx, heightPx, rgba, suppressChildren,
        )
        if (elevation != 0f) elevation = 0f
        if (wasActive != ov.isActive) {
            resyncGroupAlpha()
        }
        updateWillNotDraw()
        invalidate()
        (parent as? View)?.invalidate()
    }

    internal fun clearEffectsBitmap() {
        val ov = effectsOverlay ?: return
        val wasActive = ov.isActive
        if (ov.clear()) {
            if (wasActive) {
                resyncGroupAlpha()
            }
            updateWillNotDraw()
            invalidate()
            (parent as? View)?.invalidate()
        }
    }

    override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        // Anonymous containers have no accessibility delegate.
        restoreOverflowBounds(this, info)
    }

    // Leave generic views that expose nothing out of the tree, as Chromium does (BakeA11yPrune).
    override fun addChildrenForAccessibility(outChildren: ArrayList<View>) {
        val from = outChildren.size
        super.addChildrenForAccessibility(outChildren)
        BakeA11yPrune.dropInert(outChildren, from)
    }

    private var overflowTarget: BakeView? = null

    // ViewGroup ignores touches outside a child's frame. If no regular child took
    // the down, let an unclipped anchor dispatch it to its overflowing children.
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (dispatchOverflowTouch(event)) return true
        if (event.actionMasked == MotionEvent.ACTION_DOWN &&
            (event.x < 0 || event.x >= width || event.y < 0 || event.y >= height)
        ) return false
        return super.onTouchEvent(event)
    }

    internal fun dispatchOverflowTouch(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
            overflowTarget = null
            for (i in childCount - 1 downTo 0) {
                val child = getChildAt(i) as? BakeView ?: continue
                if (child is BakeScroll || child.box.overflowClip || child.visibility != VISIBLE || child.childCount == 0) continue
                val x = event.x + scrollX - child.x
                val y = event.y + scrollY - child.y
                if (x >= 0 && x < child.width && y >= 0 && y < child.height) continue
                if (child.containsOverflowPoint(x, y) && child.dispatchOverflow(event, x, y)) {
                    overflowTarget = child
                    return true
                }
            }
        } else {
            overflowTarget?.let { child ->
                if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) overflowTarget = null
                child.dispatchOverflow(event, event.x + scrollX - child.x, event.y + scrollY - child.y)
                return true
            }
        }
        return false
    }

    // A pointer listener runs before onTouchEvent and can consume even an out-of-bounds
    // down. Never dispatch a speculative touch to a branch that the pointer missed.
    private fun containsOverflowPoint(x: Float, y: Float): Boolean {
        for (i in childCount - 1 downTo 0) {
            val child = getChildAt(i)
            if (child.visibility != VISIBLE) continue
            val cx = x + scrollX - child.x
            val cy = y + scrollY - child.y
            if (cx >= 0 && cx < child.width && cy >= 0 && cy < child.height) return true
            if (child is BakeView && child !is BakeScroll && !child.box.overflowClip &&
                child.containsOverflowPoint(cx, cy)
            ) return true
        }
        return false
    }

    private fun dispatchOverflow(event: MotionEvent, x: Float, y: Float): Boolean {
        val local = MotionEvent.obtain(event)
        local.setLocation(x, y)
        val handled = dispatchTouchEvent(local)
        local.recycle()
        return handled
    }

    internal fun currentBackgroundArgb(): Int? = if (box.hasBg) box.bgArgb else null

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
            val pageContainer = parent as? BakePageContainer
            if (pageContainer != null) {
                pageContainer.layoutPageView(this, frameL, frameT, frameR, frameB)
            } else {
                layout(frameL, frameT, frameR, frameB)
            }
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
        if (pageContainer != null) {
            pageContainer.layoutPageView(this, l, t, r, b)
        } else {
            layout(l, t, r, b)
        }
        if (resized) {
            BakeStickyHelper.reapplyPivot(this)
            if (box.gradStopCount >= 2) {
                box.invalidateGradient()
                invalidate()
            }
        }
        if (moved) {
            (parent as? View)?.invalidate()
        }
        if (groupAlpha != 255 && (moved || resized)) {
            invalidate()
        }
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
        val tz = if (zIndex == 0 && BakeStickyHelper.hasActiveSticky(this)) {
            BakeStickyHelper.stickyMinZPx(this)
        } else {
            zIndex.toFloat()
        }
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
    internal var groupAlpha = 255
        private set

    private fun applyAlphaDecision(decision: BakeAlphaDecision): Boolean {
        if (decision.needsInvalidation) {
            groupAlpha = decision.nextGroupAlpha
            updateWillNotDraw()
            invalidate()
        }
        return decision.handledByView
    }

    private fun syncGroupAlphaAfterAlphaChange() {
        val decision = BakeAlphaLogic.resolvePostAlphaSync(
            viewAlpha = alpha,
            transitionAlpha = transitionAlpha,
            currentGroupAlpha = groupAlpha,
            overflowClip = box.overflowClip,
            hasActiveEffectsOverlay = effectsOverlay?.isActive == true,
        )
        if (decision != null) {
            applyAlphaDecision(decision)
        }
    }

    override fun onSetAlpha(alpha: Int): Boolean {
        val decision = BakeAlphaLogic.resolveOnSetAlpha(
            alphaByte = alpha,
            currentGroupAlpha = groupAlpha,
            overflowClip = box.overflowClip,
            hasActiveEffectsOverlay = effectsOverlay?.isActive == true,
        )
        return applyAlphaDecision(decision)
    }

    // View reports alpha × transitionAlpha to onSetAlpha only while it is below 1, and never
    // reports it again when alpha or transitionAlpha returns to 1. Resync groupAlpha on both
    // setters so transitions ending at 1.0 never leave a stale saveLayerAlpha active.
    override fun setAlpha(alpha: Float) {
        super.setAlpha(BakeAlphaLogic.clampOpacity(alpha))
        syncGroupAlphaAfterAlphaChange()
    }

    override fun setTransitionAlpha(alpha: Float) {
        super.setTransitionAlpha(alpha)
        syncGroupAlphaAfterAlphaChange()
    }

    override fun draw(canvas: Canvas) {
        if (BackdropCaptureSuppression.isHidden(this) || groupAlpha == 0 || alpha <= 0f) return
        if (groupAlpha == 255) {
            super.draw(canvas)
            return
        }
        val ov = effectsOverlay?.takeIf { it.isActive }
        val save = if (ov != null && (box.overflowClip || childCount == 0 || ov.suppressChildren)) {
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

    /**
     * Android's [ViewGroup.isTransitionGroup] only treats a container as a visual unit when
     * [getBackground] is non-null (or an explicit override is set). Because [BakeView] paints CSS
     * backgrounds, gradients, borders, shadows, and effects directly in [onDraw], report `true`
     * whenever this view draws visual content so [android.transition.Fade] and AndroidX transitions
     * fade container backgrounds instead of skipping them and snapping them opaque on frame 0.
     */
    override fun isTransitionGroup(): Boolean {
        transitionGroupOverride?.let { return it }
        return super.isTransitionGroup() ||
            box.hasDrawableContent ||
            bgImgDrawer?.hasBitmap == true ||
            effectsOverlay?.isActive == true ||
            backdropBlur != null
    }

    private fun updateWillNotDraw() {
        val needsDraw = groupAlpha != 255 ||
            box.hasDrawableContent ||
            bgImgDrawer?.hasBitmap == true ||
            effectsOverlay?.isActive == true ||
            backdropBlur != null
        if (willNotDraw() == needsDraw) {
            setWillNotDraw(!needsDraw)
        }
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
        setMeasuredDimension(max(0, frameR - frameL), max(0, frameB - frameT))
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        // Core positions children directly via setFrame.
    }

    override fun dispatchDraw(canvas: Canvas) {
        if (effectsOverlay?.suppressChildren == true) return
        if (box.overflowClip && width > 0 && height > 0) {
            val save = canvas.save()
            val sx = scrollX.toFloat()
            val sy = scrollY.toFloat()
            box.clipChildren(canvas, sx, sy, width.toFloat(), height.toFloat())
            super.dispatchDraw(canvas)
            canvas.restoreToCount(save)
        } else {
            super.dispatchDraw(canvas)
        }
    }

    override fun onDraw(canvas: Canvas) {
        if (BackdropCaptureSuppression.isHidden(this)) return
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
