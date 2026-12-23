package com.bakenative.examples.brownfield

import android.os.Bundle
import androidx.activity.addCallback
import androidx.fragment.app.FragmentActivity
import com.bakenative.BakeNativeRootView

/**
 * Test only (#782): the Activity example of `docs/content/docs/guides/android.mdx` with a screen stack.
 * With the extra `kept` it still has the example's Back callback, which the guide asks to remove.
 */
class Kept782Activity : FragmentActivity() {
    private lateinit var root: BakeNativeRootView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        root = BakeNativeRootView(this)
        setContentView(root)
        root.installScreenStack(this)
        root.loadBundleFromAssets("react/screen-stack", 0f, 0f)
        if (intent.getBooleanExtra("kept", false)) {
            onBackPressedDispatcher.addCallback(this) {
                if (!root.handleBackPress()) finishAfterTransition()
            }
        }
    }

    override fun onDestroy() {
        root.destroy()
        super.onDestroy()
    }
}
