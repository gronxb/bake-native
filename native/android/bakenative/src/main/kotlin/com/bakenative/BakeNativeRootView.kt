package com.bakenative

import android.content.Context
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Color
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.Choreographer
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.Toolbar
import androidx.activity.OnBackPressedDispatcherOwner
import androidx.annotation.MainThread
import androidx.fragment.app.FragmentActivity
import com.bakenative.modules.BakeNativeModule
import com.bakenative.modules.BakeNativeSubscription
import com.bakenative.modules.installGeneratedModule
import java.io.File

/**
 * BakeNative brownfield-first embeddable root View (`com.bakenative.BakeNativeRootView`).
 * Powered by the Signal Engine (`bake-core` + `bake-jsi` / Hermes) over direct JNI.
 * Any Android Activity, Fragment, or Compose `AndroidView` can host `BakeNativeRootView` with zero
 * global Application/Activity coupling.
 *
 * Cold-start pipeline:
 * 1. `loadBundle(bakedBytes, hbcBytes, wDp, hDp)` synchronously loads the `.baked` snapshot
 *    tree and commits the first native frame BEFORE Hermes starts (or auto-loads `app.css`
 *    when no `.baked` snapshot is present).
 * 2. After `firstDraw`, a `Choreographer` callback boots Hermes, evaluates `.hbc`, and
 *    adopts the existing baked `View`s with `viewsCreatedOnAdopt = 0`.
 */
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

class BakeNativeRootView(context: Context) : ViewGroup(context) {
    companion object {
        internal const val TAG = "bn"
        internal const val APP_CSS_KEY = "app.css"
        internal const val EXTRA_DEV_SERVER = "bake_dev_server"
        internal const val EXTRA_DEV_BUILD = "bake_dev_build"

        @Volatile private var libsLoaded = false
        @Volatile internal var skipNativeInitForTest: Boolean = false

        @JvmStatic
        fun nativeRasterizeSvg(xml: String, widthPx: Int, heightPx: Int): ByteArray? =
            rasterizeSvgViewport(xml, widthPx, heightPx, widthPx.toFloat(), heightPx.toFloat(), 1f, 0)

        internal fun rasterizeSvgViewport(
            xml: String, widthPx: Int, heightPx: Int, viewportWidthCss: Float, viewportHeightCss: Float,
            scale: Float = 1f, currentColorArgb: Int = 0,
        ): ByteArray? = nativeRasterizeSvgViewport(xml, widthPx, heightPx, viewportWidthCss, viewportHeightCss, scale, currentColorArgb)

        internal fun rasterizeSvgImage(
            xml: String, widthPx: Int, heightPx: Int, viewportWidthCss: Float, viewportHeightCss: Float,
            currentColorArgb: Int = 0,
        ): ByteArray? = nativeRasterizeSvgImage(xml, widthPx, heightPx, viewportWidthCss, viewportHeightCss, currentColorArgb)

        internal fun blurBackdropMirror(rgba: java.nio.ByteBuffer, widthPx: Int, heightPx: Int, sigmaPx: Float) =
            nativeBlurBackdropMirror(rgba, widthPx, heightPx, sigmaPx)

        @JvmStatic private external fun nativeRasterizeSvgViewport(
            xml: String, widthPx: Int, heightPx: Int, viewportWidthCss: Float, viewportHeightCss: Float, scale: Float, currentColorArgb: Int,
        ): ByteArray?
        @JvmStatic private external fun nativeRasterizeSvgImage(
            xml: String, widthPx: Int, heightPx: Int, viewportWidthCss: Float, viewportHeightCss: Float, currentColorArgb: Int,
        ): ByteArray?
        @JvmStatic private external fun nativeBlurBackdropMirror(rgba: java.nio.ByteBuffer, widthPx: Int, heightPx: Int, sigmaPx: Float)

        /** Register a font file (.ttf/.otf) under a family name for text rendering and measurement. */
        fun registerFont(family: String, file: File) { BakeTypefaceCache.registerFont(family, file) }

        /** Override the process default font family (e.g., for deterministic parity runs). */
        fun setDefaultFontFamily(family: String?) { BakeTypefaceCache.setDefaultFamily(family) }

        private fun ensureLibsLoaded() {
            if (libsLoaded) return
            synchronized(this) {
                if (!libsLoaded) {
                    try {
                        System.loadLibrary("hermesvm")
                    } catch (_: UnsatisfiedLinkError) {
                        // Runtime AAR links Hermes statically inside libbakenative.so
                    }
                    System.loadLibrary("bakenative")
                    libsLoaded = true
                }
            }
        }
    }

    internal val density: Float = context.resources.displayMetrics.density
    internal var nativeHandle: Long = 0L

    fun interface MountLoader {
        fun load(root: BakeNativeRootView, widthDp: Float, heightDp: Float)
    }

    internal var isContainerMounted = false
    internal var mountedInsets: WindowInsets? = null
    internal var pendingMount: MountLoader? = null

    internal var viewportWDp: Float = 0f
    internal var viewportHDp: Float = 0f
    internal var insetTopDp: Float = 0f
    internal var insetRightDp: Float = 0f
    internal var insetBottomDp: Float = 0f
    internal var insetLeftDp: Float = 0f
    internal var hasExplicitSafeAreaInsets = false
    internal var windowSafeTopPx = 0
    internal var windowSafeRightPx = 0
    internal var windowSafeBottomPx = 0
    internal var windowSafeLeftPx = 0
    internal var savedWindowChrome: SavedWindowChromeState? = null
    internal var lastSyncedWindowChromeBg: Int = 0
    internal var lastSyncedPageBg: Int = 0
    internal var hermesStarted = false
    internal var hermesStarting = false
    internal var pendingHbc: ByteArray? = null

    internal val mainHandler = Handler(Looper.getMainLooper())
    internal var imeBottomInsetPx: Int = 0
    internal var imePanOffsetPx: Float = 0f
    internal var imePanByUser = false
    internal val tapTouchSlopPx: Int = ViewConfiguration.get(context).scaledTouchSlop
    internal val visualPanDrag by lazy { BakeVerticalDrag(tapTouchSlopPx.toFloat()) }
    internal val visualViewportTracker = VisualViewportTracker()
    internal var measuredContentHeightDp: Float = 0f
    internal val moduleSubscriptions = mutableMapOf<String, BakeNativeSubscription>()
    internal val moduleConstants = HashMap<String, Map<String, Any?>>()
    internal val failedConstants = HashMap<String, List<String>>()

    internal val devState = RootDevState()
    internal val imeState = RootImeState(tapTouchSlopPx)
    internal val activePress = BakeActivePress(tapTouchSlopPx, commit = {
        val h = nativeHandle
        if (h != 0L) {
            jniCommit(h, viewportWDp, viewportHDp, density)
            onAfterNativeMutation()
        }
    }) { x, y, surface ->
        val h = nativeHandle
        h != 0L && nativeSetTouchActive(h, x, y, surface?.code ?: 0)
    }
    internal val modalState = ModalOverlayState()
    internal val sheetState = SheetOverlayState()
    internal var decorOuterScrimView: BakeDecorOuterScrimView? = null
    internal var decorOuterScrimSyncPosted: Boolean = false
    internal var isDispatchingDraw: Boolean = false
    internal var lastOverlayBackdropArgb: Int = 0
    internal var backdropBlurDirty: Boolean = false
    internal var capturingBackdropBlur: Boolean = false

    internal inline fun <T> withDeferredListSync(block: () -> T): T {
        val prev = host.deferListSync
        host.deferListSync = true
        return try {
            block()
        } finally {
            host.deferListSync = prev
            if (!prev) {
                host.flushPendingListUpdates()
            }
        }
    }

    internal val motionFrameCallback = Choreographer.FrameCallback { onMotionFrameTick(it) }

    /** Optional APK asset folder prefix (e.g. `"octane/norrow"`) for resolving `app.css`, `asset://`, and `assets/...`. */
    var bundleAssetPrefix: String? = null
        set(value) {
            field = value
            host.bundleAssetPrefix = value
        }

    /** Optional filesystem bundle directory for resolving `app.css`, `asset://`, and `assets/...`. */
    var bundleDir: File? = null
        set(value) {
            field = value
            host.bundleDir = value
        }

    /** When true, sizes this view's height to its document content height (`bake_node_content_height`). */
    var fitsContent: Boolean = false
        set(value) {
            if (field != value) {
                field = value
                onFitsContentChanged(value)
            }
        }

    /**
     * When false (default), automatically insets the page viewport (and pads pinned `<Header>` /
     * `<TabBar>` chrome) away from system bars and display cutouts reported via
     * [onApplyWindowInsets], while reporting `0dp` on protected edges to CSS `env(safe-area-inset-*)`.
     * Set to true for opt-in edge-to-edge screens that draw behind system bars.
     */
    var ignoresSafeArea: Boolean = false
        set(value) {
            if (field != value) {
                field = value
                onIgnoresSafeAreaChanged()
            }
        }

    /**
     * When false (default), strictly scopes the page background to this view and never mutates the
     * host Activity's `Window` (`decorView`, status/navigation bar colors, or system bar
     * appearance). Set to true only for full-screen / edge-to-edge screens that own the host window.
     */
    var syncsHostWindowChrome: Boolean = false
        set(value) {
            if (field != value) {
                field = value
                onSyncsHostWindowChromeChanged(value)
            }
        }

    /** When true, `<Header>` drives the host Activity's ActionBar or [hostToolbar]. */
    var headerInHostBar: Boolean = true
    /** Optional host Toolbar to receive `<Header>` title/subtitle/actions instead of the ActionBar. */
    var hostToolbar: Toolbar? = null
    /** Invoked on the main thread when the measured document content height (dp) changes. */
    var onContentHeight: ((Float) -> Unit)? = null
    /** Optional map assigned to `globalThis.__bakeInitialProps` before evaluating `app.hbc`. */
    var initialProps: Map<String, Any?>? = null
    /** Allow cleartext `http://` Frame-0 prefetches for non-loopback hosts (default false; E2E/dev opt-in). */
    var allowHttpPrefetch: Boolean = false
    /** Optional Brownfield hook invoked before each Frame-0 prefetch request starts. Return false to skip. */
    var onPreparePrefetch: ((BakePrefetchRequest) -> Boolean)? = null
    /** Unified host request interceptor invoked on both Frame-0 prefetches and live JS `fetch()` requests. Return false to cancel/skip. */
    var onPrepareRequest: ((BakePrefetchRequest) -> Boolean)? = null
        set(value) {
            field = value
            host.onPrepareRequest = value
        }
    /** When true, holds the baked snapshot frame until [hydrate] is called explicitly. */
    var holdHydration: Boolean = false
    /** Optional text-size multiplier override (0.5..4.0). Null or non-positive follows Android `Configuration.fontScale`. */
    var fontScaleOverride: Float? = null
        set(value) {
            if (field == value) return
            field = value
            val changed = syncEnvironmentFromContext()
            val h = nativeHandle
            if (changed && h != 0L && viewportWDp > 0f && viewportHDp > 0f) {
                withDeferredListSync { nativeCommit(h, viewportWDp, viewportHDp, density) }
                onAfterNativeMutation()
            }
        }

    val isHydrated: Boolean get() = hermesStarted
    val isSnapshotHeld: Boolean get() = metrics.bakedLoaded && !hermesStarted
    var measureHermesPss: Boolean = false
    var lastViewsCreatedOnAdopt: Int = -1
        internal set
    var metrics: BakeNativeMetrics = BakeNativeMetrics()
        internal set
    val mountedViewCount: Int get() = host.viewsCreated
    var onMetricsUpdated: ((BakeNativeMetrics) -> Unit)? = null

    val host = BakeViewHost(
        context = context,
        onDispatchEvent = { nodePtr, type, payload, extra ->
            val h = nativeHandle
            if (h != 0L) {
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
            if (nodePtr != 0L) nativeSetScrollOffset(nodePtr, xDp, yDp)
        },
        onDispatchHostEvent = { name, payload ->
            val h = nativeHandle
            if (h != 0L) {
                withDeferredListSync { nativeDispatchHostEvent(h, name, payload) }
                onAfterNativeMutation()
            }
        },
        onNativeCommit = { onAfterNativeMutation() },
    ).apply {
        onScrollLimit = { nodePtr, horizontal -> if (nativeHandle == 0L) 0f else nativeScrollLimit(nodePtr, horizontal) }
        onSetListSlotRow = { listNodePtr, slotIndex, row -> if (listNodePtr != 0L) nativeSetListSlotRow(listNodePtr, slotIndex, row) }
        onSetListSlotLayout = { listNodePtr, slotIndex, row, xDp, yDp ->
            if (listNodePtr != 0L) nativeSetListSlotLayout(listNodePtr, slotIndex, row, xDp, yDp)
        }
        onSetListContentSize = { listNodePtr, widthDp, heightDp ->
            if (listNodePtr != 0L) nativeSetListContentSize(listNodePtr, widthDp, heightDp)
        }
    }

    internal val pageScrollView = BakeScroll(context).apply { alwaysClipToBounds = true }
    internal val effectiveInsetDpForTest: FloatArray get() = floatArrayOf(insetTopDp, insetRightDp, insetBottomDp, insetLeftDp)
    internal val viewportDpForTest: Pair<Float, Float> get() = viewportWDp to viewportHDp
    internal var headerPage: View? = null
    internal var activeHeader: BakeHeaderView? = null
    internal var pinnedHeader: BakeHeaderView? = null
    internal var hostHeaderBar: BakeHostHeaderBar? = null
    internal var hostHeaderLooked = false
    internal var pinnedTabBar: BakeTabBarView? = null
    @set:JvmName("assignTabBarHostView")
    internal var tabBarHostView: ViewGroup? = null
    internal val scrimView = BakeOverlayScrimView(
        context = context,
        rootViewProvider = { this },
        onDismissFromScrim = { dismissTopOverlayFromScrim() },
    )
    internal var backPressOverrideForTest: (() -> Boolean)? = null
    internal var closeRequestDispatcherForTest: (() -> Int)? = null
    internal val backDispatcher = BakeBackDispatcher(
        invokedDispatcherProvider = {
            if (Build.VERSION.SDK_INT >= 33) findOnBackInvokedDispatcher() ?: hostActivity()?.onBackInvokedDispatcher else null
        },
        pressedDispatcherProvider = { (hostActivity() as? OnBackPressedDispatcherOwner)?.onBackPressedDispatcher },
        onBackInvoked = { backPressOverrideForTest?.invoke() ?: handleBackPress() },
        onUnhandledFallback = { hostActivity()?.finishAfterTransition() },
    )
    internal val lightDismiss = BakeLightDismiss(
        openPopover = {
            val h = nativeHandle
            if (h == 0L || scrimView.visibility == VISIBLE || modalState.dialog != null || sheetState.dialog != null ||
                nativeTopOverlayIsModal(h)
            ) {
                null
            } else {
                nativeTopOverlayView(h)
            }
        },
        dismissAt = { xDp, yDp -> nativeLightDismissAt(nativeHandle, xDp, yDp) },
        dismissed = { topView -> overlayDismissed(nativeHandle, topView) },
    )
    internal var screenStack: BakeScreenStack? = null

    init {
        if (!skipNativeInitForTest) ensureLibsLoaded()
        val isDark = (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        setBackgroundColor(if (isDark) Color.BLACK else Color.WHITE)
        host.rootViewProvider = { pageScrollView }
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
        host.onHeaderUpdated = { syncHeaderChrome() }
        pageScrollView.setBackgroundColor(Color.TRANSPARENT)
        pageScrollView.setScrollDetailHandler { xDp, yDp, hDp ->
            val h = nativeHandle
            if (h != 0L) nativeSetRootScrollOffset(h, xDp, yDp)
            if (scrimView.visibility == VISIBLE) scrimView.invalidate()
            if (host.backdropBlurViews.isNotEmpty()) {
                backdropBlurDirty = true
                invalidate()
            }
            if (!fitsContent) {
                val effH = if (hDp > 0f) hDp else if (viewportHDp > 0f) viewportHDp else height.toFloat() / density
                sendHostEventValue("scroll", linkedMapOf<String, Any?>("y" to yDp.toDouble(), "height" to effH.toDouble()))
            }
            emitVisualViewportIfChanged()
        }
        addView(pageScrollView)
        scrimView.visibility = GONE
        scrimView.translationZ = 1000f * density
        addView(scrimView)
        host.onDispatchEventFlags = { nodePtr, type, payload, extra ->
            if (type == "pointerdown") activePress.flushDown()
            val h = nativeHandle
            if (h != 0L) {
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
        host.onSettlePromise = { promiseId, ok, value -> settlePromise(promiseId, ok, value) }
        host.onDrainWorkerEvents = {
            val h = nativeHandle
            if (h != 0L && withDeferredListSync { nativeDrainWorkerEvents(h) } > 0 && hermesStarted) onAfterNativeMutation()
        }
        host.onKeyboardCommand = { method, args -> handleKeyboardModuleCallTyped(method, args) }
        host.onCloseTargetsChanged = { hasTargets ->
            if (Looper.myLooper() == Looper.getMainLooper()) backDispatcher.setHasTargets(hasTargets)
            else mainHandler.post { backDispatcher.setHasTargets(hasTargets) }
        }
        host.onSetIntrinsicSize = { nodePtr, view, wDp, hDp ->
            val h = nativeHandle
            if (h != 0L) {
                if (nodePtr != 0L) nativeSetIntrinsicSize(nodePtr, wDp, hDp) else nativeSetViewIntrinsicSize(h, view, wDp, hDp)
                scheduleIntrinsicCommit()
            }
        }
        if (!skipNativeInitForTest) {
            nativeHandle = nativeCreate(host, pageScrollView)
            if (nativeHandle != 0L) {
                syncEnvironmentFromContext()
                nativeSetExternalChrome(nativeHandle, !fitsContent, !fitsContent)
            }
        }
    }

    /** Fill an existing container and load once at the first nonempty layout. */
    @MainThread
    fun mount(container: ViewGroup, load: MountLoader) {
        isContainerMounted = true
        pendingMount = load
        container.addView(this, LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    }

    /** Opt in before loading only when this root owns the activity's screen stack. */
    @MainThread
    @JvmOverloads
    fun installScreenStack(
        activity: FragmentActivity,
        templates: Map<String, (Map<*, *>) -> BakeScreenTransition> = emptyMap(),
    ) { BakeNativeScreen.installStack(activity, this, templates) }

    internal fun syncEnvironmentFromContext(cfg: Configuration = context.resources.configuration): Boolean {
        val h = nativeHandle
        if (h == 0L) return false
        val dark = (cfg.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        val rtl = cfg.layoutDirection == View.LAYOUT_DIRECTION_RTL
        val locale = cfg.locales.get(0)?.toLanguageTag() ?: "en-US"
        nativeSetEnvironment(h, dark, density, rtl, locale)
        val fontScale = fontScaleOverride?.takeIf { it.isFinite() && it > 0f } ?: cfg.fontScale
        return withDeferredListSync { nativeSetFontScale(h, fontScale) }
    }

    /** Explicitly boot Hermes and adopt a held snapshot frame when [holdHydration] is true. */
    fun hydrate() { startHermesIfNeeded() }

    /** Returns `[topChromePx, bottomChromePx]` taken by pinned native header and tab bar. */
    fun chromeInsetsPx(): IntArray = chromeInsetsPxImpl()

    /** Scrolls the page (`testId == null`) or an inner scroll container (`data-testid`) and returns `[xDp, yDp]`. */
    fun scrollContainerForTest(testId: String?, xDp: Float, yDp: Float): FloatArray? =
        scrollContainerForTestImpl(testId, xDp, yDp)

    /** Dumps the laid-out document tree in `parity5` JSON format enriched with Android view metrics. */
    fun layoutDumpJson(): String = layoutDumpJsonImpl()

    /** Returns the mounted platform View for a live node's `id` (or `data-testid`), e.g. for Zoom transitions. */
    fun transitionSource(id: String): View? = nativeHandle.takeIf { it != 0L && id.isNotEmpty() }?.let { nativeViewById(it, id) }

    /** [transitionSource] limited to the screen whose key is [scope], so screens can reuse an id. */
    internal fun transitionSourceWithin(scope: String, id: String): View? =
        nativeHandle.takeIf { it != 0L && scope.isNotEmpty() && id.isNotEmpty() }?.let { nativeViewByIdWithin(it, scope, id) }

    /** Register a host-defined or generated module before loading the bundle. */
    fun registerModule(module: BakeNativeModule) { installGeneratedModule(module, moduleSubscriptions) }

    /** Registers synchronous methods of [name]. Returning null falls through to async; Unit answers null. */
    fun registerModule(name: String, handler: (method: String, args: List<Any?>) -> Any?) { host.registerModule(name, handler) }

    /** Register a per-root async native module callable from JS via `await native.<name>.<method>(...)`. */
    fun registerAsyncModule(
        name: String,
        handler: (method: String, args: List<Any?>, resolve: (Any?) -> Unit, reject: (String) -> Unit) -> Unit,
    ) { host.registerAsyncModule(name, handler) }

    /** Register read-only constant properties exposed on `native.<name>.<key>` (e.g. `GalleryScreen.route`). */
    fun registerModuleConstants(name: String, constants: Map<String, Any?>) {
        failedConstants.remove(name)
        moduleConstants[name] = constants
        host.registerModule(name) { method, _ -> if (constants.containsKey(method)) constants[method] else null }
    }

    /** Send a host event from native Android code to JS listeners (`host.on(name, cb)`). */
    fun sendEvent(name: String, payload: Any? = null) { sendHostEventValue(name, payload) }

    /** Settle a pending JS promise created by an async native module call. */
    fun settlePromise(promiseId: Long, ok: Boolean, value: Any?) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            mainHandler.post { settlePromise(promiseId, ok, value) }
            return
        }
        val h = nativeHandle
        if (h != 0L) {
            withDeferredListSync { nativeSettlePromise(h, promiseId, ok, value) }
            onAfterNativeMutation()
        }
    }

    /** Evaluate an inline JS snippet in this root's Hermes runtime (queued if Hermes has not started yet). */
    fun evalScript(code: String, url: String = "eval.js") {
        nativeHandle.takeIf { it != 0L }?.let { withDeferredListSync { nativeEvalScript(it, code, url) } }
    }

    /** Load a CSS stylesheet into this document. */
    fun loadStylesheet(css: String): Boolean = nativeHandle.let { if (it != 0L) nativeLoadStylesheet(it, css) else false }

    /** Current intrinsic document content height in dp. */
    fun contentHeightDp(): Float = nativeHandle.let { if (it != 0L) nativeContentHeight(it) else 0f }

    /** Dispatch an Android Back press to JS `CloseWatcher` / overlays (`closerequest`). */
    fun handleBackPress(): Boolean = handleBackPressImpl()

    fun setSafeAreaInsets(topDp: Float, rightDp: Float, bottomDp: Float, leftDp: Float) {
        hasExplicitSafeAreaInsets = true
        applyEffectiveNativeInsets(topDp, rightDp, bottomDp, leftDp)
    }

    fun loadBundle(
        directory: File, initialWidthDp: Float, initialHeightDp: Float,
        screen: String? = null, params: Map<String, String>? = null,
    ) { loadBundleDirectoryImpl(directory, initialWidthDp, initialHeightDp, screen, params) }

    fun loadBundleFromAssets(
        assetPrefix: String, initialWidthDp: Float, initialHeightDp: Float,
        screen: String? = null, params: Map<String, String>? = null,
    ) { loadBundleFromAssetsImpl(assetPrefix, initialWidthDp, initialHeightDp, screen, params) }

    fun loadBundle(bakedBytes: ByteArray?, hbcBytes: ByteArray, initialWidthDp: Float, initialHeightDp: Float) {
        loadBundleBytesImpl(bakedBytes, hbcBytes, initialWidthDp, initialHeightDp)
    }

    fun onTrimMemory() { nativeHandle.takeIf { it != 0L }?.let { nativeTrimMemory(it) } }
    fun destroy() { destroyImpl() }

    internal fun registerFailedConstants(name: String, keys: Set<String>) { if (keys.isNotEmpty()) failedConstants[name] = keys.toList() }
    internal fun sendHostEventValue(name: String, payload: Any?) = sendHostEventValueImpl(name, payload)
    internal fun updateVisibility(state: String) = updateVisibilityImpl(state)
    internal fun emitVisualViewportIfChanged() = emitVisualViewportIfChangedImpl()
    internal fun updateImeKeyboardAvoidance(explicitOverlapPx: Int? = null, explicitFocused: View? = null) = updateImeKeyboardAvoidanceImpl(explicitOverlapPx, explicitFocused)
    internal fun syncSystemBarsToPageBackground(overrideBg: Int? = null) = syncSystemBarsToPageBackgroundImpl(overrideBg)
    internal fun showScreenHeader(page: View?) = showScreenHeaderImpl(page)
    internal fun syncPageHeader(container: BakePageContainer, page: View, canPop: Boolean) = syncPageHeaderImpl(container, page, canPop)
    internal fun selectFirstTab(): Boolean = pinnedTabBar?.selectFirstTab() == true
    internal fun setTabBarHostView(hostView: ViewGroup?) = setTabBarHostViewImpl(hostView)
    internal fun connectDevServer(address: String, build: Long = 0L): Boolean = connectDevServerImpl(address, build)

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        onConfigurationChangedImpl(newConfig)
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP && !event.isCanceled) {
            if (handleBackPress()) return true
        }
        val handled = super.dispatchKeyEvent(event)
        if (!handled && dismissSoftKeyboardOnEscape(event, rootView)) return true
        return handled
    }

    override fun dispatchGenericMotionEvent(ev: MotionEvent): Boolean {
        if (ev.isFromSource(InputDevice.SOURCE_CLASS_POINTER)) {
            val vc = ViewConfiguration.get(context)
            if (host.routeWheel(ev, vc.scaledHorizontalScrollFactor, vc.scaledVerticalScrollFactor)) return true
        }
        return super.dispatchGenericMotionEvent(ev)
    }

    override fun dispatchHoverEvent(ev: MotionEvent): Boolean {
        val handled = super.dispatchHoverEvent(ev)
        host.routeHover(ev, width, height)
        return handled
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean = dispatchTouchEventImpl(ev) { super.dispatchTouchEvent(it) }
    override fun dispatchDraw(canvas: Canvas) { dispatchDrawImpl(canvas) { super.dispatchDraw(it) } }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = MeasureSpec.getSize(widthMeasureSpec)
        val hMode = when (MeasureSpec.getMode(heightMeasureSpec)) {
            MeasureSpec.EXACTLY -> MEASURE_MODE_EXACTLY
            MeasureSpec.AT_MOST -> MEASURE_MODE_AT_MOST
            else -> MEASURE_MODE_UNSPECIFIED
        }
        setMeasuredDimension(w, computeFitsContentMeasuredHeightPx(fitsContent, measuredContentHeightDp, density, hMode, MeasureSpec.getSize(heightMeasureSpec)))
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) { onLayoutImpl(r - l, b - t) }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        onSizeChangedImpl(w, h)
    }

    override fun onApplyWindowInsets(insets: WindowInsets): WindowInsets {
        onApplyWindowInsetsImpl(insets)
        return super.onApplyWindowInsets(insets)
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        if (isAttachedToWindow) updateVisibility(if (visibility == View.VISIBLE) "visible" else "hidden")
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        onAttachedToWindowImpl()
    }

    override fun onDetachedFromWindow() {
        backDispatcher.onDetached()
        restoreWindowChrome()
        unregisterLifecycleAndImeObservers()
        super.onDetachedFromWindow()
        destroy()
    }

    // 1-line internal forwarders to private JNI externals (RegisterNatives requires private external fun here).
    internal fun jniSetInsets(h: Long, top: Float, right: Float, bottom: Float, left: Float) = nativeSetInsets(h, top, right, bottom, left)
    internal fun jniLoadBaked(h: Long, baked: ByteArray, hbc: ByteArray?): Int = nativeLoadBaked(h, baked, hbc)
    internal fun jniCommit(h: Long, wDp: Float, hDp: Float, dpr: Float): LongArray? = withDeferredListSync { nativeCommit(h, wDp, hDp, dpr) }
    internal fun jniStartHermesAndHydrate(h: Long, hbc: ByteArray, wDp: Float, hDp: Float, dpr: Float): LongArray? = withDeferredListSync { nativeStartHermesAndHydrate(h, hbc, wDp, hDp, dpr) }
    internal fun jniDispatchEvent(h: Long, nodePtr: Long, type: String, payload: Double, extra: Any?): Boolean = withDeferredListSync { nativeDispatchEvent(h, nodePtr, type, payload, extra) }
    internal fun jniPreHermesInput(type: String, queued: Int, baked: Boolean, held: Boolean, pending: Boolean): Int = nativePreHermesInput(type, queued, baked, held, pending)
    internal fun jniDispatchEventFlags(h: Long, nodePtr: Long, type: String, payload: Double, extra: Any?): Int = withDeferredListSync { nativeDispatchEventFlags(h, nodePtr, type, payload, extra) }
    internal fun jniDestroy(h: Long) = nativeDestroy(h)
    internal fun jniTickMotion(h: Long, nowMs: Double): Int = withDeferredListSync { nativeTickMotion(h, nowMs) }
    internal fun jniHasActiveMotion(h: Long): Boolean = nativeHasActiveMotion(h)
    internal fun jniContentHeight(h: Long): Float = nativeContentHeight(h)
    internal fun jniSetStylesheet(h: Long, key: String, css: String): Boolean = nativeSetStylesheet(h, key, css)
    internal fun jniEvalPatch(h: Long, code: ByteArray, url: String): String? = withDeferredListSync { nativeEvalPatch(h, code, url) }
    internal fun jniTakeGlobalNumber(h: Long, name: String, fallback: Double): Double = nativeTakeGlobalNumber(h, name, fallback)
    internal fun jniReset(h: Long) = nativeReset(h)
    internal fun jniDispatchHostEvent(h: Long, name: String, payload: Any?) = withDeferredListSync { nativeDispatchHostEvent(h, name, payload) }
    internal fun jniDrainWorkerEvents(h: Long): Int = withDeferredListSync { nativeDrainWorkerEvents(h) }
    internal fun jniSetGlobal(h: Long, name: String, value: Any?) = nativeSetGlobal(h, name, value)
    internal fun jniEvalScript(h: Long, code: String, url: String) = withDeferredListSync { nativeEvalScript(h, code, url) }
    internal fun jniRootBgArgb(h: Long): Int = nativeRootBgArgb(h)
    internal fun jniCanvasArgb(h: Long): Int = nativeCanvasArgb(h)
    internal fun jniRootScrollLocked(h: Long): Boolean = nativeRootScrollLocked(h)
    internal fun jniOverlayBackdropArgb(h: Long): Int = nativeOverlayBackdropArgb(h)
    internal fun jniTopOverlayView(h: Long): View? = nativeTopOverlayView(h)
    internal fun jniHasModal(h: Long): Boolean = nativeHasModal(h)
    internal fun jniTopModalView(h: Long): View? = nativeTopModalView(h)
    internal fun jniTopOverlayIsModal(h: Long): Boolean = nativeTopOverlayIsModal(h)
    internal fun jniOpenSheetView(h: Long): View? = nativeOpenSheetView(h)
    internal fun jniSetModalViewport(h: Long, w: Float, hDp: Float, top: Float, right: Float, bottom: Float, left: Float) = nativeSetModalViewport(h, w, hDp, top, right, bottom, left)
    internal fun jniClearModalViewport(h: Long) = nativeClearModalViewport(h)
    internal fun jniDismissTopOverlay(h: Long): Boolean = nativeDismissTopOverlay(h)
    internal fun jniSetExternalChrome(h: Long, externalHeader: Boolean, externalTabBar: Boolean) = nativeSetExternalChrome(h, externalHeader, externalTabBar)
    internal fun jniSetScreen(h: Long, screen: String?) = nativeSetScreen(h, screen)
    internal fun jniSetScreenGroup(h: Long, group: String?) = nativeSetScreenGroup(h, group)
    internal fun jniSetScreenParams(h: Long, params: Any?) = nativeSetScreenParams(h, params)
    internal fun jniResolveScreen(manifestJson: String?, explicitScreen: String?, savedGroup: String?, explicitParamsJson: String?): Array<String?>? = nativeResolveScreen(manifestJson, explicitScreen, savedGroup, explicitParamsJson)
    internal fun jniPrefetchInputKeys(manifestJson: String?, resolvedScreen: String?): String? = nativePrefetchInputKeys(manifestJson, resolvedScreen)
    internal fun jniResolvePrefetches(manifestJson: String?, resolvedScreen: String?, frameParamsJson: String?, initialPropsJson: String?, storageJson: String?, allowHttp: Boolean): String? = nativeResolvePrefetches(manifestJson, resolvedScreen, frameParamsJson, initialPropsJson, storageJson, allowHttp)
    internal fun jniLayoutDumpJson(h: Long): String? = nativeLayoutDumpJson(h)
    internal fun jniViewForNode(h: Long, nodePtr: Long): View? = nativeViewForNode(h, nodePtr)

    private external fun nativeCreate(viewHost: BakeViewHost, rootView: View): Long
    private external fun nativeSetInsets(handle: Long, top: Float, right: Float, bottom: Float, left: Float)
    private external fun nativeLoadBaked(handle: Long, baked: ByteArray, hbc: ByteArray?): Int
    private external fun nativeCommit(handle: Long, wDp: Float, hDp: Float, dpr: Float): LongArray?
    private external fun nativeStartHermesAndHydrate(handle: Long, hbc: ByteArray, wDp: Float, hDp: Float, dpr: Float): LongArray?
    private external fun nativeDispatchEvent(handle: Long, nodePtr: Long, type: String, payload: Double, extra: Any?): Boolean
    private external fun nativePreHermesInput(type: String, queued: Int, baked: Boolean, held: Boolean, pending: Boolean): Int
    private external fun nativeDispatchEventFlags(handle: Long, nodePtr: Long, type: String, payload: Double, extra: Any?): Int
    private external fun nativeFireTimer(handle: Long, timerId: Int)
    private external fun nativeFireRaf(handle: Long, rafId: Int, nowMs: Double)
    private external fun nativeResolveFetch(handle: Long, reqId: Int, status: Int, headers: Any?, body: ByteArray, err: String?)
    private external fun nativeTrimMemory(handle: Long)
    private external fun nativeDestroy(handle: Long)
    private external fun nativeTickMotion(handle: Long, nowMs: Double): Int
    private external fun nativeHasActiveMotion(handle: Long): Boolean
    private external fun nativeContentHeight(handle: Long): Float
    private external fun nativeLoadStylesheet(handle: Long, css: String): Boolean
    private external fun nativeSetStylesheet(handle: Long, key: String, css: String): Boolean
    private external fun nativeEvalPatch(handle: Long, code: ByteArray, url: String): String?
    private external fun nativeTakeGlobalNumber(handle: Long, name: String, fallback: Double): Double
    private external fun nativeReset(handle: Long)
    private external fun nativeSetScrollOffset(nodePtr: Long, x: Float, y: Float)
    private external fun nativeScrollLimit(nodePtr: Long, horizontal: Boolean): Float
    private external fun nativeSetListSlotRow(listNodePtr: Long, slotIndex: Int, row: Int)
    private external fun nativeSetListSlotLayout(listNodePtr: Long, slotIndex: Int, row: Int, xDp: Float, yDp: Float)
    private external fun nativeSetListContentSize(listNodePtr: Long, widthDp: Float, heightDp: Float)
    private external fun nativeSetIntrinsicSize(nodePtr: Long, wDp: Float, hDp: Float)
    private external fun nativeSetViewIntrinsicSize(handle: Long, view: View, wDp: Float, hDp: Float)
    private external fun nativeDispatchHostEvent(handle: Long, name: String, payload: Any?)
    private external fun nativeSettlePromise(handle: Long, promiseId: Long, ok: Boolean, value: Any?)
    private external fun nativeDrainWorkerEvents(handle: Long): Int
    private external fun nativeSetGlobal(handle: Long, name: String, value: Any?)
    private external fun nativeEvalScript(handle: Long, code: String, url: String)
    private external fun nativeRootBgArgb(handle: Long): Int
    private external fun nativeCanvasArgb(handle: Long): Int
    private external fun nativeRootScrollLocked(handle: Long): Boolean
    private external fun nativeOverlayBackdropArgb(handle: Long): Int
    private external fun nativeTopOverlayView(handle: Long): View?
    private external fun nativeHasModal(handle: Long): Boolean
    private external fun nativeTopModalView(handle: Long): View?
    private external fun nativeTopOverlayIsModal(handle: Long): Boolean
    private external fun nativeOpenSheetView(handle: Long): View?
    private external fun nativeSetModalViewport(handle: Long, w: Float, h: Float, top: Float, right: Float, bottom: Float, left: Float)
    private external fun nativeClearModalViewport(handle: Long)
    private external fun nativeDismissTopOverlay(handle: Long): Boolean
    private external fun nativeLightDismissAt(handle: Long, xDp: Float, yDp: Float): Boolean
    private external fun nativeSetTouchActive(handle: Long, xDp: Float, yDp: Float, surface: Int): Boolean
    private external fun nativeViewById(handle: Long, id: String): View?
    private external fun nativeViewByIdWithin(handle: Long, scope: String, id: String): View?
    private external fun nativeSetExternalChrome(handle: Long, externalHeader: Boolean, externalTabBar: Boolean)
    private external fun nativeSetRootScrollOffset(handle: Long, xDp: Float, yDp: Float)
    private external fun nativeSetScreen(handle: Long, screen: String?)
    private external fun nativeSetScreenGroup(handle: Long, group: String?)
    private external fun nativeSetScreenParams(handle: Long, params: Any?)
    private external fun nativeResolveScreen(manifestJson: String?, explicitScreen: String?, savedGroup: String?, explicitParamsJson: String?): Array<String?>?
    private external fun nativePrefetchInputKeys(manifestJson: String?, resolvedScreen: String?): String?
    private external fun nativeResolvePrefetches(manifestJson: String?, resolvedScreen: String?, frameParamsJson: String?, initialPropsJson: String?, storageJson: String?, allowHttp: Boolean): String?
    private external fun nativeSetEnvironment(handle: Long, dark: Boolean, dpr: Float, rtl: Boolean, locale: String)
    private external fun nativeSetFontScale(handle: Long, fontScale: Float): Boolean
    private external fun nativeLayoutDumpJson(handle: Long): String?
    private external fun nativeViewForNode(handle: Long, nodePtr: Long): View?
}
