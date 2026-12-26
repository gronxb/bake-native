package com.bakenative.hostversions

import android.app.Activity
import android.os.Bundle
import com.bakenative.BakeNativeRootView

class MainActivity : Activity() {
    private lateinit var root: BakeNativeRootView

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        root = BakeNativeRootView(this)
        setContentView(root)
    }

    override fun onDestroy() {
        root.destroy()
        super.onDestroy()
    }
}
