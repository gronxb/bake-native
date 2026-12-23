package com.bakenative.examples.brownfield

import android.graphics.Color
import android.os.Bundle
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.widget.FrameLayout
import androidx.fragment.app.FragmentActivity
import com.bakenative.BakeNativeRootView
import com.bakenative.BakeNativeScreen
import kotlin.math.roundToInt

/**
 * Test only (#776): a root that is offset and smaller than the window, with a screen stack. The activity stays when the
 * device turns, and the root gets a new size then.
 */
class Web776Activity : FragmentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(null)
        val metrics = resources.displayMetrics
        fun px(dp: Int) = (dp * metrics.density).roundToInt()
        val width = metrics.widthPixels - px(2 * SIDE)
        val height = metrics.heightPixels - px(TOP + BOTTOM)
        val root = BakeNativeRootView(this)
        BakeNativeScreen.installStack(this, root)
        val window = FrameLayout(this).apply { setBackgroundColor(Color.LTGRAY) }
        window.addView(
            root,
            FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT).apply { setMargins(px(SIDE), px(TOP), px(SIDE), px(BOTTOM)) },
        )
        setContentView(window)
        root.loadBundleFromAssets("react/screen-stack", width / metrics.density, height / metrics.density)
    }

    private companion object {
        const val SIDE = 12
        const val TOP = 72
        const val BOTTOM = 96
    }
}
