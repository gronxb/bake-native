package com.bakenative

import androidx.core.view.OneShotPreDrawListener

/**
 * The page viewport has one published value, `viewportWDp` x `viewportHDp`. Layout and JS
 * (`innerHeight`, `useWindowDimensions()`) both read the size of the native commit made here, and
 * `resize` follows that commit.
 *
 * Rust holds the document while a batch or any JNI call runs, so a request made then is only noted.
 * It is served when the outermost call has returned.
 *
 * Android dispatches insets before it lays the root out, often together with a new size, and a host
 * bar gives its space back in the next layout pass. The viewport waits for that layout, so the old
 * size is never published with the new insets or header.
 */
internal class BakeViewportRequests {
    /** Chrome is being arranged: sizes between its steps are not settled. */
    var arrangingChrome = false
    /** New insets or a host bar change asked for a layout that has not run yet. */
    var awaitingLayout = false
    /** The root is being laid out: a hold that starts now is not answered by this layout. */
    var layingOut = false
    var heldWhileLayingOut = false
    var holdRelease: OneShotPreDrawListener? = null
    var size = false
    /** The document has new insets that no commit has applied. */
    var insets = false
    var resize = false
    var safeArea = false
    var resizesSent = 0
}

private fun BakeNativeRootView.canPublishViewport() =
    !viewportRequests.arrangingChrome && !viewportRequests.awaitingLayout &&
        !host.deferListSync && !host.batchRegistry.applying

private fun BakeNativeRootView.publishViewportAfterNativeCall() {
    // A batch always ends in onNativeCommit; another JNI call needs to be told to come back.
    if (host.deferListSync && !host.batchRegistry.applying) host.pendingCommit = true
}

/** Header and tab bar move together, so the viewport is published once, after [arrange]. */
internal inline fun BakeNativeRootView.arrangeChrome(arrange: () -> Unit) {
    val outer = viewportRequests.arrangingChrome
    viewportRequests.arrangingChrome = true
    try {
        arrange()
    } finally {
        viewportRequests.arrangingChrome = outer
    }
    publishRequestedViewport()
}

internal fun BakeNativeRootView.publishRequestedViewport() {
    if (!canPublishViewport()) return
    if (viewportRequests.size) syncViewportForSize(width, height)
    if (viewportRequests.insets) commitInsets()
    if (viewportRequests.resize) notifyJsViewportChange()
    if (viewportRequests.safeArea) notifyJsSafeAreaChange()
}

/**
 * Holds the viewport until the next layout. That layout releases it ([onLayoutImpl]). If none comes
 * (the root is `GONE`, or a layout pass dropped the request), the next frame releases it before it
 * is drawn. A root outside a window gets neither, so it holds nothing, and detaching ends a hold
 * ([destroyImpl]) together with its frame callback.
 *
 * A hold that starts while the root is laid out outlives that layout. Android drops a request made
 * inside a layout, so it is made again after it, and the hold ends in the next frame.
 */
internal fun BakeNativeRootView.holdViewportUntilLayout() {
    requestLayout()
    if (!isAttachedToWindow) return
    val requests = viewportRequests
    if (requests.layingOut) {
        if (requests.heldWhileLayingOut) return
        requests.heldWhileLayingOut = true
        requests.awaitingLayout = true
        requests.holdRelease?.removeListener()
        post {
            if (!requests.awaitingLayout || !isAttachedToWindow) return@post
            requestLayout()
            releaseHoldBeforeDraw()
        }
    } else if (!requests.awaitingLayout) {
        requests.awaitingLayout = true
        releaseHoldBeforeDraw()
    }
}

private fun BakeNativeRootView.releaseHoldBeforeDraw() {
    viewportRequests.holdRelease?.removeListener()
    viewportRequests.holdRelease = OneShotPreDrawListener.add(this) {
        if (!viewportRequests.awaitingLayout) return@add
        viewportRequests.awaitingLayout = false
        publishRequestedViewport()
    }
}

/** Applies new insets to the page; `resize` only follows when the size changes too. */
internal fun BakeNativeRootView.commitInsets() {
    val h = nativeHandle
    if (h == 0L || viewportWDp <= 0f || viewportHDp <= 0f) return
    if (!canPublishViewport()) {
        viewportRequests.insets = true
        publishViewportAfterNativeCall()
        return
    }
    viewportRequests.insets = false
    jniCommit(h, viewportWDp, viewportHDp, density)
    onAfterNativeMutation()
}

internal fun BakeNativeRootView.notifyJsSafeAreaChange() {
    viewportRequests.safeArea = !canPublishViewport()
    if (viewportRequests.safeArea) publishViewportAfterNativeCall() else sendEvent("safeArea", null)
}

internal fun BakeNativeRootView.notifyJsViewportChange() {
    val h = nativeHandle
    if (!hermesStarted || h == 0L || viewportWDp <= 0f || viewportHDp <= 0f) return
    if (!canPublishViewport()) {
        viewportRequests.resize = true
        publishViewportAfterNativeCall()
        return
    }
    viewportRequests.resize = false
    viewportRequests.resizesSent++
    // A host event: node events without a target node are dropped in Rust.
    jniDispatchHostEvent(h, "resize", null)
    onAfterNativeMutation()
}

internal fun BakeNativeRootView.syncViewportForSize(w: Int, h: Int) {
    if (w <= 0 || h <= 0) return
    if (!canPublishViewport()) {
        viewportRequests.size = true
        publishViewportAfterNativeCall()
        return
    }
    viewportRequests.size = false
    val layout = computeRootChildrenLayout(buildRootChildrenLayoutInput(w, h))
    val (effW, effH) = computePageViewportSizePx(layout, activeInlineHeaderInsetTopPx())
    val (wDp, hDp) = computeViewportDp(effW, effH, density, fitsContent, measuredContentHeightDp)
    val densityChanged = host.batchRegistry.hasDensityChange
    if (densityChanged || wDp != viewportWDp || (!fitsContent && hDp != viewportHDp)) {
        viewportWDp = wDp
        if (!fitsContent) viewportHDp = hDp
        val handle = nativeHandle
        if (handle != 0L) {
            val sent = viewportRequests.resizesSent
            viewportRequests.insets = false
            if (!densityChanged) {
                jniCommit(handle, viewportWDp, viewportHDp, density)
            } else {
                withDeferredListSync(syncLists = { flushDensityChange(pageScrollView) }) {
                    nativeCommit(handle, viewportWDp, viewportHDp, density)
                }
            }
            onAfterNativeMutation()
            // The commit itself can change the chrome; then the newer size was already sent.
            if (viewportRequests.resizesSent == sent) notifyJsViewportChange()
        } else if (densityChanged) {
            host.flushDensityChange(pageScrollView)
        }
    }
}

// The new frames must be live before clamping offsets. Hold list bind and scroll
// events until all offsets are ready: they can call JS, publish a nested header
// resize or drain commands. The normal JNI path needs none of this machinery.
private fun BakeViewHost.flushDensityChange(page: BakeScroll) {
    val restore = batchRegistry.takeDensityScrolls() ?: return
    val pageScroll = restore.remove(page)
    val events = mutableListOf<() -> Unit>()
    val dispatch = onDispatchEvent
    val dispatchHost = onDispatchHostEvent
    onDispatchEvent = { ptr, name, value, extra -> events.add { dispatch(ptr, name, value, extra) } }
    onDispatchHostEvent = { name, payload -> events.add { dispatchHost(name, payload) } }
    try {
        flushPendingListUpdates()
        for (scroll in restore.values) scroll()
    } finally {
        onDispatchEvent = dispatch
        onDispatchHostEvent = dispatchHost
    }
    // Page scroll dispatches directly through the root, so apply it last.
    pageScroll?.invoke()
    for (event in events) event()
}
