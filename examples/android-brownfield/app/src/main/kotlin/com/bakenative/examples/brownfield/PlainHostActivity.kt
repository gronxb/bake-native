package com.bakenative.examples.brownfield

import android.app.Activity
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.View
import android.view.WindowManager
import com.bakenative.BakeNativeRootView

/**
 * Test host: a BakeNative page alone in a plain Android Activity with adjustResize, as an existing app may have it.
 * `--es asset react/keyboard`, `--ez edge true` lays the window out behind the system bars. tools/android-ime-probe/window.sh runs it.
 */
class PlainHostActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val asset = intent.getStringExtra("asset") ?: "react/keyboard"
        val edge = intent.getBooleanExtra("edge", false)
        actionBar?.hide()
        window.setSoftInputMode(
            WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE or WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN,
        )
        if (edge) layOutBehindBars()
        val page = BakeNativeRootView(this)
        page.bundleAssetPrefix = asset
        if (intent.getStringExtra("BakeE2EProps")?.contains("plain") == true) page.initialProps = mapOf("plain" to true)
        setContentView(page)
        page.addOnLayoutChangeListener { _, _, top, _, bottom, _, oldTop, _, oldBottom ->
            if (bottom - top != oldBottom - oldTop) Log.i("PlainHost", "page height=${bottom - top} before=${oldBottom - oldTop}")
        }
        val metrics = resources.displayMetrics
        page.loadBundleFromAssets(asset, metrics.widthPixels / metrics.density, metrics.heightPixels / metrics.density)
    }

    @Suppress("DEPRECATION")
    private fun layOutBehindBars() {
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
        } else {
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        }
    }
}
