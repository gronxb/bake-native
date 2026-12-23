package com.bakenative

import android.view.View
import android.view.ViewGroup
import androidx.lifecycle.findViewTreeLifecycleOwner

private const val COMPOSE_VIEW = "androidx.compose.ui.platform.AbstractComposeView"

/**
 * Compose needs a lifecycle owner in its window, and its own error does not say how a host gets one.
 * By name, because the library does not depend on Compose. Called before the children are attached.
 */
internal fun checkComposeOwner(content: View, name: String) {
    if (content.findViewTreeLifecycleOwner() != null || !hasComposeWithoutOwner(content)) return
    throw IllegalStateException(
        "The native view $name contains Jetpack Compose, and this screen has no lifecycle owner. " +
            "Show the BakeNativeRootView in an androidx.activity.ComponentActivity or a FragmentActivity, " +
            "or call setViewTreeLifecycleOwner and setViewTreeSavedStateRegistryOwner on the window's decor view.",
    )
}

/** An app can also set the owner on a view inside its own view. */
private fun hasComposeWithoutOwner(view: View): Boolean {
    if (generateSequence<Class<*>>(view.javaClass) { it.superclass }.any { it.name == COMPOSE_VIEW }) {
        return view.findViewTreeLifecycleOwner() == null
    }
    return view is ViewGroup && (0 until view.childCount).any { hasComposeWithoutOwner(view.getChildAt(it)) }
}
