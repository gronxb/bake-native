package com.bakenative

import android.graphics.Color
import android.os.Build
import android.os.Looper
import android.view.View
import android.view.ViewGroup

data class BakeNativeMetrics(
    val bakedLoaded: Boolean = false,
    val viewsBeforeHermes: Int = 0,
    val viewsCreatedOnAdopt: Int = -1,
    val adoptedNodes: Long = 0L,
    val firstCommitMs: Double = 0.0,
    val hermesCreateMs: Double = 0.0,
    val evalMs: Double = 0.0,
    val lastLayoutMs: Double = 0.0,
    val lastHostCalls: Long = 0L,
    val prefetchesStarted: Int = 0,
    val prefetchesClaimed: Int = 0,
)

internal inline fun <T> BakeNativeRootView.withDeferredListSync(block: () -> T): T {
    val prev = host.deferListSync
    host.deferListSync = true
    return try {
        block()
    } finally {
        host.deferListSync = prev
        if (!prev) {
            host.flushPendingListUpdates()
            host.batchRegistry.drainActions()
            if (host.pendingCommit) {
                host.pendingCommit = false
                if (nativeHandle != 0L) onAfterNativeMutation()
            }
        }
    }
}

/**
 * Whether [tell] has to wait: Rust holds the document while a batch is applied, so nothing may reach JavaScript then.
 * It is told after the batch, in the order in which it came. The core finds nobody if its node has left the page by then.
 */
internal inline fun BakeNativeRootView.heldUntilTheBatchEnds(crossinline tell: () -> Unit): Boolean {
    if (!host.batchRegistry.applying) return false
    host.batchRegistry.afterBatch { tell() }
    return true
}

internal fun BakeNativeRootView.createViewHost(): BakeViewHost = BakeViewHost(
    context = context,
    onDispatchEvent = { nodePtr, type, payload, extra ->
        val h = nativeHandle
        if (h != 0L && !heldUntilTheBatchEnds { host.onDispatchEvent(nodePtr, type, payload, extra) }) {
            if (!hermesStarted) {
                queuePreHermesEventIfEligible(nodePtr, type, payload, extra)
            } else {
                withDeferredListSync { nativeDispatchEvent(h, nodePtr, type, payload, extra) }
                onAfterNativeMutation()
            }
        }
    },
    onFireTimer = { timerId ->
        val h = nativeHandle
        if (h != 0L) withDeferredListSync { nativeFireTimer(h, timerId) }
    },
    onFireRaf = { rafId, nowMs ->
        val h = nativeHandle
        if (h != 0L) withDeferredListSync { nativeFireRaf(h, rafId, nowMs) }
    },
    onResolveFetch = { reqId, status, headers, body, err ->
        val h = nativeHandle
        if (h != 0L) {
            withDeferredListSync { nativeResolveFetch(h, reqId, status, headers, body, err) }
            onAfterNativeMutation()
        }
    },
    onSetScrollOffset = { nodePtr, xDp, yDp ->
        host.batchRegistry.afterBatch {
            if (nativeHandle != 0L && nodePtr != 0L) nativeSetScrollOffset(nativeHandle, nodePtr, xDp, yDp)
        }
    },
    onDispatchHostEvent = { name, payload ->
        val h = nativeHandle
        if (h != 0L && !heldUntilTheBatchEnds { host.onDispatchHostEvent(name, payload) }) {
            withDeferredListSync { nativeDispatchHostEvent(h, name, payload) }
            onAfterNativeMutation()
        }
    },
    onNativeCommit = {
        // The registry can flush while Rust exclusively borrows the document.
        // Defer native queries until that outer call has returned.
        if (host.deferListSync) host.pendingCommit = true
        else host.batchRegistry.afterBatch { if (nativeHandle != 0L) onAfterNativeMutation() }
    },
).apply {
    onScrollLimit = BakeScrollLimit { nodePtr, horizontal ->
        if (nativeHandle == 0L || batchRegistry.applying) 0f else nativeScrollLimit(nativeHandle, nodePtr, horizontal)
    }
    onSetListSlotRow = { listNodePtr, slotIndex, row -> if (listNodePtr != 0L) nativeSetListSlotRow(nativeHandle, listNodePtr, slotIndex, row) }
    onSetListSlotLayout = { listNodePtr, slotIndex, row, xDp, yDp ->
        if (listNodePtr != 0L) nativeSetListSlotLayout(nativeHandle, listNodePtr, slotIndex, row, xDp, yDp)
    }
    chooseEmptyRows = BakeEmptyRowChoice(::nativeListEmptyRows)
    onSetListContentSize = { listNodePtr, widthDp, heightDp ->
        if (listNodePtr != 0L) nativeSetListContentSize(nativeHandle, listNodePtr, widthDp, heightDp)
    }
}

internal fun BakeNativeRootView.bindViewHost() {
    // The launch drawable belongs to the window. Keep it visible until a page paints.
    // A software canvas skips a view group without a background, and with it its overlay: the error panel.
    setWillNotDraw(false)
    host.rootViewProvider = { pageScrollView }
    host.modalContainerProvider = { modalState.container }
    // A page opens with nothing focused (the body has the focus, as in a browser). Out of touch
    // mode (after key input) Android gives a new window's focus to its first focusable view, a
    // text field, which would open the keyboard: the root takes that default focus instead.
    isFocusable = true
    isFocusableInTouchMode = false
    if (Build.VERSION.SDK_INT >= 26) {
        isFocusedByDefault = true
        defaultFocusHighlightEnabled = false
    }
    host.rootScrollProvider = { pageScrollView.scrollX to pageScrollView.scrollY }
    host.readRootWindowOriginInto = { out ->
        fun fillCandidate(v: View?, loc: IntArray, dst: WindowOriginCandidate): WindowOriginCandidate? {
            if (v == null) return null
            val attached = v.isAttachedToWindow
            if (attached) v.getLocationOnScreen(loc) else {
                loc[0] = 0
                loc[1] = 0
            }
            dst.attached = attached
            dst.laidOut = v.isLaidOut
            dst.width = v.width
            dst.height = v.height
            dst.screenX = loc[0]
            dst.screenY = loc[1]
            return dst
        }
        val pageLoc = host.pageScreenLocScratch
        val pageAttached = pageScrollView.isAttachedToWindow
        if (pageAttached) pageScrollView.getLocationOnScreen(pageLoc)
        // Always reference the stable Activity decorView (falling back to rootView) rather than
        // modalState.container so measuring during Android <Modal> Dialog enter/exit animations
        // or before the Dialog's first layout traversal never shifts or jumps.
        resolveRootWindowOriginDpInto(
            pageAttached = pageAttached,
            pageScreenX = pageLoc[0],
            pageScreenY = pageLoc[1],
            activityDecor = fillCandidate(hostActivity()?.window?.decorView, host.refScreenLocScratch, host.decorCandidateScratch),
            fallbackRoot = fillCandidate(rootView, host.fallbackScreenLocScratch, host.fallbackCandidateScratch),
            density = density,
            out = out,
        )
    }
    host.rootWindowOriginProvider = {
        host.readRootWindowOriginDp(host.rootOriginScratch)
        host.rootOriginScratch
    }
    // Inside a batch the tree is half applied; its onNativeCommit syncs the header afterwards.
    host.onHeaderUpdated = { if (!host.batchRegistry.applying) syncHeaderChrome() }
    pageScrollView.setBackgroundColor(Color.TRANSPARENT)
    pageScrollView.canReport = host::canCallNative
    pageScrollView.setScrollDetailHandler { xDp, yDp, hDp ->
        host.batchRegistry.afterBatch {
            val h = nativeHandle
            if (h != 0L) nativeSetRootScrollOffset(h, xDp, yDp)
            invalidateBackdropBlurs()
            if (!fitsContent) {
                val effH = if (hDp > 0f) hDp else if (viewportHDp > 0f) viewportHDp else height.toFloat() / density
                sendHostEventValue("scroll", linkedMapOf<String, Any?>("y" to yDp.toDouble(), "height" to effH.toDouble()))
            }
        }
    }
    addView(pageScrollView)
    // The answer matters to callers that act on the user's input (pointerdown, wheel, keys and text of a field, a press
    // on a control). None of them runs in a batch, so an event that waits answers 0.
    host.onDispatchEventFlags = { nodePtr, type, payload, extra ->
        if (type == "pointerdown") activePress.flushDown()
        val h = nativeHandle
        if (h != 0L && !heldUntilTheBatchEnds { host.dispatchEventFlags(nodePtr, type, payload, extra) }) {
            if (!hermesStarted) {
                queuePreHermesEventIfEligible(nodePtr, type, payload, extra)
                0
            } else {
                val flags = withDeferredListSync { nativeDispatchEventFlags(h, nodePtr, type, payload, extra) }
                onAfterNativeMutation()
                flags
            }
        } else {
            0
        }
    }
    host.earlyImages.jsListens = { hermesStarted }
    host.onSettlePromise = { promiseId, ok, value -> settlePromise(promiseId, ok, value) }
    host.onUncaughtError = { message ->
        mainHandler.post {
            if (host.onUncaughtError == null) return@post
            showUncaughtError(message)
            onUncaughtError?.invoke(message)
        }
    }
    host.onDrainWorkerEvents = {
        val h = nativeHandle
        if (h != 0L && withDeferredListSync { nativeDrainWorkerEvents(h) } > 0 && hermesStarted) onAfterNativeMutation()
    }
    host.onKeyboardCommand = { method, _ -> handleKeyboardModuleCallTyped(method) }
    host.onCloseTargetsChanged = { hasTargets ->
        if (Looper.myLooper() == Looper.getMainLooper()) backDispatcher.setHasTargets(hasTargets)
        else mainHandler.post { backDispatcher.setHasTargets(hasTargets) }
    }
    host.onSetIntrinsicSize = { nodePtr, view, wDp, hDp ->
        val h = nativeHandle
        if (h != 0L) {
            val viewId = host.batchRegistry.idOf(view)
            if (viewId != null) {
                if (nodePtr != 0L) nativeSetIntrinsicSize(h, nodePtr, wDp, hDp)
                else nativeSetViewIntrinsicSize(h, viewId, wDp, hDp)
                scheduleIntrinsicCommit()
            }
        }
    }
}

/**
 * Every native call with a handle that a function read earlier. Code of the app that ran in between can have closed
 * this root, and then the handle's memory is gone.
 */
private inline fun <T> BakeNativeRootView.ifOpen(h: Long, closed: T, call: () -> T): T = if (h == nativeHandle) call() else closed

internal fun BakeNativeRootView.jniSetInsets(h: Long, top: Float, right: Float, bottom: Float, left: Float) = ifOpen(h, Unit) { nativeSetInsets(h, top, right, bottom, left) }
internal fun BakeNativeRootView.jniLoadBaked(h: Long, baked: ByteArray, hbc: ByteArray?): Int = ifOpen(h, -1) { nativeLoadBaked(h, baked, hbc) }
internal fun BakeNativeRootView.jniCommit(h: Long, wDp: Float, hDp: Float, dpr: Float): LongArray? = ifOpen(h, null) { withDeferredListSync { nativeCommit(h, wDp, hDp, dpr) } }
internal fun BakeNativeRootView.jniStartHermesAndHydrate(h: Long, hbc: ByteArray, wDp: Float, hDp: Float, dpr: Float): LongArray? = ifOpen(h, null) { withDeferredListSync { nativeStartHermesAndHydrate(h, hbc, wDp, hDp, dpr) } }
internal fun BakeNativeRootView.jniDispatchEvent(h: Long, nodePtr: Long, type: String, payload: Double, extra: Any?): Boolean = ifOpen(h, false) { withDeferredListSync { nativeDispatchEvent(h, nodePtr, type, payload, extra) } }
internal fun BakeNativeRootView.jniPreHermesInput(type: String, queued: Int, baked: Boolean, held: Boolean, pending: Boolean): Int = nativePreHermesInput(type, queued, baked, held, pending)
internal fun BakeNativeRootView.jniDispatchEventFlags(h: Long, nodePtr: Long, type: String, payload: Double, extra: Any?): Int = ifOpen(h, 0) { withDeferredListSync { nativeDispatchEventFlags(h, nodePtr, type, payload, extra) } }
internal fun BakeNativeRootView.jniClose(h: Long) = nativeClose(h)
internal fun BakeNativeRootView.jniDestroy(h: Long): Boolean = nativeDestroy(h)
internal fun BakeNativeRootView.jniNoteKeyDown(h: Long, shortcut: Boolean) = ifOpen(h, Unit) { nativeNoteKeyDown(h, shortcut) }
internal fun BakeNativeRootView.jniTickMotion(h: Long, nowMs: Double): Int = ifOpen(h, 0) { withDeferredListSync { nativeTickMotion(h, nowMs) } }
internal fun BakeNativeRootView.jniHasActiveMotion(h: Long): Boolean = ifOpen(h, false) { nativeHasActiveMotion(h) }
internal fun BakeNativeRootView.jniSetStylesheet(h: Long, key: String, css: String): Boolean = ifOpen(h, false) { nativeSetStylesheet(h, key, css) }
internal fun BakeNativeRootView.jniEvalPatch(h: Long, code: ByteArray, url: String): String? = ifOpen(h, null) { withDeferredListSync { nativeEvalPatch(h, code, url) } }
internal fun BakeNativeRootView.jniTakeGlobalNumber(h: Long, name: String, fallback: Double): Double = ifOpen(h, fallback) { nativeTakeGlobalNumber(h, name, fallback) }
internal fun BakeNativeRootView.jniReset(h: Long) {
    // Suppress callbacks while old views are detached. A failed flush can
    // leave slots behind, so retire any survivors before the next document.
    nativeHandle = 0L
    try {
        try {
            nativeReset(h)
        } finally {
            host.batchRegistry.reset()
        }
    } finally {
        nativeHandle = h
    }
}
internal fun BakeNativeRootView.jniDispatchHostEvent(h: Long, name: String, payload: Any?) = ifOpen(h, Unit) { withDeferredListSync { nativeDispatchHostEvent(h, name, payload) } }
internal fun BakeNativeRootView.jniDrainWorkerEvents(h: Long): Int = ifOpen(h, 0) { withDeferredListSync { nativeDrainWorkerEvents(h) } }
internal fun BakeNativeRootView.jniSetGlobal(h: Long, name: String, value: Any?) = ifOpen(h, Unit) { nativeSetGlobal(h, name, value) }
internal fun BakeNativeRootView.jniPageBackgroundArgb(h: Long): Int = ifOpen(h, 0) { nativePageBackgroundArgb(h) }
internal fun BakeNativeRootView.jniRootScrollLocked(h: Long): Boolean = ifOpen(h, false) { nativeRootScrollLocked(h) }
internal fun BakeNativeRootView.jniOverlayBackdropArgb(h: Long): Int = ifOpen(h, 0) { nativeOverlayBackdropArgb(h) }
internal fun BakeNativeRootView.jniOverlayCount(h: Long): Int = ifOpen(h, 0) { nativeOverlayCount(h) }
internal fun BakeNativeRootView.jniOverlayViewAt(h: Long, index: Int, outMeta: FloatArray): View? = ifOpen(h, null) {
    nativeOverlayViewAt(h, index, outMeta)
}
internal fun BakeNativeRootView.jniOpenSheetView(h: Long): View? = ifOpen(h, null) { nativeOpenSheetView(h) }
internal fun BakeNativeRootView.jniSetModalViewport(h: Long, w: Float, hDp: Float, top: Float, right: Float, bottom: Float, left: Float) = ifOpen(h, Unit) { nativeSetModalViewport(h, w, hDp, top, right, bottom, left) }
internal fun BakeNativeRootView.jniClearModalViewport(h: Long) = ifOpen(h, Unit) { nativeClearModalViewport(h) }
internal fun BakeNativeRootView.jniSetExternalChrome(h: Long, externalHeader: Boolean, externalTabBar: Boolean) = ifOpen(h, Unit) { nativeSetExternalChrome(h, externalHeader, externalTabBar) }
internal fun BakeNativeRootView.jniSetWrapsContent(h: Long, wraps: Boolean) = ifOpen(h, Unit) { nativeSetWrapsContent(h, wraps) }
internal fun BakeNativeRootView.jniSetScreen(h: Long, screen: String?) = ifOpen(h, Unit) { nativeSetScreen(h, screen) }
internal fun BakeNativeRootView.jniSetScreenGroup(h: Long, group: String?) = ifOpen(h, Unit) { nativeSetScreenGroup(h, group) }
internal fun BakeNativeRootView.jniSetScreenParams(h: Long, params: Any?) = ifOpen(h, Unit) { nativeSetScreenParams(h, params) }
internal fun BakeNativeRootView.jniSetLocale(h: Long, tag: String?, rtl: Boolean, intl: String?, hostUnmatched: String?, hostProperty: String?, canSave: Boolean) = ifOpen(h, Unit) { nativeSetLocale(h, tag, rtl, intl, hostUnmatched, hostProperty, canSave) }
internal fun BakeNativeRootView.jniPrefetchInputKeys(manifestJson: String?, resolvedScreen: String?): String? = nativePrefetchInputKeys(manifestJson, resolvedScreen)
internal fun BakeNativeRootView.jniResolvePrefetches(manifestJson: String?, resolvedScreen: String?, frameParamsJson: String?, initialPropsJson: String?, storageJson: String?, allowHttp: Boolean): String? = nativeResolvePrefetches(manifestJson, resolvedScreen, frameParamsJson, initialPropsJson, storageJson, allowHttp)
internal fun BakeNativeRootView.jniFontsChanged(h: Long) = ifOpen(h, Unit) { nativeFontsChanged(h) }
internal fun BakeNativeRootView.jniLayoutDumpJson(h: Long): String? = ifOpen(h, null) { nativeLayoutDumpJson(h) }
internal fun BakeNativeRootView.jniViewForNode(h: Long, nodePtr: Long): View? = ifOpen(h, null) { nativeViewForNode(h, nodePtr) }

internal fun BakeNativeRootView.sendHostEventValue(name: String, payload: Any?) = sendHostEventValueImpl(name, payload)
internal fun BakeNativeRootView.updateVisibility(state: String) = updateVisibilityImpl(state)
internal fun BakeNativeRootView.syncSystemBarsToPageBackground(overrideBg: Int? = null) = syncSystemBarsToPageBackgroundImpl(overrideBg)
internal fun BakeNativeRootView.showScreenHeader(page: View?) = showScreenHeaderImpl(page)
internal fun BakeNativeRootView.syncPageHeader(container: BakePageContainer, page: View, canPop: Boolean) = syncPageHeaderImpl(container, page, canPop)
internal fun BakeNativeRootView.selectFirstTab(): Boolean = pinnedTabBar?.selectFirstTab() == true
internal fun BakeNativeRootView.setTabBarHostView(hostView: ViewGroup?) = setTabBarHostViewImpl(hostView)
internal fun BakeNativeRootView.connectDevServer(address: String, build: Long = 0L): Boolean = connectDevServerImpl(address, build)
