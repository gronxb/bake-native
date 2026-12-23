package com.bakenative

import android.app.Activity
import android.os.Bundle
import android.view.View

/** main tells no keyboard events below Android 11 and has no extra window. */
@Suppress("UNUSED_PARAMETER", "UnusedReceiverParameter")
internal fun BakeNativeRootView.onKeyboardEventForLog(to: (String, Int) -> Unit) = Unit

@Suppress("UNUSED_PARAMETER")
internal fun extraWindowOf(decor: View): View? = null

open class ImeTestActivity : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        window.setSoftInputMode(intent.getIntExtra("mode", 0))
    }
}

class ImeTestPlainActivity : ImeTestActivity()
