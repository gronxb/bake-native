package com.bakenative.newer

import android.app.Activity
import android.app.Dialog
import android.view.View
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.annotation.RequiresApi

/** Back through [OnBackInvokedDispatcher]. The rest of the host holds dispatchers and callbacks as `Any`. */
@RequiresApi(33)
internal object Back33 {
    /** A class of its own, not a lambda: R8 may merge a lambda with one of a class that Android 9 loads. */
    private class Callback(private val onBack: Runnable) : OnBackInvokedCallback {
        override fun onBackInvoked() = onBack.run()
    }

    @JvmStatic
    fun dispatcherOf(view: View): Any? = view.findOnBackInvokedDispatcher()

    @JvmStatic
    fun dispatcherOf(activity: Activity): Any = activity.onBackInvokedDispatcher

    @JvmStatic
    fun dispatcherOf(dialog: Dialog): Any = dialog.onBackInvokedDispatcher

    /** Registers before every other callback. Returns the callback for [unregister]. */
    @JvmStatic
    fun registerOverlay(dispatcher: Any, onBack: Runnable): Any =
        register(dispatcher, OnBackInvokedDispatcher.PRIORITY_OVERLAY, onBack)

    @JvmStatic
    fun registerDefault(dispatcher: Any, onBack: Runnable): Any =
        register(dispatcher, OnBackInvokedDispatcher.PRIORITY_DEFAULT, onBack)

    private fun register(dispatcher: Any, priority: Int, onBack: Runnable): Any {
        val callback = Callback(onBack)
        (dispatcher as OnBackInvokedDispatcher).registerOnBackInvokedCallback(priority, callback)
        return callback
    }

    @JvmStatic
    fun unregister(dispatcher: Any, callback: Any) {
        (dispatcher as OnBackInvokedDispatcher).unregisterOnBackInvokedCallback(callback as OnBackInvokedCallback)
    }
}
