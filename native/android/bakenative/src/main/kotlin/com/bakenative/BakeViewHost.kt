package com.bakenative

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Choreographer
import android.view.View
import android.view.ViewConfiguration
import com.bakenative.vnext.AndroidBatchRegistry
import com.bakenative.vnext.BakeCommitBatchApplier
import com.bakenative.vnext.DecodedTransform2D
import java.io.File
import java.lang.ref.WeakReference
import java.nio.ByteBuffer
import java.util.Collections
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
    internal val touchSlopPx: Float = ViewConfiguration.get(context).scaledTouchSlop.toFloat()
    internal val backdropBlurViews = LinkedHashSet<BakeView>()
    private val measurer = BakeTextMeasurer(
        density,
        context.resources.configuration.locales.let { if (!it.isEmpty) it[0] else null },
    )
    internal val mainHandler = Handler(Looper.getMainLooper())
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
    // Each view/node binding has its own identity, even if a released address is reused.
    internal class HandlerBinding(val nodePtr: Long)
    internal val handlerBindings = HashMap<Long, HandlerBinding>()

    /** A `<List>`'s slot (the list node's child `slotIndex`) now shows `row`. */
    internal var onSetListSlotRow: (listNodePtr: Long, slotIndex: Int, row: Int) -> Unit = { _, _, _ -> }
    /** A `<List>`'s slot now occupies `(xDp, yDp)` in content coordinates (`row < 0` = unbound). */
    internal var onSetListSlotLayout: ((listNodePtr: Long, slotIndex: Int, row: Int, xDp: Float, yDp: Float) -> Unit)? = null
    /** A `<List>`'s virtualized content extent `(widthDp, heightDp)` in dp. */
    internal var onSetListContentSize: (listNodePtr: Long, widthDp: Float, heightDp: Float) -> Unit =
        { _, _, _ -> }
    internal var onScrollLimit: ((nodePtr: Long, horizontal: Boolean) -> Float)? = null
    internal val listSlotParents = WeakHashMap<View, BakeRecyclerList>()
    internal var deferListSync: Boolean = false
    internal val activeLists: MutableSet<BakeRecyclerList> =
        Collections.newSetFromMap(WeakHashMap<BakeRecyclerList, Boolean>())
    internal val pendingListSyncs = LinkedHashSet<BakeRecyclerList>()
    internal var flushingListUpdates: Boolean = false

    // The page root's node while it has pointer handlers (the document listens for pointerdown):
    // `routePagePointerDown` sends it a press no element with pointer handlers took. The page root
    // is a ScrollView, so it takes no OnTouchListener (one would swallow its scrolling) and keeps
    // its scroll handler (the root view's).
    internal var pagePointerNode = 0L
    // The views with pointer handlers (an OnTouchListener that sends pointer events).
    internal val pointerViews = WeakHashMap<View, Boolean>()
    internal val pointerTapTrackers = WeakHashMap<View, PointerTapTracker>()
    internal val pointerMoves = BakePointerMoves()
    // The views with `wheel` listeners (`routeWheel`).
    internal val wheelViews = WeakHashMap<View, Boolean>()
    // The last pointerdown an element's listener sent: (eventTime, pointerId).
    internal var elementDownTime = Long.MIN_VALUE
    internal var elementDownPointer = -1
    // The eventTime of the last pointerdown whose default a listener prevented.
    internal var preventedDownTime = Long.MIN_VALUE
    // The node with pointer handlers last reported under the hovering mouse (0: none).
    internal var hoverPointerNode = 0L
    internal val viewsById = ArrayList<View?>(128)
    internal val freeViewIds = ArrayList<Int>(32)
    internal val textRoleContainerMeta = WeakHashMap<View, Boolean>()

    @Volatile internal var bundleAssetPrefix: String? = null
    @Volatile internal var bundleDir: File? = null
    internal var initialUrl: String? = null
    internal var rootViewProvider: (() -> View?)? = null
    internal var rootScrollProvider: (() -> Pair<Int, Int>)? = null
    internal var onHeaderUpdated: ((BakeHeaderView) -> Unit)? = null
    internal var onSetIntrinsicSize: ((nodePtr: Long, view: View, wDp: Float, hDp: Float) -> Unit)? = null
    internal var onSettlePromise: ((promiseId: Long, ok: Boolean, value: Any?) -> Unit)? = null
    internal var onDrainWorkerEvents: (() -> Unit)? = null
    internal var onDispatchEventFlags: ((nodePtr: Long, type: String, payload: Double, extra: Any?) -> Int)? = null
    internal var onKeyboardCommand: ((method: String, args: List<Any?>) -> Any?)? = null
    internal var onCloseTargetsChanged: ((Boolean) -> Unit)? = null
    internal var onSetScreenGroup: ((String?) -> Unit)? = null
    internal var onConsoleLog: ((Int, String) -> Unit)? = null

    @Volatile
    var viewsCreated: Int = 0
        internal set
    internal var tabBarViewCount: Int = 0
    internal var headerViewCount: Int = 0

    internal fun writeStorageScalar(key: String, value: String) {
        writeStorageScalarImpl(key, value)
    }

    internal fun readStorageScalar(key: String): String? = readStorageScalarImpl(key)

    private val batchApplier by lazy(LazyThreadSafetyMode.NONE) {
        BakeCommitBatchApplier(AndroidBatchRegistry(this))
    }

    @JvmName("flushCommitBatch")
    internal fun flushCommitBatch(ops: ByteArray, ints: IntArray, floats: FloatArray, strings: Array<String>) {
        batchApplier.flushCommitBatch(ops, ints, floats, strings)
    }

    @JvmName("setTransformDirect")
    internal fun setTransformDirect(
        view: Long, a: Float, b: Float, c: Float, d: Float, tx: Float, ty: Float, ox: Float, oy: Float,
    ) {
        batchApplier.setTransformDirect(view, DecodedTransform2D(a, b, c, d, tx, ty), ox, oy)
    }

    @JvmName("setOpacityDirect")
    internal fun setOpacityDirect(view: Long, opacity: Float) = batchApplier.setOpacityDirect(view, opacity)

    @JvmName("registerView")
    internal fun registerView(view: View): Int = registerViewImpl(view)

    @JvmName("unregisterView")
    internal fun unregisterView(id: Int) {
        unregisterViewImpl(id)
    }

    internal fun handlerBinding(nodePtr: Long): HandlerBinding? = handlerBindings[nodePtr]

    @JvmName("applyTranslations")
    internal fun applyTranslations(ids: IntArray, xy: FloatArray, count: Int) {
        applyTranslationsImpl(ids, xy, count)
    }

    internal fun dispatchEventFlags(nodePtr: Long, type: String, payload: Double, extra: Any?): Int {
        val fn = onDispatchEventFlags
        if (fn != null) return fn(nodePtr, type, payload, extra)
        onDispatchEvent(nodePtr, type, payload, extra)
        return 0
    }

    fun registerModule(name: String, handler: (method: String, args: List<Any?>) -> Any?) {
        customModules[name] = handler
    }

    fun registerAsyncModule(
        name: String,
        handler: (method: String, args: List<Any?>, resolve: (Any?) -> Unit, reject: (String) -> Unit) -> Unit,
    ) {
        customAsyncModules[name] = handler
    }

    fun unregisterModule(name: String) {
        customModules.remove(name)
        customAsyncModules.remove(name)
    }

    internal fun registeredModuleNames(): Set<String> = customModules.keys + customAsyncModules.keys

    internal fun dispatchHeaderItemPress(header: BakeHeaderView, itemId: String) {
        val nodePtr = viewNodePtrs[header] ?: return
        onDispatchEvent(nodePtr, "headeritem", 0.0, itemId)
    }

    internal fun dispatchDismissForView(view: View): Boolean {
        val nodePtr = viewNodePtrs[view] ?: return false
        onDispatchEvent(
            nodePtr,
            "toggle",
            0.0,
            linkedMapOf<String, Any?>("newState" to "closed", "oldState" to "open"),
        )
        onDispatchEvent(nodePtr, "dismiss", 0.0, null)
        return true
    }

    internal fun dispatchDialogDismissForView(view: View): Boolean {
        val nodePtr = viewNodePtrs[view] ?: return false
        onDispatchEvent(nodePtr, "dismiss", 0.0, null)
        return true
    }

    /**
     * Whether a listener prevented the default of the press that went down at [downTime]. As in a
     * browser, such a press does not move focus: a tap outside the focused field keeps it (and the
     * keyboard), so a button can act on the field (KeyboardController.setFocusTo) without taking
     * the focus first.
     */
    internal fun pointerDownPrevented(downTime: Long): Boolean = preventedDownTime == downTime

    fun createView(viewKind: Int): View = createViewImpl(viewKind)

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
        view: View,
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthDp: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Int,
        elevationDp: Float,
        zIndex: Int = 0,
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
        view: View,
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
        applyGradientImpl(view, angleDeg, stopCount, c0, c1, c2, c3, s0, s1, s2, s3)
    }

    fun applyShadow(
        view: View,
        colorArgb: Int,
        offsetXDp: Float,
        offsetYDp: Float,
        radiusDp: Float,
        opacity: Float,
    ) {
        applyShadowImpl(view, colorArgb, offsetXDp, offsetYDp, radiusDp, opacity)
    }

    fun applySticky(
        view: View,
        edgeMask: Int,
        insetTop: Float,
        insetRight: Float,
        insetBottom: Float,
        insetLeft: Float,
        flowX: Float,
        flowY: Float,
        flowW: Float,
        flowH: Float,
        limitX: Float,
        limitY: Float,
        limitW: Float,
        limitH: Float,
    ) {
        applyStickyImpl(
            view, edgeMask, insetTop, insetRight, insetBottom, insetLeft,
            flowX, flowY, flowW, flowH, limitX, limitY, limitW, limitH,
        )
    }

    fun setTransform(
        view: View,
        txDp: Float,
        tyDp: Float,
        sx: Float,
        sy: Float,
        rotateDeg: Float,
        originX: Float,
        originY: Float,
    ) {
        BakeStickyHelper.applyBaseTransform(
            view = view,
            txPx = txDp * density,
            tyPx = tyDp * density,
            sx = sx,
            sy = sy,
            rotateDeg = rotateDeg,
            originXPct = originX,
            originYPct = originY,
        )
    }

    @JvmName("setTransformMatrix")
    internal fun setTransformMatrix(
        view: View,
        a: Float,
        b: Float,
        c: Float,
        d: Float,
        txDp: Float,
        tyDp: Float,
        originX: Float,
        originY: Float,
    ) {
        BakeStickyHelper.applyBaseTransformMatrix(
            view = view,
            a = a,
            b = b,
            c = c,
            d = d,
            txPx = txDp * density,
            tyPx = tyDp * density,
            originXPct = originX,
            originYPct = originY,
        )
    }

    fun setText(
        view: View,
        utf8: String,
        argb: Int,
        fontSizeDp: Float,
        weight: Int,
        maxLines: Int,
        textAlign: Int,
        italic: Boolean = false,
        textDecoration: Int = 0,
        textOverflow: Int = 0,
        direction: Int = 0,
        lineHeightDp: Float = 0f,
        letterSpacingDp: Float = 0f,
        insetTopDp: Float = 0f,
        insetRightDp: Float = 0f,
        insetBottomDp: Float = 0f,
        insetLeftDp: Float = 0f,
    ) {
        setTextImpl(
            view, utf8, argb, fontSizeDp, weight, maxLines, textAlign,
            italic, textDecoration, textOverflow, direction,
            lineHeightDp, letterSpacingDp, insetTopDp, insetRightDp, insetBottomDp, insetLeftDp,
        )
    }

    fun setImage(
        view: View,
        src: String,
        objectFit: Int,
        posXPct: Float = 0.5f,
        posXPx: Float = 0f,
        posYPct: Float = 0.5f,
        posYPx: Float = 0f,
        insetTopDp: Float = 0f,
        insetRightDp: Float = 0f,
        insetBottomDp: Float = 0f,
        insetLeftDp: Float = 0f,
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

    private fun presentCanvas(view: View, width: Int, height: Int, rgba: ByteBuffer) {
        presentCanvasImpl(view, width, height, rgba)
    }

    private fun applyEffectsBitmap(
        view: View,
        outsetLeftPx: Float,
        outsetTopPx: Float,
        outsetRightPx: Float,
        outsetBottomPx: Float,
        widthPx: Int,
        heightPx: Int,
        rgba: ByteBuffer,
        suppressChildren: Boolean,
    ) {
        applyEffectsBitmapImpl(
            view, outsetLeftPx, outsetTopPx, outsetRightPx, outsetBottomPx,
            widthPx, heightPx, rgba, suppressChildren,
        )
    }

    private fun clearEffectsBitmap(view: View) {
        clearEffectsBitmapImpl(view)
    }

    private fun applyTextExtras(
        view: View,
        fontFamilyCsv: String,
        fontSynthesis: Int,
        textShadowSpec: String,
        fontVariantNumeric: Int,
        underlineOffsetDp: Float,
    ) {
        when (view) {
            is BakeControlView -> view.authorLabel?.applyTextExtras(
                fontFamilyCsv = fontFamilyCsv,
                fontSynthesis = fontSynthesis,
                textShadowSpec = textShadowSpec,
                fontVariantNumeric = fontVariantNumeric,
                underlineOffsetDp = underlineOffsetDp,
            )
            is BakeText -> view.applyTextExtras(
                fontFamilyCsv = fontFamilyCsv,
                fontSynthesis = fontSynthesis,
                textShadowSpec = textShadowSpec,
                fontVariantNumeric = fontVariantNumeric,
                underlineOffsetDp = underlineOffsetDp,
            )
            is BakeTextInput -> view.applyFontVariantNumeric(fontVariantNumeric)
        }
    }

    @JvmName("applyPlaceholderColor")
    internal fun applyPlaceholderColor(view: View, hasColor: Boolean, argb: Int) {
        (view as? BakeTextInput)?.applyPlaceholderColor(hasColor, argb)
    }

    @Suppress("unused")
    private fun setBackdropBlur(view: View, radiusDp: Float) {
        setBackdropBlurImpl(view, radiusDp)
    }

    @Suppress("unused")
    private fun applyMask(
        view: View,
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
    ) {
        applyMaskImpl(
            view, url, sizeMode, repeatMode, widthAuto, heightAuto,
            widthPct, widthPx, heightPct, heightPx, posXPct, posXPx, posYPct, posYPx,
            maskMode, gradWidth, gradHeight, gradRgba,
        )
    }

    @Suppress("unused")
    private fun clearMask(view: View) {
        clearMaskImpl(view)
    }

    fun setCustomPayload(view: View, customTypeId: Int, payload: String) {
        setCustomPayloadImpl(view, customTypeId, payload)
    }

    fun setControl(
        view: View,
        controlKind: Int,
        value: String,
        checked: Boolean,
        disabled: Boolean,
        numericValue: Double,
    ) {
        setControlImpl(view, controlKind, value, checked, disabled, numericValue)
    }

    @JvmName("setListFlags")
    internal fun setListFlags(view: View, flags: Int) {
        setListFlagsImpl(view, flags)
    }

    fun setListConfig(view: View, itemCount: Int, itemHeightDp: Float, horizontal: Boolean) {
        setListConfigImpl(view, itemCount, itemHeightDp, horizontal)
    }

    @JvmName("applyListPrepend")
    internal fun applyListPrepend(view: View, seq: Int, delta: Int) {
        applyListPrependImpl(view, seq, delta)
    }

    @JvmName("applyListScrollToIndex")
    internal fun applyListScrollToIndex(view: View, seq: Int, index: Int, animated: Boolean) {
        applyListScrollToIndexImpl(view, seq, index, animated)
    }

    internal fun syncDynamicSlotMeasurements() {
        syncDynamicSlotMeasurementsImpl()
    }

    internal fun flushPendingListUpdates() {
        flushPendingListUpdatesImpl()
    }

    fun setScrollTo(view: View, xDp: Float, yDp: Float, animated: Boolean) {
        setScrollToImpl(view, xDp, yDp, animated)
    }

    fun setHandlers(view: View, nodePtr: Long, mask: Int) {
        setHandlersImpl(view, nodePtr, mask)
    }

    fun setA11y(
        view: View,
        role: Int,
        headingLevel: Int,
        flags: Int,
        label: String,
        value: String,
        testId: String,
    ) {
        setA11yImpl(view, role, headingLevel, flags, label, value, testId)
    }

    fun setFocus(view: View, focused: Boolean) {
        setFocusImpl(view, focused)
    }

    fun setBackgroundImage(
        view: View,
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
    ) {
        setBackgroundImageImpl(
            view, url, sizeMode, repeatMode, widthAuto, heightAuto,
            widthPct, widthPx, heightPct, heightPx, posXPct, posXPx, posYPct, posYPx,
        )
    }

    fun onMotionEnd(nodePtr: Long, isAnimation: Boolean, name: String, elapsedMs: Double) {
        val ev = if (isAnimation) "animationend" else "transitionend"
        onDispatchEvent(nodePtr, ev, elapsedMs, name)
    }

    @Suppress("unused")
    private fun invokeViewCommandJsi(
        view: View?,
        nodeKey: Long,
        viewName: String,
        cmdName: String,
        argsObj: Any?,
    ): Array<Any?> = invokeViewCommandJsiImpl(view, nodeKey, viewName, cmdName, argsObj)

    fun invokeViewCommand(nodeKey: Long, viewName: String, cmdName: String, args: List<Any?> = emptyList()): Any? {
        return unwrapTypedResult(invokeViewCommandTyped(nodeKey, viewName, cmdName, args), "view command error")
    }

    fun measureText(
        text: String,
        fontSizeDp: Float,
        weight: Int,
        maxLines: Int,
        maxWidthDp: Float,
    ): Long = measurer.measure(text, fontSizeDp, weight, maxLines, maxWidthDp)

    /** The core's `font_metrics`: [ascent, descent, line-height: normal] of the font [measureText] uses. */
    fun fontMetrics(fontSizeDp: Float, weight: Int): FloatArray = measurer.lineMetrics("", fontSizeDp, weight)

    private fun measureStyledText(
        fontFamilyCsv: String,
        text: String,
        fontSizeDp: Float,
        weight: Int,
        italic: Boolean,
        maxLines: Int,
        maxWidthDp: Float,
        fontSynthesis: Int,
        fontVariantNumeric: Int,
    ): Long = measurer.measureStyled(
        fontFamilyCsv, text, fontSizeDp, weight, italic, maxLines, maxWidthDp, fontSynthesis, fontVariantNumeric,
    )

    private fun styledFontMetrics(
        fontFamilyCsv: String,
        fontSizeDp: Float,
        weight: Int,
        italic: Boolean,
        fontSynthesis: Int,
    ): FloatArray? = measurer.lineMetricsStyled(fontFamilyCsv, fontSizeDp, weight, italic, fontSynthesis)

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
        return unwrapTypedResult(invokeModuleTyped(0, module, method, args), "module error")
    }

    @Suppress("unused")
    private fun fetchStartJsi(reqId: Int, url: String, method: String, headersObj: Any?, body: String) {
        fetchStartJsiImpl(reqId, url, method, headersObj, body)
    }

    fun fetchStart(reqId: Int, url: String, method: String, headers: Map<String, String> = emptyMap(), body: String = "") {
        fetchStartImpl(reqId, url, method, headers, body)
    }

    fun setScreenGroup(group: String?) {
        onSetScreenGroup?.invoke(normalizeScreenGroup(group))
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
    }

    @Suppress("unused")
    private fun wakeMain() {
        mainHandler.post { onDrainWorkerEvents?.invoke() }
    }

    fun cancelAllTimers() {
        cancelAllTimersImpl()
    }
}
