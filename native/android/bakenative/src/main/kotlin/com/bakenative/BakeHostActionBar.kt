package com.bakenative

import android.app.Activity
import java.lang.reflect.Method

// AppCompat's action bar, read by name because the library does not depend on AppCompat. Each class is searched once, also
// one without the method: the search then ends in an exception, and the host asks after each commit.
private val getSupportActionBar = HashMap<Class<*>, Method?>()
private val isShowing = HashMap<Class<*>, Method?>()

private fun HashMap<Class<*>, Method?>.of(type: Class<*>, name: String): Method? {
    val known = this[type]
    if (known != null || containsKey(type)) return known
    return runCatching { type.getMethod(name) }.getOrNull().also { this[type] = it }
}

/** The AppCompat action bar that shows now. A bar can come, go and hide at any time, so the answer is never kept. */
internal fun shownSupportActionBar(act: Activity): Any? {
    val get = getSupportActionBar.of(act.javaClass, "getSupportActionBar") ?: return null
    return runCatching {
        BakeReflect.call(get, act)?.takeIf { bar ->
            isShowing.of(bar.javaClass, "isShowing")?.let { BakeReflect.call(it, bar) } == true
        }
    }.getOrNull()
}

internal fun hasHostActionBar(act: Activity): Boolean =
    act.actionBar?.isShowing == true || shownSupportActionBar(act) != null
