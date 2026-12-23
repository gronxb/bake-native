package com.bakenative

import java.lang.ref.WeakReference

/** The names of the references that a garbage collection does not clear, within [attempts] tries. */
internal fun stillHeld(refs: Map<String, WeakReference<out Any>>, attempts: Int = 100): List<String> {
    repeat(attempts) {
        if (refs.values.all { it.get() == null }) return emptyList()
        System.gc()
        Thread.sleep(20)
    }
    return refs.filterValues { it.get() != null }.keys.toList()
}
