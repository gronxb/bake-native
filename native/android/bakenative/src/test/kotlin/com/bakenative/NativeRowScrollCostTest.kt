package com.bakenative

import android.app.Activity
import android.content.Context
import android.os.Build
import android.os.Looper
import android.view.View
import android.view.ViewTreeObserver
import android.widget.FrameLayout
import androidx.recyclerview.widget.RecyclerView
import com.bakenative.batch.HostNodeKind
import com.sun.management.ThreadMXBean
import java.lang.management.ManagementFactory
import java.time.Duration
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.annotation.RealObject
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowViewGroup
import org.robolectric.util.ReflectionHelpers.ClassParameter

/** Counts how often the root is measured. */
@Implements(BakeNativeRootView::class, isInAndroidSdk = false)
class ShadowMeasuredRoot : ShadowRootWithFirstScreen() {
    @RealObject
    private lateinit var root: BakeNativeRootView

    @Implementation
    fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        measures++
        Shadow.directlyOn<Any?, BakeNativeRootView>(
            root,
            BakeNativeRootView::class.java,
            "onMeasure",
            ClassParameter.from(Int::class.java, widthMeasureSpec),
            ClassParameter.from(Int::class.java, heightMeasureSpec),
        )
    }

    companion object {
        var measures = 0
    }
}

/** Counts how often the list is measured. */
@Implements(RecyclerView::class, isInAndroidSdk = false)
class ShadowMeasuredList : ShadowViewGroup() {
    @RealObject
    private lateinit var list: RecyclerView

    @Implementation
    fun onMeasure(widthSpec: Int, heightSpec: Int) {
        measures++
        Shadow.directlyOn<Any?, RecyclerView>(
            list,
            RecyclerView::class.java,
            "onMeasure",
            ClassParameter.from(Int::class.java, widthSpec),
            ClassParameter.from(Int::class.java, heightSpec),
        )
    }

    companion object {
        var measures = 0
    }
}

private class CountedWidget(context: Context) : View(context) {
    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        attaches++
    }

    companion object {
        var attaches = 0
    }
}

private data class ScrollCost(
    val attaches: Int,
    val framesWithAttach: Int,
    val windowLayouts: Int,
    val globalLayouts: Int,
    val rootMeasures: Int,
    val listMeasures: Int,
    val scrollBytes: Long,
    val frameBytes: Long,
)

/**
 * A native row is attached again each time a list scrolls it in. That must not lay the window out, and
 * must not measure the list or the root again. Rows without a native view are the reference.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "xhdpi",
    shadows = [ShadowMeasuredRoot::class, ShadowMeasuredList::class],
    instrumentedPackages = ["com.bakenative", "androidx.recyclerview"],
)
class NativeRowScrollCostTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private val bean = ManagementFactory.getThreadMXBean() as ThreadMXBean
    private val looper = shadowOf(Looper.getMainLooper())

    private fun frame() = looper.idleFor(Duration.ofMillis(16))

    @After
    fun tearDown() {
        ShadowRootWithFirstScreen.createViews = null
        ShadowRootWithModal.reset()
        BakeNativeCustomViewRegistry.unregister(NAME)
    }

    private fun createRoot(activity: Activity): BakeNativeRootView {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.holdHydration = true
        root.nativeHandle = 1L
        return root
    }

    /** A list of 200 rows, 50 dp each, in a viewport of 100 dp. Its rows are of [kind]. */
    private fun fill(root: BakeNativeRootView, kind: HostNodeKind, typeId: Int) {
        val views = root.host.batchRegistry
        views.commit {
            views.createView(LIST, HostNodeKind.List, 0)
            views.insertChild(1L, LIST, 0)
            for (slot in 0 until SLOTS) {
                views.createView(FIRST_ROW + slot, kind, typeId)
                views.insertChild(LIST, FIRST_ROW + slot, slot)
            }
            root.host.setListConfig(views.lookup(LIST)!!, 200, 50f, false)
            views.setFrame(LIST, 0f, 0f, 200f, 100f)
            for (slot in 0 until SLOTS) views.setFrame(FIRST_ROW + slot, 0f, 0f, 200f, 50f)
        }
    }

    /** Scrolls ten screens in [FRAMES] frames. */
    private fun scroll(list: RecyclerView, step: Int): ScrollCost {
        val window = list.rootView
        var windowLayouts = 0
        var globalLayouts = 0
        val onLayout = View.OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> windowLayouts++ }
        val onGlobalLayout = ViewTreeObserver.OnGlobalLayoutListener { globalLayouts++ }
        window.addOnLayoutChangeListener(onLayout)
        window.viewTreeObserver.addOnGlobalLayoutListener(onGlobalLayout)
        CountedWidget.attaches = 0
        ShadowMeasuredRoot.measures = 0
        ShadowMeasuredList.measures = 0
        var framesWithAttach = 0
        var scrollBytes = 0L
        var frameBytes = 0L
        repeat(FRAMES) {
            val before = CountedWidget.attaches
            val start = bean.currentThreadAllocatedBytes
            list.scrollBy(0, step)
            val scrolled = bean.currentThreadAllocatedBytes
            frame()
            frameBytes += bean.currentThreadAllocatedBytes - scrolled
            scrollBytes += scrolled - start
            if (CountedWidget.attaches > before) framesWithAttach++
        }
        window.removeOnLayoutChangeListener(onLayout)
        window.viewTreeObserver.removeOnGlobalLayoutListener(onGlobalLayout)
        return ScrollCost(
            CountedWidget.attaches,
            framesWithAttach,
            windowLayouts,
            globalLayouts,
            ShadowMeasuredRoot.measures,
            ShadowMeasuredList.measures,
            scrollBytes,
            frameBytes,
        )
    }

    private fun measure(label: String, kind: HostNodeKind, typeId: Int): ScrollCost {
        val controller = Robolectric.buildActivity(Activity::class.java).setup()
        val activity = controller.get()
        val root = createRoot(activity)
        try {
            ShadowRootWithFirstScreen.createViews = { fill(root, kind, typeId) }
            // The root is smaller than the window and not at its top.
            val page = FrameLayout(activity)
            page.addView(root, FrameLayout.LayoutParams(420, 260).apply { topMargin = 60 })
            activity.setContentView(page)
            looper.idleFor(Duration.ofMillis(200))
            root.loadBundle(ByteArray(1), ByteArray(1), 210f, 130f)
            looper.idleFor(Duration.ofMillis(200))
            val list = root.host.batchRegistry.lookup(LIST) as RecyclerView
            repeat(WARM_UPS) {
                scroll(list, STEP)
                scroll(list, -STEP)
            }
            val cost = scroll(list, STEP)
            assertEquals("the list scrolled ten screens", FRAMES * STEP, list.computeVerticalScrollOffset())
            println("scroll cost, API ${Build.VERSION.SDK_INT}, $label rows, $FRAMES frames: $cost")
            return cost
        } finally {
            root.nativeHandle = 0L
            root.destroy()
            controller.pause().stop().destroy()
        }
    }

    @Test
    fun scrollingNativeRowsCausesNoLayoutPassAndNoMeasure() {
        val typeId = BakeNativeCustomViewRegistry.typeIdFor(NAME)
        BakeNativeCustomViewRegistry.register(object : NativeView<CountedWidget> {
            override fun definition() = ViewDefinition<CountedWidget> {
                Name(NAME)
                View { context -> CountedWidget(context) }
            }
        })
        val plain = measure("plain", HostNodeKind.View, 0)
        val native = measure("native", HostNodeKind.Custom, typeId)
        assertTrue("native rows were attached while the list scrolled: $native", native.attaches >= 15)
        assertEquals("measures of the list", plain.listMeasures, native.listMeasures)
        assertEquals("measures of the root", plain.rootMeasures, native.rootMeasures)
        assertEquals("layout passes of the window", plain.windowLayouts, native.windowLayouts)
        assertEquals("calls of the global layout listeners", plain.globalLayouts, native.globalLayouts)
    }

    private companion object {
        const val NAME = "CountedWidget"
        const val LIST = 2L
        const val FIRST_ROW = 10L
        const val SLOTS = 6
        const val FRAMES = 50
        const val STEP = 40
        const val WARM_UPS = 10
    }
}
