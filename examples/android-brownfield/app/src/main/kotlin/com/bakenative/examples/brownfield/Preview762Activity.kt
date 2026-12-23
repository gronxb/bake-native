package com.bakenative.examples.brownfield

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentActivity
import com.bakenative.BakeNativeRootView
import com.bakenative.BakeNativeScreen

/** Test only (#762): a root with a screen stack inside a Fragment of the host, primary or not. */
class Preview762Activity : FragmentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val frame = FrameLayout(this).apply { id = View.generateViewId() }
        setContentView(frame)
        val fragment = Preview762Fragment()
        val transaction = supportFragmentManager.beginTransaction().replace(frame.id, fragment)
        if (intent.getBooleanExtra("primary", false)) transaction.setPrimaryNavigationFragment(fragment)
        transaction.commitNow()
    }
}

class Preview762Fragment : Fragment() {
    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, state: Bundle?): View {
        val root = BakeNativeRootView(requireContext())
        BakeNativeScreen.installStack(requireActivity(), root)
        val metrics = resources.displayMetrics
        root.loadBundleFromAssets(
            "react/screen-stack", metrics.widthPixels / metrics.density, metrics.heightPixels / metrics.density,
        )
        return root
    }
}
