package com.bakenative

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Unclipped per-Fragment transition surface owned by [BakePageFragment].
 *
 * Mirrors iOS `BakePageController`: holds the renderer's page view alongside the page's own
 * native [BakeHeaderView] and any hosted [BakeTabBarView] so push/pop transitions animate
 * header, body, and bottom tab bar together as one cohesive unit without clipping inside a
 * page's [BakeScroll].
 */
internal class BakePageContainer(
    context: Context,
    val page: View,
    /** The direction of the root's language: the page is outside the root, in the host's own views. */
    val rtl: Boolean = false,
) : FrameLayout(context) {
    private val density = context.resources.displayMetrics.density

    internal var headerView: BakeHeaderView? = null
        private set
    internal var hostedTabBar: BakeTabBarView? = null
    internal var onLayoutHostedTabBar: (() -> Unit)? = null
    internal val contentInsetTopPx: Int get() = headerContentInsetTopPx

    private var headerHeightPx: Int = 0
    private var headerContentInsetTopPx: Int = 0
    private var lastHeaderPayload: String = ""
    private var lastCanPop: Boolean = false
    private var lastTopPadPx: Int = -1
    private var lastLeftPadPx: Int = -1
    private var lastRightPadPx: Int = -1
    private var lastInsetBelow: Boolean = false
    private var lastTransparent: Boolean = false
    private var observedParent: ViewGroup? = null
    private val parentResizeListener = View.OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
        fitToParent()
    }

    private fun chromeTranslationZ(): Float =
        page.z + 32f * density

    init {
        clipChildren = false
        clipToPadding = false
        layoutDirection = if (rtl) View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR
        attachPage()
    }

    internal fun attachPage() {
        if (page.parent === this) return
        (page.parent as? ViewGroup)?.removeView(page)
        addView(page, 0)
    }

    private fun ensureChromeOrder(hdr: View) {
        val bar = hostedTabBar?.takeIf { it.parent === this }
        if (bar != null) {
            if (indexOfChild(hdr) != childCount - 2) {
                hdr.bringToFront()
                bar.bringToFront()
            } else if (indexOfChild(bar) != childCount - 1) {
                bar.bringToFront()
            }
        } else if (indexOfChild(hdr) != childCount - 1) {
            hdr.bringToFront()
        }
    }

    override fun onViewRemoved(child: View?) {
        super.onViewRemoved(child)
        if (child != null && child === hostedTabBar) {
            hostedTabBar = null
            child.translationZ = 0f
            child.outlineProvider = android.view.ViewOutlineProvider.BACKGROUND
        } else if (child != null && child === headerView) {
            headerView = null
        }
    }

    internal fun applyHeader(
        source: BakeHeaderView?,
        canPop: Boolean,
        headerTopPadPx: Int,
        effLeftPx: Int,
        effRightPx: Int,
        insetContentBelowHeader: Boolean,
        onItemPress: (String) -> Unit,
        onBackPress: () -> Unit,
    ) {
        if (source == null || source.isHiddenHeader || !source.lastPayload.startsWith("{")) {
            clearHeader()
            return
        }
        val payload = source.lastPayload
        val transparent = source.isTransparentHeader
        val existing = headerView
        val targetZ = chromeTranslationZ()
        val stateChanged = existing == null ||
            payload != lastHeaderPayload ||
            canPop != lastCanPop ||
            headerTopPadPx != lastTopPadPx ||
            effLeftPx != lastLeftPadPx ||
            effRightPx != lastRightPadPx ||
            insetContentBelowHeader != lastInsetBelow ||
            transparent != lastTransparent

        val hdr = existing ?: BakeHeaderView(context).also {
            it.pinnedToRoot = true
            it.elevation = 0f
            it.outlineProvider = null
            addView(it)
            headerView = it
        }
        hdr.setHeaderItemHandler(onItemPress)
        if (stateChanged) {
            hdr.setBackButton(canPop, onBackPress)
            hdr.applyHeaderPayload(payload)
            if (hdr.paddingLeft != effLeftPx || hdr.paddingTop != headerTopPadPx || hdr.paddingRight != effRightPx || hdr.paddingBottom != 0) {
                hdr.setPadding(effLeftPx, headerTopPadPx, effRightPx, 0)
            }
            val baseH = if (hdr.desiredHeightPx > 0) hdr.desiredHeightPx else (56f * density).roundToInt()
            val totalH = baseH + headerTopPadPx
            val newContentInset = if (insetContentBelowHeader && !transparent) totalH else 0
            headerHeightPx = totalH
            headerContentInsetTopPx = newContentInset
            lastHeaderPayload = payload
            lastCanPop = canPop
            lastTopPadPx = headerTopPadPx
            lastLeftPadPx = effLeftPx
            lastRightPadPx = effRightPx
            lastInsetBelow = insetContentBelowHeader
            lastTransparent = transparent
        } else {
            hdr.setBackButton(canPop, onBackPress)
        }
        if (hdr.translationZ != targetZ) {
            hdr.translationZ = targetZ
        }
        ensureChromeOrder(hdr)
        if (width > 0 && height > 0) {
            if (stateChanged || hdr.width != width || hdr.height != headerHeightPx.coerceIn(0, height) || hdr.isLayoutRequested) {
                layoutManagedChildren(width, height)
            }
        } else if (stateChanged) {
            requestLayout()
        }
    }

    internal fun clearHeader() {
        val prev = headerView
        if (prev != null) {
            removeView(prev)
            headerView = null
        }
        val hadInset = headerHeightPx != 0 || headerContentInsetTopPx != 0
        headerHeightPx = 0
        headerContentInsetTopPx = 0
        lastHeaderPayload = ""
        lastTopPadPx = -1
        lastLeftPadPx = -1
        lastRightPadPx = -1
        if (hadInset && width > 0 && height > 0) {
            layoutManagedChildren(width, height)
        }
    }

    internal fun fitToParent(explicitParent: ViewGroup? = parent as? ViewGroup) {
        val targetW = explicitParent?.width?.takeIf { it > 0 }
            ?: (page as? BakeView)?.frameWidthPx()?.takeIf { it > 0 }
            ?: page.width.takeIf { it > 0 }
            ?: width
        val targetH = explicitParent?.height?.takeIf { it > 0 }
            ?: (page as? BakeView)?.frameHeightPx()?.takeIf { it > 0 }
            ?: page.height.takeIf { it > 0 }
            ?: height
        if (targetW <= 0 || targetH <= 0) return
        if (width != targetW || height != targetH || left != 0 || top != 0 || isLayoutRequested || !isLaidOut) {
            val wasLaidOut = isLaidOut
            measure(
                MeasureSpec.makeMeasureSpec(targetW, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(targetH, MeasureSpec.EXACTLY),
            )
            layout(0, 0, targetW, targetH)
            if (!wasLaidOut) layoutManagedChildren(targetW, targetH)
        } else {
            layoutManagedChildren(targetW, targetH)
        }
    }

    /**
     * Positions [target] (our wrapped `BakeView`/`BakeScroll`) while preserving [headerContentInsetTopPx]
     * and preventing full-height scroll pages from extending below this container's clipped bottom.
     */
    internal fun layoutPageView(target: View, rawL: Int, rawT: Int, rawR: Int, rawB: Int) {
        if (target !== page || target.parent !== this) {
            target.layout(rawL, rawT, rawR, rawB)
            return
        }
        val containerH = height.takeIf { it > 0 } ?: max(0, rawB - rawT)
        val contentTop = headerContentInsetTopPx.coerceIn(0, containerH)
        val l = rawL
        val t = rawT + contentTop
        val r = rawR
        val rawHeight = max(0, rawB - rawT)
        val clampedBottom = if (contentTop > 0 && containerH > 0) {
            min(t + rawHeight, containerH).coerceAtLeast(t)
        } else {
            t + rawHeight
        }
        if (target.left != l || target.top != t || target.right != r || target.bottom != clampedBottom || !target.isLaidOut) {
            target.layout(l, t, r, clampedBottom)
        }
    }

    internal fun detachAll() {
        detachParentListener()
        onLayoutHostedTabBar = null
        hostedTabBar?.let { bar ->
            if (bar.parent === this) removeView(bar)
        }
        hostedTabBar = null
        headerView?.let { hdr ->
            if (hdr.parent === this) removeView(hdr)
        }
        headerView = null
        lastHeaderPayload = ""
        if (page.parent === this) {
            removeView(page)
        }
    }

    private fun attachParentListener() {
        val p = parent as? ViewGroup
        if (observedParent === p) return
        observedParent?.removeOnLayoutChangeListener(parentResizeListener)
        observedParent = p
        p?.addOnLayoutChangeListener(parentResizeListener)
    }

    private fun detachParentListener() {
        observedParent?.removeOnLayoutChangeListener(parentResizeListener)
        observedParent = null
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        attachParentListener()
        fitToParent()
    }

    override fun onDetachedFromWindow() {
        detachParentListener()
        super.onDetachedFromWindow()
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val wMode = MeasureSpec.getMode(widthMeasureSpec)
        val hMode = MeasureSpec.getMode(heightMeasureSpec)
        val w = if (wMode != MeasureSpec.UNSPECIFIED) {
            MeasureSpec.getSize(widthMeasureSpec)
        } else {
            (page as? BakeView)?.frameWidthPx()?.takeIf { it > 0 } ?: max(page.width, suggestedMinimumWidth)
        }
        val h = if (hMode != MeasureSpec.UNSPECIFIED) {
            MeasureSpec.getSize(heightMeasureSpec)
        } else {
            (page as? BakeView)?.frameHeightPx()?.takeIf { it > 0 } ?: max(page.height, suggestedMinimumHeight)
        }
        setMeasuredDimension(max(0, w), max(0, h))
        if (page.parent === this && page !is BakeFramedView) {
            val contentH = max(0, h - headerContentInsetTopPx)
            page.measure(
                MeasureSpec.makeMeasureSpec(max(0, w), MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(contentH, MeasureSpec.EXACTLY),
            )
        }
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        val w = max(0, right - left)
        val h = max(0, bottom - top)
        if (w <= 0 || h <= 0) return
        layoutManagedChildren(w, h)
    }

    private fun layoutManagedChildren(w: Int, h: Int) {
        if (page.parent === this) {
            val contentTop = headerContentInsetTopPx.coerceIn(0, h)
            if (page is BakeFramedView) {
                val pw = (page as? BakeView)?.frameWidthPx()?.takeIf { it > 0 }
                    ?: page.width.takeIf { it > 0 }
                    ?: w
                val ph = (page as? BakeView)?.frameHeightPx()?.takeIf { it > 0 }
                    ?: page.height.takeIf { it > 0 }
                    ?: max(0, h - contentTop)
                layoutPageView(page, 0, 0, pw, ph)
            } else {
                val contentH = max(0, h - contentTop)
                page.measure(
                    MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY),
                    MeasureSpec.makeMeasureSpec(contentH, MeasureSpec.EXACTLY),
                )
                page.layout(0, contentTop, w, contentTop + contentH)
            }
        }
        headerView?.let { hdr ->
            if (hdr.parent === this && hdr.visibility == VISIBLE) {
                val targetZ = chromeTranslationZ()
                if (hdr.translationZ < targetZ) hdr.translationZ = targetZ
                val hdrH = headerHeightPx.coerceIn(0, h)
                if (hdrH > 0 && (hdr.left != 0 || hdr.top != 0 || hdr.right != w || hdr.bottom != hdrH || hdr.isLayoutRequested || !hdr.isLaidOut)) {
                    hdr.applyPinnedFrame(0, 0, w, hdrH)
                }
            }
        }
        hostedTabBar?.let { bar ->
            if (bar.parent === this) {
                val targetZ = chromeTranslationZ()
                if (bar.translationZ < targetZ) bar.translationZ = targetZ
                if (bar.outlineProvider != null) bar.outlineProvider = null
                onLayoutHostedTabBar?.invoke()
            }
        }
    }
}
