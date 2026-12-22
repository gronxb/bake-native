package com.bakenative.examples.brownfield

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.util.Log
import android.view.Gravity
import android.view.MenuItem
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.bakenative.BakeNativeRootView
import kotlin.math.roundToInt

/**
 * The window many existing apps have: it ends at the system bars and becomes smaller when the keyboard
 * opens (adjustResize). It shows a catalog screen as its whole content, or an embedded one as a card between
 * native views, low enough for the keyboard to cover its field. From Android 15 the system lays the window of
 * an app that targets it out behind the bars.
 */
class FittedWindowActivity : Activity() {
    private var page: BakeNativeRootView? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val asset = intent.getStringExtra(ExampleActivity.EXTRA_BUNDLE_ASSET) ?: return finish()
        val card = intent.getBooleanExtra(EXTRA_CARD, false)
        title = intent.getStringExtra(ExampleActivity.EXTRA_TITLE)
        actionBar?.setDisplayHomeAsUpEnabled(true)

        val root = BakeNativeRootView(this)
        root.bundleAssetPrefix = asset
        page = root
        val content = if (card) betweenNativeViews(root) else root
        setContentView(content)
        content.addOnLayoutChangeListener { _, _, top, _, bottom, _, oldTop, _, oldBottom ->
            if (bottom - top != oldBottom - oldTop) Log.i(TAG, "page height=${bottom - top} before=${oldBottom - oldTop}")
        }
        // After the first layout, so the page starts at the size it has in this window.
        root.post {
            val density = resources.displayMetrics.density
            if (page != null) root.loadBundleFromAssets(asset, root.width / density, root.height / density)
        }
    }

    private fun betweenNativeViews(card: BakeNativeRootView): View {
        val rows = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val above = resources.displayMetrics.heightPixels * 3 / 5
        rows.addView(nativeText("Native views above the card"), LinearLayout.LayoutParams(MATCH_PARENT, above))
        rows.addView(card, LinearLayout.LayoutParams(dp(280), dp(360)).apply { marginStart = dp(32) })
        rows.addView(nativeText("Native views below the card"), LinearLayout.LayoutParams(MATCH_PARENT, dp(320)))
        return ScrollView(this).apply { addView(rows, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)) }
    }

    private fun nativeText(value: String) = TextView(this).apply {
        text = value
        gravity = Gravity.CENTER
    }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()

    override fun onOptionsItemSelected(item: MenuItem): Boolean {
        if (item.itemId != android.R.id.home) return super.onOptionsItemSelected(item)
        finish()
        return true
    }

    override fun onDestroy() {
        page?.destroy()
        page = null
        super.onDestroy()
    }

    companion object {
        private const val TAG = "FittedWindow"
        private const val EXTRA_CARD = "card"

        fun intent(context: Context, example: Example): Intent =
            Intent(context, FittedWindowActivity::class.java)
                .putExtra(ExampleActivity.EXTRA_BUNDLE_ASSET, example.assetDir)
                .putExtra(ExampleActivity.EXTRA_TITLE, example.title)
                .putExtra(EXTRA_CARD, example.section == "embedded")
    }
}
