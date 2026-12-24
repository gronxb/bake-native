package com.bakenative

import android.app.Activity
import java.lang.reflect.Method
import java.lang.reflect.Modifier

// AppCompat's action bar, read by name because the library does not depend on AppCompat. Each class is searched once, also
// one without the method: the search then ends in an exception, and the host asks after each commit.
private val getSupportActionBar = HashMap<Class<*>, Method?>()
private val isShowing = HashMap<Class<*>, Method?>()

/**
 * The method as the first public class above [this] declares it. AppCompat's bar for a toolbar is not a public class, and a
 * method that such a class declares may be refused to a caller in another package.
 */
private fun Class<*>.publicMethod(name: String): Method? =
    generateSequence(this) { it.superclass }.firstNotNullOfOrNull { at ->
        runCatching { at.getMethod(name) }.getOrNull()?.takeIf { Modifier.isPublic(it.declaringClass.modifiers) }
    }

private fun HashMap<Class<*>, Method?>.of(type: Class<*>, name: String): Method? {
    val known = this[type]
    if (known != null || containsKey(type)) return known
    return type.publicMethod(name).also { this[type] = it }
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
