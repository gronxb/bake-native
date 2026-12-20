package com.bakenative

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import kotlin.math.ceil
import kotlin.math.roundToInt

internal const val BORDER_STYLE_POSITIONED_FLAG: Int = 1 shl 10
internal const val BORDER_STYLE_PASSES_POINTER_FLAG: Int = 1 shl 11
internal const val BORDER_STYLE_MASK: Int = 0x3ff
internal const val LIST_BIND_SLOT_MULTIPLIER: Double = 16777216.0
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

/**
 * CSS positioned siblings at z-index zero share the sticky level. Equal levels keep tree order,
 * including a menu following a sticky header.
 */
internal fun computeVisualZLevel(borderStyle: Int, zIndex: Int, stickyMinZPx: Float): Int {
    return if ((borderStyle and BORDER_STYLE_POSITIONED_FLAG) != 0 && zIndex >= 0) {
        (ceil(stickyMinZPx) + zIndex).toInt()
    } else {
        zIndex
    }
}

internal fun computeFallbackTranslationZ(
    level: Int,
    hasActiveSticky: Boolean,
    stickyMinZPx: Float,
): Float {
    return if (level == 0 && hasActiveSticky) stickyMinZPx else level.toFloat()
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
): LinkedHashMap<String, Any?> {
    val cx = xPx / density
    val cy = yPx / density
    val dx = axisHScroll * scrollFactorX / density
    val dy = -axisVScroll * scrollFactorY / density
    return linkedMapOf(
        "deltaX" to (dx + 0f).toDouble(),
        "deltaY" to (dy + 0f).toDouble(),
        "deltaZ" to 0.0,
        "deltaMode" to 0.0,
        "clientX" to cx.toDouble(),
        "clientY" to cy.toDouble(),
        "pageX" to (cx + scrollXPx / density).toDouble(),
        "pageY" to (cy + scrollYPx / density).toDouble(),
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
