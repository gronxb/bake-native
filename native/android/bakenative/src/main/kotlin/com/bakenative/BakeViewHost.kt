package com.bakenative

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Choreographer
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import com.bakenative.batch.AndroidBatchRegistry
import com.bakenative.batch.BakeCommitBatchApplier
import com.bakenative.batch.DecodedTransform2D
import java.io.File
import java.lang.ref.WeakReference
import java.nio.ByteBuffer
import java.util.WeakHashMap
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/**
 * Signal Engine Kotlin host callbacks invoked by `bake-host-android` via cached `JMethodID`s.
 */
class BakeViewHost(
    internal val context: Context,
    internal val onDispatchEvent: (nodePtr: Long, type: String, payload: Double, extra: Any?) -> Unit,
    internal val onFireTimer: (timerId: Int) -> Unit,
    internal val onFireRaf: (rafId: Int, nowMs: Double) -> Unit,
    internal val onResolveFetch: (reqId: Int, status: Int, headers: Map<String, String>, body: ByteArray, err: String?) -> Unit,
    internal val onSetScrollOffset: (nodePtr: Long, xDp: Float, yDp: Float) -> Unit = { _, _, _ -> },
    internal val onDispatchHostEvent: (name: String, payload: Any?) -> Unit = { _, _ -> },
    internal val onNativeCommit: () -> Unit = {},
) {
    companion object {
        internal const val TAG = "bn"
        internal const val NODE_KEY_MASK = 0x0000FFFFFFFFFFFFL
    }

    internal val density: Float = context.resources.displayMetrics.density
    internal val backdropBlurViews = LinkedHashSet<BakeView>()
    internal val touchSlopPx: Float = ViewConfiguration.get(context).scaledTouchSlop.toFloat()
    internal val measurer = BakeTextMeasurer(density, context)
    internal val mainHandler = Handler(Looper.getMainLooper())
    /** Those whose node lives. A root that ends does not release its nodes one by one. */
    internal val webViews = HashSet<BakeWebView>()
    internal val timerRunnables = HashMap<Int, Runnable>()
    internal val rafCallbacks = HashMap<Int, Choreographer.FrameCallback>()
    internal val netPool = Executors.newCachedThreadPool()
    internal val webSockets = BakeWebSockets(mainHandler, onDispatchHostEvent)
    internal val nextHttpStreamId = AtomicInteger(1)
    internal val activeHttpStreams = ConcurrentHashMap<Int, ActiveHttpStream>()
    internal var onPrefetchClaimed: ((Int) -> Unit)? = null
    internal var onPrepareRequest: ((BakePrefetchRequest) -> Boolean)? = null
    internal val prefetchStore = BakePrefetchStore(
        postMain = { mainHandler.post(it) },
        dispatchEvent = { name, payload -> onDispatchHostEvent(name, payload) },
        onClaimed = { count -> mainHandler.post { onPrefetchClaimed?.invoke(count) } },
    )
    internal val prefs by lazy { context.getSharedPreferences("bakenative_storage", Context.MODE_PRIVATE) }

    internal val customModules = ConcurrentHashMap<String, (method: String, args: List<Any?>) -> Any?>()
    internal val customAsyncModules = ConcurrentHashMap<
        String,
        (method: String, args: List<Any?>, resolve: (Any?) -> Unit, reject: (String) -> Unit) -> Unit,
    >()
    internal val nodeViews = HashMap<Long, WeakReference<View>>()
    internal val viewNodePtrs = WeakHashMap<View, Long>()

    /** Views of `BakeNativeCustomViewRegistry.register(name) { … }`, until they are released. */
    internal val factoryPasses = java.util.IdentityHashMap<View, NativeViewPass>()
    // Each view/node binding has its own identity, even if a released address is reused.
    internal class HandlerBinding(val nodePtr: Long, val view: WeakReference<View>) {
        var relaysPress = false

        // Only a borrowed tap keeps its binding from down. An ordinary tap
        // finds the listener after pointerup, when the app may have changed it.
        var borrowedTap: HandlerBinding? = null
        var consumesTap = false
    }
    internal val handlerBindings = HashMap<Long, HandlerBinding>()

    /** A `<List>`'s slot (the list node's child `slotIndex`) now shows `row`. */
    internal var onSetListSlotRow: (listNodePtr: Long, slotIndex: Int, row: Int) -> Unit = { _, _, _ -> }
    /** A `<List>`'s slot now occupies `(xDp, yDp)` in content coordinates (`row < 0` = unbound). */
    internal var onSetListSlotLayout: ((listNodePtr: Long, slotIndex: Int, row: Int, xDp: Float, yDp: Float) -> Unit)? = null
    /** The core's choice of the empty rows of a `<List>` that are items. */
    internal var chooseEmptyRows: BakeEmptyRowChoice? = null
    /** A `<List>`'s virtualized content extent `(widthDp, heightDp)` in dp. */
    internal var onSetListContentSize: (listNodePtr: Long, widthDp: Float, heightDp: Float) -> Unit =
        { _, _, _ -> }
    internal var onScrollLimit: BakeScrollLimit? = null
    internal val listSlotParents = WeakHashMap<View, BakeRecyclerList>()
    internal var deferListSync: Boolean = false

    /** A bundle is on the screen, and its JavaScript has not drawn yet. An event for it would be lost. */
    internal var waitsForJs: Boolean = false

    /** False while Rust holds the document, for a batch or another JNI call. */
    internal fun canCallNative(): Boolean = !deferListSync && !batchRegistry.applying
    internal val activeLists = BakeActiveLists()
    internal val earlyImages = BakeEarlyImages()
    internal val pendingListSyncs = LinkedHashSet<BakeRecyclerList>()
    internal var flushingListUpdates: Boolean = false

    // The views with pointer handlers (an OnTouchListener that sends pointer events).
    internal val pointerViews = WeakHashMap<View, Boolean>()
    internal val pointerTapTrackers = WeakHashMap<View, PointerTapTracker>()
    internal val pointerMoves = BakePointerMoves()
    // The views with `wheel` listeners (`routeWheel`).
    internal val wheelViews = WeakHashMap<View, Boolean>()
    // The eventTime of the last pointerdown whose default a listener prevented.
    internal var preventedDownTime = Long.MIN_VALUE
    // The downTime of the last touch that stopped a coasting scroll (BakeTouchStream).
    internal var stoppedScrollDownTime = Long.MIN_VALUE
    // The node with pointer handlers last reported under the hovering mouse (0: none).
    internal var hoverPointerNode = 0L
    internal val textRoleContainerMeta = WeakHashMap<View, Boolean>()

    @Volatile internal var bundleAssetPrefix: String? = null
    @Volatile internal var bundleDir: File? = null
    internal var initialUrl: String? = null
    internal val alerts = BakeAlertPresenter(this)
    internal var rootViewProvider: (() -> View?)? = null
    internal var modalContainerProvider: (() -> ViewGroup?)? = null
    internal var rootScrollProvider: (() -> Pair<Int, Int>)? = null
    internal var rootWindowOriginProvider: (() -> FloatArray)? = null
    internal var readRootWindowOriginInto: ((FloatArray) -> Unit)? = null
    internal val pointerPointScratch = FloatArray(2)
    internal val pointerClientDpScratch = FloatArray(2)
    internal val rootOriginScratch = FloatArray(2)
    internal val pageScreenLocScratch = IntArray(2)
    internal val refScreenLocScratch = IntArray(2)
    internal val fallbackScreenLocScratch = IntArray(2)
    internal val decorCandidateScratch = WindowOriginCandidate()
    internal val fallbackCandidateScratch = WindowOriginCandidate()
    internal var onHeaderUpdated: ((BakeHeaderView) -> Unit)? = null
    internal var onSetIntrinsicSize: ((nodePtr: Long, view: View, wDp: Float, hDp: Float) -> Unit)? = null
    internal var onSettlePromise: ((promiseId: Long, ok: Boolean, value: Any?) -> Unit)? = null
    internal var onDrainWorkerEvents: (() -> Unit)? = null
    internal var onDispatchEventFlags: ((nodePtr: Long, type: String, payload: Double, extra: Any?) -> Int)? = null
    internal var onKeyboardCommand: ((method: String, args: List<Any?>) -> Any?)? = null
    internal var onCloseTargetsChanged: ((Boolean) -> Unit)? = null
    internal var onSetScreenGroup: ((String?) -> Unit)? = null
    internal var onSaveLocale: ((String) -> Unit)? = null
    internal var onConsoleLog: ((Int, String) -> Unit)? = null
    /** On the thread of the error. */
    internal var onUncaughtError: ((String) -> Unit)? = null
    internal var onDocumentEnded: (() -> Unit)? = null

    @Volatile
    var viewsCreated: Int = 0
        internal set

    /** Views created before they were registered: those nodes are empty boxes. See `BakeViews.isRegistered`. */
    internal val missingViewTypes: MutableSet<Int> = java.util.concurrent.ConcurrentHashMap.newKeySet()
    /** Those whose node lives, the first made first. */
    internal val tabBarViews = ArrayList<BakeTabBarView>()
    internal val tabBarViewCount: Int get() = tabBarViews.size
    internal var headerViewCount: Int = 0

    internal var pendingCommit = false
    internal val frameBounds = FrameBoundsPx()
    internal val batchRegistry = AndroidBatchRegistry(this)
    private val batchApplier = BakeCommitBatchApplier(batchRegistry)

    @JvmName("resolveView")
    internal fun resolveView(id: Long): View? = batchRegistry.lookup(id)

    @JvmName("applyCommitBatch")
    internal fun flushCommitBatch(
        buffer: ByteBuffer, ops: Int, ints: Int, floats: Int, ids: Int, base: Int, additions: Array<String>?,
    ) {
        batchApplier.flushCommitBatch(buffer, ops, ints, floats, ids, base, additions)
    }

    @JvmName("setTransformDirect")
    internal fun setTransformDirect(
        view: Long, a: Float, b: Float, c: Float, d: Float, tx: Float, ty: Float, ox: Float, oy: Float,
    ) {
        batchApplier.setTransformDirect(view, DecodedTransform2D(a, b, c, d, tx, ty), ox, oy)
    }

    @JvmName("setOpacityDirect")
    internal fun setOpacityDirect(view: Long, opacity: Float) = batchApplier.setOpacityDirect(view, opacity)

    internal fun handlerBinding(nodePtr: Long): HandlerBinding? = handlerBindings[nodePtr]

    internal fun dispatchEventFlags(nodePtr: Long, type: String, payload: Double, extra: Any?): Int {
        val fn = onDispatchEventFlags
        if (fn != null) return fn(nodePtr, type, payload, extra)
        onDispatchEvent(nodePtr, type, payload, extra)
        return 0
    }

    internal val moduleMembers = ModuleMemberLists(BUILTIN_MEMBERS) { mainHandler.post(it) }

    fun registerModule(name: String, handler: (method: String, args: List<Any?>) -> Any?): Unit = moduleMembers.change { members ->
        customModules[name] = handler
        members.lists.remove(name)
        members.failed.remove(name)
    }

    fun registerAsyncModule(
        name: String,
        handler: (method: String, args: List<Any?>, resolve: (Any?) -> Unit, reject: (String) -> Unit) -> Unit,
    ): Unit = moduleMembers.change { members ->
        customAsyncModules[name] = handler
        members.lists.remove(name)
    }

    fun unregisterModule(name: String): Unit = moduleMembers.change { members ->
        customModules.remove(name)
        customAsyncModules.remove(name)
        val builtin = BUILTIN_MEMBERS[name]
        if (builtin == null) members.lists.remove(name) else members.lists[name] = builtin
    }

    internal fun registeredModuleNames(): Set<String> = customModules.keys + customAsyncModules.keys

    /**
     * Whether a listener prevented the default of the press that went down at [downTime]. As in a
     * browser, such a press does not move focus: a tap outside the focused field keeps it (and the
     * keyboard), so a button can act on the field (KeyboardController.setFocusTo) without taking
     * the focus first.
     */
    internal fun pointerDownPrevented(downTime: Long): Boolean = preventedDownTime == downTime

    fun createView(viewKind: Int): View = createViewImpl(viewKind)

    internal fun createControlView(kind: Int) =
        BakeControlView(context, kind).also { viewsCreated++ }

    fun createCustomView(viewKind: Int, customTypeId: Int): View = createCustomViewImpl(viewKind, customTypeId)

    fun insertChild(parent: View, child: View, index: Int) {
        insertChildImpl(parent, child, index)
    }

    fun removeChild(parent: View, child: View) {
        removeChildImpl(parent, child)
    }

    fun setFrame(view: View, xDp: Float, yDp: Float, wDp: Float, hDp: Float) {
        setFrameImpl(view, xDp, yDp, wDp, hDp)
    }

    fun setVisual(
        view: View, bgArgb: Int, rTL: Float, rTR: Float, rBR: Float, rBL: Float, borderWidthDp: Float,
        borderArgb: Int, opacity: Float, overflowClip: Int, elevationDp: Float, zIndex: Int = 0,
        borderStyle: Int = 0,
    ) {
        setVisualImpl(
            view, bgArgb, rTL, rTR, rBR, rBL, borderWidthDp, borderArgb,
            opacity, overflowClip, elevationDp, zIndex, borderStyle,
        )
    }

    /** Each side's border width (dp), sent after `setVisual` when the sides differ. */
    fun applyBorderWidths(view: View, topDp: Float, rightDp: Float, bottomDp: Float, leftDp: Float) {
        applyBorderWidthsImpl(view, topDp, rightDp, bottomDp, leftDp)
    }

    fun applyGradient(
        view: View, angleDeg: Float, stopCount: Int, c0: Int, c1: Int, c2: Int, c3: Int, s0: Float,
        s1: Float, s2: Float, s3: Float,
    ) {
        applyGradientImpl(view, angleDeg, stopCount, c0, c1, c2, c3, s0, s1, s2, s3)
    }

    fun applyShadow(
        view: View, colorArgb: Int, offsetXDp: Float, offsetYDp: Float, radiusDp: Float, opacity: Float,
    ) {
        applyShadowImpl(view, colorArgb, offsetXDp, offsetYDp, radiusDp, opacity)
    }

    fun applySticky(
        view: View, edgeMask: Int, insetTop: Float, insetRight: Float, insetBottom: Float, insetLeft: Float,
        flowX: Float, flowY: Float, flowW: Float, flowH: Float, limitX: Float, limitY: Float, limitW: Float,
        limitH: Float,
    ) {
        applyStickyImpl(
            view, edgeMask, insetTop, insetRight, insetBottom, insetLeft,
            flowX, flowY, flowW, flowH, limitX, limitY, limitW, limitH,
        )
    }

    fun setTransform(
        view: View, txDp: Float, tyDp: Float, sx: Float, sy: Float, rotateDeg: Float, originX: Float,
        originY: Float,
    ) {
        BakeStickyHelper.applyBaseTransform(
            view, txDp * density, tyDp * density, sx, sy, rotateDeg, originX, originY,
        )
    }

    fun setText(
        view: View, utf8: String, argb: Int, fontSizeDp: Float, weight: Int, maxLines: Int, textAlign: Int,
        italic: Boolean = false, textDecoration: Int = 0, textOverflow: Int = 0, direction: Int = 0,
        lineHeightDp: Float = 0f, letterSpacingDp: Float = 0f, insetTopDp: Float = 0f,
        insetRightDp: Float = 0f, insetBottomDp: Float = 0f, insetLeftDp: Float = 0f,
    ) {
        setTextImpl(
            view, utf8, argb, fontSizeDp, weight, maxLines, textAlign,
            italic, textDecoration, textOverflow, direction,
            lineHeightDp, letterSpacingDp, insetTopDp, insetRightDp, insetBottomDp, insetLeftDp,
        )
    }

    fun setImage(
        view: View, src: String, objectFit: Int, posXPct: Float = 0.5f, posXPx: Float = 0f,
        posYPct: Float = 0.5f, posYPx: Float = 0f, insetTopDp: Float = 0f, insetRightDp: Float = 0f,
        insetBottomDp: Float = 0f, insetLeftDp: Float = 0f,
    ) {
        setImageImpl(
            view, src, objectFit, posXPct, posXPx, posYPct, posYPx,
            insetTopDp, insetRightDp, insetBottomDp, insetLeftDp,
        )
    }

    fun setCustomFloats(view: View, customTypeId: Int, data: FloatArray, accentArgb: Int) {
        if (view is BakeChart) {
            view.applyChart(data, accentArgb)
        }
    }

    private fun presentCanvas(view: View, width: Int, height: Int, rgba: ByteBuffer) = presentCanvasImpl(view, width, height, rgba)

    private fun applyEffectsBitmap(
        view: View, outsetLeftPx: Float, outsetTopPx: Float, outsetRightPx: Float, outsetBottomPx: Float,
        widthPx: Int, heightPx: Int, rgba: ByteBuffer,
    ) {
        applyEffectsBitmapImpl(
            view, outsetLeftPx, outsetTopPx, outsetRightPx, outsetBottomPx,
            widthPx, heightPx, rgba,
        )
    }

    private fun clearEffectsBitmap(view: View) = clearEffectsBitmapImpl(view)

    @Suppress("unused")
    private fun setBackdropBlur(view: View, radiusDp: Float) {
        val box = view as? BakeView ?: return
        box.setBackdropBlurRadius(radiusDp)
        if (radiusDp > 0.05f) backdropBlurViews.add(box) else backdropBlurViews.remove(box)
    }

    private fun applyTextExtras(
        view: View, fontFamilyCsv: String, fontSynthesis: Int, textShadowSpec: String,
        fontVariantNumeric: Int, underlineOffsetDp: Float,
    ) {
        val text = if (view is BakeControlView) view.authorLabel else view as? BakeText
        text?.applyTextExtras(fontFamilyCsv, fontSynthesis, textShadowSpec, fontVariantNumeric, underlineOffsetDp)
        if (view !is BakeTextInput) return
        view.applyFontFamily(fontFamilyCsv, fontSynthesis)
        view.applyFontVariantNumeric(fontVariantNumeric)
    }

    fun setCustomPayload(view: View, customTypeId: Int, payload: String) {
        setCustomPayloadImpl(view, customTypeId, payload)
    }

    fun setControl(
        view: View, controlKind: Int, value: String, checked: Boolean, disabled: Boolean,
        numericValue: Double,
    ) {
        setControlImpl(view, controlKind, value, checked, disabled, numericValue)
    }

    fun setListConfig(view: View, itemCount: Int, itemHeightDp: Float, horizontal: Boolean) {
        setListConfigImpl(view, itemCount, itemHeightDp, horizontal)
    }

    /** The number of the last change of the rows that this list has applied. A queued one does not count. */
    @JvmName("appliedListRows")
    internal fun appliedListRows(view: View): Int = (view as? BakeRecyclerList)?.appliedRows ?: 0

    @JvmName("applyListRows")
    internal fun applyListRows(view: View, seq: Int, edits: IntArray, oldRow: Int, newRow: Int) =
        applyListRowsImpl(view, BakeListRows(seq, edits, oldRow, newRow))

    @JvmName("applyListFullWidthRows")
    internal fun applyListFullWidthRows(view: View, rows: IntArray) = applyListFullWidthRowsImpl(view, rows)

    @JvmName("applyListItems")
    internal fun applyListItems(view: View, rows: IntArray) = applyListItemsImpl(view, rows)

    @JvmName("applyListScrollToIndex")
    internal fun applyListScrollToIndex(view: View, seq: Int, index: Int, animated: Boolean) = applyListScrollToIndexImpl(view, seq, index, animated)

    fun setScrollTo(view: View, xDp: Float, yDp: Float, animated: Boolean) {
        setScrollToImpl(view, xDp, yDp, animated)
    }

    fun setHandlers(view: View, nodePtr: Long, mask: Int) {
        setHandlersImpl(view, nodePtr, mask)
    }

    fun setA11y(
        view: View, role: Int, headingLevel: Int, flags: Int, label: String, value: String, testId: String,
    ) {
        setA11yImpl(view, role, headingLevel, flags, label, value, testId)
    }

    fun setFocus(view: View, focused: Boolean) {
        setFocusImpl(view, focused)
    }

    fun setBackgroundImage(
        view: View, url: String, sizeMode: Int, repeatMode: Int, widthAuto: Boolean = true,
        heightAuto: Boolean = true, widthPct: Float = 0f, widthPx: Float = 0f, heightPct: Float = 0f,
        heightPx: Float = 0f, posXPct: Float = 0f, posXPx: Float = 0f, posYPct: Float = 0f,
        posYPx: Float = 0f,
    ) {
        setBackgroundImageImpl(
            view, url, sizeMode, repeatMode, widthAuto, heightAuto,
            widthPct, widthPx, heightPct, heightPx, posXPct, posXPx, posYPct, posYPx,
        )
    }

    /** The code that closed the root has returned, and the native document is gone. */
    @Suppress("unused") // called through JNI
    private fun onDocumentFreed() {
        onDocumentEnded?.invoke()
        onDocumentEnded = null
    }

    fun onMotionEnd(nodePtr: Long, isAnimation: Boolean, name: String, elapsedMs: Double) {
        val ev = if (isAnimation) "animationend" else "transitionend"
        onDispatchEvent(nodePtr, ev, elapsedMs, name)
    }

    @Suppress("unused")
    private fun invokeViewCommandJsi(
        view: View?, nodeKey: Long, viewName: String, cmdName: String, argsObj: Any?,
    ): Array<Any?> = invokeViewCommandJsiImpl(view, nodeKey, viewName, cmdName, argsObj)

    fun invokeViewCommand(nodeKey: Long, viewName: String, cmdName: String, args: List<Any?> = emptyList()): Any? {
        return unwrapTypedResult(invokeViewCommandTyped(nodeKey, viewName, cmdName, args), "view command error")
    }

    fun measureText(
        text: String, fontSizeDp: Float, weight: Int, maxLines: Int, maxWidthDp: Float,
    ): Long = measurer.measure(text, fontSizeDp, weight, maxLines, maxWidthDp)

    /** The core's `font_metrics`: [ascent, descent, line-height: normal] of the font [measureText] uses. */
    fun fontMetrics(fontSizeDp: Float, weight: Int): FloatArray = measurer.lineMetrics(fontSizeDp, weight)

    private fun runAdvances(
        families: String, text: String, size: Float, weight: Int, italic: Boolean, rtl: Boolean, numeric: Int,
        parts: IntArray?,
    ): FloatArray = measurer.runAdvances(families, text, size, weight, italic, rtl, numeric, parts)

    private fun measureStyledText(
        fontFamilyCsv: String, text: String, fontSizeDp: Float, weight: Int, italic: Boolean, maxLines: Int,
        maxWidthDp: Float, fontSynthesis: Int, fontVariantNumeric: Int,
    ): Long = measurer.measureStyled(
        fontFamilyCsv, text, fontSizeDp, weight, italic, maxLines, maxWidthDp, fontSynthesis, fontVariantNumeric,
    )

    private fun signWidth(
        fontFamilyCsv: String, sign: String, fontSizeDp: Float, weight: Int, italic: Boolean, fontVariantNumeric: Int,
    ): Float = measurer.signWidth(fontFamilyCsv, sign, fontSizeDp, weight, italic, fontVariantNumeric)

    private fun styledFontMetrics(
        fontFamilyCsv: String, fontSizeDp: Float, weight: Int, italic: Boolean, fontSynthesis: Int,
    ): FloatArray? = measurer.lineMetricsStyled(fontFamilyCsv, fontSizeDp, weight, italic, fontSynthesis)

    @JvmName("requestFrame")
    internal fun requestFrame() {
        rootViewProvider?.invoke()?.postOnAnimation { onNativeCommit() }
    }

    @JvmName("startHttp")
    internal fun startHttp(id: Int, url: String, method: String, headers: String, body: ByteArray, timeout: Int, allowHttp: Boolean) =
        startHttpImpl(id, url, method, headers, body, timeout, allowHttp)

    @JvmName("invokeModuleJson")
    internal fun invokeModuleJson(id: Int, module: String, method: String, args: String) {
        val values = fromStorageJson(org.json.JSONArray(args.ifBlank { "[]" }))
        val result = invokeModuleJsiImpl(id, module, method, values)
        val status = result[0] as Int
        if (status != 2) mainHandler.post { onSettlePromise?.invoke(id.toLong(), status == 1, result[1]) }
    }

    fun onCommit() {
        onNativeCommit()
    }

    fun scheduleTimeout(id: Int, delayMs: Double, repeat: Boolean) {
        scheduleTimeoutImpl(id, delayMs, repeat)
    }

    fun cancelTimeout(id: Int) {
        timerRunnables.remove(id)?.let { mainHandler.removeCallbacks(it) }
    }

    fun requestRaf(id: Int) {
        requestRafImpl(id)
    }

    fun cancelRaf(id: Int) {
        rafCallbacks.remove(id)?.let { Choreographer.getInstance().removeFrameCallback(it) }
    }

    @Suppress("unused")
    private fun invokeModuleJsi(reqId: Int, module: String, method: String, argsObj: Any?): Array<Any?> {
        return invokeModuleJsiImpl(reqId, module, method, argsObj)
    }

    fun invokeModule(module: String, method: String, args: List<Any?> = emptyList()): Any? {
        return unwrapTypedResult(invokeModuleWithReqId(0, module, method, args), "module error")
    }

    @Suppress("unused")
    private fun fetchStartJsi(reqId: Int, url: String, method: String, headersObj: Any?, body: String) = fetchStartJsiImpl(reqId, url, method, headersObj, body)

    fun fetchStart(reqId: Int, url: String, method: String, headers: Map<String, String> = emptyMap(), body: String = "") {
        fetchStartImpl(reqId, url, method, headers, body)
    }

    fun setScreenGroup(group: String?) {
        onSetScreenGroup?.invoke(normalizeScreenGroup(group))
    }

    /** Called by the JS runtime for `setLocale`; empty: forget the choice. */
    @Suppress("unused")
    private fun saveLocale(tag: String) {
        onSaveLocale?.invoke(tag)
    }

    /** Synchronously load a lazy bytecode/JS chunk (`chunks/<id>.hbc`) from bundleDir or APK assets. */
    fun loadChunk(chunkId: String): ByteArray? = loadChunkImpl(chunkId)

    fun logJs(level: Int, msg: String) {
        onConsoleLog?.invoke(level, msg)
        if (msg.startsWith("\u0001bake:dev ")) return
        when {
            level >= 2 -> Log.e(TAG, "[JS] $msg")
            level == 1 -> Log.w(TAG, "[JS] $msg")
            else -> Log.i(TAG, "[JS] $msg")
        }
        if (BakeUncaughtErrors.isUncaught(level, msg)) onUncaughtError?.invoke(msg)
    }

    @Suppress("unused")
    private fun wakeMain() {
        mainHandler.post { onDrainWorkerEvents?.invoke() }
    }

    internal fun readRootWindowOriginDp(out: FloatArray) {
        val reader = readRootWindowOriginInto
        if (reader != null) {
            reader(out)
            return
        }
        val origin = rootWindowOriginProvider?.invoke()
        if (origin != null && origin.size >= 2) {
            out[0] = origin[0]
            out[1] = origin[1]
        } else {
            out[0] = 0f
            out[1] = 0f
        }
    }

    @Suppress("unused")
    private fun rootWindowOrigin(): FloatArray {
        readRootWindowOriginDp(rootOriginScratch)
        return rootOriginScratch
    }

    fun cancelAllTimers() {
        cancelAllTimersImpl()
    }
}
