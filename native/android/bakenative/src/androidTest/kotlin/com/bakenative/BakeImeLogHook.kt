package com.bakenative

import android.view.View

internal fun BakeNativeRootView.onKeyboardEventForLog(to: (String, Int) -> Unit) {
    imeState.keyboardEventForTest = to
}

internal fun extraWindowOf(decor: View): View? = BakeImeWindow.of(decor)?.view
