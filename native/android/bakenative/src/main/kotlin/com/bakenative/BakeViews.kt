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
    internal var maskDrawer: BakeMaskDrawer? = null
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

    internal var passesPointerThrough: Boolean = false
    private var touchListener: OnTouchListener? = null
    private var activeTouchTarget: View? = null
    private var selfHandlingTouch: Boolean = false
    private var disallowInterceptTouch: Boolean = false

    override fun setOnTouchListener(l: OnTouchListener?) {
        touchListener = l
        super.setOnTouchListener(l)
    }

    override fun requestDisallowInterceptTouchEvent(disallowIntercept: Boolean) {
        disallowInterceptTouch = disallowIntercept
        super.requestDisallowInterceptTouchEvent(disallowIntercept)
    }

    // Standard ViewGroup.dispatchTouchEvent skips children whenever a touch lies outside their
    // own frame, letting touches on an overflowing child fall through to earlier siblings behind.
    // Dispatch in reverse paint/Z order and descend into unclipped (`overflow: visible`) BakeViews
    // even when the point is outside their bounds, while still honoring clip, transforms,
    // `pointer-events: none | box-none`, and scroll interception.
    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        if (!onFilterTouchEventForSecurity(ev)) return false
        val action = ev.actionMasked
        if (action == MotionEvent.ACTION_DOWN) {
            cancelActiveTouchTarget(ev)
            selfHandlingTouch = false
            disallowInterceptTouch = false

            val inSelf = BakeHitTestLogic.isPointInBox(ev.x, ev.y, width, height)
            if (clipsHitTesting() && !inSelf) return false

            val intercepted = inSelf && !disallowInterceptTouch && onInterceptTouchEvent(ev)
            if (!intercepted) {
                val localPt = FloatArray(2)
                for (child in snapshotChildrenInReversePaintOrder(this)) {
                    if (child.parent !== this || !isChildVisibleForTouch(child)) continue
                    if (!transformPointToChildLocal(this, child, ev.x, ev.y, localPt)) continue
                    val childIsBake = child is BakeView
                    val childClips = !childIsBake || child.clipsHitTesting()
                    val inChild = BakeHitTestLogic.isPointInBox(localPt[0], localPt[1], child.width, child.height)
                    if (!BakeHitTestLogic.shouldDispatchToChild(
                            visible = true,
                            inChildBounds = inChild,
                            childIsBakeContainer = childIsBake,
                            childClipsHitTest = childClips,
                            childPassesPointerThrough = BakePointerPassThrough.isPassThrough(child),
                        )
                    ) {
                        continue
                    }
                    val childEv = obtainChildMotionEvent(this, child, ev) ?: continue
                    val handled = try {
                        child.dispatchTouchEvent(childEv)
                    } finally {
                        childEv.recycle()
                    }
                    if (handled) {
                        activeTouchTarget = child
                        return true
                    }
                }
            }
            val hitOverflowDescendant = !inSelf && !clipsHitTesting() &&
                hitTestDeepestView(this, ev.x, ev.y, excludeSelf = true) != null
            if (BakeHitTestLogic.canSelfConsumeHit(inSelf || hitOverflowDescendant, passesPointerThrough) &&
                dispatchToSelf(ev, hitOnOverflowDescendant = hitOverflowDescendant)
            ) {
                selfHandlingTouch = true
                return true
            }
            return false
        }

        val isEnd = action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL
        val target = activeTouchTarget
        if (target != null) {
            if (target.parent !== this) {
                activeTouchTarget = null
                if (isEnd) disallowInterceptTouch = false
                return false
            }
            val intercepted = action != MotionEvent.ACTION_CANCEL && !disallowInterceptTouch && onInterceptTouchEvent(ev)
            if (intercepted) {
                cancelActiveTouchTarget(ev)
                selfHandlingTouch = !isEnd
                if (isEnd) disallowInterceptTouch = false
                return true
            }
            val childEv = obtainChildMotionEvent(this, target, ev)
            val handled = if (childEv != null) {
                try {
                    target.dispatchTouchEvent(childEv)
                } finally {
                    childEv.recycle()
                }
            } else {
                false
            }
            if (isEnd) {
                activeTouchTarget = null
                disallowInterceptTouch = false
            }
            return handled
        }

        if (selfHandlingTouch) {
            val inSelf = BakeHitTestLogic.isPointInBox(ev.x, ev.y, width, height)
            val hitOverflowDescendant = !inSelf && !clipsHitTesting() &&
                hitTestDeepestView(this, ev.x, ev.y, excludeSelf = true) != null
            val handled = dispatchToSelf(ev, hitOnOverflowDescendant = hitOverflowDescendant)
            if (isEnd) {
                selfHandlingTouch = false
                disallowInterceptTouch = false
            }
            return handled
        }

        if (isEnd) {
            disallowInterceptTouch = false
        }
        return false
    }

    private fun cancelActiveTouchTarget(ev: MotionEvent) {
        val target = activeTouchTarget ?: return
        activeTouchTarget = null
        if (target.parent !== this) return
        val cancelEv = obtainChildMotionEvent(this, target, ev, overrideAction = MotionEvent.ACTION_CANCEL) ?: return
        try {
            target.dispatchTouchEvent(cancelEv)
        } finally {
            cancelEv.recycle()
        }
    }

    private fun dispatchToSelf(ev: MotionEvent, hitOnOverflowDescendant: Boolean): Boolean {
        val listener = touchListener
        if (listener != null && isEnabled && listener.onTouch(this, ev)) {
            return true
        }
        if (hitOnOverflowDescendant && this !is BakeScroll && this !is BakeModalView) {
            // View.onTouchEvent clears PRESSED on ACTION_MOVE/UP when coordinates fall outside
            // [0, width) x [0, height). While the touch remains over an unclipped descendant
            // (e.g. an overflowing label/badge inside a clickable button), clamp the copy passed
            // to onTouchEvent so press/click completes cleanly, while dragging off still cancels.
            val clamped = MotionEvent.obtain(ev)
            val cx = if (width > 0) ev.x.coerceIn(0f, (width - 1).toFloat()) else 0f
            val cy = if (height > 0) ev.y.coerceIn(0f, (height - 1).toFloat()) else 0f
            clamped.setLocation(cx, cy)
            return try {
                onTouchEvent(clamped)
            } finally {
                clamped.recycle()
            }
        }
        return onTouchEvent(ev)
    }

    internal fun currentBackgroundArgb(): Int? = if (box.hasBg) box.bgArgb else null

    internal fun copyCornerRadii(out: FloatArray): Boolean {
        if (!box.hasAnyRadius || out.size < 8) return false
        System.arraycopy(box.radii, 0, out, 0, 8)
        return true
    }

    internal fun applyMask(
        url: String,
        sizeMode: Int,
        repeatMode: Int,
        widthAuto: Boolean,
        heightAuto: Boolean,
        widthPct: Float,
        widthPx: Float,
        heightPct: Float,
        heightPx: Float,
        posXPct: Float,
        posXPx: Float,
        posYPct: Float,
        posYPx: Float,
        maskMode: Int,
        gradWidth: Int,
        gradHeight: Int,
        gradRgba: ByteBuffer?,
        bundleAssetPrefix: String?,
        bundleDir: File?,
    ) {
        val drawer = maskDrawer ?: BakeMaskDrawer().also { maskDrawer = it }
        drawer.apply(
            this, url, sizeMode, repeatMode, widthAuto, heightAuto,
            widthPct, widthPx, heightPct, heightPx, posXPct, posXPx, posYPct, posYPx,
            maskMode, gradWidth, gradHeight, gradRgba, bundleAssetPrefix, bundleDir,
        ) {
            updateWillNotDraw()
            invalidate()
        }
    }

    internal fun clearMask() {
        val drawer = maskDrawer ?: return
        drawer.clear()
        maskDrawer = null
        updateWillNotDraw()
        invalidate()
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
        val md = maskDrawer?.takeIf { it.isActive }
        if (md != null) {
            val w = width.toFloat()
            val h = height.toFloat()
            if (w <= 0f || h <= 0f) return
            val maskSave = canvas.saveLayer(0f, 0f, w, h, null)
            try {
                drawUnmasked(canvas)
                md.drawMask(canvas, w, h, resources.displayMetrics.density)
            } finally {
                canvas.restoreToCount(maskSave)
            }
            return
        }
        drawUnmasked(canvas)
    }

    private fun drawUnmasked(canvas: Canvas) {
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
            maskDrawer?.isActive == true ||
            effectsOverlay?.isActive == true ||
            backdropBlur != null
    }

    private fun updateWillNotDraw() {
        val needsDraw = groupAlpha != 255 ||
            box.hasDrawableContent ||
            bgImgDrawer?.hasBitmap == true ||
            maskDrawer?.isActive == true ||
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
