package com.bakenative

import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.util.Base64
import android.util.Log
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import android.view.Choreographer
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.PromiseHandle
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.lang.ref.WeakReference
import java.net.HttpURLConnection
import java.net.URL
import java.util.Collections
import java.util.Locale
import java.util.WeakHashMap
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import java.io.InputStreamReader
import kotlin.math.roundToInt

/**
 * Maps a touch point `(localX, localY)` in [v]'s local coordinate space into [rootView]'s
 * unrotated coordinate space (in pixels) by walking ancestor transforms (`matrix`, `left`/`top`,
 * and parent scroll offsets).
 *
 * Unlike `getLocationInWindow(loc) + localXY`, this avoids adding an unrotated window origin to a
 * rotated/scaled local touch point (which otherwise injects `+fingerY * sin(theta)` drift during
 * rotated drags). Falls back to screen-space raw coordinates when [v] is not a descendant of
 * [rootView] (e.g., hoisted modal/sheet dialogs).
 */
internal fun mapViewTouchToRootPx(
    v: View,
    rootView: View?,
    localX: Float,
    localY: Float,
    rawX: Float? = null,
    rawY: Float? = null,
): Pair<Float, Float> {
    val pts = floatArrayOf(localX, localY)
    if (rootView != null) {
        var cur: View = v
        while (cur !== rootView) {
            val anim = BakeStickyHelper.activeAnimationMatrix(cur) ?: cur.animationMatrix
            if (anim != null && !anim.isIdentity) {
                anim.mapPoints(pts)
            }
            if (!cur.matrix.isIdentity) {
                cur.matrix.mapPoints(pts)
            }
            pts[0] += cur.left.toFloat()
            pts[1] += cur.top.toFloat()
            val p = cur.parent as? View ?: break
            pts[0] -= p.scrollX.toFloat()
            pts[1] -= p.scrollY.toFloat()
            cur = p
        }
        if (cur === rootView) {
            return pts[0] to pts[1]
        }
    }
    if (rawX != null && rawY != null) {
        if (rootView != null) {
            val rootLoc = IntArray(2)
            rootView.getLocationOnScreen(rootLoc)
            return (rawX - rootLoc[0]) to (rawY - rootLoc[1])
        }
        return rawX to rawY
    }
    val loc = IntArray(2)
    v.getLocationInWindow(loc)
    val (rx, ry) = if (rootView != null) {
        val rootLoc = IntArray(2)
        rootView.getLocationInWindow(rootLoc)
        rootLoc[0] to rootLoc[1]
    } else {
        0 to 0
    }
    return ((loc[0] - rx) + localX) to ((loc[1] - ry) + localY)
}

/**
 * Signal Engine Kotlin host callbacks invoked by `bake-host-android` via cached `JMethodID`s.
 */
class BakeViewHost(
    private val context: Context,
    private val onDispatchEvent: (nodePtr: Long, type: String, payload: Double, extra: Any?) -> Unit,
    private val onFireTimer: (timerId: Int) -> Unit,
    private val onFireRaf: (rafId: Int, nowMs: Double) -> Unit,
    private val onResolveFetch: (reqId: Int, status: Int, headers: Map<String, String>, body: ByteArray, err: String?) -> Unit,
    private val onSetScrollOffset: (nodePtr: Long, xDp: Float, yDp: Float) -> Unit = { _, _, _ -> },
    private val onDispatchHostEvent: (name: String, payload: Any?) -> Unit = { _, _ -> },
    private val onNativeCommit: () -> Unit = {},
) {
    companion object {
        private const val TAG = "bn"
        private const val NODE_KEY_MASK = 0x0000FFFFFFFFFFFFL
    }

    private val density: Float = context.resources.displayMetrics.density
    internal val backdropBlurViews = LinkedHashSet<BakeView>()
    private val measurer = BakeTextMeasurer(
        density,
        context.resources.configuration.locales.let { if (!it.isEmpty) it[0] else null },
    )
    private val mainHandler = Handler(Looper.getMainLooper())
    private val timerRunnables = HashMap<Int, Runnable>()
    private val rafCallbacks = HashMap<Int, Choreographer.FrameCallback>()
    private val netPool = Executors.newCachedThreadPool()
    private val webSockets = BakeWebSockets(mainHandler, onDispatchHostEvent)
    private val nextHttpStreamId = AtomicInteger(1)
    private class ActiveHttpStream(
        val cancelled: AtomicBoolean = AtomicBoolean(false),
        val connRef: AtomicReference<HttpURLConnection?> = AtomicReference(null),
    )
    private val activeHttpStreams = ConcurrentHashMap<Int, ActiveHttpStream>()
    internal var onPrefetchClaimed: ((Int) -> Unit)? = null
    internal var onPrepareRequest: ((BakePrefetchRequest) -> Boolean)? = null
    internal val prefetchStore = BakePrefetchStore(
        postMain = { mainHandler.post(it) },
        dispatchEvent = { name, payload -> onDispatchHostEvent(name, payload) },
        onClaimed = { count -> mainHandler.post { onPrefetchClaimed?.invoke(count) } },
    )
    private val prefs by lazy { context.getSharedPreferences("bakenative_storage", Context.MODE_PRIVATE) }

    internal fun writeStorageScalar(key: String, value: String) {
        if (key.startsWith("kv:")) {
            val rest = key.substring(3)
            val slash = rest.indexOf('/')
            if (slash <= 0 || slash >= rest.length - 1) return
            val storeId = rest.substring(0, slash)
            val itemKey = rest.substring(slash + 1)
            val handler = customModules["KvStorage"] ?: return
            runCatching {
                handler.invoke("set", listOf(itemKey, value, mapOf("id" to storeId)))
            }
            return
        }
        if (key.startsWith("secure:")) {
            val itemKey = key.substring(7)
            if (itemKey.isEmpty()) return
            val asyncHandler = customAsyncModules["SecureStorage"]
            if (asyncHandler != null) {
                runCatching { asyncHandler.invoke("setItem", listOf(itemKey, value), {}, {}) }
                return
            }
            val syncHandler = customModules["SecureStorage"]
            if (syncHandler != null) {
                runCatching { syncHandler.invoke("setItemSync", listOf(itemKey, value)) }
            }
            return
        }
        prefs.edit().putString(key, encodeStorageDiskValue(value)).apply()
    }

    internal fun readStorageScalar(key: String): String? {
        if (key.startsWith("kv:")) {
            val rest = key.substring(3)
            val slash = rest.indexOf('/')
            if (slash <= 0 || slash >= rest.length - 1) return null
            val storeId = rest.substring(0, slash)
            val itemKey = rest.substring(slash + 1)
            val handler = customModules["KvStorage"] ?: return null
            return runCatching {
                handler.invoke("getString", listOf(itemKey, mapOf("id" to storeId))) as? String
            }.getOrNull()
        }
        if (key.startsWith("secure:")) {
            val itemKey = key.substring(7)
            if (itemKey.isEmpty()) return null
            val handler = customModules["SecureStorage"] ?: return null
            return runCatching {
                handler.invoke("getItemSync", listOf(itemKey)) as? String
            }.getOrNull()
        }
        val raw = prefs.getString(key, null) ?: return null
        val decoded = decodeStorageDiskValue(raw) ?: return null
        return when (decoded) {
            is String -> decoded
            is Boolean -> decoded.toString()
            is Double -> {
                if (decoded.isFinite() && decoded % 1.0 == 0.0 && decoded >= Long.MIN_VALUE && decoded <= Long.MAX_VALUE) {
                    decoded.toLong().toString()
                } else {
                    decoded.toString()
                }
            }
            is Float -> {
                if (decoded.isFinite() && decoded % 1.0f == 0.0f && decoded >= Long.MIN_VALUE && decoded <= Long.MAX_VALUE) {
                    decoded.toLong().toString()
                } else {
                    decoded.toString()
                }
            }
            is Number -> decoded.toString()
            else -> null
        }
    }
    private val customModules = ConcurrentHashMap<String, (method: String, args: List<Any?>) -> Any?>()
    private val customAsyncModules = ConcurrentHashMap<
        String,
        (method: String, args: List<Any?>, resolve: (Any?) -> Unit, reject: (String) -> Unit) -> Unit,
    >()
    private val nodeViews = HashMap<Long, WeakReference<View>>()
    private val viewNodePtrs = WeakHashMap<View, Long>()
    // Each view/node binding has its own identity, even if a released address is reused.
    internal class HandlerBinding(val nodePtr: Long)
    private val handlerBindings = HashMap<Long, HandlerBinding>()

    /** A `<List>`'s slot (the list node's child `slotIndex`) now shows `row`. */
    internal var onSetListSlotRow: (listNodePtr: Long, slotIndex: Int, row: Int) -> Unit = { _, _, _ -> }
    /** A `<List>`'s slot now occupies `(xDp, yDp)` in content coordinates (`row < 0` = unbound). */
    internal var onSetListSlotLayout: ((listNodePtr: Long, slotIndex: Int, row: Int, xDp: Float, yDp: Float) -> Unit)? = null
    /** A `<List>`'s virtualized content extent `(widthDp, heightDp)` in dp. */
    internal var onSetListContentSize: (listNodePtr: Long, widthDp: Float, heightDp: Float) -> Unit =
        { _, _, _ -> }
    internal var onScrollLimit: ((nodePtr: Long, horizontal: Boolean) -> Float)? = null
    private val listSlotParents = WeakHashMap<View, BakeRecyclerList>()
    internal var deferListSync: Boolean = false
    private val activeLists = Collections.newSetFromMap(WeakHashMap<BakeRecyclerList, Boolean>())
    private val pendingListSyncs = LinkedHashSet<BakeRecyclerList>()
    private var flushingListUpdates: Boolean = false

    // The page root's node while it has pointer handlers (the document listens for pointerdown):
    // `routePagePointerDown` sends it a press no element with pointer handlers took. The page root
    // is a ScrollView, so it takes no OnTouchListener (one would swallow its scrolling) and keeps
    // its scroll handler (the root view's).
    private var pagePointerNode = 0L
    // The views with pointer handlers (an OnTouchListener that sends pointer events).
    private val pointerViews = WeakHashMap<View, Boolean>()
    private val pointerMoves = BakePointerMoves()
    // The views with `wheel` listeners (`routeWheel`).
    private val wheelViews = WeakHashMap<View, Boolean>()
    // The last pointerdown an element's listener sent: (eventTime, pointerId).
    private var elementDownTime = Long.MIN_VALUE
    private var elementDownPointer = -1
    // The eventTime of the last pointerdown whose default a listener prevented.
    private var preventedDownTime = Long.MIN_VALUE
    private val viewsById = ArrayList<View?>(128)
    private val freeViewIds = ArrayList<Int>(32)

    @JvmName("registerView")
    internal fun registerView(view: View): Int {
        val id = if (freeViewIds.isNotEmpty()) {
            val recycled = freeViewIds.removeAt(freeViewIds.size - 1)
            viewsById[recycled] = view
            recycled
        } else {
            val next = viewsById.size
            viewsById.add(view)
            next
        }
        return id
    }

    @JvmName("unregisterView")
    internal fun unregisterView(id: Int) {
        if (id >= 0 && id < viewsById.size) {
            val view = viewsById[id]
            if (view != null) {
                if (view is BakeScroll) view.scrollLimit = null
                if (view is BakeRecyclerList) {
                    activeLists.remove(view)
                    pendingListSyncs.remove(view)
                    view.onSlotRow = null
                    view.onSlotLayout = null
                    view.onContentSize = null
                    view.onScrollOffset = null
                    view.onScrollEvent = null
                }
                listSlotParents.remove(view)
                if (view is BakeView) backdropBlurViews.remove(view)
                if (view is DefinedView<*>) view.setCustomEventEmitter(null)
                viewNodePtrs.remove(view)?.let { ptr ->
                    handlerBindings.remove(ptr)
                    nodeViews.remove(ptr and NODE_KEY_MASK)
                }
            }
            viewsById[id] = null
            freeViewIds.add(id)
        }
    }

    internal fun handlerBinding(nodePtr: Long): HandlerBinding? = handlerBindings[nodePtr]

    @JvmName("applyTranslations")
    internal fun applyTranslations(ids: IntArray, xy: FloatArray, count: Int) {
        val d = density
        val list = viewsById
        val size = list.size
        var i = 0
        var j = 0
        while (i < count) {
            val id = ids[i]
            if (id in 0 until size) {
                val v = list[id]
                if (v != null) {
                    v.translationX = xy[j] * d
                    v.translationY = xy[j + 1] * d
                }
            }
            i++
            j += 2
        }
    }
    private val textRoleContainerMeta = WeakHashMap<View, Boolean>()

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

    private fun encodeStorageDiskValue(value: Any?): String = when (value) {
        null -> "null"
        is Boolean -> if (value) "true" else "false"
        is Double -> if (value.isFinite() && value == value.toLong().toDouble()) value.toLong().toString() else value.toString()
        is Float -> if (value.isFinite() && value == value.toLong().toFloat()) value.toLong().toString() else value.toString()
        is Number -> value.toString()
        is String -> JSONObject.quote(value)
        is Map<*, *> -> JSONObject().apply {
            for ((k, v) in value) if (k != null) put(k.toString(), toStorageJson(v))
        }.toString()
        is List<*> -> JSONArray().apply {
            for (item in value) put(toStorageJson(item))
        }.toString()
        else -> JSONObject.quote(value.toString())
    }

    private fun toStorageJson(value: Any?): Any = when (value) {
        null -> JSONObject.NULL
        is Boolean, is Number, is String -> value
        is Map<*, *> -> JSONObject().apply {
            for ((k, v) in value) if (k != null) put(k.toString(), toStorageJson(v))
        }
        is List<*> -> JSONArray().apply {
            for (item in value) put(toStorageJson(item))
        }
        else -> value.toString()
    }

    private fun decodeStorageDiskValue(raw: String): Any? {
        val t = raw.trim()
        if (t.isEmpty() || t == "null" || t == "undefined") return null
        if (t == "true") return true
        if (t == "false") return false
        t.toDoubleOrNull()?.let { return it }
        return runCatching { fromStorageJson(org.json.JSONTokener(t).nextValue()) }.getOrElse { raw }
    }

    private fun fromStorageJson(value: Any?): Any? = when (value) {
        null, JSONObject.NULL -> null
        is Boolean, is String -> value
        is Number -> value.toDouble()
        is JSONArray -> ArrayList<Any?>(value.length()).apply {
            for (i in 0 until value.length()) add(fromStorageJson(value.opt(i)))
        }
        is JSONObject -> LinkedHashMap<String, Any?>(value.length()).apply {
            val keys = value.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                put(k, fromStorageJson(value.opt(k)))
            }
        }
        else -> value.toString()
    }

    internal fun dispatchEventFlags(nodePtr: Long, type: String, payload: Double, extra: Any?): Int {
        val fn = onDispatchEventFlags
        if (fn != null) return fn(nodePtr, type, payload, extra)
        onDispatchEvent(nodePtr, type, payload, extra)
        return 0
    }

    @Volatile
    var viewsCreated: Int = 0
        private set
    internal var tabBarViewCount: Int = 0
    internal var headerViewCount: Int = 0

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

    fun createView(viewKind: Int): View {
        viewsCreated++
        return when (viewKind) {
            VIEW_KIND_TEXT -> BakeText(context)
            VIEW_KIND_SCROLL -> BakeScroll(context).apply {
                setScrollDetailHandler { xDp, yDp, heightDp ->
                    onDispatchHostEvent(
                        "scroll",
                        linkedMapOf<String, Any?>(
                            "x" to xDp.toDouble(),
                            "y" to yDp.toDouble(),
                            "height" to heightDp.toDouble(),
                        ),
                    )
                }
            }
            VIEW_KIND_LIST -> BakeRecyclerList(context).also { activeLists.add(it) }
            VIEW_KIND_IMAGE -> BakeImageView(context).apply {
                bundleAssetPrefix = this@BakeViewHost.bundleAssetPrefix
                bundleDir = this@BakeViewHost.bundleDir
                onNaturalSize = { wDp, hDp -> notifyNaturalSize(this, wDp, hDp) }
            }
            VIEW_KIND_INPUT -> BakeTextInput(context)
            VIEW_KIND_TEXTAREA -> BakeTextArea(context)
            VIEW_KIND_SVG -> BakeSvgView(context)
            VIEW_KIND_CONTROL -> BakeControlView(context)
            VIEW_KIND_HEADER -> {
                headerViewCount++
                BakeHeaderView(context)
            }
            VIEW_KIND_TABBAR -> {
                tabBarViewCount++
                BakeTabBarView(context)
            }
            VIEW_KIND_MODAL -> BakeModalView(context)
            VIEW_KIND_VIDEO -> BakeVideoView(context).apply {
                bundleAssetPrefix = this@BakeViewHost.bundleAssetPrefix
                bundleDir = this@BakeViewHost.bundleDir
                onNaturalSize = { wDp, hDp -> notifyNaturalSize(this, wDp, hDp) }
            }
            else -> BakeView(context)
        }
    }

    private fun notifyNaturalSize(view: View, wDp: Float, hDp: Float) {
        if (!wDp.isFinite() || !hDp.isFinite() || wDp <= 0f || hDp <= 0f) return
        val cb = onSetIntrinsicSize ?: return
        val nodePtr = viewNodePtrs[view] ?: 0L
        mainHandler.post { cb(nodePtr, view, wDp, hDp) }
    }

    fun createCustomView(viewKind: Int, customTypeId: Int): View {
        BakeNativeCustomViewRegistry.create(customTypeId, context)?.let { customView ->
            if (customView is BakeNativeCustomView) {
                customView.setCustomEventEmitter { event, payloadJson ->
                    val nodePtr = viewNodePtrs[customView] ?: return@setCustomEventEmitter
                    onDispatchEvent(nodePtr, event, 0.0, payloadJson)
                }
                customView.setIntrinsicSizeReporter { wDp, hDp ->
                    notifyNaturalSize(customView, wDp, hDp)
                }
            }
            viewsCreated++
            return customView
        }
        if (customTypeId == CUSTOM_TYPE_CANVAS) {
            viewsCreated++
            return android.widget.ImageView(context).apply {
                scaleType = android.widget.ImageView.ScaleType.FIT_XY
            }
        }
        if (customTypeId == CUSTOM_TYPE_CHART) {
            viewsCreated++
            return BakeChart(context)
        }
        if (customTypeId == BakeCameraView.CUSTOM_TYPE_ID ||
            customTypeId == BakeNativeCustomViewRegistry.typeIdFor("CameraView")
        ) {
            val cam = BakeCameraView(context)
            cam.setCustomEventEmitter { event, payloadJson ->
                val nodePtr = viewNodePtrs[cam] ?: return@setCustomEventEmitter
                onDispatchEvent(nodePtr, event, 0.0, payloadJson)
            }
            viewsCreated++
            return cam
        }
        if (customTypeId == BakeWebView.CUSTOM_TYPE_ID ||
            customTypeId == BakeNativeCustomViewRegistry.typeIdFor("WebView")
        ) {
            val wv = BakeWebView(context)
            wv.setCustomEventEmitter { event, payloadJson ->
                val nodePtr = viewNodePtrs[wv] ?: return@setCustomEventEmitter
                onDispatchEvent(nodePtr, event, 0.0, payloadJson)
            }
            viewsCreated++
            return wv
        }
        return when (viewKind) {
            VIEW_KIND_CONTROL, VIEW_KIND_HEADER, VIEW_KIND_TABBAR,
            VIEW_KIND_INPUT, VIEW_KIND_TEXTAREA, VIEW_KIND_VIDEO,
            VIEW_KIND_SVG, VIEW_KIND_MODAL, VIEW_KIND_IMAGE,
            VIEW_KIND_SCROLL, VIEW_KIND_LIST, VIEW_KIND_TEXT -> createView(viewKind)
            else -> {
                viewsCreated++
                BakeView(context)
            }
        }
    }

    fun insertChild(parent: View, child: View, index: Int) {
        if (parent is BakeRecyclerList) {
            activeLists.add(parent)
            listSlotParents[child] = parent
            if (deferListSync) {
                parent.registerSlotDeferred(index, child)
                pendingListSyncs.add(parent)
            } else {
                parent.registerSlot(index, child)
            }
            return
        }
        val vg = parent as? ViewGroup ?: return
        val existingParent = child.parent as? ViewGroup
        if (existingParent != null && existingParent !== vg) {
            existingParent.removeView(child)
        }
        if (child.parent == null) {
            val safeIdx = index.coerceIn(0, vg.childCount)
            vg.addView(child, safeIdx)
        }
        BakeStickyHelper.refreshEnclosingScrolls(child)
        val keepImportant = textRoleContainerMeta.remove(vg)
        if (keepImportant != null && vg.childCount > 0) {
            if (!keepImportant && vg.importantForAccessibility == View.IMPORTANT_FOR_ACCESSIBILITY_YES) {
                vg.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
            }
            vg.contentDescription = null
        }
    }

    fun removeChild(parent: View, child: View) {
        decrementChromeCounts(child)
        if (parent is BakeRecyclerList) {
            listSlotParents.remove(child)
            if (deferListSync) {
                parent.unregisterSlotDeferred(child)
                pendingListSyncs.add(parent)
            } else {
                parent.unregisterSlot(child)
            }
            return
        }
        // Blur can synchronously move a hoisted dialog back to the page. Let that
        // finish before removeView starts mutating the window's child array.
        if (child.parent !== parent) child.findFocus()?.clearFocus()
        (child.parent as? ViewGroup)?.removeView(child)
    }

    private fun decrementChromeCounts(view: View) {
        if (headerViewCount == 0 && tabBarViewCount == 0) return
        when (view) {
            is BakeHeaderView -> if (headerViewCount > 0) headerViewCount--
            is BakeTabBarView -> if (tabBarViewCount > 0) tabBarViewCount--
            is ViewGroup -> {
                for (i in 0 until view.childCount) {
                    decrementChromeCounts(view.getChildAt(i))
                }
            }
        }
    }

    fun setFrame(view: View, xDp: Float, yDp: Float, wDp: Float, hDp: Float) {
        val l = (xDp * density).roundToInt()
        val t = (yDp * density).roundToInt()
        var r = ((xDp + wDp) * density).roundToInt()
        var b = ((yDp + hDp) * density).roundToInt()
        if (wDp > 0f && r <= l) r = l + 1
        if (hDp > 0f && b <= t) b = t + 1
        val prevW = view.width
        val prevH = view.height
        if (view is BakeSvgView) {
            view.applySvgFrame(l, t, r, b, wDp * density, hDp * density)
        } else if (view is BakeRecyclerList && deferListSync) {
            activeLists.add(view)
            view.applyFrameDeferred(l, t, r, b)
            pendingListSyncs.add(view)
        } else if (view is BakeFramedView) {
            view.applyFrame(l, t, r, b)
        } else {
            view.layout(l, t, r, b)
        }
        if (view !is BakeView && view !is BakeText && (view.width != prevW || view.height != prevH)) {
            BakeStickyHelper.reapplyPivot(view)
        }
        val ownerList = listSlotParents[view]
            ?: (view.parent as? BakeRecyclerList)
            ?: (view.parent?.parent as? BakeRecyclerList)
        if (ownerList != null) {
            ownerList.recordSlotFrameDp(view, wDp, hDp)
            if (deferListSync) {
                activeLists.add(ownerList)
                pendingListSyncs.add(ownerList)
            } else {
                ownerList.onSlotMeasured(view, wDp, hDp)
            }
        }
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
        // CSS positioned siblings at z-index zero share the sticky level. Equal
        // levels keep tree order, including a menu following a sticky header.
        val level = if (borderStyle and (1 shl 10) != 0 && zIndex >= 0) {
            (kotlin.math.ceil(BakeStickyHelper.stickyMinZPx(view)) + zIndex).toInt()
        } else {
            zIndex
        }
        if (view is BakeFramedView) {
            view.applyVisual(
                bgArgb = bgArgb,
                rTL = rTL * density,
                rTR = rTR * density,
                rBR = rBR * density,
                rBL = rBL * density,
                borderWidthPx = borderWidthDp * density,
                borderArgb = borderArgb,
                opacity = opacity,
                overflowClip = overflowClip != 0,
                elevationPx = elevationDp * density,
                zIndex = level,
                borderStyle = borderStyle and 0x3ff,
            )
        } else {
            view.alpha = opacity
            val tz = if (level == 0 && BakeStickyHelper.hasActiveSticky(view)) {
                BakeStickyHelper.stickyMinZPx(view)
            } else {
                level.toFloat()
            }
            if (view.translationZ != tz) view.translationZ = tz
        }
    }

    /** Each side's border width (dp), sent after `setVisual` when the sides differ. */
    fun applyBorderWidths(view: View, topDp: Float, rightDp: Float, bottomDp: Float, leftDp: Float) {
        val (t, r, b, l) = listOf(topDp, rightDp, bottomDp, leftDp).map { it * density }
        when (view) {
            is BakeView -> view.applyBorderWidths(t, r, b, l)
            is BakeText -> view.applyBorderWidths(t, r, b, l)
            is BakeImageView -> view.applyBorderWidths(t, r, b, l)
            is BakeTextInput -> view.applyBorderWidths(t, r, b, l)
            is BakeChart -> view.applyBorderWidths(t, r, b, l)
            is BakeSvgView -> view.applyBorderWidths(t, r, b, l)
            is BakeControlView -> view.applyBorderWidths(t, r, b, l)
            is BakeVideoView -> view.applyBorderWidths(t, r, b, l)
            is BakeRecyclerList -> view.applyBorderWidths(t, r, b, l)
        }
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
        if (view is BakeView) {
            view.applyGradient(angleDeg, stopCount, c0, c1, c2, c3, s0, s1, s2, s3)
        } else if (view is BakeText) {
            view.applyGradient(angleDeg, stopCount, c0, c1, c2, c3, s0, s1, s2, s3)
        }
    }

    fun applyShadow(
        view: View,
        colorArgb: Int,
        offsetXDp: Float,
        offsetYDp: Float,
        radiusDp: Float,
        opacity: Float,
    ) {
        val ox = offsetXDp * density
        val oy = offsetYDp * density
        val r = radiusDp * density
        if (view is BakeView) {
            view.applyShadow(colorArgb, ox, oy, r, opacity)
        } else if (view is BakeText) {
            view.applyShadow(colorArgb, ox, oy, r, opacity)
        }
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
        if (edgeMask == 0) {
            BakeStickyHelper.setSticky(view, null)
        } else {
            BakeStickyHelper.setSticky(
                view,
                BakeStickyConstraint(
                    edgeMask = edgeMask,
                    insetTop = insetTop,
                    insetRight = insetRight,
                    insetBottom = insetBottom,
                    insetLeft = insetLeft,
                    flowX = flowX,
                    flowY = flowY,
                    flowW = flowW,
                    flowH = flowH,
                    limitX = limitX,
                    limitY = limitY,
                    limitW = limitW,
                    limitH = limitH,
                ),
            )
        }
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
        // A text field (`<input>` / `<textarea>`): apply CSS text style and content-box insets.
        if (view is BakeTextInput) {
            view.applyTextStyle(
                argb = argb,
                fontSizePx = fontSizeDp * density,
                weight = weight,
                italic = italic,
                textAlign = textAlign,
                insetTopPx = insetTopDp * density,
                insetRightPx = insetRightDp * density,
                insetBottomPx = insetBottomDp * density,
                insetLeftPx = insetLeftDp * density,
            )
            return
        }
        // A spinner: its color (RN ActivityIndicator `color`); it has no text.
        if (view is BakeControlView && view.authorLabel == null) {
            view.applySpinnerColor(argb)
            return
        }
        // A select whose box is the author's: its selected option's label, drawn as text.
        ((view as? BakeControlView)?.authorLabel ?: view as? BakeText)?.let { tv ->
            tv.bundleAssetPrefix = bundleAssetPrefix
            tv.bundleDir = bundleDir
            tv.applyText(
                str = utf8,
                argb = argb,
                fontSizePx = fontSizeDp * density,
                weight = weight,
                maxLines = maxLines,
                textAlign = textAlign,
                italic = italic,
                textDecoration = textDecoration,
                textOverflow = textOverflow,
                direction = direction,
                lineHeightPx = lineHeightDp * density,
                letterSpacingPx = letterSpacingDp * density,
                insetTopPx = insetTopDp * density,
                insetRightPx = insetRightDp * density,
                insetBottomPx = insetBottomDp * density,
                insetLeftPx = insetLeftDp * density,
            )
        }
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
        if (view is BakeImageView) {
            view.bundleAssetPrefix = bundleAssetPrefix
            view.bundleDir = bundleDir
            view.applySource(
                src = src,
                objectFit = objectFit,
                posXPct = posXPct,
                posXPx = posXPx,
                posYPct = posYPct,
                posYPx = posYPx,
                insetTopPx = insetTopDp * density,
                insetRightPx = insetRightDp * density,
                insetBottomPx = insetBottomDp * density,
                insetLeftPx = insetLeftDp * density,
            )
        }
    }

    fun setCustomFloats(view: View, customTypeId: Int, data: FloatArray, accentArgb: Int) {
        if (view is BakeChart) {
            view.applyChart(data, accentArgb)
        }
    }

    private fun presentCanvas(view: View, width: Int, height: Int, rgba: java.nio.ByteBuffer) {
        val target = view as? android.widget.ImageView ?: return
        val previous = (target.drawable as? android.graphics.drawable.BitmapDrawable)?.bitmap
        val bitmap = previous?.takeIf { it.width == width && it.height == height }
            ?: android.graphics.Bitmap.createBitmap(width, height, android.graphics.Bitmap.Config.ARGB_8888)
        bitmap.copyPixelsFromBuffer(rgba)
        if (previous === bitmap) target.invalidate() else target.setImageBitmap(bitmap)
    }

    private fun applyEffectsBitmap(
        view: View,
        outsetLeftPx: Float,
        outsetTopPx: Float,
        outsetRightPx: Float,
        outsetBottomPx: Float,
        widthPx: Int,
        heightPx: Int,
        rgba: java.nio.ByteBuffer,
        suppressChildren: Boolean,
    ) {
        when (view) {
            is BakeView -> view.applyEffectsBitmap(
                outsetLeftPx, outsetTopPx, outsetRightPx, outsetBottomPx,
                widthPx, heightPx, rgba, suppressChildren,
            )
            is BakeText -> view.applyEffectsBitmap(
                outsetLeftPx, outsetTopPx, outsetRightPx, outsetBottomPx,
                widthPx, heightPx, rgba,
            )
        }
    }

    private fun clearEffectsBitmap(view: View) {
        when (view) {
            is BakeView -> view.clearEffectsBitmap()
            is BakeText -> view.clearEffectsBitmap()
        }
    }

    private fun applyTextExtras(
        view: View,
        fontFamilyCsv: String,
        fontSynthesis: Int,
        textShadowSpec: String,
    ) {
        ((view as? BakeControlView)?.authorLabel ?: view as? BakeText)?.applyTextExtras(
            fontFamilyCsv = fontFamilyCsv,
            fontSynthesis = fontSynthesis,
            textShadowSpec = textShadowSpec,
        )
    }

    @Suppress("unused")
    private fun setInlineFragments(
        view: View,
        rects: FloatArray?,
        texts: Array<String>?,
    ) {
        (view as? BakeText)?.setInlineFragments(rects, texts)
    }

    @Suppress("unused")
    private fun setBackdropBlur(view: View, radiusDp: Float) {
        val bv = view as? BakeView ?: return
        bv.setBackdropBlurRadius(radiusDp)
        if (radiusDp > 0.05f) {
            backdropBlurViews.add(bv)
        } else {
            backdropBlurViews.remove(bv)
        }
    }

    fun setCustomPayload(view: View, customTypeId: Int, payload: String) {
        when (view) {
            is BakeSvgView -> view.applySvgWithColor(payload, customTypeId, customTypeId != 0)
            is BakeHeaderView -> {
                view.applyHeaderPayload(payload)
                onHeaderUpdated?.invoke(view)
            }
            is BakeTabBarView -> view.applyTabBarPayload(payload)
            is BakeControlView -> view.applySelectPayload(payload, customTypeId == CUSTOM_TYPE_AUTHOR_CONTROL)
            is BakeVideoView -> {
                view.bundleAssetPrefix = bundleAssetPrefix
                view.bundleDir = bundleDir
                view.applyVideoPayload(payload)
            }
            is BakeTextInput -> view.applyPayload(payload)
            is BakeNativeCustomView -> view.applyCustomPayload(payload)
        }
    }

    fun setControl(
        view: View,
        controlKind: Int,
        value: String,
        checked: Boolean,
        disabled: Boolean,
        numericValue: Double,
    ) {
        when (view) {
            is BakeTextInput -> view.applyControlValue(value, disabled)
            is BakeControlView -> view.applyControl(controlKind, value, checked, disabled, numericValue)
            is BakeSwitchView -> view.applySwitch(checked, disabled)
        }
    }

    @JvmName("setListFlags")
    internal fun setListFlags(view: View, flags: Int) {
        val list = view as? BakeRecyclerList ?: return
        activeLists.add(list)
        if (deferListSync) {
            list.queueListFlags(flags)
            pendingListSyncs.add(list)
        } else {
            list.setListFlags(flags)
        }
    }

    fun setListConfig(view: View, itemCount: Int, itemHeightDp: Float, horizontal: Boolean) {
        val list = view as? BakeRecyclerList ?: return
        activeLists.add(list)
        if (deferListSync) {
            list.queueListConfig(itemCount, itemHeightDp, horizontal)
            pendingListSyncs.add(list)
        } else {
            list.setListConfig(itemCount, itemHeightDp, horizontal)
        }
    }

    @JvmName("applyListPrepend")
    internal fun applyListPrepend(view: View, seq: Int, delta: Int) {
        val list = view as? BakeRecyclerList ?: return
        activeLists.add(list)
        if (deferListSync) {
            list.queuePrepend(seq, delta)
            pendingListSyncs.add(list)
        } else {
            list.applyPrepend(seq, delta)
        }
    }

    @JvmName("applyListScrollToIndex")
    internal fun applyListScrollToIndex(view: View, seq: Int, index: Int, animated: Boolean) {
        val list = view as? BakeRecyclerList ?: return
        activeLists.add(list)
        if (deferListSync) {
            list.queueScrollToIndex(seq, index, animated)
            pendingListSyncs.add(list)
        } else {
            list.applyScrollToIndex(seq, index, animated)
        }
    }

    internal fun syncDynamicSlotMeasurements() {
        if (activeLists.isEmpty()) return
        val snapshot = ArrayList(activeLists)
        for (list in snapshot) {
            list.syncDynamicSlotMeasurements()
        }
    }

    internal fun flushPendingListUpdates() {
        if (deferListSync || flushingListUpdates) return
        flushingListUpdates = true
        try {
            var pass = 0
            while (pass < 8) {
                pass++
                var anyMeasured = false
                if (activeLists.isNotEmpty()) {
                    val lists = ArrayList(activeLists)
                    for (list in lists) {
                        if (list.syncDynamicSlotMeasurements()) {
                            anyMeasured = true
                        }
                    }
                }
                if (pendingListSyncs.isEmpty()) {
                    if (!anyMeasured || pass >= 2) break
                    continue
                }
                val batch = ArrayList(pendingListSyncs)
                pendingListSyncs.clear()
                for (list in batch) {
                    list.flushPendingUpdates()
                }
                if (pendingListSyncs.isEmpty()) {
                    var postMeasured = false
                    if (activeLists.isNotEmpty()) {
                        val lists = ArrayList(activeLists)
                        for (list in lists) {
                            val measured = if (list.hasBindHandler()) {
                                list.syncDynamicSlotMeasurements()
                            } else {
                                list.syncInitialSlotMeasurementsIfNeeded()
                            }
                            if (measured) {
                                postMeasured = true
                            }
                        }
                    }
                    if (!postMeasured && pendingListSyncs.isEmpty()) break
                }
            }
        } finally {
            flushingListUpdates = false
        }
    }

    fun setScrollTo(view: View, xDp: Float, yDp: Float, animated: Boolean) {
        when (view) {
            is BakeScroll -> view.scrollToDp(xDp, yDp, animated)
            is BakeRecyclerList -> {
                activeLists.add(view)
                if (deferListSync) {
                    view.queueScrollTo(xDp, yDp, animated)
                    pendingListSyncs.add(view)
                } else {
                    view.scrollToDp(xDp, yDp, animated)
                }
            }
        }
    }

    /**
     * A press on the page that no element with pointer handlers sent: the page root's node hears it
     * (the document's pointerdown listeners) when no view with pointer handlers lies under it, as
     * the other hosts send a press to the nearest node with pointer handlers. The root view calls
     * this with `ev` in its own coordinates (the page root's parent), after its children had the
     * event: a child that consumed the touch (a ScrollView, a button) keeps it from every
     * OnTouchListener above it.
     */
    internal fun routePagePointerDown(ev: MotionEvent) {
        val action = ev.actionMasked
        if (action != MotionEvent.ACTION_DOWN && action != MotionEvent.ACTION_POINTER_DOWN) return
        val node = pagePointerNode
        val page = rootViewProvider?.invoke() ?: return
        val container = page.parent as? ViewGroup ?: return
        if (node == 0L) return
        val i = ev.actionIndex
        val pointerId = ev.getPointerId(i)
        if (elementDownTime == ev.eventTime && elementDownPointer == pointerId) return
        val pt = floatArrayOf(ev.getX(i), ev.getY(i))
        // Not a press on a view drawn above the page (an overlay, the top layer).
        if (childAt(container, pt) !== page) return
        val pageX = pt[0]
        val pageY = pt[1]
        if (page is ViewGroup && pointerViewAt(page, pt) != null) return
        val (sxPx, syPx) = rootScrollProvider?.invoke() ?: (0 to 0)
        val cx = pageX / density
        val cy = pageY / density
        val extra = linkedMapOf<String, Any?>(
            "pointerId" to pointerId.toDouble(),
            "clientX" to cx.toDouble(),
            "clientY" to cy.toDouble(),
            "pageX" to (cx + sxPx / density).toDouble(),
            "pageY" to (cy + syPx / density).toDouble(),
            "buttons" to 1.0,
            "pointerType" to "touch",
            "timeStamp" to ev.eventTime.toDouble(),
        )
        dispatchPointerDown(node, pointerId, extra, ev.eventTime)
    }

    private fun dispatchPointerDown(node: Long, pointerId: Int, extra: Any?, eventTime: Long) {
        if ((dispatchEventFlags(node, "pointerdown", pointerId.toDouble(), extra) and 2) != 0) {
            preventedDownTime = eventTime
        }
    }

    /**
     * Whether a listener prevented the default of the press that went down at [downTime]. As in a
     * browser, such a press does not move focus: a tap outside the focused field keeps it (and the
     * keyboard), so a button can act on the field (KeyboardController.setFocusTo) without taking
     * the focus first.
     */
    internal fun pointerDownPrevented(downTime: Long): Boolean = preventedDownTime == downTime

    // The node with pointer handlers last reported under the hovering mouse (0: none).
    private var hoverPointerNode = 0L

    /**
     * A hovering mouse or stylus over the root view (`ev` in its coordinates, which are the page
     * container's): reports the nearest node with pointer handlers under it as `pointerover`
     * when that changes (0: over none), then a `pointermove` to it, as the desktop host does. The
     * renderer sends the boundary events from it. A touch has no hover: the renderer enters and
     * leaves around its press. An exit inside the root view (a button press turns the hover into a
     * touch stream) is not a leave.
     */
    internal fun routeHover(ev: MotionEvent, rootWidth: Int, rootHeight: Int) {
        val page = rootViewProvider?.invoke() ?: return
        val container = page.parent as? ViewGroup ?: return
        val x = ev.x
        val y = ev.y
        val node = when (ev.actionMasked) {
            MotionEvent.ACTION_HOVER_ENTER, MotionEvent.ACTION_HOVER_MOVE -> {
                val pt = floatArrayOf(x, y)
                val view = pointerViewAt(container, pt)
                when {
                    view != null -> viewNodePtrs[view] ?: 0L
                    childAt(container, floatArrayOf(x, y)) === page -> pagePointerNode
                    else -> 0L
                }
            }
            MotionEvent.ACTION_HOVER_EXIT -> {
                if (x >= 0f && y >= 0f && x < rootWidth && y < rootHeight) return
                0L
            }
            else -> return
        }
        val (sxPx, syPx) = rootScrollProvider?.invoke() ?: (0 to 0)
        val cx = x / density
        val cy = y / density
        val extra = linkedMapOf<String, Any?>(
            "pointerId" to 1.0,
            "clientX" to cx.toDouble(),
            "clientY" to cy.toDouble(),
            "pageX" to (cx + sxPx / density).toDouble(),
            "pageY" to (cy + syPx / density).toDouble(),
            "buttons" to 0.0,
            "pointerType" to "mouse",
            "timeStamp" to ev.eventTime.toDouble(),
        )
        if (node != hoverPointerNode) {
            hoverPointerNode = node
            onDispatchEvent(node, "pointerover", 1.0, extra)
        }
        if (node != 0L) onDispatchEvent(node, "pointermove", 1.0, extra)
    }

    /**
     * A mouse wheel or trackpad scroll over the root view (`ev` in its coordinates): sends a
     * cancelable `wheel` (CSS pixels, DOM signs: positive deltaY scrolls down, as Chromium on
     * Android scales the axes) to the nearest view with `wheel` listeners under it, before any
     * view scrolls. Returns whether a listener called preventDefault(): the scroll does not happen.
     */
    internal fun routeWheel(ev: MotionEvent, scrollFactorX: Float, scrollFactorY: Float): Boolean {
        if (ev.actionMasked != MotionEvent.ACTION_SCROLL || wheelViews.isEmpty()) return false
        val page = rootViewProvider?.invoke() ?: return false
        val container = page.parent as? ViewGroup ?: return false
        val view = wheelViewAt(container, floatArrayOf(ev.x, ev.y)) ?: return false
        val node = viewNodePtrs[view] ?: return false
        val (sxPx, syPx) = rootScrollProvider?.invoke() ?: (0 to 0)
        val cx = ev.x / density
        val cy = ev.y / density
        val dx = ev.getAxisValue(MotionEvent.AXIS_HSCROLL) * scrollFactorX / density
        val dy = -ev.getAxisValue(MotionEvent.AXIS_VSCROLL) * scrollFactorY / density
        val extra = linkedMapOf<String, Any?>(
            "deltaX" to (dx + 0f).toDouble(),
            "deltaY" to (dy + 0f).toDouble(),
            "deltaZ" to 0.0,
            "deltaMode" to 0.0,
            "clientX" to cx.toDouble(),
            "clientY" to cy.toDouble(),
            "pageX" to (cx + sxPx / density).toDouble(),
            "pageY" to (cy + syPx / density).toDouble(),
            "buttons" to 0.0,
            "cancelable" to true,
            "timeStamp" to ev.eventTime.toDouble(),
        )
        return (dispatchEventFlags(node, "wheel", 0.0, extra) and 2) != 0
    }

    /** The view with `wheel` listeners nearest above the topmost view under `pt`. */
    private fun wheelViewAt(parent: ViewGroup, pt: FloatArray): View? {
        val child = childAt(parent, pt) ?: return null
        val inner = if (child is ViewGroup) wheelViewAt(child, pt) else null
        return inner ?: child.takeIf { wheelViews.containsKey(it) }
    }

    /** The topmost visible child of `parent` under `pt` (in `parent`'s coordinates), as ViewGroup
     *  hit-tests a touch; `pt` becomes the point in the child's coordinates. */
    private fun childAt(parent: ViewGroup, pt: FloatArray): View? {
        val local = FloatArray(2)
        for (c in parent.childCount - 1 downTo 0) {
            val child = parent.getChildAt(c)
            if (child.visibility != View.VISIBLE) continue
            local[0] = pt[0] + parent.scrollX - child.left
            local[1] = pt[1] + parent.scrollY - child.top
            if (!child.matrix.isIdentity) {
                val inverse = android.graphics.Matrix()
                if (child.matrix.invert(inverse)) inverse.mapPoints(local)
            }
            if (local[0] >= 0f && local[1] >= 0f && local[0] < child.width && local[1] < child.height) {
                pt[0] = local[0]
                pt[1] = local[1]
                return child
            }
        }
        return null
    }

    /** The view with pointer handlers nearest above the topmost view under `pt`. */
    private fun pointerViewAt(parent: ViewGroup, pt: FloatArray): View? {
        val child = childAt(parent, pt) ?: return null
        val inner = if (child is ViewGroup) pointerViewAt(child, pt) else null
        return inner ?: child.takeIf { pointerViews.containsKey(it) }
    }

    fun setHandlers(view: View, nodePtr: Long, mask: Int) {
        // The page root (the root node's view, a ScrollView the root view owns and listens to):
        // only its pointer handlers, which `routePagePointerDown` serves.
        if (view === rootViewProvider?.invoke()) {
            pagePointerNode = if ((mask and HANDLER_POINTER) != 0) nodePtr else 0L
            return
        }
        if (nodePtr != 0L) {
            val previous = viewNodePtrs[view]
            if (previous != null && previous != nodePtr) handlerBindings.remove(previous)
            nodeViews[nodePtr and NODE_KEY_MASK] = WeakReference(view)
            viewNodePtrs[view] = nodePtr
            if (mask == 0) handlerBindings.remove(nodePtr)
            else if (previous != nodePtr || nodePtr !in handlerBindings) handlerBindings[nodePtr] = HandlerBinding(nodePtr)
        }
        BakeTouchAction.set(view, mask)
        if (view is BakeScroll) view.boxPassesTouches = (mask and HANDLER_SCROLL_BOX_NONE) != 0
        val hasPress = (mask and HANDLER_PRESS) != 0
        if (view !is BakeHeaderView && view !is BakeTabBarView) {
            if (hasPress) {
                view.isClickable = true
                view.setOnClickListener {
                    onDispatchEvent(nodePtr, "press", 0.0, null)
                }
            } else if (view !is BakeNativeCustomView) {
                view.setOnClickListener(null)
                view.isClickable = false
            }
        }

        val wantsPointer = (mask and HANDLER_POINTER) != 0
        if (wantsPointer) pointerViews[view] = true else pointerViews.remove(view)
        if ((mask and HANDLER_WHEEL) != 0) wheelViews[view] = true else wheelViews.remove(view)
        val blocksScroll = (mask and HANDLER_TOUCH_ACTION_NONE) != 0
        if (wantsPointer || blocksScroll) {
            view.setOnTouchListener { v, ev ->
                if (blocksScroll) {
                    when (ev.actionMasked) {
                        MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE ->
                            v.parent?.requestDisallowInterceptTouchEvent(true)
                        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL ->
                            v.parent?.requestDisallowInterceptTouchEvent(false)
                    }
                }
                if (wantsPointer) {
                    val evType = when (ev.actionMasked) {
                        MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN -> "pointerdown"
                        MotionEvent.ACTION_MOVE -> "pointermove"
                        MotionEvent.ACTION_UP, MotionEvent.ACTION_POINTER_UP -> "pointerup"
                        MotionEvent.ACTION_CANCEL -> "pointercancel"
                        else -> null
                    }
                    if (evType != null) {
                        val rootView = rootViewProvider?.invoke()
                        val (sxPx, syPx) = rootScrollProvider?.invoke() ?: (0 to 0)
                        val buttons = if (evType == "pointerup" || evType == "pointercancel") 0 else 1
                        val allPointers = ev.actionMasked == MotionEvent.ACTION_MOVE ||
                            ev.actionMasked == MotionEvent.ACTION_CANCEL
                        val startIdx = if (allPointers) 0 else ev.actionIndex
                        val endIdx = if (allPointers) ev.pointerCount else (startIdx + 1)
                        for (i in startIdx until endIdx) {
                            // The one mouse is pointer 1 and a "mouse", as on the web.
                            val isMouse = ev.getToolType(i) == MotionEvent.TOOL_TYPE_MOUSE
                            val pointerId = if (isMouse) 1 else ev.getPointerId(i)
                            val rawX = if (Build.VERSION.SDK_INT >= 29) {
                                ev.getRawX(i)
                            } else if (i == 0) {
                                ev.rawX
                            } else {
                                null
                            }
                            val rawY = if (Build.VERSION.SDK_INT >= 29) {
                                ev.getRawY(i)
                            } else if (i == 0) {
                                ev.rawY
                            } else {
                                null
                            }
                            val (rxPx, ryPx) = mapViewTouchToRootPx(v, rootView, ev.getX(i), ev.getY(i), rawX, rawY)
                            val cx = rxPx / density
                            val cy = ryPx / density
                            val px = cx + (sxPx.toFloat() / density)
                            val py = cy + (syPx.toFloat() / density)
                            val extra = linkedMapOf<String, Any?>(
                                "pointerId" to pointerId.toDouble(),
                                "clientX" to cx.toDouble(),
                                "clientY" to cy.toDouble(),
                                "pageX" to px.toDouble(),
                                "pageY" to py.toDouble(),
                                "buttons" to buttons.toDouble(),
                                "pointerType" to if (isMouse) "mouse" else "touch",
                                "timeStamp" to ev.eventTime.toDouble(),
                            )
                            when (evType) {
                                "pointerdown" -> {
                                    elementDownTime = ev.eventTime
                                    elementDownPointer = pointerId
                                    pointerMoves.down(pointerId, cx, cy)
                                }
                                "pointermove" -> if (!pointerMoves.moved(pointerId, cx, cy)) continue
                                else -> pointerMoves.ended(pointerId)
                            }
                            if (evType == "pointerdown") {
                                dispatchPointerDown(nodePtr, pointerId, extra, ev.eventTime)
                            } else {
                                onDispatchEvent(nodePtr, evType, pointerId.toDouble(), extra)
                            }
                        }
                    }
                }
                // If clickable (HANDLER_PRESS), let View.onTouchEvent also run so click fires
                // while still keeping the gesture active for move/up/cancel.
                if (wantsPointer) !hasPress else false
            }
        } else {
            view.setOnTouchListener(null)
        }

        when (view) {
            is BakeRecyclerList -> {
                activeLists.add(view)
                view.onSlotRow = { slotIdx, row -> onSetListSlotRow(nodePtr, slotIdx, row) }
                view.onSlotLayout = { slotIdx, row, xDp, yDp ->
                    val layoutCb = onSetListSlotLayout
                    if (layoutCb != null) {
                        layoutCb(nodePtr, slotIdx, row, xDp, yDp)
                    } else {
                        onSetListSlotRow(nodePtr, slotIdx, row)
                    }
                }
                view.onContentSize = { widthDp, heightDp ->
                    onSetListContentSize(nodePtr, widthDp, heightDp)
                }
                view.onScrollOffset = { xDp, yDp -> onSetScrollOffset(nodePtr, xDp, yDp) }
                if ((mask and HANDLER_SCROLL) != 0) {
                    view.setBindHandlers(
                        onBind = { slotIdx, rowPos ->
                            val packed = slotIdx.toDouble() * 16777216.0 + rowPos.toDouble()
                            onDispatchEvent(nodePtr, "bind", packed, null)
                        },
                        onUnbind = if ((mask and HANDLER_LIST_BIND_ONLY) != 0) null else { slotIdx ->
                            onDispatchEvent(nodePtr, "unbind", slotIdx.toDouble(), null)
                        },
                    )
                    view.onScrollEvent = { xDp, yDp, contentW, contentH, viewportW, viewportH, isAtEnd ->
                        val payloadJson = JSONObject().apply {
                            put("x", xDp.toDouble())
                            put("y", yDp.toDouble())
                            put("contentWidth", contentW.toDouble())
                            put("contentHeight", contentH.toDouble())
                            put("viewportWidth", viewportW.toDouble())
                            put("viewportHeight", viewportH.toDouble())
                            put("isAtEnd", isAtEnd)
                        }.toString()
                        onDispatchEvent(nodePtr, "scroll", yDp.toDouble(), payloadJson)
                    }
                } else {
                    view.setBindHandlers(null, null)
                    view.onScrollEvent = null
                }
            }
            is BakeScroll -> {
                view.scrollLimit = onScrollLimit?.let { limit -> { horizontal -> limit(nodePtr, horizontal) } }
                val dispatchNodeScroll = (mask and HANDLER_SCROLL) != 0
                view.setScrollDetailHandler { xDp, yDp, heightDp ->
                    onSetScrollOffset(nodePtr, xDp, yDp)
                    onDispatchHostEvent(
                        "scroll",
                        linkedMapOf<String, Any?>(
                            "x" to xDp.toDouble(),
                            "y" to yDp.toDouble(),
                            "height" to heightDp.toDouble(),
                        ),
                    )
                    if (dispatchNodeScroll) {
                        onDispatchEvent(
                            nodePtr,
                            "scroll",
                            yDp.toDouble(),
                            linkedMapOf<String, Any?>("x" to xDp.toDouble(), "y" to yDp.toDouble()),
                        )
                    }
                }
                view.setScrollHandler(null)
            }
            is BakeTextInput -> {
                view.setSoftEditDispatcher(
                    if (nodePtr != 0L) {
                        { type, payload, extra -> dispatchEventFlags(nodePtr, type, payload, extra) }
                    } else null
                )
                view.setInputHandler(
                    if ((mask and HANDLER_INPUT) != 0) {
                        { txt -> onDispatchEvent(nodePtr, "input", 0.0, txt) }
                    } else null
                )
                view.setChangeHandler(
                    if ((mask and HANDLER_CHANGE) != 0) {
                        { txt -> onDispatchEvent(nodePtr, "change", 0.0, txt) }
                    } else null
                )
                view.setFocusHandlers(
                    onFocus = if ((mask and HANDLER_FOCUS) != 0) {
                        { onDispatchEvent(nodePtr, "focus", 0.0, null) }
                    } else null,
                    onBlur = if ((mask and HANDLER_BLUR) != 0) {
                        { onDispatchEvent(nodePtr, "blur", 0.0, null) }
                    } else null,
                )
                view.setKeyDownHandler(
                    if (nodePtr != 0L && ((mask and HANDLER_KEY) != 0 || mask != 0)) {
                        { extra -> onDispatchEvent(nodePtr, "keydown", 13.0, extra) }
                    } else null
                )
                view.setSubmitHandler(
                    if ((mask and HANDLER_SUBMIT) != 0) {
                        { txt -> onDispatchEvent(nodePtr, "submit", 0.0, txt) }
                    } else null
                )
            }
            is BakeControlView -> {
                val hasChange = (mask and HANDLER_CHANGE) != 0
                val hasInput = (mask and HANDLER_INPUT) != 0
                view.setToggleHandler(
                    if (hasChange) {
                        { isChecked -> onDispatchEvent(nodePtr, "change", if (isChecked) 1.0 else 0.0, null) }
                    } else null
                )
                view.setSliderHandlers(
                    onInput = if (hasInput) {
                        { v -> onDispatchEvent(nodePtr, "input", v, v.toString()) }
                    } else null,
                    onChange = if (hasChange) {
                        { v -> onDispatchEvent(nodePtr, "change", v, v.toString()) }
                    } else null,
                )
                view.setSelectHandler(
                    if (hasChange) {
                        { idx, value -> onDispatchEvent(nodePtr, "change", idx.toDouble(), value) }
                    } else null
                )
            }
            is BakeSwitchView -> {
                if ((mask and HANDLER_CHANGE) != 0) {
                    view.setToggleHandler { isChecked ->
                        onDispatchEvent(nodePtr, "change", if (isChecked) 1.0 else 0.0, null)
                    }
                } else {
                    view.setToggleHandler(null)
                }
            }
            is BakeHeaderView -> {
                view.setHeaderItemHandler(
                    if (mask != 0) {
                        { itemId -> onDispatchEvent(nodePtr, "headeritem", 0.0, itemId) }
                    } else null
                )
            }
            is BakeTabBarView -> {
                view.setTabSelectHandler(
                    if ((mask and (HANDLER_CHANGE or HANDLER_PRESS)) != 0) {
                        { idx, tabId -> onDispatchEvent(nodePtr, "tabselect", idx.toDouble(), tabId) }
                    } else null
                )
            }
            is BakeModalView -> {
                view.setDismissHandler(
                    if ((mask and HANDLER_DISMISS) != 0) {
                        { onDispatchEvent(nodePtr, "dismiss", 0.0, null) }
                    } else null
                )
            }
            is BakeImageView -> {
                if ((mask and HANDLER_LOAD) != 0) {
                    view.setLoadHandlers(
                        onLoad = { onDispatchEvent(nodePtr, "load", 0.0, null) },
                        onError = { msg -> onDispatchEvent(nodePtr, "error", 0.0, msg) },
                    )
                } else {
                    view.setLoadHandlers(null, null)
                }
            }
            is BakeVideoView -> {
                if ((mask and HANDLER_LOAD) != 0) {
                    view.setMediaEventHandler { evType, detail ->
                        onDispatchEvent(nodePtr, evType, 0.0, detail)
                    }
                } else {
                    view.setMediaEventHandler(null)
                }
            }
        }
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
        val isHidden = (flags and A11Y_HIDDEN) != 0
        val isDisabled = (flags and A11Y_DISABLED) != 0
        val isCheckable = (flags and A11Y_CHECKABLE) != 0
        val isChecked = (flags and A11Y_CHECKED) != 0
        val isSelected = (flags and A11Y_SELECTED) != 0
        val isClickable = (flags and A11Y_CLICKABLE) != 0
        val isHeading = (flags and A11Y_HEADING) != 0 || headingLevel > 0
        val hasExpanded = (flags and A11Y_HAS_EXPANDED) != 0
        val isExpanded = (flags and A11Y_EXPANDED) != 0

        val isTextLeaf = view is BakeText || (view is ViewGroup && view.childCount == 0)
        val isNonLeafTextRole = (role == 3) && !isTextLeaf
        val effectiveRole = if (isNonLeafTextRole) 0 else role
        val keepImportantWithoutTextRole = testId.isNotEmpty() || isClickable || isHeading || isCheckable

        if (role == 3 && !isHidden && view is ViewGroup && view.childCount == 0) {
            textRoleContainerMeta[view] = keepImportantWithoutTextRole
        } else {
            textRoleContainerMeta.remove(view)
        }

        if (isHidden) {
            view.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        } else if (effectiveRole != 0 || (!isNonLeafTextRole && label.isNotEmpty()) || keepImportantWithoutTextRole || view is BakeText) {
            view.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
        } else {
            view.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
        }

        if (testId.isNotEmpty()) {
            view.tag = testId
        }
        if (view is BakeText) {
            view.explicitA11yLabel = label.ifEmpty { null }
        }
        if (label.isNotEmpty() && !isNonLeafTextRole) {
            view.contentDescription = label
        } else if (view is BakeText) {
            view.contentDescription = view.textValue
        } else {
            view.contentDescription = null
        }

        val mappedClassName = when (effectiveRole) {
            1 -> "android.widget.Button"
            2 -> "android.widget.Button"
            3, 4 -> "android.widget.TextView"
            5 -> "android.widget.ImageView"
            6, 47 -> "android.widget.EditText"
            7 -> "android.widget.CheckBox"
            8 -> "android.widget.Switch"
            9 -> "android.widget.RadioButton"
            10 -> "android.widget.SeekBar"
            11 -> "android.widget.Spinner"
            12, 46 -> "android.widget.ProgressBar"
            13 -> "android.widget.ListView"
            22 -> "android.widget.Button"
            23 -> "android.widget.TabWidget"
            25 -> "android.view.Menu"
            26, 48, 49 -> "android.view.MenuItem"
            30 -> "android.widget.ScrollView"
            36 -> "android.widget.RadioGroup"
            37 -> "android.widget.Toolbar"
            43 -> "android.widget.Button"
            45 -> "android.widget.NumberPicker"
            56 -> "android.widget.MenuBar"
            57, 58, 59, 60 -> "android.widget.Button"
            else -> null
        }
        val mappedRoleDescription = when (effectiveRole) {
            25 -> "menu"
            26, 48, 49 -> "menu item"
            33 -> "alert"
            36 -> "radio group"
            37 -> "tool bar"
            56 -> "menu bar"
            else -> null
        }

        view.accessibilityDelegate = object : View.AccessibilityDelegate() {
            override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfo) {
                super.onInitializeAccessibilityNodeInfo(host, info)
                if (host !is BakeView) restoreOverflowBounds(host, info)
                val nonLeafTextNow = (role == 3) && host !is BakeText && (host !is ViewGroup || host.childCount > 0)
                // A heading that holds a control (an accordion's trigger: <h3><button>) is a heading
                // around that control, as in Chromium, not one text element whose name swallows it:
                // it keeps the heading flag and leaves the name to the control.
                if (isHeading && headingHoldsControl(host)) {
                    info.contentDescription = null
                    info.text = null
                    if (Build.VERSION.SDK_INT >= 28) info.isHeading = true
                    info.isEnabled = !isDisabled
                    return
                }
                if (mappedClassName != null && !nonLeafTextNow) {
                    info.className = mappedClassName
                }
                if (mappedRoleDescription != null && !nonLeafTextNow) {
                    info.extras.putCharSequence("AccessibilityNodeInfo.roleDescription", mappedRoleDescription)
                }
                if (label.isNotEmpty() && !nonLeafTextNow) {
                    info.contentDescription = label
                    if (host !is EditText && info.text.isNullOrEmpty() &&
                        (effectiveRole == 1 || effectiveRole == 2 || effectiveRole == 3 || effectiveRole == 4 ||
                            effectiveRole == 22 || effectiveRole == 26 || effectiveRole == 43 ||
                            effectiveRole == 48 || effectiveRole == 49)
                    ) {
                        info.text = label
                    }
                }
                if (value.isNotEmpty()) {
                    if (Build.VERSION.SDK_INT >= 30) {
                        info.stateDescription = value
                    } else if (info.text.isNullOrEmpty()) {
                        info.text = value
                    }
                } else if (hasExpanded && Build.VERSION.SDK_INT >= 30 && info.stateDescription.isNullOrEmpty()) {
                    info.stateDescription = if (isExpanded) "expanded" else "collapsed"
                }
                if (testId.isNotEmpty()) {
                    info.viewIdResourceName = testId
                }
                if (isCheckable) {
                    info.isCheckable = true
                    @Suppress("DEPRECATION")
                    info.isChecked = isChecked
                }
                if (isSelected) {
                    info.isSelected = true
                }
                info.isEnabled = !isDisabled
                if (isClickable) {
                    info.isClickable = true
                }
                if (Build.VERSION.SDK_INT >= 28 && isHeading) {
                    info.isHeading = true
                }
            }
        }
    }

    /** Whether a heading's subtree holds a control assistive technology presses (a button, a link). */
    private fun headingHoldsControl(host: View): Boolean {
        if (host !is ViewGroup) return false
        for (i in 0 until host.childCount) {
            val child = host.getChildAt(i)
            if (child.visibility != View.VISIBLE) continue
            if (child.isClickable || headingHoldsControl(child)) return true
        }
        return false
    }

    /**
     * A button or other non-text element the page focused (`element.focus()`) takes focus in touch
     * mode only while it holds it. Android spends a tap on a view that is focusable in touch mode
     * but not focused on giving it focus, with no click (`View.onTouchEvent`); on the web a press
     * always clicks. A view loses focus without the page asking (moved into a dialog's window,
     * another view took it), so it stops being focusable in touch mode then, or at once when it
     * could not take focus.
     */
    private class TouchFocusCleanupListener(
        private val previous: View.OnFocusChangeListener?,
    ) : View.OnFocusChangeListener {
        override fun onFocusChange(v: View, hasFocus: Boolean) {
            if (!hasFocus) {
                if (v.onFocusChangeListener === this) {
                    v.onFocusChangeListener = previous
                }
                v.isFocusableInTouchMode = false
            }
            previous?.onFocusChange(v, hasFocus)
        }
    }

    private fun keepTapsAfterFocus(view: View, took: Boolean) {
        if (!took) {
            view.isFocusableInTouchMode = false
            return
        }
        if (view.onFocusChangeListener is TouchFocusCleanupListener) return
        view.onFocusChangeListener = TouchFocusCleanupListener(view.onFocusChangeListener)
    }

    fun setFocus(view: View, focused: Boolean) {
        val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        if (focused) {
            view.isFocusable = true
            view.isFocusableInTouchMode = true
            val took = view.requestFocus()
            if (view !is EditText) keepTapsAfterFocus(view, took)
            if (view is EditText) {
                view.post {
                    @Suppress("DEPRECATION")
                    imm?.showSoftInput(view, InputMethodManager.SHOW_IMPLICIT)
                }
            }
        } else {
            view.clearFocus()
            // Focus transfers send blur and focus in the same turn. Keep the IME
            // attached if the next field has taken focus by the end of that turn.
            val token = view.windowToken ?: return
            view.post {
                if (view.rootView.findFocus() !is EditText) {
                    imm?.hideSoftInputFromWindow(token, 0)
                }
            }
        }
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
        when (view) {
            is BakeView -> view.applyBackgroundImage(
                url, sizeMode, repeatMode, widthAuto, heightAuto,
                widthPct, widthPx, heightPct, heightPx, posXPct, posXPx, posYPct, posYPx,
                bundleAssetPrefix, bundleDir,
            )
            is BakeText -> view.applyBackgroundImage(
                url, sizeMode, repeatMode, widthAuto, heightAuto,
                widthPct, widthPx, heightPct, heightPx, posXPct, posXPx, posYPct, posYPx,
                bundleAssetPrefix, bundleDir,
            )
        }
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
    ): Array<Any?> {
        val masked = nodeKey and NODE_KEY_MASK
        if (view != null && masked != 0L) {
            nodeViews[masked] = WeakReference(view)
        }
        val argsList = (argsObj as? List<*>) ?: emptyList<Any?>()
        return invokeViewCommandTyped(masked, viewName, cmdName, argsList)
    }

    private fun invokeViewCommandTyped(
        nodeKey: Long,
        viewName: String,
        cmdName: String,
        args: List<Any?>,
    ): Array<Any?> {
        val view = nodeViews[nodeKey and NODE_KEY_MASK]?.get() ?: return arrayOf(1, null)
        return try {
            when (view) {
                is BakeVideoView -> when (cmdName) {
                    "play" -> {
                        view.play()
                        arrayOf(1, null)
                    }
                    "pause" -> {
                        view.pause()
                        arrayOf(1, null)
                    }
                    "seek" -> {
                        val secs = (args.firstOrNull() as? Number)?.toDouble() ?: Double.NaN
                        if (secs.isFinite()) view.seek(secs)
                        arrayOf(1, null)
                    }
                    "setMuted" -> {
                        view.setMuted(args.firstOrNull() == true)
                        arrayOf(1, null)
                    }
                    "setVolume" -> {
                        val vol = (args.firstOrNull() as? Number)?.toDouble() ?: 1.0
                        if (vol.isFinite()) view.setVolume(vol.toFloat())
                        arrayOf(1, null)
                    }
                    "setLoop" -> {
                        view.setLoop(args.firstOrNull() == true)
                        arrayOf(1, null)
                    }
                    else -> arrayOf(-1, "unknown Video command: $cmdName")
                }
                is BakeModalView -> when (cmdName) {
                    "showModal" -> {
                        view.visibility = View.VISIBLE
                        arrayOf(1, null)
                    }
                    "hideOverlay" -> {
                        view.visibility = View.GONE
                        arrayOf(1, null)
                    }
                    else -> arrayOf(-1, "unknown Modal command: $cmdName")
                }
                else -> arrayOf(-1, "unknown view command: $viewName.$cmdName")
            }
        } catch (t: Throwable) {
            arrayOf(-1, t.message ?: t.javaClass.simpleName)
        }
    }

    fun invokeViewCommand(nodeKey: Long, viewName: String, cmdName: String, args: List<Any?> = emptyList()): Any? {
        val res = invokeViewCommandTyped(nodeKey, viewName, cmdName, args)
        val mode = (res[0] as? Number)?.toInt() ?: -1
        if (mode < 0) throw IllegalStateException(res[1]?.toString() ?: "view command error")
        return res[1]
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
    ): Long = measurer.measureStyled(
        fontFamilyCsv, text, fontSizeDp, weight, italic, maxLines, maxWidthDp, fontSynthesis,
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
        val delayLong = delayMs.toLong().coerceAtLeast(0L)
        val r = object : Runnable {
            override fun run() {
                if (repeat) {
                    mainHandler.postDelayed(this, delayLong.coerceAtLeast(1L))
                } else {
                    timerRunnables.remove(id)
                }
                onFireTimer(id)
            }
        }
        timerRunnables[id] = r
        if (delayLong == 0L) mainHandler.post(r) else mainHandler.postDelayed(r, delayLong)
    }

    fun cancelTimeout(id: Int) {
        timerRunnables.remove(id)?.let { mainHandler.removeCallbacks(it) }
    }

    fun requestRaf(id: Int) {
        val cb = Choreographer.FrameCallback { frameTimeNanos ->
            rafCallbacks.remove(id)
            onFireRaf(id, frameTimeNanos.toDouble() / 1_000_000.0)
        }
        rafCallbacks[id] = cb
        Choreographer.getInstance().postFrameCallback(cb)
    }

    fun cancelRaf(id: Int) {
        rafCallbacks.remove(id)?.let { Choreographer.getInstance().removeFrameCallback(it) }
    }

    private fun hostActivity(): Activity? {
        var ctx = context
        while (ctx is ContextWrapper) {
            if (ctx is Activity) return ctx
            ctx = ctx.baseContext
        }
        return null
    }

    @Suppress("unused")
    private fun invokeModuleJsi(reqId: Int, module: String, method: String, argsObj: Any?): Array<Any?> {
        val args = (argsObj as? List<*>) ?: emptyList<Any?>()
        return invokeModuleTyped(reqId, module, method, args)
    }

    internal fun invokeModuleWithReqId(reqId: Int, module: String, method: String, args: List<Any?> = emptyList()): Array<Any?> {
        return invokeModuleTyped(reqId, module, method, args)
    }

    private fun invokeModuleTyped(reqId: Int, module: String, method: String, args: List<Any?>): Array<Any?> {
        return try {
            customModules[module]?.let { syncHandler ->
                val res = syncHandler(method, args)
                // null passes the call on to the module's async handler; Unit is a handled call with no value.
                if (res === Unit) return arrayOf(1, null)
                if (res != null || !customAsyncModules.containsKey(module)) return arrayOf(1, res)
            }
            customAsyncModules[module]?.let { handler ->
                val settled = AtomicBoolean(false)
                val resolve: (Any?) -> Unit = { value ->
                    if (settled.compareAndSet(false, true)) {
                        mainHandler.post { onSettlePromise?.invoke(reqId.toLong(), true, value) }
                    }
                }
                val reject: (String) -> Unit = { errMsg ->
                    if (settled.compareAndSet(false, true)) {
                        mainHandler.post { onSettlePromise?.invoke(reqId.toLong(), false, errMsg) }
                    }
                }
                try {
                    handler(method, args, resolve, reject)
                } catch (error: Throwable) {
                    // Starting async work can throw before returning, or after the first callback.
                    PromiseHandle(resolve, reject).reject(error)
                }
                return arrayOf(2, null)
            }
            when ("$module.$method") {
                "Platform.delay" -> {
                    val ms = ((args.firstOrNull() as? Number)?.toDouble() ?: 0.0).coerceAtLeast(0.0)
                    val startNs = System.nanoTime()
                    mainHandler.postDelayed({
                        val elapsed = (System.nanoTime() - startNs) / 1_000_000.0
                        onSettlePromise?.invoke(reqId.toLong(), true, Math.round(elapsed * 100.0) / 100.0)
                    }, ms.toLong())
                    arrayOf(2, null)
                }
                "Crypto.aesGcmEncryptAsync" -> {
                    netPool.execute {
                        val res = aesGcmEncryptTyped(args)
                        mainHandler.post {
                            val ok = (res[0] as? Number)?.toInt() == 1
                            onSettlePromise?.invoke(reqId.toLong(), ok, res[1])
                        }
                    }
                    arrayOf(2, null)
                }
                "Crypto.aesGcmDecryptAsync" -> {
                    netPool.execute {
                        val res = aesGcmDecryptTyped(args)
                        mainHandler.post {
                            val ok = (res[0] as? Number)?.toInt() == 1
                            onSettlePromise?.invoke(reqId.toLong(), ok, res[1])
                        }
                    }
                    arrayOf(2, null)
                }
                "BakeDialogs.alert" -> {
                    val msg = argString(args, 0)
                    val act = hostActivity()
                    if (act == null || act.isFinishing || act.isDestroyed) {
                        return arrayOf(-1, "E_UNAVAILABLE: no Activity to present dialog")
                    }
                    mainHandler.post {
                        var settled = false
                        fun done() {
                            if (!settled) {
                                settled = true
                                onSettlePromise?.invoke(reqId.toLong(), true, null)
                            }
                        }
                        try {
                            AlertDialog.Builder(act)
                                .setMessage(msg)
                                .setPositiveButton(android.R.string.ok) { _, _ -> done() }
                                .setOnCancelListener { done() }
                                .setOnDismissListener { done() }
                                .show()
                        } catch (_: Throwable) {
                            if (!settled) {
                                settled = true
                                onSettlePromise?.invoke(reqId.toLong(), false, "E_UNAVAILABLE: failed to present dialog")
                            }
                        }
                    }
                    arrayOf(2, null)
                }
                "BakeDialogs.confirm" -> {
                    val msg = argString(args, 0)
                    val act = hostActivity()
                    if (act == null || act.isFinishing || act.isDestroyed) {
                        return arrayOf(-1, "E_UNAVAILABLE: no Activity to present dialog")
                    }
                    mainHandler.post {
                        var settled = false
                        fun done(ok: Boolean) {
                            if (!settled) {
                                settled = true
                                onSettlePromise?.invoke(reqId.toLong(), true, ok)
                            }
                        }
                        try {
                            AlertDialog.Builder(act)
                                .setMessage(msg)
                                .setPositiveButton(android.R.string.ok) { _, _ -> done(true) }
                                .setNegativeButton(android.R.string.cancel) { _, _ -> done(false) }
                                .setOnCancelListener { done(false) }
                                .setOnDismissListener { done(false) }
                                .show()
                        } catch (_: Throwable) {
                            if (!settled) {
                                settled = true
                                onSettlePromise?.invoke(reqId.toLong(), false, "E_UNAVAILABLE: failed to present dialog")
                            }
                        }
                    }
                    arrayOf(2, null)
                }
                "BakeDialogs.prompt" -> {
                    val msg = argString(args, 0)
                    val defaultVal = argString(args, 1)
                    val act = hostActivity()
                    if (act == null || act.isFinishing || act.isDestroyed) {
                        return arrayOf(-1, "E_UNAVAILABLE: no Activity to present dialog")
                    }
                    mainHandler.post {
                        var settled = false
                        fun done(resultVal: Any?) {
                            if (!settled) {
                                settled = true
                                onSettlePromise?.invoke(reqId.toLong(), true, resultVal)
                            }
                        }
                        try {
                            val editText = EditText(act).apply {
                                isSingleLine = true
                                setText(defaultVal)
                                if (defaultVal.isNotEmpty()) {
                                    setSelection(0, defaultVal.length)
                                }
                                contentDescription = "prompt input"
                            }
                            val padH = (20f * density).roundToInt()
                            val padV = (8f * density).roundToInt()
                            val container = FrameLayout(act).apply {
                                setPadding(padH, padV, padH, padV)
                                addView(
                                    editText,
                                    FrameLayout.LayoutParams(
                                        FrameLayout.LayoutParams.MATCH_PARENT,
                                        FrameLayout.LayoutParams.WRAP_CONTENT,
                                    ),
                                )
                            }
                            AlertDialog.Builder(act)
                                .setMessage(msg)
                                .setView(container)
                                .setPositiveButton(android.R.string.ok) { _, _ ->
                                    done(editText.text?.toString() ?: "")
                                }
                                .setNegativeButton(android.R.string.cancel) { _, _ -> done(null) }
                                .setOnCancelListener { done(null) }
                                .setOnDismissListener { done(null) }
                                .show()
                        } catch (_: Throwable) {
                            if (!settled) {
                                settled = true
                                onSettlePromise?.invoke(reqId.toLong(), false, "E_UNAVAILABLE: failed to present dialog")
                            }
                        }
                    }
                    arrayOf(2, null)
                }
                "BakeDialogs.showAlert" -> {
                    val raw = argString(args, 0)
                    val act = hostActivity()
                    if (act == null || act.isFinishing || act.isDestroyed) {
                        return arrayOf(-1, "E_UNAVAILABLE: no Activity to present dialog")
                    }
                    mainHandler.post {
                        var settled = false
                        fun done(index: Int) {
                            if (!settled) {
                                settled = true
                                onSettlePromise?.invoke(reqId.toLong(), true, index)
                            }
                        }
                        try {
                            val parsed = if (raw.isNotEmpty()) JSONObject(raw) else JSONObject()
                            val title = parsed.optString("title", "")
                            val message = parsed.optString("message", "")
                            val cancelable = parsed.optBoolean("cancelable", false)
                            val buttonsArr = parsed.optJSONArray("buttons")
                            val buttonSpecs = mutableListOf<Pair<String, String>>()
                            if (buttonsArr != null) {
                                for (i in 0 until buttonsArr.length()) {
                                    val obj = buttonsArr.optJSONObject(i)
                                    val label = obj?.optString("text", "")?.ifEmpty { "OK" } ?: "OK"
                                    val style = obj?.optString("style", "default") ?: "default"
                                    buttonSpecs.add(label to style)
                                }
                            }
                            val builder = AlertDialog.Builder(act)
                            if (title.isNotEmpty()) builder.setTitle(title)
                            if (message.isNotEmpty()) builder.setMessage(message)
                            // React Native's Android slot order, respecting `style: 'cancel'` for 2-button dialogs:
                            // 0 buttons -> default OK; 1 -> positive; 2 -> cancel in negative, other in positive;
                            // 3+ -> neutral, negative, positive (up to 3 buttons in AlertDialog).
                            when (buttonSpecs.size) {
                                0 -> builder.setPositiveButton(android.R.string.ok) { _, _ -> done(0) }
                                1 -> builder.setPositiveButton(buttonSpecs[0].first) { _, _ -> done(0) }
                                2 -> {
                                    val negIdx = if (buttonSpecs[1].second == "cancel" && buttonSpecs[0].second != "cancel") 1 else 0
                                    val posIdx = 1 - negIdx
                                    builder.setNegativeButton(buttonSpecs[negIdx].first) { _, _ -> done(negIdx) }
                                    builder.setPositiveButton(buttonSpecs[posIdx].first) { _, _ -> done(posIdx) }
                                }
                                else -> {
                                    builder.setNeutralButton(buttonSpecs[0].first) { _, _ -> done(0) }
                                    builder.setNegativeButton(buttonSpecs[1].first) { _, _ -> done(1) }
                                    builder.setPositiveButton(buttonSpecs[2].first) { _, _ -> done(2) }
                                }
                            }
                            builder.setCancelable(cancelable)
                            builder.setOnCancelListener { done(-1) }
                            builder.setOnDismissListener { done(-1) }
                            val dialog = builder.create()
                            dialog.setCanceledOnTouchOutside(cancelable)
                            dialog.show()
                        } catch (_: Throwable) {
                            if (!settled) {
                                settled = true
                                onSettlePromise?.invoke(reqId.toLong(), false, "E_UNAVAILABLE: failed to present dialog")
                            }
                        }
                    }
                    arrayOf(2, null)
                }
                else -> invokeBuiltinModuleTyped(module, method, args)
            }
        } catch (error: BakeNativeModuleError) {
            arrayOf(-1, error.code + ": " + error.message)
        } catch (t: Throwable) {
            arrayOf(-1, t.message ?: t.javaClass.simpleName)
        }
    }

    private fun invokeBuiltinModuleTyped(module: String, method: String, args: List<Any?>): Array<Any?> {
        return when ("$module.$method") {
            "Platform.info" -> arrayOf(
                1,
                linkedMapOf<String, Any?>(
                    "os" to "android",
                    "version" to Build.VERSION.RELEASE,
                    "sdkInt" to Build.VERSION.SDK_INT.toDouble(),
                    "hostProtocol" to 5.0,
                ),
            )
            "Platform.getOS" -> arrayOf(1, "android")
            "Platform.delay" -> arrayOf(1, 0.0)
            "Clipboard.writeText", "Clipboard.setString" -> {
                val text = argString(args, 0)
                val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                cm?.setPrimaryClip(ClipData.newPlainText("bakenative", text))
                arrayOf(1, null)
            }
            "Clipboard.readText", "Clipboard.getString" -> {
                val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                val txt = cm?.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString()
                arrayOf(1, txt)
            }
            "Linking.getInitialURL", "Linking.getInitialURLSync" -> {
                val url = initialUrl ?: hostActivity()?.intent?.dataString
                arrayOf(1, url?.takeIf { it.isNotEmpty() })
            }
            "Linking.canOpenURL" -> {
                val url = argString(args, 0).trim()
                val lower = url.lowercase(Locale.US)
                val forbidden = lower.startsWith("javascript:") || lower.startsWith("data:") ||
                    lower.startsWith("blob:") || lower.startsWith("about:")
                val ok = if (forbidden || url.isEmpty()) {
                    false
                } else if (lower.startsWith("http://") || lower.startsWith("https://") ||
                    lower.startsWith("mailto:") || lower.startsWith("tel:")
                ) {
                    true
                } else {
                    runCatching {
                        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                        context.packageManager.resolveActivity(intent, 0) != null
                    }.getOrDefault(false)
                }
                arrayOf(1, ok)
            }
            "Linking.openURL" -> {
                val url = argString(args, 0).trim()
                val lower = url.lowercase(Locale.US)
                if (url.isEmpty() || lower.startsWith("javascript:") || lower.startsWith("data:") ||
                    lower.startsWith("blob:") || lower.startsWith("about:")
                ) {
                    return arrayOf(-1, "refused URL scheme: $url")
                }
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(intent)
                arrayOf(1, null)
            }
            "Linking.openSettings" -> {
                val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.fromParts("package", context.packageName, null)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(intent)
                arrayOf(1, null)
            }
            "Linking.openNotificationSettings" -> {
                val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(intent)
                arrayOf(1, null)
            }
            "Storage.set", "Storage.setItem", "Storage.setItemSync" -> {
                if (args.size >= 2) {
                    val k = argString(args, 0)
                    val v = encodeStorageDiskValue(args[1])
                    if (k.isNotEmpty()) prefs.edit().putString(k, v).apply()
                }
                arrayOf(1, null)
            }
            "Storage.get", "Storage.getItem", "Storage.getItemSync" -> {
                val k = argString(args, 0)
                val raw = prefs.getString(k, null)
                arrayOf(1, if (raw != null) decodeStorageDiskValue(raw) else null)
            }
            "Storage.remove", "Storage.removeItem", "Storage.removeItemSync" -> {
                val k = argString(args, 0)
                prefs.edit().remove(k).apply()
                arrayOf(1, null)
            }
            "Storage.clear" -> {
                prefs.edit().clear().apply()
                arrayOf(1, null)
            }
            "Storage.keys" -> arrayOf(1, ArrayList(prefs.all.keys))
            "Share.share" -> {
                val first = args.firstOrNull()
                val (title, text) = when (first) {
                    is Map<*, *> -> {
                        val t = first["title"]?.toString() ?: ""
                        val msg = (first["message"] ?: first["text"])?.toString() ?: ""
                        val u = first["url"]?.toString() ?: ""
                        val body = listOf(msg, u).filter { it.isNotEmpty() }.joinToString("\n")
                        t to body
                    }
                    else -> "" to (first?.toString() ?: "")
                }
                val sendIntent = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    if (title.isNotEmpty()) putExtra(Intent.EXTRA_SUBJECT, title)
                    putExtra(Intent.EXTRA_TEXT, text)
                }
                val chooser = Intent.createChooser(sendIntent, title.ifEmpty { "Share" }).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(chooser)
                arrayOf(1, linkedMapOf<String, Any?>("action" to "shared"))
            }
            "Haptics.impact", "Haptics.selection", "Haptics.notification" -> {
                triggerHaptic(method)
                arrayOf(1, null)
            }
            "WebSocket.open", "WebSocket.send", "WebSocket.close", "WebSocket.cancel" -> webSockets.invoke(method, args)
            "HttpStream.open" -> openHttpStreamTyped(args)
            "HttpStream.abort" -> abortHttpStreamTyped(args)
            "Crypto.aesGcmEncrypt" -> aesGcmEncryptTyped(args)
            "Crypto.aesGcmDecrypt" -> aesGcmDecryptTyped(args)
            "Keyboard.dismiss", "Keyboard.isVisible", "Keyboard.getHeight", "Keyboard.setAvoidanceMode" -> {
                arrayOf(1, onKeyboardCommand?.invoke(method, args))
            }
            "BakeCloseRequest.setHasTargets" -> {
                val hasTargets = args.firstOrNull() as? Boolean ?: false
                onCloseTargetsChanged?.invoke(hasTargets)
                arrayOf(1, null)
            }
            "BakeDialogs.alert", "BakeDialogs.confirm", "BakeDialogs.prompt", "BakeDialogs.showAlert" ->
                arrayOf(-1, "E_UNAVAILABLE: no Activity to present dialog")
            else -> arrayOf(-1, "unknown Android module call: $module.$method")
        }
    }

    fun invokeModule(module: String, method: String, args: List<Any?> = emptyList()): Any? {
        val res = invokeModuleTyped(0, module, method, args)
        val mode = (res[0] as? Number)?.toInt() ?: -1
        if (mode < 0) throw IllegalStateException(res[1]?.toString() ?: "module error")
        return res[1]
    }

    private fun argString(args: List<Any?>, index: Int): String =
        args.getOrNull(index)?.toString() ?: ""

    @Suppress("DEPRECATION")
    private fun triggerHaptic(method: String) {
        try {
            val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= 31) {
                (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
            } else {
                context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
            if (vibrator?.hasVibrator() == true) {
                val effect = when (method) {
                    "selection" -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK)
                    "notification" -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_DOUBLE_CLICK)
                    else -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK)
                }
                vibrator.vibrate(effect)
            }
        } catch (_: Throwable) {
        }
    }

    private fun collectResponseHeaders(conn: HttpURLConnection): LinkedHashMap<String, String> {
        val out = LinkedHashMap<String, String>()
        val fields = conn.headerFields ?: return out
        for ((k, values) in fields) {
            if (k == null || values.isNullOrEmpty()) continue
            out[k.lowercase(Locale.US)] = values.joinToString(", ")
        }
        return out
    }

    private fun aesGcmEncryptTyped(args: List<Any?>): Array<Any?> {
        return try {
            if (args.size < 3) return arrayOf(-1, "Crypto.aesGcmEncrypt requires (keyB64, nonceB64, plaintext)")
            val key = Base64.decode(argString(args, 0), Base64.DEFAULT)
            val nonce = Base64.decode(argString(args, 1), Base64.DEFAULT)
            val plaintext = argString(args, 2).toByteArray(Charsets.UTF_8)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
            val sealed = cipher.doFinal(plaintext)
            arrayOf(1, Base64.encodeToString(sealed, Base64.NO_WRAP))
        } catch (t: Throwable) {
            arrayOf(-1, "Crypto.aesGcmEncrypt failed: ${t.message ?: t.javaClass.simpleName}")
        }
    }

    private fun aesGcmDecryptTyped(args: List<Any?>): Array<Any?> {
        return try {
            if (args.size < 3) return arrayOf(-1, "Crypto.aesGcmDecrypt requires (keyB64, nonceB64, ciphertextB64)")
            val key = Base64.decode(argString(args, 0), Base64.DEFAULT)
            val nonce = Base64.decode(argString(args, 1), Base64.DEFAULT)
            val ciphertext = Base64.decode(argString(args, 2), Base64.DEFAULT)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
            val plain = cipher.doFinal(ciphertext)
            arrayOf(1, String(plain, Charsets.UTF_8))
        } catch (t: Throwable) {
            arrayOf(-1, "Crypto.aesGcmDecrypt failed: ${t.message ?: t.javaClass.simpleName}")
        }
    }

    private fun openHttpStreamTyped(args: List<Any?>): Array<Any?> {
        val urlStr = argString(args, 0).trim()
        if (urlStr.isEmpty()) return arrayOf(-1, "HttpStream.open requires a URL")
        val opts = args.getOrNull(1) as? Map<*, *>
        val httpMethod = opts?.get("method")?.toString()?.takeIf { it.isNotBlank() } ?: "GET"
        val headersMap = opts?.get("headers") as? Map<*, *>
        val body = opts?.get("body")
        val binary = opts?.get("binary") == true
        val streaming = opts?.get("stream") != false
        val credentials = opts?.get("credentials")?.toString() ?: "same-origin"

        val streamId = nextHttpStreamId.getAndIncrement()
        val isBinaryBody = body is ByteArray && body.isNotEmpty()
        val stringBody = (body as? String)?.takeIf { it.isNotEmpty() }
        val bodyBytes = body as? ByteArray ?: (body as? String)?.toByteArray(Charsets.UTF_8)
        val mutableHeaders = LinkedHashMap<String, String>()
        if (headersMap != null) {
            for ((kObj, vObj) in headersMap) {
                val k = kObj?.toString() ?: continue
                if (vObj != null) mutableHeaders[k] = vObj.toString()
            }
        }
        if (!isBinaryBody) {
            if (prefetchStore.claim(streamId, httpMethod, urlStr, mutableHeaders, credentials, binary, stringBody)) {
                return arrayOf(1, streamId)
            }
        }
        var effectiveUrl = urlStr
        val prepareHook = onPrepareRequest
        if (prepareHook != null) {
            val prepReq = BakePrefetchRequest(httpMethod, effectiveUrl, mutableHeaders, credentials, 0L)
            if (!prepareHook(prepReq)) {
                return arrayOf(-1, "Request cancelled by host")
            }
            effectiveUrl = prepReq.url
        }
        val handle = ActiveHttpStream()
        activeHttpStreams[streamId] = handle

        netPool.execute {
            var status = 200
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(effectiveUrl).openConnection() as HttpURLConnection).apply {
                    requestMethod = httpMethod
                    connectTimeout = 15_000
                    readTimeout = if (streaming) 0 else 15_000
                    useCaches = !streaming
                }
                handle.connRef.set(conn)
                var hasAcceptEncoding = false
                for ((k, v) in mutableHeaders) {
                    if (k.equals("accept-encoding", ignoreCase = true)) hasAcceptEncoding = true
                    conn.setRequestProperty(k, v)
                }
                // Avoid transparent OkHttp gzip buffering on streaming/SSE responses.
                if (streaming && !hasAcceptEncoding) {
                    conn.setRequestProperty("Accept-Encoding", "identity")
                }
                val bytes = body as? ByteArray ?: (body as? String)?.toByteArray(Charsets.UTF_8)
                if (!handle.cancelled.get() && bytes != null && bytes.isNotEmpty() &&
                    httpMethod != "GET" && httpMethod != "HEAD"
                ) {
                    conn.doOutput = true
                    conn.outputStream.use { it.write(bytes) }
                }
                if (handle.cancelled.get()) {
                    val payload = linkedMapOf<String, Any?>(
                        "id" to streamId.toDouble(),
                        "status" to status.toDouble(),
                        "aborted" to true,
                    )
                    mainHandler.post { onDispatchHostEvent("HttpStream.done", payload) }
                    return@execute
                }
                status = conn.responseCode
                val respHeaders = collectResponseHeaders(conn)
                val finalUrl = runCatching { conn.url?.toString() }.getOrNull() ?: urlStr
                val openPayload = linkedMapOf<String, Any?>(
                    "id" to streamId.toDouble(),
                    "status" to status.toDouble(),
                    "headers" to respHeaders,
                    "url" to finalUrl,
                    "redirected" to (finalUrl != urlStr),
                )
                mainHandler.post { onDispatchHostEvent("HttpStream.open", openPayload) }

                val rawStream = if (status in 200..399) conn.inputStream else conn.errorStream
                if (rawStream != null && binary) {
                    rawStream.use { input ->
                        val buffer = ByteArray(16 * 1024)
                        while (!handle.cancelled.get()) {
                            val n = input.read(buffer)
                            if (n <= 0) break
                            val chunk = mapOf("id" to streamId.toDouble(), "chunk" to buffer.copyOf(n))
                            mainHandler.post { onDispatchHostEvent("HttpStream.chunk", chunk) }
                        }
                    }
                } else if (rawStream != null) {
                    InputStreamReader(rawStream, Charsets.UTF_8).use { reader ->
                        val buf = CharArray(4096)
                        var pendingHighSurrogate: Char? = null
                        while (!handle.cancelled.get()) {
                            val n = reader.read(buf)
                            if (n <= 0) break
                            val sb = StringBuilder(n + 1)
                            if (pendingHighSurrogate != null) {
                                sb.append(pendingHighSurrogate)
                                pendingHighSurrogate = null
                            }
                            var emitLen = n
                            if (emitLen > 0 && Character.isHighSurrogate(buf[emitLen - 1])) {
                                pendingHighSurrogate = buf[emitLen - 1]
                                emitLen -= 1
                            }
                            if (emitLen > 0) sb.append(buf, 0, emitLen)
                            if (sb.isNotEmpty()) {
                                val chunkPayload = linkedMapOf<String, Any?>(
                                    "id" to streamId.toDouble(),
                                    "chunk" to sb.toString(),
                                )
                                mainHandler.post { onDispatchHostEvent("HttpStream.chunk", chunkPayload) }
                            }
                        }
                        if (pendingHighSurrogate != null && !handle.cancelled.get()) {
                            val chunkPayload = linkedMapOf<String, Any?>(
                                "id" to streamId.toDouble(),
                                "chunk" to pendingHighSurrogate.toString(),
                            )
                            mainHandler.post { onDispatchHostEvent("HttpStream.chunk", chunkPayload) }
                        }
                    }
                }
                val donePayload = linkedMapOf<String, Any?>(
                    "id" to streamId.toDouble(),
                    "status" to status.toDouble(),
                    "aborted" to handle.cancelled.get(),
                )
                mainHandler.post { onDispatchHostEvent("HttpStream.done", donePayload) }
            } catch (t: Throwable) {
                val aborted = handle.cancelled.get()
                val errPayload = linkedMapOf<String, Any?>(
                    "id" to streamId.toDouble(),
                    "error" to (t.message ?: t.javaClass.simpleName),
                    "aborted" to aborted,
                )
                mainHandler.post { onDispatchHostEvent("HttpStream.error", errPayload) }
            } finally {
                activeHttpStreams.remove(streamId)
                runCatching { conn?.disconnect() }
            }
        }
        return arrayOf(1, streamId)
    }

    private fun abortHttpStreamTyped(args: List<Any?>): Array<Any?> {
        val sid = (args.firstOrNull() as? Number)?.toInt() ?: 0
        if (prefetchStore.abort(sid)) return arrayOf(1, true)
        val handle = activeHttpStreams.remove(sid) ?: return arrayOf(1, false)
        handle.cancelled.set(true)
        runCatching { handle.connRef.get()?.disconnect() }
        return arrayOf(1, true)
    }

    @Suppress("unused")
    private fun fetchStartJsi(reqId: Int, url: String, method: String, headersObj: Any?, body: String) {
        val headersMap = LinkedHashMap<String, String>()
        if (headersObj is Map<*, *>) {
            for ((k, v) in headersObj) {
                if (k != null && v != null) headersMap[k.toString()] = v.toString()
            }
        }
        fetchStart(reqId, url, method, headersMap, body)
    }

    fun fetchStart(reqId: Int, url: String, method: String, headers: Map<String, String> = emptyMap(), body: String = "") {
        netPool.execute {
            try {
                val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    requestMethod = if (method.isBlank()) "GET" else method
                    connectTimeout = 15_000
                    readTimeout = 15_000
                }
                for ((k, v) in headers) {
                    conn.setRequestProperty(k, v)
                }
                if (body.isNotEmpty() && method != "GET" && method != "HEAD") {
                    conn.doOutput = true
                    conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                }
                val status = conn.responseCode
                val respHeaders = collectResponseHeaders(conn)
                val stream = if (status in 200..399) conn.inputStream else conn.errorStream
                val bytes = stream?.use { it.readBytes() } ?: ByteArray(0)
                conn.disconnect()
                mainHandler.post { onResolveFetch(reqId, status, respHeaders, bytes, null) }
            } catch (t: Throwable) {
                mainHandler.post { onResolveFetch(reqId, 0, emptyMap(), ByteArray(0), t.message ?: "network error") }
            }
        }
    }

    internal var onSetScreenGroup: ((String?) -> Unit)? = null

    fun setScreenGroup(group: String?) {
        onSetScreenGroup?.invoke(group?.trim()?.takeIf { it.isNotEmpty() })
    }

    /** Synchronously load a lazy bytecode/JS chunk (`chunks/<id>.hbc`) from bundleDir or APK assets. */
    fun loadChunk(chunkId: String): ByteArray? {
        if (chunkId.isEmpty() || chunkId.startsWith("/") || chunkId.contains("..") || chunkId.contains("\\")) {
            return null
        }
        val dir = bundleDir
        if (dir != null) {
            val primary = File(dir, chunkId)
            if (primary.isFile) {
                return runCatching { primary.readBytes() }.getOrNull()
            }
            if (chunkId.endsWith(".hbc")) {
                val jsFallback = File(dir, chunkId.removeSuffix(".hbc") + ".js")
                if (jsFallback.isFile) {
                    return runCatching { jsFallback.readBytes() }.getOrNull()
                }
            }
        }
        val prefix = bundleAssetPrefix
        if (prefix != null) {
            val primary = runCatching { context.assets.open("$prefix/$chunkId").use { it.readBytes() } }.getOrNull()
            if (primary != null && primary.isNotEmpty()) return primary
            if (chunkId.endsWith(".hbc")) {
                val jsPath = "$prefix/${chunkId.removeSuffix(".hbc")}.js"
                val fallback = runCatching { context.assets.open(jsPath).use { it.readBytes() } }.getOrNull()
                if (fallback != null && fallback.isNotEmpty()) return fallback
            }
        }
        return null
    }

    internal var onConsoleLog: ((Int, String) -> Unit)? = null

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
        for (r in timerRunnables.values) mainHandler.removeCallbacks(r)
        timerRunnables.clear()
        for (cb in rafCallbacks.values) Choreographer.getInstance().removeFrameCallback(cb)
        rafCallbacks.clear()
        for (handle in activeHttpStreams.values) {
            handle.cancelled.set(true)
            runCatching { handle.connRef.get()?.disconnect() }
        }
        activeHttpStreams.clear()
        prefetchStore.cancelAll()
        webSockets.cancelAll()
    }
}
