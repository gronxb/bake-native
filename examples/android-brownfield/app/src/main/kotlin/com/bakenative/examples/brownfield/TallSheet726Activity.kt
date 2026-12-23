package com.bakenative.examples.brownfield

import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowInsetsController
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import com.bakenative.BakeNativeRootView
import java.io.FileDescriptor
import java.io.PrintWriter
import kotlin.math.roundToInt

/**
 * Test only (#726): a white native screen with dark bar icons and a card that is offset and smaller.
 * `--es bundle octane/brownfield-embed|react/screen-stack`, `--es show open|closed`.
 */
@Suppress("DEPRECATION")
class TallSheet726Activity : ComponentActivity() {
    private lateinit var root: BakeNativeRootView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(null)
        window.statusBarColor = Color.WHITE
        window.navigationBarColor = Color.WHITE
        val metrics = resources.displayMetrics
        fun px(dp: Int) = (dp * metrics.density).roundToInt()
        val width = metrics.widthPixels - px(24 + 8)
        val height = metrics.heightPixels - px(168)
        root = BakeNativeRootView(this)
        root.initialProps = mapOf("show" to (intent.getStringExtra("show") ?: "closed"))
        val content = FrameLayout(this).apply {
            setBackgroundColor(Color.WHITE)
            // From API 35 the window lies under the bars. The card must not.
            setOnApplyWindowInsetsListener { view, insets ->
                view.setPadding(0, if (Build.VERSION.SDK_INT >= 35) insets.systemWindowInsetTop else 0, 0, 0)
                insets
            }
        }
        content.addView(root, FrameLayout.LayoutParams(width, height).apply { setMargins(px(24), px(16), 0, 0) })
        setContentView(content)
        // Before this, the window has no view that could take the icons.
        if (Build.VERSION.SDK_INT >= 30) {
            val both = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.insetsController?.setSystemBarsAppearance(both, both)
        } else {
            window.decorView.systemUiVisibility =
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        }
        val bundle = intent.getStringExtra("bundle") ?: "react/screen-stack"
        root.loadBundleFromAssets(bundle, width / metrics.density, height / metrics.density)
    }

    /** `adb shell dumpsys activity <this>`: density, the two bars and the card's place, in px. */
    override fun dump(prefix: String, fd: FileDescriptor?, writer: PrintWriter, args: Array<out String>?) {
        val insets = window.decorView.rootWindowInsets ?: return
        val at = IntArray(2).also(root::getLocationOnScreen)
        val numbers = listOf(resources.displayMetrics.densityDpi, insets.systemWindowInsetTop,
            insets.systemWindowInsetBottom, at[0], at[1], root.width, root.height)
        writer.println("PLACE|" + numbers.joinToString("|"))
    }
}
