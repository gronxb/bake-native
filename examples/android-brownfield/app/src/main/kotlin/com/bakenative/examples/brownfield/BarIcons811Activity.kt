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
 * Test only (#811): a page that is offset and smaller than the window, in a window with dark bar icons.
 * `--es show modal|sheet|window|tall` opens one of them. `--ez black true` is a black page with white icons.
 */
@Suppress("DEPRECATION")
class BarIcons811Activity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(null)
        val black = intent.getBooleanExtra("black", false)
        val page = if (black) Color.BLACK else Color.WHITE
        window.statusBarColor = page
        window.navigationBarColor = page
        val metrics = resources.displayMetrics
        fun px(dp: Int) = (dp * metrics.density).roundToInt()
        val width = metrics.widthPixels - px(24)
        val height = metrics.heightPixels - px(168)
        val root = BakeNativeRootView(this)
        root.initialProps = mapOf("show" to intent.getStringExtra("show").orEmpty(), "black" to black)
        val content = FrameLayout(this).apply { setBackgroundColor(page) }
        content.addView(root, FrameLayout.LayoutParams(width, height).apply { setMargins(px(12), px(72), 0, 0) })
        setContentView(content)
        // Before this, the window has no view that could take the icons.
        if (Build.VERSION.SDK_INT >= 30) {
            val both = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.insetsController?.setSystemBarsAppearance(if (black) 0 else both, both)
        } else if (!black) {
            window.decorView.systemUiVisibility =
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        }
        root.loadBundleFromAssets("react/screen-stack", width / metrics.density, height / metrics.density)
    }

    /** `adb shell dumpsys activity <this>`: the heights of the two bars. */
    override fun dump(prefix: String, fd: FileDescriptor?, writer: PrintWriter, args: Array<out String>?) {
        val insets = window.decorView.rootWindowInsets ?: return
        writer.println("BARS|${insets.systemWindowInsetTop}|${insets.systemWindowInsetBottom}")
    }
}
