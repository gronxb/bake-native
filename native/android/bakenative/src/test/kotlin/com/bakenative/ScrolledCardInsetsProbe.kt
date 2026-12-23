package com.bakenative

import android.graphics.Insets
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.LinearLayout
import android.widget.ScrollView
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.node.RootForTest
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers
import java.time.Duration

internal class ProbeActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        setTheme(android.R.style.Theme_DeviceDefault_NoActionBar)
        super.onCreate(savedInstanceState)
        window.setDecorFitsSystemWindows(false)
    }
}

/**
 * A measurement for #722 C, not a test of a promise: what one second of scrolling costs a 200dp card
 * that passes under a 24dp status bar, at 1dp a frame. It fails only when the page is not as described.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [34],
    qualifiers = "w360dp-h640dp-xhdpi",
    shadows = [ShadowNativeRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
class ScrolledCardInsetsProbe {
    private val controller = Robolectric.buildActivity(ProbeActivity::class.java).setup()
    private val activity = controller.get()
    private val decor = activity.window.decorView
    private val bars = WindowInsets.Builder()
        .setInsets(WindowInsets.Type.statusBars(), Insets.of(0, BAR, 0, 0))
        .setInsets(WindowInsets.Type.navigationBars(), Insets.of(0, 0, 0, 96))
        .build()
    private var dispatches = 0
    private var layouts = 0
    private lateinit var root: BakeNativeRootView

    private fun createRoot() {
        NativeCalls.reset()
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        root.hermesStarted = true
        root.setOnApplyWindowInsetsListener { view, insets ->
            dispatches++
            view.onApplyWindowInsets(insets)
        }
        root.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> layouts++ }
        decor.setOnApplyWindowInsetsListener { _, _ -> bars }
    }

    private fun composeRoot(view: View): RootForTest? = when (view) {
        is RootForTest -> view
        is ViewGroup -> (0 until view.childCount).firstNotNullOfOrNull { composeRoot(view.getChildAt(it)) }
        else -> null
    }

    /**
     * One frame of the window. Robolectric has no bars of its own, so `rootWindowInsets` gets ours, and
     * it draws nothing. Compose lays a scrolled page out when it draws, so that step is run by hand,
     * after the views' layout as in a real frame.
     */
    private fun frame() {
        val window = ReflectionHelpers.callInstanceMethod<Any>(decor, "getViewRootImpl")
        ReflectionHelpers.setField(window, "mLastWindowInsets", bars)
        Snapshot.sendApplyNotifications()
        shadowOf(activity.mainLooper).idleFor(Duration.ofMillis(16))
        composeRoot(decor)?.measureAndLayoutForTest()
    }

    private fun top() = IntArray(2).also { root.getLocationInWindow(it) }[1]

    private fun measure(name: String, scrollBy: (Int) -> Unit) {
        decor.requestApplyInsets()
        repeat(10) { frame() }
        // The edge that meets the bar starts 5dp below it: first the card's top, then its bottom.
        for ((part, start) in listOf("goes under" to BAR + 10, "comes out" to BAR + 10 - CARD, "middle" to 500)) {
            scrollBy(top() - start)
            repeat(10) { frame() }
            assertEquals("$name $part: start", start, top())
            assertEquals("bars of the window", BAR, root.rootWindowInsets.getInsets(WindowInsets.Type.statusBars()).top)
            assertEquals("size of the card", CARD, root.height)
            NativeCalls.take()
            dispatches = 0
            layouts = 0
            var framesWithCommit = 0
            val pages = mutableListOf<Float>()
            repeat(FRAMES) {
                val before = NativeCalls.log.count { it.startsWith("commit") }
                scrollBy(STEP)
                frame()
                if (NativeCalls.log.count { it.startsWith("commit") } > before) framesWithCommit++
                pages.add(root.viewportDpForTest.second)
            }
            assertEquals("$name $part: end", start - FRAMES * STEP, top())
            fun calls(name: String) = NativeCalls.log.count { it.startsWith(name) }
            println(
                "PROBE $name | $part | frames=$FRAMES dispatches=$dispatches layouts=$layouts commits=${calls("commit")} " +
                    "framesWithCommit=$framesWithCommit resize=${calls("resize")} safeArea=${calls("safeArea")} " +
                    "pageDp=${pages.distinct()}",
            )
        }
    }

    @After
    fun tearDown() {
        root.nativeHandle = 0L
        root.destroy()
        controller.pause().stop().destroy()
        NativeCalls.reset()
    }

    @Test
    fun compose() {
        createRoot()
        val scroll = ScrollState(0)
        activity.setContent {
            Column(Modifier.fillMaxSize().verticalScroll(scroll)) {
                Spacer(Modifier.height(700.dp))
                AndroidView(factory = { root }, modifier = Modifier.fillMaxWidth().height((CARD / 2).dp))
                Spacer(Modifier.height(1500.dp))
            }
        }
        measure("compose") { scroll.dispatchRawDelta(it.toFloat()) }
    }

    @Test
    fun views() {
        createRoot()
        val column = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        fun add(view: View, height: Int) =
            column.addView(view, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, height))
        add(View(activity), 1400)
        add(root, CARD)
        add(View(activity), 3000)
        val scroll = ScrollView(activity).apply { addView(column) }
        activity.setContentView(scroll)
        measure("views") { scroll.scrollBy(0, it) }
    }

    private companion object {
        const val BAR = 48
        const val CARD = 400
        const val STEP = 2
        const val FRAMES = 60
    }
}
