package com.bakenative

/** As deep as JNI goes, which counts from the map of all modules. */
private const val MAX_DEPTH = 32

/**
 * What JavaScript sees of [value], a constant of the app, as it is now. It is read once, here: later reads of the copy
 * run no code of the app, such as a list that waits for a lock or registers a module. JNI has the same cases.
 */
internal fun constantCopy(value: Any?, depth: Int = 2): Any? = when {
    value == null || depth > MAX_DEPTH -> null
    value is String || value is Boolean -> value
    value is Int || value is Long || value is Double || value is Float || value is Short || value is Byte -> value
    value is Number -> value.toDouble()
    value is ByteArray -> value.copyOf()
    value is List<*> -> List(value.size) { constantCopy(value[it], depth + 1) }
    value is Array<*> -> value.map { constantCopy(it, depth + 1) }
    value is Map<*, *> -> constantCopies(value, depth)
    else -> value.toString()
}

internal fun constantCopies(constants: Map<*, *>, depth: Int = 1): Map<String, Any?> {
    val copy = LinkedHashMap<String, Any?>()
    for ((key, value) in constants) if (key != null) copy[key.toString()] = constantCopy(value, depth + 1)
    return copy
}
