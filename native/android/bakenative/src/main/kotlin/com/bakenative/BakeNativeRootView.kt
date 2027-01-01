package com.bakenative

import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.res.Configuration
import android.graphics.Canvas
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
import com.bakenative.newer.Back33
import java.io.File
import java.util.Collections
import java.util.WeakHashMap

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

        @JvmStatic private external fun nativeBlurBackdropMirror(rgba: java.nio.ByteBuffer, widthPx: Int, heightPx: Int, sigmaPx: Float)
        @JvmStatic private external fun nativeRasterizeSvgViewport(
            xml: String, widthPx: Int, heightPx: Int, viewportWidthCss: Float, viewportHeightCss: Float, scale: Float, currentColorArgb: Int,
        ): ByteArray?
        @JvmStatic private external fun nativeRasterizeSvgImage(
            xml: String, widthPx: Int, heightPx: Int, viewportWidthCss: Float, viewportHeightCss: Float, currentColorArgb: Int,
        ): ByteArray?

        /**
         * Register a font file (.ttf/.otf) under a family name for text rendering and measurement. A `font-family` finds
         * it by this name, after the `@font-face` rules of the bundle. Text that is on screen is laid out again.
         */
        fun registerFont(family: String, file: File) { fontNotice.after { BakeTypefaceCache.registerFont(family, file) } }

        /** Override the process default font family (e.g., for deterministic parity runs). */
        fun setDefaultFontFamily(family: String?) { fontNotice.after { BakeTypefaceCache.setDefaultFamily(family) } }

        /** The open roots. A root without a document is skipped. */
        private val roots = Collections.synchronizedMap(WeakHashMap<BakeNativeRootView, Unit>())
        private val fontNotice = BakeFontNotice(
            post = { Handler(Looper.getMainLooper()).post(it) },
            tell = { synchronized(roots) { roots.keys.toList() }.forEach { it.layOutWithNewFonts() } },
        )

        /** The `@font-face` rules are those of the bundle that opened last, for every open page. */
        internal fun changeBundleFonts(change: () -> Unit) { fontNotice.after(change) }
        internal val memoryTrim = BakeMemoryTrim<BakeNativeRootView>(
            soon = { Handler(Looper.getMainLooper()).post(it) },
            nextFrame = { step -> Choreographer.getInstance().postFrameCallback { step.run() } },
            trim = { it.trimNow() },
        )
        private val memoryWarnings = BakeMemoryWarnings(
            roots = { roots.isNotEmpty() },
            warn = { hidden -> synchronized(roots) { roots.keys.toList() }.forEach { memoryTrim.want(it, hidden) } },
        )

        internal fun closed(root: BakeNativeRootView) {
            roots.remove(root)
            memoryWarnings.stopIfUnused()
        }

        internal fun ensureLibsLoaded() {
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

    internal var hasExplicitIgnoresSafeArea = false

    /** Set before loading only for the standalone application's root. */
    var isAppRoot: Boolean = false
    internal var isContainerMounted = false
    internal var windowBars: BakeWindowBars? = null
    internal val placeWatch = BakeRootPlaceWatch(this)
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
    internal var lastSyncedBarColor: Int = 0
    internal var lastSyncedNavigationBarColor: Int = 0
    internal var lastSyncedPageBg: Int = 0
    internal var hermesStarted = false
    internal var hermesStarting = false
    /** From just before a bundle's first screen goes into the document, or its JavaScript starts, until [resetForReload] is done. */
    internal var documentHasBundle = false
    internal var saidOneBundle = false
    internal var pendingHbc: ByteArray? = null
    internal var pendingFirstLoad: PendingFirstLoad? = null

    internal val mainHandler = Handler(Looper.getMainLooper())
    internal var imeBottomInsetPx: Int = 0
        set(value) {
            val changed = (field > 0) != (value > 0)
            field = value
            if (changed) refreshTabBarStrip()
        }
    internal val tapTouchSlopPx: Int = ViewConfiguration.get(context).scaledTouchSlop
    internal var measuredContentHeightDp: Float = 0f
    internal var destroying = false
    internal val moduleSubscriptions = mutableMapOf<String, BakeNativeSubscription>()
    internal val installedModules = com.bakenative.modules.installedModules()

    internal val devState = RootDevState()
    internal val environment = BakeRootEnvironment()
    internal val viewportRequests = BakeViewportRequests()
    internal val imeState = RootImeState(tapTouchSlopPx)
    internal val touchStream by lazy(LazyThreadSafetyMode.NONE) {
        BakeTouchStream(
            host, mainHandler,
            step = { x, y, step, time -> nativeHandle.let { if (it == 0L) 0 else nativeTouch(it, x, y, step, time) } },
            commitNow = {
                val h = nativeHandle
                if (h != 0L) {
                    jniCommit(h, viewportWDp, viewportHDp, density)
                    onAfterNativeMutation()
                }
            },
        )
    }
    internal val activePress = BakeActivePress(
        tapTouchSlopPx, commit = { touchStream.commit() }, tell = { touchStream.tell() },
    ) { x, y, surface -> touchStream.update(x, y, surface) }
    internal val modalState = ModalOverlayState()
    internal val sheetState = SheetOverlayState()
    internal var decorOuterScrimView: BakeDecorOuterScrimView? = null
    internal var decorOuterScrimSyncPosted: Boolean = false
    internal var isDispatchingDraw: Boolean = false
    internal var backdropBlurDirty = false
    internal var capturingBackdropBlur = false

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
     * Set to true for opt-in edge-to-edge screens that draw behind system bars. A value set here wins
     * over the app's own `viewportFit` (bake.config.ts), which only an app root reads.
     */
    var ignoresSafeArea: Boolean = false
        set(value) {
            hasExplicitIgnoresSafeArea = true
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
    /** Optional map assigned to `globalThis.__bakeInitialProps` before evaluating `app.hbc`. Set it before loading. */
    var initialProps: Map<String, Any?>? = null
    internal val locale = RootLocale()
    /**
     * The language this app gives the root, for example `"ko"`. It comes before the choice the bundle
     * saved (`setLocale`) and the system's languages. Set it before the bundle opens; null: those decide.
     */
    var language: String?
        get() = locale.given
        set(value) {
            locale.given = value?.trim()?.takeIf { it.isNotEmpty() }
            warnIfLanguageIsLate()
        }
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
    /** Receives each full uncaught JavaScript error on the main thread, even when the panel is off. */
    var onUncaughtError: ((String) -> Unit)? = null
    /**
     * Show a JavaScript error that no code catches in a red panel over the page. The default is on in a
     * debuggable app only. Set it before loading.
     */
    var showsUncaughtErrors: Boolean = (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
    internal var uncaughtErrorPanel: BakeUncaughtErrorPanel? = null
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
                jniCommit(h, viewportWDp, viewportHDp, density)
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

    val host = createViewHost()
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
    internal var backPressOverrideForTest: (() -> Boolean)? = null
    internal var closeRequestDispatcherForTest: (() -> Int)? = null
    internal val backDispatcher = BakeBackDispatcher(
        invokedDispatcherProvider = {
            if (Build.VERSION.SDK_INT >= 33) Back33.dispatcherOf(this) ?: hostActivity()?.let { Back33.dispatcherOf(it) } else null
        },
        pressedDispatcherProvider = { (hostActivity() as? OnBackPressedDispatcherOwner)?.onBackPressedDispatcher },
        onBackInvoked = { backPressOverrideForTest?.invoke() ?: handleBackPress() },
        onUnhandledFallback = { hostActivity()?.finishAfterTransition() },
    )
    internal var screenStack: BakeScreenStack? = null
    /** The fonts that the document is measured with ([BakeTextLines.fontGeneration]). */
    internal var measuredFonts = BakeTextLines.fontGeneration

    init {
        if (!skipNativeInitForTest) ensureLibsLoaded()
        bindViewHost()
        roots[this] = Unit
        memoryWarnings.start(context)
        syncLayoutDirection()
        activePress.stream = touchStream
        if (!skipNativeInitForTest) {
            nativeHandle = nativeCreate(host)
            if (nativeHandle != 0L) {
                syncEnvironmentFromContext()
                nativeSetExternalChrome(nativeHandle, !fitsContent, !fitsContent)
                nativeSetWrapsContent(nativeHandle, fitsContent)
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

    /**
     * Registers synchronous methods of [name]. Returning null falls through to async; Unit answers null. After the
     * page has started, a new [name] is known only in a new root view. A new handler for a name that the page knows
     * counts at once, or soon after when you register it on another thread than the main one.
     */
    fun registerModule(name: String, handler: (method: String, args: List<Any?>) -> Any?) { host.registerModule(name, handler) }

    /** Register a per-root async native module callable from JS via `await native.<name>.<method>(...)`. */
    fun registerAsyncModule(
        name: String,
        handler: (method: String, args: List<Any?>, resolve: (Any?) -> Unit, reject: (String) -> Unit) -> Unit,
    ) { host.registerAsyncModule(name, handler) }

    /** Register read-only constant properties exposed on `native.<name>.<key>` (e.g. `GalleryScreen.route`). Their values are read now. */
    fun registerModuleConstants(name: String, constants: Map<String, Any?>) { setConstants(name, constantCopies(constants)) }

    /** [constants] is a copy of ours: it runs no code of the app. */
    internal fun setConstants(name: String, constants: Map<String, Any?>) {
        host.moduleMembers.change { members ->
            host.registerModule(name) { method, _ -> constants[method] }
            members.constants[name] = constants
            // A handler for promises stays, and only it knows its methods.
            if (!host.customAsyncModules.containsKey(name)) members.lists[name] = constants.keys.toList()
        }
    }

    /** Send a host event from native Android code to JS listeners (`host.on(name, cb)`). */
    fun sendEvent(name: String, payload: Any? = null) { sendHostEventValue(name, payload) }

    /**
     * Settle a pending JS promise created by an async native module call. Called while an update of the page is applied, as
     * from the prop setter of a native view, it settles right after that update.
     */
    fun settlePromise(promiseId: Long, ok: Boolean, value: Any?) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            mainHandler.post { settlePromise(promiseId, ok, value) }
            return
        }
        if (heldUntilTheBatchEnds { settlePromise(promiseId, ok, value) }) return
        val h = nativeHandle
        if (h != 0L) {
            withDeferredListSync { nativeSettlePromise(h, promiseId, ok, value) }
            onAfterNativeMutation()
        }
    }

    /**
     * Evaluate an inline JS snippet in this root's Hermes runtime (queued if Hermes has not started yet). It gives nothing
     * back. Called while an update of the page is applied, it runs right after that update, so not before this returns.
     */
    fun evalScript(code: String, url: String = "eval.js") {
        pendingFirstLoad?.let {
            it.calls.add { evalScript(code, url) }
            return
        }
        if (heldUntilTheBatchEnds { evalScript(code, url) }) return
        nativeHandle.takeIf { it != 0L }?.let { withDeferredListSync { nativeEvalScript(it, code, url) } }
    }

    /**
     * Loads a CSS stylesheet into this document. True means the text was taken, not that its rules are
     * valid. While a bundle waits for its first layout the sheet is only kept, so this returns true
     * before the sheet was read.
     */
    fun loadStylesheet(css: String): Boolean {
        val h = nativeHandle
        if (h == 0L) return false
        pendingFirstLoad?.let {
            it.calls.add { loadStylesheet(css) }
            return true
        }
        return nativeLoadStylesheet(h, css)
    }

    /** Current intrinsic document content height in dp. */
    fun contentHeightDp(): Float = pageScrollView.pageHeightDp.let { if (nativeHandle == 0L || it.isNaN()) 0f else it }

    /** Dispatch an Android Back press to JS `CloseWatcher` / overlays (`closerequest`). */
    fun handleBackPress(): Boolean = handleBackPressImpl()

    fun setSafeAreaInsets(topDp: Float, rightDp: Float, bottomDp: Float, leftDp: Float) {
        hasExplicitSafeAreaInsets = true
        applyEffectiveNativeInsets(topDp, rightDp, bottomDp, leftDp)
    }

    /**
     * Loads a bundle at a size the host knows. With 0 x 0 the first screen waits for this root's
     * first layout and gets the width laid out there, so no other size is ever rendered. The app
     * does not run before that. Events, scripts and stylesheets sent until then follow in order.
     *
     * A root view takes one bundle. Once its first screen shows, or its JavaScript starts, another load does nothing
     * and logs a warning. To load another bundle, create a new root view.
     */
    fun loadBundle(
        directory: File, initialWidthDp: Float, initialHeightDp: Float,
        screen: String? = null, params: Map<String, String>? = null,
    ) { loadBundleDirectoryImpl(directory, initialWidthDp, initialHeightDp, screen, params) }

    /** Like [loadBundle], from the APK's assets. */
    fun loadBundleFromAssets(
        assetPrefix: String, initialWidthDp: Float, initialHeightDp: Float,
        screen: String? = null, params: Map<String, String>? = null,
    ) { loadBundleFromAssetsImpl(assetPrefix, initialWidthDp, initialHeightDp, screen, params) }

    /** Like the other [loadBundle], from bytes that the host has read. */
    fun loadBundle(bakedBytes: ByteArray?, hbcBytes: ByteArray, initialWidthDp: Float, initialHeightDp: Float) {
        loadBundleBytesImpl(bakedBytes, hbcBytes, initialWidthDp, initialHeightDp)
    }

    /** Frees the memory of removed views soon. The root does it by itself when the system warns the app. */
    fun onTrimMemory() { memoryTrim.want(this, onlyWhileHidden = false) }

    private fun trimNow(): Boolean {
        val h = nativeHandle
        val visible = devState.visibilityTracker.currentState == "visible" && isAttachedToWindow
        return h == 0L || nativeTrimMemory(h, trimScreen(visible, touchStream.touching, BakeCoasting.any))
    }

    fun destroy() { destroyImpl() }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        followConfiguration()
    }

    /** Core decides `:focus-visible` by the last input, so it hears of every hardware key. */
    internal fun noteKeyDown(event: KeyEvent) {
        if (event.action != KeyEvent.ACTION_DOWN || event.isSystem) return
        jniNoteKeyDown(nativeHandle, event.isCtrlPressed || event.isAltPressed || event.isMetaPressed)
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        noteKeyDown(event)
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

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        onLayoutImpl(r - l, b - t)
        fieldInView.keep(this)
        uncaughtErrorPanel?.place()
    }

    private val fieldInView = BakeFieldInView()

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        fieldInView.remember(this, h, oldh)
        onSizeChangedImpl(w, h)
    }

    override fun onApplyWindowInsets(insets: WindowInsets): WindowInsets {
        onApplyWindowInsetsImpl(insets)
        return super.onApplyWindowInsets(insets)
    }

    // Window visibility alone misses a hidden card or a hidden ancestor.
    override fun onVisibilityAggregated(isVisible: Boolean) {
        super.onVisibilityAggregated(isVisible)
        if (isAttachedToWindow) updateVisibility(if (isVisible) "visible" else "hidden")
        watchImeWhileVisible(isVisible && isAttachedToWindow)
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

    private external fun nativeCreate(viewHost: BakeViewHost): Long
    // Keep the JVM names stable for RegisterNatives across Kotlin module names.
    @PublishedApi internal external fun nativeSetInsets(handle: Long, top: Float, right: Float, bottom: Float, left: Float)
    @PublishedApi internal external fun nativeLoadBaked(handle: Long, baked: ByteArray, hbc: ByteArray?): Int
    @PublishedApi internal external fun nativeCommit(handle: Long, wDp: Float, hDp: Float, dpr: Float): LongArray?
    @PublishedApi internal external fun nativeStartHermesAndHydrate(handle: Long, hbc: ByteArray, wDp: Float, hDp: Float, dpr: Float): LongArray?
    @PublishedApi internal external fun nativeDispatchEvent(handle: Long, nodePtr: Long, type: String, payload: Double, extra: Any?): Boolean
    @PublishedApi internal external fun nativePreHermesInput(type: String, queued: Int, baked: Boolean, held: Boolean, pending: Boolean): Int
    @PublishedApi internal external fun nativeDispatchEventFlags(handle: Long, nodePtr: Long, type: String, payload: Double, extra: Any?): Int
    @PublishedApi internal external fun nativeFireTimer(handle: Long, timerId: Int)
    @PublishedApi internal external fun nativeFireRaf(handle: Long, rafId: Int, nowMs: Double)
    @PublishedApi internal external fun nativeResolveFetch(handle: Long, reqId: Int, status: Int, headers: Any?, body: ByteArray, err: String?)
    private external fun nativeTrimMemory(handle: Long, screen: Int): Boolean
    @PublishedApi internal external fun nativeClose(handle: Long)
    @PublishedApi internal external fun nativeDestroy(handle: Long): Boolean
    @PublishedApi internal external fun nativeTickMotion(handle: Long, nowMs: Double): Int
    @PublishedApi internal external fun nativeHasActiveMotion(handle: Long): Boolean
    private external fun nativeLoadStylesheet(handle: Long, css: String): Boolean
    @PublishedApi internal external fun nativeSetStylesheet(handle: Long, key: String, css: String): Boolean
    @PublishedApi internal external fun nativeEvalPatch(handle: Long, code: ByteArray, url: String): String?
    @PublishedApi internal external fun nativeTakeGlobalNumber(handle: Long, name: String, fallback: Double): Double
    @PublishedApi internal external fun nativeReset(handle: Long)
    @PublishedApi internal external fun nativeSetScrollOffset(handle: Long, nodePtr: Long, x: Float, y: Float)
    @PublishedApi internal external fun nativeScrollLimit(handle: Long, nodePtr: Long, horizontal: Boolean): Float
    @PublishedApi internal external fun nativeListEmptyRows(
        runs: IntArray, tops: FloatArray, runCount: Int, marked: IntArray, markedCount: Int,
        offset: Float, viewport: Float, maxScroll: Float, inverted: Boolean, edge: Float, limit: Int, out: IntArray,
    ): Int
    @PublishedApi internal external fun nativeSetListSlotRow(handle: Long, listNodePtr: Long, slotIndex: Int, row: Int)
    @PublishedApi internal external fun nativeSetListSlotLayout(handle: Long, listNodePtr: Long, slotIndex: Int, row: Int, xDp: Float, yDp: Float)
    @PublishedApi internal external fun nativeSetListContentSize(handle: Long, listNodePtr: Long, widthDp: Float, heightDp: Float)
    @PublishedApi internal external fun nativeSetIntrinsicSize(handle: Long, nodePtr: Long, wDp: Float, hDp: Float)
    @PublishedApi internal external fun nativeSetViewIntrinsicSize(handle: Long, viewId: Long, wDp: Float, hDp: Float)
    @PublishedApi internal external fun nativeKeyboardFrame(handle: Long, height: Double, target: Double, pan: Double, inset: Double, progress: Double, duration: Double, phase: Int, visible: Boolean): Boolean
    @PublishedApi internal external fun nativeDispatchHostEvent(handle: Long, name: String, payload: Any?)
    private external fun nativeSettlePromise(handle: Long, promiseId: Long, ok: Boolean, value: Any?)
    @PublishedApi internal external fun nativeDrainWorkerEvents(handle: Long): Int
    @PublishedApi internal external fun nativeSetGlobal(handle: Long, name: String, value: Any?)
    @PublishedApi internal external fun nativeEvalScript(handle: Long, code: String, url: String)
    @PublishedApi internal external fun nativePageBackgroundArgb(handle: Long): Int
    @PublishedApi internal external fun nativeRootScrollLocked(handle: Long): Boolean
    @PublishedApi internal external fun nativeOverlayBackdropArgb(handle: Long): Int
    @PublishedApi internal external fun nativeOverlayCount(handle: Long): Int
    @PublishedApi internal external fun nativeOverlayViewAt(handle: Long, index: Int, outMeta: FloatArray): View?
    @PublishedApi internal external fun nativeOpenSheetView(handle: Long): View?
    @PublishedApi internal external fun nativeSetModalViewport(handle: Long, w: Float, h: Float, top: Float, right: Float, bottom: Float, left: Float)
    @PublishedApi internal external fun nativeClearModalViewport(handle: Long)
    @PublishedApi internal external fun nativeNoteKeyDown(handle: Long, shortcut: Boolean)
    private external fun nativeTouch(handle: Long, xDp: Float, yDp: Float, step: Int, timeMs: Long): Int
    private external fun nativeViewById(handle: Long, id: String): View?
    private external fun nativeViewByIdWithin(handle: Long, scope: String, id: String): View?
    @PublishedApi internal external fun nativeSetExternalChrome(handle: Long, externalHeader: Boolean, externalTabBar: Boolean)
    @PublishedApi internal external fun nativeSetWrapsContent(handle: Long, wraps: Boolean)
    @PublishedApi internal external fun nativeSetRootScrollOffset(handle: Long, xDp: Float, yDp: Float)
    @PublishedApi internal external fun nativeSetScreen(handle: Long, screen: String?)
    @PublishedApi internal external fun nativeSetScreenGroup(handle: Long, group: String?)
    @PublishedApi internal external fun nativeSetScreenParams(handle: Long, params: Any?)
    @PublishedApi internal external fun nativeResolveScreen(manifestJson: String?, explicitScreen: String?, savedGroup: String?, explicitParamsJson: String?, hostLanguage: String?, savedLanguage: String?, systemLanguages: String?): Array<String?>?
    @PublishedApi internal external fun nativeSavedLocaleKey(manifestJson: String?): String?
    @PublishedApi internal external fun nativeSetLocale(handle: Long, tag: String?, rtl: Boolean, intl: String?, hostUnmatched: String?, hostProperty: String?, canSave: Boolean)
    @PublishedApi internal external fun nativePrefetchInputKeys(manifestJson: String?, resolvedScreen: String?): String?
    @PublishedApi internal external fun nativeResolvePrefetches(manifestJson: String?, resolvedScreen: String?, frameParamsJson: String?, initialPropsJson: String?, storageJson: String?, allowHttp: Boolean): String?
    @PublishedApi internal external fun nativeSetEnvironment(handle: Long, dark: Boolean, dpr: Float, rtl: Boolean, locale: String)
    @PublishedApi internal external fun nativeSetFontScale(handle: Long, fontScale: Float): Boolean
    @PublishedApi internal external fun nativeFontsChanged(handle: Long)
    @PublishedApi internal external fun nativeLayoutDumpJson(handle: Long): String?
    @PublishedApi internal external fun nativeViewForNode(handle: Long, nodePtr: Long): View?
}
