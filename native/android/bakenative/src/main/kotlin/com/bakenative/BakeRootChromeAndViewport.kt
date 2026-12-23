package com.bakenative

import android.app.Activity
import android.content.ContextWrapper
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.Drawable
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.view.Window
import android.view.WindowInsets
import com.bakenative.newer.Insets30
import java.lang.ref.WeakReference
import kotlin.math.max

internal class SavedWindowChromeState(
    val window: WeakReference<Window>,
    val decorBackground: Drawable?,
    val decorBackgroundColor: Int?,
    val statusBarColor: Int,
    val navigationBarColor: Int,
    val systemBarsAppearance: Int,
    val hasSystemBarsAppearance: Boolean,
)

internal fun BakeNativeRootView.hostActivity(): Activity? {
    var ctx = context
    while (ctx is ContextWrapper) {
        if (ctx is Activity) return ctx
        ctx = ctx.baseContext
    }
    return null
}

private fun hasHostActionBar(act: Activity): Boolean {
    if (act.actionBar?.isShowing == true) return true
    return runCatching {
        val ab = act.javaClass.getMethod("getSupportActionBar").invoke(act) ?: return@runCatching false
        ab.javaClass.getMethod("isShowing").invoke(ab) == true
    }.getOrDefault(false)
}

internal fun BakeNativeRootView.restoreWindowChrome() {
    val saved = savedWindowChrome ?: return
    savedWindowChrome = null
    lastSyncedWindowChromeBg = 0
    val win = saved.window.get() ?: return
    if (saved.decorBackgroundColor != null) {
        win.decorView.background = ColorDrawable(saved.decorBackgroundColor)
    } else {
        win.decorView.background = saved.decorBackground
    }
    @Suppress("DEPRECATION")
    if (Build.VERSION.SDK_INT < 35) {
        win.statusBarColor = saved.statusBarColor
        win.navigationBarColor = saved.navigationBarColor
    }
    if (Build.VERSION.SDK_INT >= 30 && saved.hasSystemBarsAppearance) {
        Insets30.setLightBars(win, saved.systemBarsAppearance)
    }
}

private fun BakeNativeRootView.detectOpaquePageBackground(
    group: ViewGroup,
    depth: Int = 0,
    offsetY: Int = 0,
): Int? {
    if (depth > 2 || width <= 0 || height <= 0) return null
    val minW = width * 0.9f
    val minH = height * 0.75f
    val maxTopPx = 16f * density
    for (i in 0 until group.childCount) {
        val child = group.getChildAt(i)
        if (child.visibility != View.VISIBLE || child.alpha <= 0.01f) continue
        val childTopInScroll = offsetY + child.top
        if (childTopInScroll > maxTopPx) continue
        if (child is BakeView && child.width >= minW && child.height >= minH) {
            val bg = child.currentBackgroundArgb()
            if (bg != null && ((bg ushr 24) and 0xFF) > 128) {
                return bg
            }
        }
        if (child is ViewGroup && child.width >= minW && child.height >= minH) {
            val nested = detectOpaquePageBackground(child, depth + 1, childTopInScroll)
            if (nested != null) return nested
        }
    }
    return null
}

internal fun BakeNativeRootView.syncSystemBarsToPageBackgroundImpl(overrideBg: Int? = null) {
    if (fitsContent) return
    val bg = overrideBg ?: run {
        val h = nativeHandle
        val rootBg = if (h != 0L) jniRootBgArgb(h) else 0
        if (((rootBg ushr 24) and 0xFF) > 128) {
            rootBg
        } else {
            detectOpaquePageBackground(pageScrollView)
                ?: if (((rootBg ushr 24) and 0xFF) > 0) rootBg else null
                // Nothing the page paints: Chromium's canvas (white unless the page opts into
                // a dark color-scheme), never the system's dark background.
                ?: if (h != 0L) jniCanvasArgb(h) else null
        }
    } ?: return
    if (bg != lastSyncedPageBg) {
        lastSyncedPageBg = bg
        setBackgroundColor(bg)
        pageScrollView.setBackgroundColor(bg)
    }
    if (!syncsHostWindowChrome || !isAttachedToWindow) return
    val act = hostActivity() ?: return
    if (hasHostActionBar(act)) return
    if (bg == lastSyncedWindowChromeBg && savedWindowChrome != null) return
    val win = act.window ?: return
    if (savedWindowChrome == null) {
        val hasController = Build.VERSION.SDK_INT >= 30 && Insets30.hasBarsController(win)
        val existingBg = win.decorView.background
        @Suppress("DEPRECATION")
        savedWindowChrome = SavedWindowChromeState(
            window = WeakReference(win),
            decorBackground = existingBg,
            decorBackgroundColor = (existingBg as? ColorDrawable)?.color,
            statusBarColor = win.statusBarColor,
            navigationBarColor = win.navigationBarColor,
            systemBarsAppearance = if (Build.VERSION.SDK_INT >= 30) Insets30.barsAppearance(win) else 0,
            hasSystemBarsAppearance = hasController,
        )
    }
    lastSyncedWindowChromeBg = bg
    val isDark = isDarkLuminance(bg)
    // Preserve the existing DecorView background alpha (and drawable instance when possible):
    // Android's Activity Transition framework sets decorView.background.alpha = 0 while an
    // enter/shared-element transition is postponed and fades it 0 -> 255 on start. Replacing
    // it with an opaque alpha=255 ColorDrawable snaps the window opaque before the zoom begins.
    val existingDecorBg = win.decorView.background
    val preservedAlpha = existingDecorBg?.alpha ?: 255
    if (existingDecorBg is ColorDrawable) {
        existingDecorBg.mutate()
        existingDecorBg.color = bg
        if (preservedAlpha != 255) existingDecorBg.alpha = preservedAlpha
    } else {
        win.decorView.background = ColorDrawable(bg).apply {
            if (preservedAlpha != 255) alpha = preservedAlpha
        }
    }
    @Suppress("DEPRECATION")
    if (Build.VERSION.SDK_INT < 35) {
        win.statusBarColor = bg
        win.navigationBarColor = bg
    }
    if (Build.VERSION.SDK_INT >= 30) {
        Insets30.setLightBars(win, light = !isDark)
    }
}

internal fun extractSafeAreaInsetsPx(insets: WindowInsets?): IntArray {
    if (insets == null) return intArrayOf(0, 0, 0, 0)
    if (Build.VERSION.SDK_INT >= 30) return Insets30.safeArea(insets)
    @Suppress("DEPRECATION")
    val cutout = insets.displayCutout
    @Suppress("DEPRECATION")
    val top = max(insets.systemWindowInsetTop, cutout?.safeInsetTop ?: 0)
    @Suppress("DEPRECATION")
    val right = max(insets.systemWindowInsetRight, cutout?.safeInsetRight ?: 0)
    @Suppress("DEPRECATION")
    val bottom = max(insets.systemWindowInsetBottom, cutout?.safeInsetBottom ?: 0)
    @Suppress("DEPRECATION")
    val left = max(insets.systemWindowInsetLeft, cutout?.safeInsetLeft ?: 0)
    return intArrayOf(top, right, bottom, left)
}

internal fun BakeNativeRootView.onFitsContentChanged(value: Boolean) {
    val h = nativeHandle
    if (h != 0L) jniSetExternalChrome(h, !value, !value)
    if (!value) syncAutoSafeAreaInsets()
    screenStack?.syncPageHeaders()
    syncHeaderChrome()
    syncPinnedTabBar()
    requestLayout()
    if (width > 0 && height > 0) {
        layoutRootChildren(width, height)
        syncViewportForSize(width, height)
    }
}

internal fun BakeNativeRootView.onIgnoresSafeAreaChanged() {
    if (!fitsContent) syncAutoSafeAreaInsets()
    screenStack?.syncPageHeaders()
    requestLayout()
    if (width > 0 && height > 0) {
        layoutRootChildren(width, height)
        syncViewportForSize(width, height)
    }
}

internal fun BakeNativeRootView.onSyncsHostWindowChromeChanged(value: Boolean) {
    if (!value) {
        restoreWindowChrome()
    } else if (lastSyncedPageBg != 0) {
        syncSystemBarsToPageBackground(lastSyncedPageBg)
    } else {
        syncSystemBarsToPageBackground()
    }
}

internal fun BakeNativeRootView.syncAutoSafeAreaInsets() {
    val auto = computeAutoSafeAreaDp(
        fitsContent, hasExplicitSafeAreaInsets, ignoresSafeArea,
        windowSafeTopPx, windowSafeRightPx, windowSafeBottomPx, windowSafeLeftPx, density,
    ) ?: return
    applyEffectiveNativeInsets(auto[0], auto[1], auto[2], auto[3])
}

internal fun BakeNativeRootView.applyEffectiveNativeInsets(
    topDp: Float,
    rightDp: Float,
    bottomDp: Float,
    leftDp: Float,
) {
    if (topDp == insetTopDp && rightDp == insetRightDp && bottomDp == insetBottomDp && leftDp == insetLeftDp) {
        return
    }
    insetTopDp = topDp
    insetRightDp = rightDp
    insetBottomDp = bottomDp
    insetLeftDp = leftDp
    if (width > 0 && height > 0 && (pinnedHeader != null || pinnedTabBar != null || screenStack != null)) {
        screenStack?.syncPageHeaders()
        layoutRootChildren(width, height)
    }
    val h = nativeHandle
    if (h == 0L) return
    jniSetInsets(h, topDp, rightDp, bottomDp, leftDp)
    commitInsets()
}

private fun BakeNativeRootView.currentWindowSafeAreaPx(): IntArray =
    intArrayOf(windowSafeTopPx, windowSafeRightPx, windowSafeBottomPx, windowSafeLeftPx)

/** The bars of the window and the part of them that reached the root, as of the last dispatch. */
internal class BakeWindowBars(val windowPx: IntArray, val givenPx: IntArray) {
    /** No layout has seen these bars yet. */
    var fresh = true

    fun sameAs(other: BakeWindowBars?) = other != null &&
        windowPx.contentEquals(other.windowPx) && givenPx.contentEquals(other.givenPx)
}

private fun BakeNativeRootView.readWindowBars(insets: WindowInsets): BakeWindowBars {
    val given = extractSafeAreaInsetsPx(insets)
    val window = extractSafeAreaInsetsPx(rootWindowInsets)
    return BakeWindowBars(IntArray(4) { max(window[it], given[it]) }, given)
}

/**
 * Where the layout puts this view in its window, without translations or scales. Those belong to
 * animations: a returning action bar moves its content with `translationY`, and no layout follows
 * when the content arrives, so insets read from the moving place would stay wrong.
 */
private fun View.laidOutPlaceInWindow(): IntArray {
    val place = intArrayOf(left, top)
    var ancestor = parent
    while (ancestor is View) {
        place[0] += ancestor.left - ancestor.scrollX
        place[1] += ancestor.top - ancestor.scrollY
        ancestor = ancestor.parent
    }
    return place
}

/** The bars that cover this root at its place in the window, with or without [BakeNativeRootView.mount]. */
private fun BakeNativeRootView.windowSafeAreaPx(bars: BakeWindowBars): IntArray {
    val window = rootView
    // Insets can arrive before the first layout. The root has no place yet, and the layout asks again.
    if (width <= 0 || height <= 0 || window.width <= 0 || window.height <= 0) return bars.givenPx
    val pos = laidOutPlaceInWindow()
    return barsOverRootPx(bars.windowPx, bars.givenPx, pos[0], pos[1], width, height, window.width, window.height)
}

internal fun BakeNativeRootView.updateWindowSafeArea(safePx: IntArray): Boolean {
    val safeChanged = !safePx.contentEquals(currentWindowSafeAreaPx())
    if (safeChanged) {
        windowSafeTopPx = safePx[0]
        windowSafeRightPx = safePx[1]
        windowSafeBottomPx = safePx[2]
        windowSafeLeftPx = safePx[3]
    }
    if (!fitsContent) syncAutoSafeAreaInsets()
    return safeChanged
}

internal fun BakeNativeRootView.onApplyWindowInsetsImpl(insets: WindowInsets) {
    applyImeWindowInsets(insets, rootImePx = windowImeBottomPx())
    val bars = readWindowBars(insets)
    if (!bars.sameAs(windowBars)) windowBars = bars
    val safePx = windowSafeAreaPx(bars)
    if (!fitsContent && !safePx.contentEquals(currentWindowSafeAreaPx())) holdViewportUntilLayout()
    val resizesSent = viewportRequests.resizesSent
    if (!updateWindowSafeArea(safePx) || fitsContent) return
    if (!ignoresSafeArea) {
        screenStack?.syncPageHeaders()
        if (width > 0 && height > 0) {
            if (!viewportRequests.awaitingLayout) layoutRootChildren(width, height)
            syncViewportForSize(width, height)
        }
    }
    if (viewportRequests.resizesSent == resizesSent) notifyJsViewportChange()
    notifyJsSafeAreaChange()
}

internal fun BakeNativeRootView.effectiveSafeInsetsPx(): IntArray {
    val hdr = pinnedHeader
    val headerVisible = (hdr != null && hdr.parent === this && hdr.visibility == View.VISIBLE) || hasActiveInlineHeader()
    val bar = pinnedTabBar
    val tabVisible = bar != null && bar.visibility == View.VISIBLE &&
        (bar.parent === this || (tabBarHostView != null && bar.parent === tabBarHostView))
    return computeEffectiveSafeInsetsPx(
        fitsContent, ignoresSafeArea, headerVisible, tabVisible,
        windowSafeTopPx, windowSafeRightPx, windowSafeBottomPx, windowSafeLeftPx,
    )
}

/**
 * The root learns only from its new place in the window how much of it the bars cover. JS hears of new
 * bars with the size they lead to; a root that only moves changes its page without an event.
 */
private fun BakeNativeRootView.updateSafeAreaForPlace() {
    val bars = windowBars ?: return
    if (!updateWindowSafeArea(windowSafeAreaPx(bars))) return
    screenStack?.syncPageHeaders()
    if (!bars.fresh || fitsContent) return
    // Both, as for insets that change before the layout: the commit of the new size publishes what is
    // noted here, and `resize` goes before `safeArea`.
    viewportRequests.resize = true
    viewportRequests.safeArea = true
}

internal fun BakeNativeRootView.onLayoutImpl(w: Int, h: Int) {
    viewportRequests.layingOut = true
    updateSafeAreaForPlace()
    windowBars?.fresh = false
    layoutRootChildren(w, h)
    if (!viewportRequests.heldWhileLayingOut) viewportRequests.awaitingLayout = false
    if (w > 0 && h > 0) {
        syncViewportForSize(w, h)
        publishRequestedViewport()
        val loader = pendingMount
        if (loader != null && parent != null) {
            // Content-sized roots have no document height until the first load.
            val heightDp = if (fitsContent) h / density else viewportHDp
            if (viewportWDp > 0f && heightDp > 0f) {
                pendingMount = null
                loader.load(this, viewportWDp, heightDp)
            }
        }
    }
    loadAtLaidOutSize(w, h)
    viewportRequests.layingOut = false
    viewportRequests.heldWhileLayingOut = false
    if (decorOuterScrimView != null || BakeStickyHelper.hasAnyFixed()) {
        syncDecorOuterScrim()
    }
}

/** The first step of a layout: [onLayoutImpl] always follows. */
internal fun BakeNativeRootView.onSizeChangedImpl(w: Int, h: Int) {
    if (w <= 0 || h <= 0) return
    viewportRequests.layingOut = true
    arrangeChrome {
        updateSafeAreaForPlace()
        syncViewportForSize(w, h)
    }
    if (decorOuterScrimView != null || BakeStickyHelper.hasAnyFixed()) {
        syncDecorOuterScrim()
    }
}

internal fun BakeNativeRootView.chromeInsetsPxImpl(): IntArray = intArrayOf(
    max(pageScrollView.top, activeInlineHeaderInsetTopPx()),
    (height - pageScrollView.bottom).coerceAtLeast(0),
)

private fun BakeNativeRootView.resolveActivePageContainer(): BakePageContainer? {
    val page = headerPage
    return if (page != null) {
        screenStack?.pageContainerFor(page)
    } else {
        screenStack?.activePageContainer()
    }
}

internal fun BakeNativeRootView.hasActiveInlineHeader(): Boolean {
    if (fitsContent) return false
    return resolveActivePageContainer()?.headerView != null
}

internal fun BakeNativeRootView.activeInlineHeaderInsetTopPx(): Int {
    if (fitsContent) return 0
    return resolveActivePageContainer()?.contentInsetTopPx ?: 0
}

private fun findHeaderView(group: ViewGroup, depth: Int = 0): BakeHeaderView? {
    if (depth > 4) return null
    for (i in 0 until group.childCount) {
        val c = group.getChildAt(i)
        if (c is BakeHeaderView && !c.pinnedToRoot) return c
        if (c is ViewGroup && c.visibility != View.GONE) {
            val found = findHeaderView(c, depth + 1)
            if (found != null) return found
        }
    }
    return null
}

internal fun BakeNativeRootView.showScreenHeaderImpl(page: View?) {
    headerPage = page
    syncHeaderChrome()
    if (width > 0 && height > 0) {
        syncViewportForSize(width, height)
    }
}

private fun BakeNativeRootView.dispatchHeaderAction(itemId: String) {
    activeHeader?.let { host.dispatchHeaderItemPress(it, itemId) }
}

private fun BakeNativeRootView.hostBar(): BakeHostHeaderBar? {
    if (!hostHeaderLooked) {
        hostHeaderLooked = true
        hostHeaderBar = if (headerInHostBar && !isContainerMounted) {
            BakeHostHeaderBar.find(this, hostToolbar, ::dispatchHeaderAction)
        } else {
            null
        }
    }
    return hostHeaderBar
}

internal fun BakeNativeRootView.syncPageHeaderImpl(container: BakePageContainer, page: View, canPop: Boolean) {
    container.onLayoutHostedTabBar = {
        if (width > 0 && height > 0) layoutHostedTabBar(width, height)
    }
    val prevInset = container.contentInsetTopPx
    val hdr = if (!fitsContent && page is ViewGroup) findHeaderView(page) else null
    val bar = if (hdr == null) null else hostBar()
    val isActivePage = if (headerPage != null) {
        page === headerPage
    } else {
        screenStack?.activePageContainer() === container
    }
    if (hdr != null && !hdr.isHiddenHeader && (bar == null || hdr.isTransparentHeader)) {
        val pad = computePageHeaderTopPadPx(
            fitsContent, ignoresSafeArea, insetTopDp,
            windowSafeTopPx, windowSafeLeftPx, windowSafeRightPx, density,
        )
        container.applyHeader(
            source = hdr,
            canPop = canPop,
            headerTopPadPx = pad.headerTopPadPx,
            effLeftPx = pad.effLeftPx,
            effRightPx = pad.effRightPx,
            insetContentBelowHeader = !ignoresSafeArea,
            onItemPress = { itemId -> host.dispatchHeaderItemPress(hdr, itemId) },
            onBackPress = { screenStack?.popActive() },
        )
        if (pinnedHeader != null && isActivePage) {
            pinnedHeader?.let { removeView(it) }
            pinnedHeader = null
            activeHeader = hdr
            layoutRootChildren(width, height)
        }
    } else {
        container.clearHeader()
    }
    if (isActivePage && container.contentInsetTopPx != prevInset && width > 0 && height > 0) {
        syncViewportForSize(width, height)
    }
}

internal fun BakeNativeRootView.syncHeaderChrome() {
    if (host.headerViewCount <= 0 && activeHeader == null) return
    arrangeChrome { arrangeHeaderChrome() }
}

private fun BakeNativeRootView.arrangeHeaderChrome() {
    screenStack?.syncPageHeaders()
    val page = headerPage ?: pageScrollView
    val hdr = if (!fitsContent && page is ViewGroup) findHeaderView(page) else null
    activeHeader = hdr
    val bar = if (hdr == null) null else hostBar()
    val barWasHidden = hostHeaderBar?.hid == true
    if (hdr == null) {
        hostHeaderBar?.restore()
    } else {
        bar?.apply(
            present = true,
            hidden = hdr.isHiddenHeader,
            transparent = hdr.isTransparentHeader,
            titleText = hdr.headerTitleText,
            subtitleText = hdr.headerSubtitleText,
            tintColorStr = hdr.headerTintColorStr,
            leftItems = hdr.headerLeftItems,
            rightItems = hdr.headerRightItems,
        )
    }
    // The bar gives its space, or takes it, in the host's next layout pass.
    if ((hostHeaderBar?.hid == true) != barWasHidden) holdViewportUntilLayout()
    val hostedInFragment = resolveActivePageContainer()?.headerView != null
    // When a Fragment owns a BakePageContainer, its inline header animates with the page.
    // Fall back to the root overlay only for pages outside a Fragment container.
    if (!hostedInFragment && hdr != null && !hdr.isHiddenHeader && (bar == null || hdr.isTransparentHeader)) {
        val overlay = pinnedHeader ?: BakeHeaderView(context).also {
            it.pinnedToRoot = true
            it.setHeaderItemHandler(::dispatchHeaderAction)
            addView(it)
            pinnedHeader = it
        }
        overlay.applyHeaderPayload(hdr.lastPayload)
        overlay.setBackButton(screenStack?.canPop() == true || screenStack?.canExitHost() == true) { screenStack?.popActive() }
        overlay.elevation = 0f
    } else {
        pinnedHeader?.let { removeView(it) }
        pinnedHeader = null
    }
    layoutRootChildren(width, height)
    if (width > 0 && height > 0) {
        syncViewportForSize(width, height)
    }
}

private fun findVisibleTabBar(group: ViewGroup): BakeTabBarView? {
    for (i in 0 until group.childCount) {
        val c = group.getChildAt(i)
        if (c is BakeTabBarView) {
            if (c.visibility == View.VISIBLE) return c
            continue
        }
        if (c is ViewGroup) {
            val found = findVisibleTabBar(c)
            if (found != null) return found
        }
    }
    return null
}

internal fun BakeNativeRootView.setTabBarHostViewImpl(hostView: ViewGroup?) {
    val target = hostView?.takeIf { it !== this }
    val bar = pinnedTabBar
    val needsCleanup = bar != null && (host.tabBarViewCount <= 0 || bar.parent == null)
    if (!needsCleanup && tabBarHostView === target && (bar != null || host.tabBarViewCount <= 0)) {
        if (target != null && width > 0 && height > 0) {
            layoutHostedTabBar(width, height)
        }
        return
    }
    tabBarHostView = target
    syncPinnedTabBar()
}

private fun BakeNativeRootView.layoutHostedTabBar(w: Int, h: Int, forceLayout: Boolean = false) {
    val hostView = tabBarHostView ?: return
    val bar = pinnedTabBar ?: return
    if (fitsContent || w <= 0 || h <= 0 || bar.parent !== hostView || bar.visibility != View.VISIBLE) return

    var dx = 0
    var dy = 0
    var cursor: View? = hostView
    var reachedRoot = false
    while (cursor != null && cursor !== this) {
        dx += cursor.left
        dy += cursor.top
        val parentView = cursor.parent as? View ?: break
        if (parentView !== this) {
            dx -= parentView.scrollX
            dy -= parentView.scrollY
        }
        cursor = parentView
        if (cursor === this) reachedRoot = true
    }
    if (!reachedRoot) return

    val frame = computeHostedTabBarFrame(
        w, h, ignoresSafeArea, windowSafeLeftPx, windowSafeRightPx, windowSafeBottomPx,
        insetBottomDp, bar.desiredHeightPx, density, dx, dy, hostView.scrollX, hostView.scrollY,
    ) ?: return
    bar.applyPinnedFrame(
        frame.left, frame.top, frame.right, frame.bottom,
        frame.bottomPadPx, frame.effLeftPx, frame.effRightPx, forceLayout = forceLayout,
    )
}

internal fun restoreUnpinnedTabBarAppearance(bar: BakeTabBarView) {
    bar.translationZ = 0f
    bar.outlineProvider = ViewOutlineProvider.BACKGROUND
}

internal fun BakeNativeRootView.syncPinnedTabBar() {
    if (host.tabBarViewCount <= 0 && pinnedTabBar == null) return
    if (fitsContent) {
        (tabBarHostView as? BakePageContainer)?.hostedTabBar = null
        tabBarHostView = null
        pinnedTabBar?.let { bar ->
            bar.interactive = true
            bar.pinnedToRoot = false
            restoreUnpinnedTabBarAppearance(bar)
            (bar.parent as? BakePageContainer)?.hostedTabBar = null
            (bar.parent as? ViewGroup)?.removeView(bar)
            pinnedTabBar = null
        }
        layoutRootChildren(width, height)
        return
    }
    val current = pinnedTabBar
    val hostView = tabBarHostView
    if (current != null && (host.tabBarViewCount <= 0 || current.parent == null)) {
        (current.parent as? BakePageContainer)?.let { if (it.hostedTabBar === current) it.hostedTabBar = null }
        (hostView as? BakePageContainer)?.let { if (it.hostedTabBar === current) it.hostedTabBar = null }
        if (host.tabBarViewCount <= 0) {
            (current.parent as? ViewGroup)?.removeView(current)
        }
        current.interactive = true
        current.pinnedToRoot = false
        restoreUnpinnedTabBarAppearance(current)
        pinnedTabBar = null
    }
    if (pinnedTabBar == null) {
        val found = findVisibleTabBar(pageScrollView)
        if (found != null) {
            found.pinnedToRoot = true
            pinnedTabBar = found
        }
    }
    var hostedReparented = false
    pinnedTabBar?.let { bar ->
        bar.pinnedToRoot = true
        if (hostView != null) {
            bar.interactive = false
            if (bar.parent !== hostView) {
                (bar.parent as? BakePageContainer)?.hostedTabBar = null
                (bar.parent as? ViewGroup)?.removeView(bar)
                hostView.addView(bar)
                hostedReparented = true
            }
            if (hostView is BakePageContainer) {
                hostView.hostedTabBar = bar
                hostView.onLayoutHostedTabBar = {
                    if (width > 0 && height > 0) layoutHostedTabBar(width, height)
                }
                if (bar.outlineProvider != null) bar.outlineProvider = null
                val targetZ = hostView.page.z + 32f * density
                if (bar.translationZ != targetZ) bar.translationZ = targetZ
            }
            if (hostView.indexOfChild(bar) != hostView.childCount - 1) {
                bar.bringToFront()
            }
        } else {
            bar.interactive = true
            if (bar.parent !== this) {
                (bar.parent as? BakePageContainer)?.hostedTabBar = null
                (bar.parent as? ViewGroup)?.removeView(bar)
                restoreUnpinnedTabBarAppearance(bar)
                addView(bar)
            }
        }
    }
    layoutRootChildren(width, height)
    if (width > 0 && height > 0) {
        syncViewportForSize(width, height)
        if (tabBarHostView != null) {
            layoutHostedTabBar(width, height, forceLayout = hostedReparented)
        }
    }
}

internal fun BakeNativeRootView.buildRootChildrenLayoutInput(w: Int, h: Int): RootChildrenLayoutInput {
    val hdr = pinnedHeader
    val headerVisible = !fitsContent && hdr != null && hdr.parent === this && hdr.visibility == View.VISIBLE
    val inlineHeaderVisible = !headerVisible && hasActiveInlineHeader()
    val bar = pinnedTabBar
    val tabVisible = !fitsContent && bar != null && bar.parent === this && bar.visibility == View.VISIBLE
    val hostedTabVisible = !fitsContent && bar != null && tabBarHostView != null && bar.parent === tabBarHostView && bar.visibility == View.VISIBLE
    return RootChildrenLayoutInput(
        w, h, density, fitsContent, ignoresSafeArea,
        windowSafeTopPx, windowSafeRightPx, windowSafeBottomPx, windowSafeLeftPx,
        insetTopDp, insetBottomDp,
        headerVisible, hdr?.desiredHeightPx ?: 0, hdr?.isTransparentHeader == true,
        inlineHeaderVisible, tabVisible, hostedTabVisible, bar?.desiredHeightPx ?: 0,
    )
}

internal fun BakeNativeRootView.layoutRootChildren(w: Int, h: Int) {
    if (w <= 0 || h <= 0) return
    val hdr = pinnedHeader
    val headerVisible = !fitsContent && hdr != null && hdr.parent === this && hdr.visibility == View.VISIBLE
    val bar = pinnedTabBar
    val tabVisible = !fitsContent && bar != null && bar.parent === this && bar.visibility == View.VISIBLE
    val layout = computeRootChildrenLayout(buildRootChildrenLayoutInput(w, h))
    if (headerVisible) {
        hdr!!.setPadding(layout.effLeftPx, layout.headerTopPadPx, layout.effRightPx, 0)
    }
    if (pageScrollView.left != layout.scrollLeftPx || pageScrollView.top != layout.scrollTopPx ||
        pageScrollView.right != layout.scrollRightPx || pageScrollView.bottom != layout.scrollBottomPx
    ) {
        pageScrollView.layout(layout.scrollLeftPx, layout.scrollTopPx, layout.scrollRightPx, layout.scrollBottomPx)
    }
    modalState.inlineContainer?.takeIf { it.parent === this }?.layout(
        layout.scrollLeftPx,
        layout.scrollTopPx,
        layout.scrollRightPx,
        layout.scrollBottomPx,
    )
    if (headerVisible && layout.headerTotalHeightPx > 0) {
        hdr!!.applyPinnedFrame(0, 0, w, layout.headerTotalHeightPx)
    }
    if (tabVisible && layout.tabHeightPx > 0) {
        bar!!.applyPinnedFrame(0, h - layout.tabHeightPx, w, h, layout.tabBottomPadPx, layout.effLeftPx, layout.effRightPx)
    } else if (tabBarHostView != null) {
        layoutHostedTabBar(w, h)
    }
}
