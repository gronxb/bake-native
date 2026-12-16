package com.bakenative

import android.os.Build
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.activity.OnBackPressedCallback
import androidx.activity.OnBackPressedDispatcher
import androidx.annotation.RequiresApi

/**
 * Coordinates Android back-navigation dispatch for [BakeNativeRootView] across predictive-back
 * (API 33+ [OnBackInvokedDispatcher], enabled by default on Android 16 with `targetSdk = 36`)
 * and legacy / programmatic [OnBackPressedDispatcher] paths.
 *
 * Callbacks are registered only while [hasTargets] is true (e.g. an active JS `CloseWatcher`,
 * auto popover, or non-hoisted modal) so that when no in-window close target is open, Android 16
 * predictive-back animations and host navigation stacks (`FragmentManager`, tabs, Activity finish)
 * run unobstructed. When active, API 33+ registers at [OnBackInvokedDispatcher.PRIORITY_OVERLAY]
 * so in-window overlays and close watchers always take precedence over pushed fragments and tabs.
 */
internal class BakeBackDispatcher(
    private val invokedDispatcherProvider: () -> OnBackInvokedDispatcher?,
    private val pressedDispatcherProvider: () -> OnBackPressedDispatcher?,
    private val onBackInvoked: () -> Boolean,
    private val onUnhandledFallback: () -> Unit = {},
    private val sdkInt: Int = Build.VERSION.SDK_INT,
) {
    private var attached: Boolean = false
    private var hasTargets: Boolean = false
    private var dispatching: Boolean = false

    private var registeredInvokedDispatcher: OnBackInvokedDispatcher? = null
    private var invokedCallback: OnBackInvokedCallback? = null

    private var registeredPressedDispatcher: OnBackPressedDispatcher? = null
    private var pressedCallback: OnBackPressedCallback? = null

    internal val isInvokedRegistered: Boolean
        get() = invokedCallback != null && registeredInvokedDispatcher != null

    internal val isPressedRegistered: Boolean
        get() = pressedCallback != null && registeredPressedDispatcher != null

    fun onAttached() {
        attached = true
        reconcile()
    }

    fun onDetached() {
        attached = false
        unregisterAll()
    }

    fun setHasTargets(active: Boolean) {
        if (hasTargets == active && (!active || !attached || isRegisteredWhereAvailable())) {
            return
        }
        hasTargets = active
        reconcile()
    }

    fun dispose() {
        attached = false
        hasTargets = false
        unregisterAll()
    }

    private fun isRegisteredWhereAvailable(): Boolean {
        val invokedOk = sdkInt < 33 || Build.VERSION.SDK_INT < 33 ||
            invokedDispatcherProvider() == null || isInvokedRegistered
        val pressedOk = pressedDispatcherProvider() == null || isPressedRegistered
        return invokedOk && pressedOk
    }

    private fun reconcile() {
        if (!attached || !hasTargets) {
            unregisterAll()
            return
        }
        if (sdkInt >= 33 && Build.VERSION.SDK_INT >= 33) {
            val dispatcher = invokedDispatcherProvider()
            if (dispatcher != null) {
                if (registeredInvokedDispatcher !== dispatcher || invokedCallback == null) {
                    unregisterInvoked()
                    val callback = Api33BackBridge.registerOverlay(dispatcher) {
                        dispatch(fromPressedDispatcher = false)
                    }
                    registeredInvokedDispatcher = dispatcher
                    invokedCallback = callback
                }
            } else {
                unregisterInvoked()
            }
        } else {
            unregisterInvoked()
        }

        val pressedDispatcher = pressedDispatcherProvider()
        if (pressedDispatcher != null) {
            if (registeredPressedDispatcher !== pressedDispatcher || pressedCallback == null) {
                unregisterPressed()
                val callback = object : OnBackPressedCallback(true) {
                    override fun handleOnBackPressed() {
                        dispatch(fromPressedDispatcher = true)
                    }
                }
                pressedDispatcher.addCallback(callback)
                registeredPressedDispatcher = pressedDispatcher
                pressedCallback = callback
            }
        } else {
            unregisterPressed()
        }
    }

    private fun dispatch(fromPressedDispatcher: Boolean) {
        if (dispatching) return
        dispatching = true
        val consumed = try {
            onBackInvoked()
        } finally {
            dispatching = false
        }
        if (!consumed) {
            hasTargets = false
            unregisterAll()
            val pressed = pressedDispatcherProvider()
            if (pressed != null) {
                pressed.onBackPressed()
            } else if (!fromPressedDispatcher) {
                onUnhandledFallback()
            }
        }
    }

    private fun unregisterAll() {
        unregisterInvoked()
        unregisterPressed()
    }

    private fun unregisterInvoked() {
        val dispatcher = registeredInvokedDispatcher
        val callback = invokedCallback
        registeredInvokedDispatcher = null
        invokedCallback = null
        if (dispatcher != null && callback != null && Build.VERSION.SDK_INT >= 33) {
            runCatching { Api33BackBridge.unregister(dispatcher, callback) }
        }
    }

    private fun unregisterPressed() {
        val callback = pressedCallback
        registeredPressedDispatcher = null
        pressedCallback = null
        callback?.remove()
    }

    @RequiresApi(33)
    private object Api33BackBridge {
        fun registerOverlay(
            dispatcher: OnBackInvokedDispatcher,
            onInvoked: () -> Unit,
        ): OnBackInvokedCallback {
            val callback = OnBackInvokedCallback { onInvoked() }
            dispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_OVERLAY,
                callback,
            )
            return callback
        }

        fun unregister(dispatcher: OnBackInvokedDispatcher, callback: OnBackInvokedCallback) {
            dispatcher.unregisterOnBackInvokedCallback(callback)
        }
    }
}
