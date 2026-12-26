package com.bakenative

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import kotlin.math.roundToInt

internal const val BORDER_STYLE_PASSES_POINTER_FLAG: Int = 1 shl 11
internal const val BORDER_STYLE_MASK: Int = 0x3ff
internal const val LIST_BIND_SLOT_MULTIPLIER: Double = 16777216.0

/** `LIST_ASKS_FOR_ITEMS` of the core: no slot has this number. */
internal const val LIST_ASKS_FOR_ITEMS: Int = 0xffff
internal const val EVENT_FLAG_PREVENT_DEFAULT: Int = 2

internal data class FrameBoundsPx(
    var left: Int = 0,
    var top: Int = 0,
    var right: Int = 0,
    var bottom: Int = 0,
)

internal fun computeFrameBoundsPx(
    xDp: Float,
    yDp: Float,
    wDp: Float,
    hDp: Float,
    density: Float,
    out: FrameBoundsPx = FrameBoundsPx(),
): FrameBoundsPx {
    val l = (xDp * density).roundToInt()
    val t = (yDp * density).roundToInt()
    var r = ((xDp + wDp) * density).roundToInt()
    var b = ((yDp + hDp) * density).roundToInt()
    if (wDp > 0f && r <= l) r = l + 1
    if (hDp > 0f && b <= t) b = t + 1
    out.left = l
    out.top = t
    out.right = r
    out.bottom = b
    return out
}

internal sealed class StorageKeyRoute {
    data class Kv(val storeId: String, val itemKey: String) : StorageKeyRoute()
    data class Secure(val itemKey: String) : StorageKeyRoute()
    data class Prefs(val key: String) : StorageKeyRoute()
    data object Invalid : StorageKeyRoute()
}

internal fun parseStorageKey(key: String): StorageKeyRoute {
    if (key.startsWith("kv:")) {
        val rest = key.substring(3)
        val slash = rest.indexOf('/')
        if (slash <= 0 || slash >= rest.length - 1) return StorageKeyRoute.Invalid
        return StorageKeyRoute.Kv(
            storeId = rest.substring(0, slash),
            itemKey = rest.substring(slash + 1),
        )
    }
    if (key.startsWith("secure:")) {
        val itemKey = key.substring(7)
        if (itemKey.isEmpty()) return StorageKeyRoute.Invalid
        return StorageKeyRoute.Secure(itemKey)
    }
    return StorageKeyRoute.Prefs(key)
}

internal fun encodeStorageDiskValue(value: Any?): String = when (value) {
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

internal fun toStorageJson(value: Any?): Any = when (value) {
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

internal fun decodeStorageDiskValue(raw: String): Any? {
    val t = raw.trim()
    if (t.isEmpty() || t == "null" || t == "undefined") return null
    if (t == "true") return true
    if (t == "false") return false
    t.toDoubleOrNull()?.let { return it }
    return runCatching { fromStorageJson(JSONTokener(t).nextValue()) }.getOrElse { raw }
}

internal fun fromStorageJson(value: Any?): Any? = when (value) {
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

internal fun formatStorageScalar(decoded: Any?): String? = when (decoded) {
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

internal fun isValidChunkId(chunkId: String): Boolean {
    return chunkId.isNotEmpty() &&
        !chunkId.startsWith("/") &&
        !chunkId.contains("..") &&
        !chunkId.contains("\\")
}

internal fun chunkFallbackJsId(chunkId: String): String? {
    return if (chunkId.endsWith(".hbc")) chunkId.removeSuffix(".hbc") + ".js" else null
}

internal fun normalizeScreenGroup(group: String?): String? {
    return group?.trim()?.takeIf { it.isNotEmpty() }
}

internal fun packListBindPayload(slotIndex: Int, rowPosition: Int): Double {
    return slotIndex.toDouble() * LIST_BIND_SLOT_MULTIPLIER + rowPosition.toDouble()
}

internal fun buildPointerEventPayload(
    pointerId: Int,
    clientXDp: Float,
    clientYDp: Float,
    scrollXPx: Int,
    scrollYPx: Int,
    density: Float,
    buttons: Int,
    pointerType: String,
    eventTimeMs: Long,
): LinkedHashMap<String, Any?> {
    val pageXDp = clientXDp + (scrollXPx.toFloat() / density)
    val pageYDp = clientYDp + (scrollYPx.toFloat() / density)
    return linkedMapOf(
        "pointerId" to pointerId.toDouble(),
        "clientX" to clientXDp.toDouble(),
        "clientY" to clientYDp.toDouble(),
        "pageX" to pageXDp.toDouble(),
        "pageY" to pageYDp.toDouble(),
        "buttons" to buttons.toDouble(),
        "pointerType" to pointerType,
        "timeStamp" to eventTimeMs.toDouble(),
    )
}

internal fun buildWheelEventPayload(
    xPx: Float,
    yPx: Float,
    axisHScroll: Float,
    axisVScroll: Float,
    scrollFactorX: Float,
    scrollFactorY: Float,
    scrollXPx: Int,
    scrollYPx: Int,
    density: Float,
    eventTimeMs: Long,
    clientXDp: Float = xPx / density,
    clientYDp: Float = yPx / density,
): LinkedHashMap<String, Any?> {
    val dx = axisHScroll * scrollFactorX / density
    val dy = -axisVScroll * scrollFactorY / density
    return linkedMapOf(
        "deltaX" to (dx + 0f).toDouble(),
        "deltaY" to (dy + 0f).toDouble(),
        "deltaZ" to 0.0,
        "deltaMode" to 0.0,
        "clientX" to clientXDp.toDouble(),
        "clientY" to clientYDp.toDouble(),
        "pageX" to (clientXDp + scrollXPx / density).toDouble(),
        "pageY" to (clientYDp + scrollYPx / density).toDouble(),
        "buttons" to 0.0,
        "cancelable" to true,
        "timeStamp" to eventTimeMs.toDouble(),
    )
}

internal fun hasHandlerFlag(mask: Int, flag: Int): Boolean = (mask and flag) != 0

internal fun wantsPointerHandler(mask: Int): Boolean = hasHandlerFlag(mask, HANDLER_POINTER)

internal fun wantsWheelHandler(mask: Int): Boolean = hasHandlerFlag(mask, HANDLER_WHEEL)

internal fun blocksScrollHandler(mask: Int): Boolean = hasHandlerFlag(mask, HANDLER_TOUCH_ACTION_NONE)

internal fun wantsTouchListener(mask: Int): Boolean = wantsPointerHandler(mask) || blocksScrollHandler(mask)

internal fun touchListenerConsumesEvent(mask: Int): Boolean =
    wantsPointerHandler(mask) && !hasHandlerFlag(mask, HANDLER_PRESS)

internal fun isPreventDefaultFlagged(flags: Int): Boolean = (flags and EVENT_FLAG_PREVENT_DEFAULT) != 0

internal fun buildListScrollEventPayloadJson(
    xDp: Float,
    yDp: Float,
    contentW: Float,
    contentH: Float,
    viewportW: Float,
    viewportH: Float,
    isAtEnd: Boolean,
): String = JSONObject().apply {
    put("x", xDp.toDouble())
    put("y", yDp.toDouble())
    put("contentWidth", contentW.toDouble())
    put("contentHeight", contentH.toDouble())
    put("viewportWidth", viewportW.toDouble())
    put("viewportHeight", viewportH.toDouble())
    put("isAtEnd", isAtEnd)
}.toString()

/**
 * Screen-space snapshot of a candidate host window reference view (`Activity.window.decorView` or
 * `rootView`) used to compute the BakeNative page viewport's top-left origin in OS window dp.
 */
internal data class WindowOriginCandidate(
    var attached: Boolean = false,
    var laidOut: Boolean = false,
    var width: Int = 0,
    var height: Int = 0,
    var screenX: Int = 0,
    var screenY: Int = 0,
) {
    val isReady: Boolean get() = attached && laidOut && width > 0 && height > 0
}

/**
 * Computes the BakeNative page viewport's top-left origin in window dp relative to the stable host
 * window (`Activity.window.decorView`, falling back to `rootView`) so both edge-to-edge and
 * non-edge-to-edge modes count the status bar exactly once. Deliberately does NOT read the
 * transient `<Modal>` Dialog container so Dialog enter/exit animations or pre-layout frames never
 * perturb `measureInWindow` coordinates.
 */
internal fun computeRootWindowOriginDp(
    pageScreenX: Int,
    pageScreenY: Int,
    refScreenX: Int,
    refScreenY: Int,
    density: Float,
): FloatArray {
    if (density <= 0f || !density.isFinite()) return floatArrayOf(0f, 0f)
    return floatArrayOf(
        (pageScreenX - refScreenX).toFloat() / density,
        (pageScreenY - refScreenY).toFloat() / density,
    )
}

internal fun resolveRootWindowOriginDpInto(
    pageAttached: Boolean,
    pageScreenX: Int,
    pageScreenY: Int,
    activityDecor: WindowOriginCandidate?,
    fallbackRoot: WindowOriginCandidate?,
    density: Float,
    out: FloatArray,
) {
    if (!pageAttached || density <= 0f || !density.isFinite()) {
        out[0] = 0f
        out[1] = 0f
        return
    }
    val ref = when {
        activityDecor?.isReady == true -> activityDecor
        fallbackRoot?.isReady == true -> fallbackRoot
        activityDecor?.attached == true -> activityDecor
        fallbackRoot?.attached == true -> fallbackRoot
        else -> {
            out[0] = 0f
            out[1] = 0f
            return
        }
    }
    out[0] = (pageScreenX - ref.screenX).toFloat() / density
    out[1] = (pageScreenY - ref.screenY).toFloat() / density
}

internal fun resolveRootWindowOriginDp(
    pageAttached: Boolean,
    pageScreenX: Int,
    pageScreenY: Int,
    activityDecor: WindowOriginCandidate?,
    fallbackRoot: WindowOriginCandidate?,
    density: Float,
): FloatArray {
    val out = FloatArray(2)
    resolveRootWindowOriginDpInto(
        pageAttached = pageAttached,
        pageScreenX = pageScreenX,
        pageScreenY = pageScreenY,
        activityDecor = activityDecor,
        fallbackRoot = fallbackRoot,
        density = density,
        out = out,
    )
    return out
}

/**
 * Converts a page-viewport-local pixel point into OS window dp (matching `getBoundingClientRect`,
 * `measureInWindow`, and `<Modal>`), writing into [out] with zero heap allocations.
 */
internal fun computePagePointerClientDpInto(
    localInPageXPx: Float,
    localInPageYPx: Float,
    rootOriginXDp: Float,
    rootOriginYDp: Float,
    density: Float,
    out: FloatArray,
) {
    if (density <= 0f || !density.isFinite()) {
        out[0] = rootOriginXDp
        out[1] = rootOriginYDp
        return
    }
    out[0] = localInPageXPx / density + rootOriginXDp
    out[1] = localInPageYPx / density + rootOriginYDp
}

/**
 * Converts a `BakeNativeRootView`-local hover/wheel pixel point into OS window dp, subtracting
 * `pageScrollView`'s `(left, top)` offset inside `BakeNativeRootView` (e.g. pinned header/inset)
 * before adding the root's OS window origin. Guarantees exact agreement between touch and hover.
 */
internal fun computeContainerPointerClientDpInto(
    evXPx: Float,
    evYPx: Float,
    pageLeftPx: Int,
    pageTopPx: Int,
    rootOriginXDp: Float,
    rootOriginYDp: Float,
    density: Float,
    out: FloatArray,
) {
    computePagePointerClientDpInto(
        localInPageXPx = evXPx - pageLeftPx.toFloat(),
        localInPageYPx = evYPx - pageTopPx.toFloat(),
        rootOriginXDp = rootOriginXDp,
        rootOriginYDp = rootOriginYDp,
        density = density,
        out = out,
    )
}

/**
 * Converts a hoisted `<Modal>` Dialog window pixel point into OS window dp (no root origin added).
 */
internal fun computeModalPointerClientDpInto(
    localInModalXPx: Float,
    localInModalYPx: Float,
    density: Float,
    out: FloatArray,
) {
    if (density <= 0f || !density.isFinite()) {
        out[0] = 0f
        out[1] = 0f
        return
    }
    out[0] = localInModalXPx / density
    out[1] = localInModalYPx / density
}
