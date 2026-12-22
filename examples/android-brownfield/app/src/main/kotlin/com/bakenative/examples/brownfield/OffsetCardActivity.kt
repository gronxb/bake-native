package com.bakenative.examples.brownfield

import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.view.MenuItem
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import com.bakenative.BakeNativeRootView
import kotlin.math.roundToInt

/**
 * Native Android Views host embedding a fixed-size (`fitsContent = false`) BakeNative card
 * with both left (`32dp`) and top offsets inside a scrollable native parent, beside native views.
 */
class OffsetCardActivity : ComponentActivity() {
    private var embeddedRoot: BakeNativeRootView? = null

    private val dark: Boolean
        get() = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val renderer = Renderer.fromFolder(intent.getStringExtra(ExampleActivity.EXTRA_RENDERER))
        val bundleId = intent.getStringExtra(ExampleActivity.EXTRA_BUNDLE) ?: return
        val assetPrefix = intent.getStringExtra(ExampleActivity.EXTRA_BUNDLE_ASSET)
            ?: "${renderer.folder}/$bundleId"

        title = intent.getStringExtra(ExampleActivity.EXTRA_TITLE) ?: "Card"
        actionBar?.setDisplayHomeAsUpEnabled(true)

        val d = resources.displayMetrics.density
        fun dp(v: Int) = (v * d).roundToInt()
        val fg = if (dark) Color.WHITE else Color.rgb(20, 20, 24)
        val barBg = if (dark) Color.rgb(34, 34, 40) else Color.rgb(241, 245, 249)
        val spacerBg = if (dark) Color.rgb(46, 46, 54) else Color.rgb(226, 232, 240)

        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }

        lateinit var nativeScroll: ScrollView

        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(barBg)
            setPadding(dp(16), dp(8), dp(16), dp(8))
        }
        topBar.addView(
            TextView(this).apply {
                text = "Native host above card"
                textSize = 14f
                setTextColor(fg)
            },
            LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f),
        )
        topBar.addView(
            Button(this).apply {
                text = "Scroll native host"
                contentDescription = "Scroll native host"
                isAllCaps = false
                setOnClickListener {
                    nativeScroll.scrollTo(0, nativeScroll.scrollY + dp(80))
                }
            },
            LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT),
        )
        root.addView(topBar, LinearLayout.LayoutParams(MATCH_PARENT, dp(56)))

        val scrollBody = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        scrollBody.addView(
            View(this).apply { setBackgroundColor(spacerBg) },
            LinearLayout.LayoutParams(MATCH_PARENT, dp(60)),
        )

        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        row.addView(
            View(this).apply { setBackgroundColor(spacerBg) },
            LinearLayout.LayoutParams(dp(32), dp(CARD_H_DP.toInt())),
        )

        val bn = BakeNativeRootView(this).apply {
            setBackgroundColor(if (dark) Color.BLACK else Color.WHITE)
            bundleAssetPrefix = assetPrefix
            fitsContent = false
        }
        embeddedRoot = bn
        row.addView(bn, LinearLayout.LayoutParams(dp(CARD_W_DP.toInt()), dp(CARD_H_DP.toInt())))

        scrollBody.addView(
            row,
            LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                topMargin = dp(16)
            },
        )
        scrollBody.addView(
            FrameLayout(this).apply {
                // Image loaders give host views HARDWARE bitmaps, which a software canvas refuses to draw.
                val red = Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.RED) }
                val image = ImageView(context).apply {
                    scaleType = ImageView.ScaleType.FIT_XY
                    setImageBitmap(checkNotNull(red.copy(Bitmap.Config.HARDWARE, false)))
                }
                addView(image, FrameLayout.LayoutParams(dp(CARD_W_DP.toInt()), dp(80)).apply { leftMargin = dp(32) })
            },
            LinearLayout.LayoutParams(MATCH_PARENT, dp(500)).apply {
                topMargin = dp(16)
            },
        )

        nativeScroll = ScrollView(this).apply {
            contentDescription = "native-offset-scroll"
            addView(scrollBody, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        }
        root.addView(nativeScroll, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        setContentView(root)

        val hbc = runCatching { assets.open("$assetPrefix/app.hbc").readBytes() }.getOrNull()
        val baked = runCatching { assets.open("$assetPrefix/frame.baked").readBytes() }.getOrNull()
            ?: runCatching { assets.open("$assetPrefix/app.baked").readBytes() }.getOrNull()
        if (hbc != null) {
            bn.post {
                val measuredWDp = if (bn.width > 0) bn.width.toFloat() / d else CARD_W_DP
                val measuredHDp = if (bn.height > 0) bn.height.toFloat() / d else CARD_H_DP
                bn.loadBundle(baked, hbc, measuredWDp, measuredHDp)
            }
        }
    }

    override fun onOptionsItemSelected(item: MenuItem): Boolean {
        if (item.itemId == android.R.id.home) {
            finish()
            return true
        }
        return super.onOptionsItemSelected(item)
    }

    override fun onDestroy() {
        embeddedRoot?.destroy()
        embeddedRoot = null
        super.onDestroy()
    }

    private companion object {
        const val CARD_W_DP = 280f
        const val CARD_H_DP = 360f
    }
}
