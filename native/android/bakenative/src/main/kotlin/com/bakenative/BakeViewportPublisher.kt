package com.bakenative

/**
 * The page viewport has one published value, `viewportWDp` x `viewportHDp`. Layout and JS
 * (`innerHeight`, `useWindowDimensions()`) both read the size of the native commit made here, and
 * `resize` follows that commit.
 *
 * Rust holds the document while a batch or any JNI call runs, so a request made then is only noted.
 * It is served when the outermost call has returned.
 */
internal class BakeViewportRequests {
    /** Chrome is being arranged: sizes between its steps are not settled. */
    var arrangingChrome = false
    var size = false
    var resize = false
    var resizesSent = 0
}

private fun BakeNativeRootView.canPublishViewport() =
    !viewportRequests.arrangingChrome && !host.deferListSync && !host.batchRegistry.applying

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
    if (viewportRequests.resize) notifyJsViewportChange()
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
    if (wDp != viewportWDp || (!fitsContent && hDp != viewportHDp)) {
        viewportWDp = wDp
        if (!fitsContent) viewportHDp = hDp
        val handle = nativeHandle
        if (handle != 0L) {
            val sent = viewportRequests.resizesSent
            jniCommit(handle, viewportWDp, viewportHDp, density)
            onAfterNativeMutation()
            // The commit itself can change the chrome; then the newer size was already sent.
            if (viewportRequests.resizesSent == sent) notifyJsViewportChange()
        }
    }
}
