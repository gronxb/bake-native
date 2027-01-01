package com.bakenative

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Color
import android.hardware.display.DisplayManager
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.view.Choreographer
import android.view.View
import com.bakenative.newer.ImeAnimation30
import java.io.File
import kotlin.system.exitProcess
import org.json.JSONObject

internal data class QueuedPreHermesEvent(
    val target: BakeViewHost.HandlerBinding,
    val type: String,
    val payload: Double,
    val extra: Any?,
)

internal class RootDevState {
    var bundleScreen: String? = null
    var bundleParams: Map<String, String>? = null
    var screenGroupStorageKey: String = "default"
    var prefetchProps: PrefetchProps? = null
    var devClient: BakeDevClient? = null
    var devBuild: Long = 0L
    var devShown: JSONObject? = null
    var devReloading: Boolean = false
    var firstDrawLogged: Boolean = false
    val createdAtMs: Long = SystemClock.elapsedRealtime()
    val pendingHostEvents = BakeHostEventQueue()
    val pendingPreHermesEvents = ArrayDeque<QueuedPreHermesEvent>()
    var visibilityTracker = BakeVisibilityTracker()
    var activityStopped = false
    var activityLifecycleCallbacks: Application.ActivityLifecycleCallbacks? = null
    var registeredLifecycleApp: Application? = null
    var displayListener: DisplayManager.DisplayListener? = null
    var lastDisplayRotation: Int = -1
    var imeWatcher: BakeImeWatcher? = null
    var imeInsetWatcher: BakeImeInsetWatcher? = null
    var motionCallbackPosted: Boolean = false
    var intrinsicCommitPending: Boolean = false
    var backdropBlurFn: (java.nio.ByteBuffer, Int, Int, Float) -> Unit = BakeNativeRootView::blurBackdropMirror
    var tickMotionForTest: ((Double) -> Int)? = null
}

internal fun BakeNativeRootView.onAfterNativeMutation() {
    scheduleMotionFrameIfNeeded()
    updateFitsContentIfNeeded()
    arrangeChrome {
        if (host.headerViewCount > 0 || activeHeader != null) {
            syncHeaderChrome()
        }
        if (host.tabBarViewCount > 0 || pinnedTabBar != null) {
            syncPinnedTabBar()
        }
        // A hidden bar can give its place to a different bar in this very commit.
        syncSystemBarsToPageBackground()
    }
    syncOverlayAndScrollLock()
    invalidateBackdropBlurs()
}

internal fun BakeNativeRootView.invalidateBackdropBlurs() {
    if (host.backdropBlurViews.isNotEmpty()) {
        backdropBlurDirty = true
        invalidate()
    }
}

internal fun BakeNativeRootView.refreshActiveBackdropBlurs() {
    if (capturingBackdropBlur || host.backdropBlurViews.isEmpty()) return
    capturingBackdropBlur = true
    try {
        val isDark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        val fallbackBg = when {
            ((lastSyncedPageBg ushr 24) and 0xFF) > 0 -> lastSyncedPageBg
            else -> if (isDark) Color.BLACK else Color.WHITE
        }
        val snapshot = host.backdropBlurViews.toList()
        for (bv in snapshot) {
            if (!bv.isAttachedToWindow) continue
            refreshBackdropBlur(
                target = bv,
                snapshotRoot = pageScrollView,
                fallbackBgArgb = fallbackBg,
                density = density,
                blurFn = devState.backdropBlurFn,
            )
        }
    } finally {
        capturingBackdropBlur = false
    }
}

internal fun BakeNativeRootView.onMotionFrameTick(frameTimeNanos: Long) {
    devState.motionCallbackPosted = false
    val nowMs = frameTimeNanos.toDouble() / 1_000_000.0
    val ticked = devState.tickMotionForTest?.invoke(nowMs) ?: run {
        val h = nativeHandle
        if (h == 0L) return
        jniTickMotion(h, nowMs)
    }
    val remaining = ticked and MOTION_GLASS_REFRESH.inv()
    updateFitsContentIfNeeded()
    if (ticked != remaining) invalidateBackdropBlurs()
    if (remaining > 0) {
        if (decorOuterScrimView != null || BakeStickyHelper.hasAnyFixed()) {
            syncDecorOuterScrim(motionActive = true)
        }
        scheduleMotionFrameIfNeeded()
    } else {
        syncOverlayAndScrollLock()
    }
}

internal fun BakeNativeRootView.scheduleMotionFrameIfNeeded() {
    val h = nativeHandle
    if (h == 0L || devState.motionCallbackPosted) return
    if (jniHasActiveMotion(h)) {
        devState.motionCallbackPosted = true
        Choreographer.getInstance().postFrameCallback(motionFrameCallback)
    }
}

internal fun BakeNativeRootView.scheduleIntrinsicCommit() {
    if (devState.intrinsicCommitPending) return
    devState.intrinsicCommitPending = true
    post {
        devState.intrinsicCommitPending = false
        val h = nativeHandle
        if (h != 0L && viewportWDp > 0f && viewportHDp > 0f) {
            jniCommit(h, viewportWDp, viewportHDp, density)
            onAfterNativeMutation()
        }
    }
}

internal fun BakeNativeRootView.updateFitsContentIfNeeded() {
    if (!fitsContent && onContentHeight == null) return
    val contentH = contentHeightDp()
    if (isContentHeightSignificantlyChanged(contentH, measuredContentHeightDp)) {
        measuredContentHeightDp = contentH
        if (fitsContent) {
            requestLayout()
        }
        onContentHeight?.invoke(contentH)
    }
}

internal fun BakeNativeRootView.sendHostEventValueImpl(name: String, payload: Any?) {
    val h = nativeHandle
    if (h == 0L) return
    if (!hermesStarted) {
        pendingFirstLoad?.let {
            it.calls.add { sendHostEventValueImpl(name, payload) }
            return
        }
        devState.pendingHostEvents.enqueue(name, payload)
        return
    }
    if (heldUntilTheBatchEnds { sendHostEventValueImpl(name, payload) }) return
    jniDispatchHostEvent(h, name, payload)
    onAfterNativeMutation()
}

internal fun BakeNativeRootView.updateVisibilityImpl(state: String) {
    val visible = state == "visible" && !devState.activityStopped
    devState.visibilityTracker.transition(if (visible) "visible" else "hidden") { next ->
        sendHostEventValue("__bakeVisibility", next)
        val memory = BakeNativeRootView.memoryTrim
        if (visible) memory.shown(this) else memory.hidden(this)
    }
}

internal fun BakeNativeRootView.queuePreHermesEventIfEligible(
    nodePtr: Long,
    type: String,
    payload: Double,
    extra: Any?,
) {
    val action = jniPreHermesInput(
        type, devState.pendingPreHermesEvents.size, metrics.bakedLoaded, holdHydration, pendingHbc != null,
    )
    if (action == 0) return
    if (action == 2) host.handlerBinding(nodePtr)?.let { target ->
        devState.pendingPreHermesEvents.addLast(QueuedPreHermesEvent(target, type, payload, extra))
    }
    if (!hermesStarting) startHermesIfNeeded()
}

internal fun BakeNativeRootView.replayPendingPreHermesEvents() {
    if (devState.pendingPreHermesEvents.isEmpty()) return
    while (devState.pendingPreHermesEvents.isNotEmpty()) {
        val ev = devState.pendingPreHermesEvents.removeFirst()
        // An earlier event may have removed or rebound the next target.
        val ptr = ev.target.nodePtr
        if (nativeHandle == 0L || host.handlerBinding(ptr) !== ev.target) continue
        jniDispatchEventFlags(nativeHandle, ptr, ev.type, ev.payload, ev.extra)
        onAfterNativeMutation()
    }
}

internal fun BakeNativeRootView.flushPendingHostEvents() {
    val h = nativeHandle
    if (!hermesStarted || h == 0L) return
    val queued = devState.pendingHostEvents.drain()
    if (queued.isEmpty()) return
    for ((name, payload) in queued) {
        jniDispatchHostEvent(h, name, payload)
    }
    onAfterNativeMutation()
}

internal fun BakeNativeRootView.onAttachedToWindowImpl() {
    catchUpWithConfiguration()
    val act = hostActivity()
    val app = act?.application
    if (act != null && app != null && devState.activityLifecycleCallbacks == null) {
        val cb = object : Application.ActivityLifecycleCallbacks {
            override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
            override fun onActivityStarted(activity: Activity) {
                if (activity !== act) return
                devState.activityStopped = false
                if (isShown && windowVisibility == View.VISIBLE) updateVisibility("visible")
            }
            // A translucent activity can pause its host while the page is still visible.
            private fun notifyVisibleRoot(activity: Activity, state: String) {
                if (activity === act && devState.visibilityTracker.currentState == "visible") {
                    sendHostEventValue("__bakeAppState", state)
                }
            }
            override fun onActivityResumed(activity: Activity) = notifyVisibleRoot(activity, "active")
            override fun onActivityPaused(activity: Activity) = notifyVisibleRoot(activity, "inactive")
            override fun onActivityStopped(activity: Activity) {
                if (activity !== act) return
                devState.activityStopped = true
                updateVisibility("hidden")
            }
            override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
            override fun onActivityDestroyed(activity: Activity) {
                if (activity === act) modalState.stopStripWatch()
            }
        }
        devState.activityLifecycleCallbacks = cb
        devState.registeredLifecycleApp = app
        app.registerActivityLifecycleCallbacks(cb)
    }
    if (Build.VERSION.SDK_INT >= 30) {
        ImeAnimation30.observe(this, this)
    }
    backDispatcher.onAttached()
    placeWatch.start()
    if (devState.displayListener == null) {
        val dm = context.getSystemService(Context.DISPLAY_SERVICE) as? DisplayManager
        if (dm != null) {
            devState.lastDisplayRotation = display?.rotation ?: -1
            val listener = object : DisplayManager.DisplayListener {
                override fun onDisplayAdded(displayId: Int) {}
                override fun onDisplayRemoved(displayId: Int) {}
                override fun onDisplayChanged(displayId: Int) {
                    val currentDisplay = display ?: return
                    if (currentDisplay.displayId != displayId) return
                    val nextRotation = currentDisplay.rotation
                    if (nextRotation != devState.lastDisplayRotation) {
                        devState.lastDisplayRotation = nextRotation
                        // A 180-degree landscape flip keeps width/height equal while moving the cutout.
                        requestApplyInsets()
                        modalState.container?.requestApplyInsets()
                    }
                }
            }
            devState.displayListener = listener
            dm.registerDisplayListener(listener, mainHandler)
        }
    }
    if (syncsHostWindowChrome && lastSyncedPageBg != 0) {
        syncSystemBarsToPageBackground(lastSyncedPageBg)
    }
    requestApplyInsets()
}

/** Only a visible root follows the keyboard of its window. */
internal fun BakeNativeRootView.watchImeWhileVisible(visible: Boolean) {
    if (Build.VERSION.SDK_INT >= 30) {
        if (visible) (devState.imeInsetWatcher ?: BakeImeInsetWatcher(this, this).also { devState.imeInsetWatcher = it }).start()
        else devState.imeInsetWatcher?.stop()
        return
    }
    if (visible) (devState.imeWatcher ?: BakeImeWatcher(this, this).also { devState.imeWatcher = it }).start()
    else devState.imeWatcher?.stop()
}

internal fun BakeNativeRootView.unregisterLifecycleAndImeObservers() {
    placeWatch.stop()
    devState.activityLifecycleCallbacks?.let { cb ->
        devState.registeredLifecycleApp?.unregisterActivityLifecycleCallbacks(cb)
    }
    devState.activityLifecycleCallbacks = null
    devState.registeredLifecycleApp = null
    if (Build.VERSION.SDK_INT >= 30) {
        ImeAnimation30.stop(this)
    }
    devState.imeWatcher?.stop()
    devState.imeInsetWatcher?.stop()
    devState.displayListener?.let { listener ->
        (context.getSystemService(Context.DISPLAY_SERVICE) as? DisplayManager)
            ?.unregisterDisplayListener(listener)
    }
    devState.displayListener = null
    devState.lastDisplayRotation = -1
}

internal fun BakeNativeRootView.connectDevServerImpl(address: String, build: Long): Boolean {
    val (devHost, devPort) = BakeDevProtocol.parseAddress(address) ?: return false
    devState.devClient?.close()
    devState.devBuild = build
    devState.devClient = BakeDevClient(devHost, devPort, build) { frame ->
        mainHandler.post { applyDevFrame(frame) }
    }.also { client ->
        host.onConsoleLog = { level, text -> client.send(BakeDevProtocol.console(level, text)) }
        devState.devShown?.let(client::send)
    }
    return true
}

/** A debuggable app started with the `bake_dev_server` extra connects to that dev server. */
internal fun BakeNativeRootView.connectDevServerFromIntentIfNeeded() {
    if (devState.devClient != null) return
    if ((context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) == 0) return
    val extras = hostActivity()?.intent?.extras ?: return
    val address = extras.getString(BakeNativeRootView.EXTRA_DEV_SERVER)?.takeIf { it.isNotBlank() } ?: return
    // `am start --ei` sends an int, `--el` a long, `--es` a string: read whichever it is. Without
    // the extra, the build is the name of its directory (`.bake/dev/<n>`).
    @Suppress("DEPRECATION")
    val build = parseDevBuildNumber(
        rawExtra = extras.get(BakeNativeRootView.EXTRA_DEV_BUILD),
        rawStringExtra = extras.getString(BakeNativeRootView.EXTRA_DEV_BUILD),
        bundleDirName = bundleDir?.name,
    )
    if (!connectDevServer(address, build)) {
        Log.w(BakeNativeRootView.TAG, "${BakeNativeRootView.EXTRA_DEV_SERVER} is not host:port: $address")
    }
}

/** The current build is on screen in [phase] (`baked` or `hydrated`): says so to the dev server. */
internal fun BakeNativeRootView.noteDevShown(
    phase: String,
    ms: Double = (SystemClock.elapsedRealtime() - devState.createdAtMs).toDouble(),
) {
    if (devState.devReloading) return
    val frame = BakeDevProtocol.shown(devState.devBuild, ms, phase)
    devState.devShown = frame
    devState.devClient?.send(frame)
}

private fun BakeNativeRootView.commitForDev(h: Long) {
    if (viewportWDp > 0f && viewportHDp > 0f) {
        jniCommit(h, viewportWDp, viewportHDp, density)
        onAfterNativeMutation()
    }
}

/** Applies one frame from the dev server, on the main thread, and answers it. */
private fun BakeNativeRootView.applyDevFrame(frame: BakeDevFrame) {
    val client = devState.devClient ?: return
    val h = nativeHandle
    if (h == 0L) return
    val t0 = SystemClock.elapsedRealtimeNanos()
    fun ms() = (SystemClock.elapsedRealtimeNanos() - t0) / 1_000_000.0
    when (frame) {
        is BakeDevFrame.Css -> {
            jniSetStylesheet(h, frame.key, frame.css)
            commitForDev(h)
            client.send(BakeDevProtocol.applied(frame.seq, 0, ms()))
        }
        is BakeDevFrame.Js -> {
            if (!hermesStarted) {
                // The patch is for a runtime that is not there yet: the bundle it starts from
                // is the old one, so only a reload brings this root to the new build.
                client.send(BakeDevProtocol.error(frame.seq, "the JS runtime has not started", needsReload = true))
                return
            }
            val error = jniEvalPatch(h, frame.bytes, "hmr-${frame.seq}.hbc")
            if (error != null) {
                // What the patch did before it threw is in the document: show it.
                commitForDev(h)
                client.send(BakeDevProtocol.jsError(frame.seq, error))
                return
            }
            commitForDev(h)
            // The HMR runtime leaves the level it applied (1 a boundary took it, 2 the root
            // rendered again); a patch that does not say is a level 1.
            val level = resolveHmrLevel(jniTakeGlobalNumber(h, "__bakeHmrLastLevel", 1.0))
            client.send(BakeDevProtocol.applied(frame.seq, level, ms()))
        }
        is BakeDevFrame.Reload -> {
            val dir = File(frame.dir)
            if (!File(dir, "app.hbc").isFile && !File(dir, "app.js").isFile) {
                client.send(BakeDevProtocol.error(frame.seq, "no app.hbc or app.js in ${frame.dir}", needsReload = false))
                return
            }
            if (host.deferListSync) {
                // A module method can wait in a loop of its own, and the frame arrives in there.
                mainHandler.postDelayed({ applyDevFrame(frame) }, 50L)
                return
            }
            devState.devReloading = true
            try {
                resetForReload(h)
                loadBundle(dir, viewportWDp, viewportHDp, devState.bundleScreen, devState.bundleParams)
                if (!holdHydration) startHermesIfNeeded()
            } finally {
                devState.devReloading = false
            }
            devState.devBuild = frame.build
            client.build = frame.build
            val took = ms()
            client.send(BakeDevProtocol.applied(frame.seq, 3, took))
            noteDevShown(if (hermesStarted) "hydrated" else "baked", took)
        }
        is BakeDevFrame.Restart -> {
            host.onConsoleLog = null
            client.close()
            devState.devClient = null
            hostActivity()?.finishAffinity()
            mainHandler.post { exitProcess(0) }
        }
    }
}

/**
 * Empties this root for another bundle: what [BakeNativeRootView.destroy] ends, except the native
 * instance, which is emptied in place (the JS runtime first, then the document and its views), and
 * the observers of the window this root stays in.
 */
internal fun BakeNativeRootView.resetForReload(h: Long) {
    releaseDocumentChrome()
    if (nativeHandle != h) return // a subscription of the app closed the root
    jniReset(h)
    installedModules.releaseAll()
    devState.visibilityTracker = BakeVisibilityTracker()
    hermesStarted = false
    hermesStarting = false
    pendingHbc = null
    pendingFirstLoad = null
    devState.intrinsicCommitPending = false
    measuredContentHeightDp = 0f
    pageScrollView.pageHeightDp = Float.NaN
    devState.devShown = null
    metrics = BakeNativeMetrics()
    pageScrollView.scrollTo(0, 0)
    // The new document starts with what this root told the old one.
    syncEnvironmentFromContext()
    jniSetExternalChrome(h, !fitsContent, !fitsContent)
    jniSetWrapsContent(h, fitsContent)
    jniSetInsets(h, insetTopDp, insetRightDp, insetBottomDp, insetLeftDp)
    // Last: a module that lets go above can call the host, and a load of the host must not take this root.
    documentHasBundle = false
}

/** Ends what the mounted document holds outside its own views: dialogs, scrims, chrome, timers. */
internal fun BakeNativeRootView.releaseDocumentChrome() {
    host.alerts.dismiss()
    backDispatcher.setHasTargets(false)
    screenStack?.dispose()
    teardownInlineOverlays()
    dismissModalDialog(clearNativeViewport = false)
    dismissSheetDialog(notifyJs = false)
    touchStream.close()
    devState.pendingHostEvents.clear()
    devState.pendingPreHermesEvents.clear()
    if (devState.motionCallbackPosted) {
        Choreographer.getInstance().removeFrameCallback(motionFrameCallback)
        devState.motionCallbackPosted = false
    }
    removeDecorOuterScrim()
    uncaughtErrorPanel?.remove()
    uncaughtErrorPanel = null
    hostHeaderBar?.restore()
    hostHeaderBar = null
    hostHeaderLooked = false
    headerPage = null
    activeHeader = null
    pinnedHeader?.let { removeView(it) }
    pinnedHeader = null
    (tabBarHostView as? BakePageContainer)?.hostedTabBar = null
    tabBarHostView = null
    pinnedTabBar?.let { bar ->
        (bar.parent as? BakePageContainer)?.hostedTabBar = null
        bar.interactive = true
        bar.pinnedToRoot = false
        restoreUnpinnedTabBarAppearance(bar)
    }
    pinnedTabBar = null
    moduleSubscriptions.values.forEach { it.cancel() }
    moduleSubscriptions.clear()
    host.cancelAllTimers()
}

/** The core measures every text again and sends it, so its view takes the new font. A page that opened with these fonts has them. */
internal fun BakeNativeRootView.layOutWithNewFonts() {
    val h = nativeHandle
    if (h == 0L || measuredFonts == BakeTextLines.fontGeneration) return
    measuredFonts = BakeTextLines.fontGeneration
    jniFontsChanged(h)
    commitOpenDocument()
}

internal fun BakeNativeRootView.commitOpenDocument() {
    val h = nativeHandle
    if (h != 0L && viewportWDp > 0f && viewportHDp > 0f) {
        jniCommit(h, viewportWDp, viewportHDp, density)
        onAfterNativeMutation()
    }
}

internal fun BakeNativeRootView.dispatchDrawImpl(canvas: Canvas, callSuper: (Canvas) -> Unit) {
    isDispatchingDraw = true
    try {
        if (backdropBlurDirty && !capturingBackdropBlur && host.backdropBlurViews.isNotEmpty()) {
            backdropBlurDirty = false
            refreshActiveBackdropBlurs()
        }
        callSuper(canvas)
        if (!devState.firstDrawLogged) {
            devState.firstDrawLogged = true
            Log.i(BakeNativeRootView.TAG, "firstDraw=${SystemClock.uptimeMillis()}")
        }
    } finally {
        isDispatchingDraw = false
    }
}

/** What ends here calls the app: a subscription, a module, a view that loses the focus. It can call `destroy()` again. */
internal fun BakeNativeRootView.destroyImpl() {
    if (destroying) return
    destroying = true
    try {
        endDocumentAndObservers()
    } finally {
        destroying = false
    }
}

private fun BakeNativeRootView.endDocumentAndObservers() {
    host.prefetchStore.shutdown()
    backDispatcher.dispose()
    pendingMount = null
    pendingFirstLoad = null
    pendingHbc = null
    windowBars = null
    restoreWindowChrome()
    unregisterLifecycleAndImeObservers()
    val h = nativeHandle
    // First, so that a dismiss or blur callback of what closes below does not start JavaScript again.
    if (h != 0L) jniClose(h)
    host.onConsoleLog = null
    host.onUncaughtError = null
    onUncaughtError = null
    devState.devClient?.close()
    devState.devClient = null
    mainHandler.removeCallbacksAndMessages(null)
    releaseDocumentChrome()
    var freed = true
    if (h != 0L) {
        appRoots.stop(this)
        nativeHandle = 0L
        freed = jniDestroy(h)
    }
    BakeNativeRootView.closed(this)
    installedModules.releaseAll()
    if (!freed) {
        // Called from inside the document: the page leaves the screen now, the rest follows.
        removeView(pageScrollView)
        host.onDocumentEnded = {
            // The code that still runs can make more of them.
            host.endWebViews()
            installedModules.releaseUsedSinceTheEnd()
        }
    }
    host.endWebViews()
    viewportRequests.awaitingLayout = false
}
