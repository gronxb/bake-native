package com.bakenative

import android.app.Activity
import android.content.Context
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import com.bakenative.batch.AndroidBatchRegistry
import com.bakenative.batch.HostNodeKind
import java.time.Duration
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowViewGroup

/** Stands in for the JNI library. Loading the bundle creates the views of its first screen. */
@Implements(BakeNativeRootView::class, isInAndroidSdk = false)
class ShadowRootWithViews : ShadowViewGroup() {
    @Implementation
    fun nativeLoadBaked(handle: Long, baked: ByteArray, hbc: ByteArray?): Int {
        createViews?.invoke()
        return 0
    }

    @Implementation
    fun nativeCommit(handle: Long, wDp: Float, hDp: Float, dpr: Float): LongArray? {
        commits++
        return null
    }

    companion object {
        var createViews: (() -> Unit)? = null
        var commits = 0
    }
}

/** A native view whose child has a height of its own, as a label or a Compose view has. */
internal class GrowingWidget(context: Context) : FrameLayout(context) {
    var childHeight = 40
    var measures = 0
    var layouts = 0

    /** Runs inside its own layout. */
    var duringLayout: (() -> Unit)? = null
    val child = object : View(context) {
        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) =
            setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), childHeight)
    }

    init {
        addView(child, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        measures++
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        layouts++
        super.onLayout(changed, left, top, right, bottom)
        duringLayout?.invoke()
    }

    fun grow(height: Int) {
        childHeight = height
        child.requestLayout()
    }

    fun startCounting() {
        measures = 0
        layouts = 0
    }

    /** Everything a user of the view can see of its layout, and what it cost. */
    fun seen() = "$width x $height, child ${child.height}, measures $measures, layouts $layouts"
}

/** A page with native views, in a root of a fixed size that is smaller than the window and not at its top. */
abstract class NativeChildTest {
    protected val controller = Robolectric.buildActivity(Activity::class.java).setup()
    protected val activity: Activity = controller.get()
    protected lateinit var root: BakeNativeRootView
    internal lateinit var widget: GrowingWidget
    protected val typeId = BakeNativeCustomViewRegistry.typeIdFor(NAME)

    internal val views: AndroidBatchRegistry get() = root.host.batchRegistry
    internal val box: ViewGroup get() = views.lookup(BOX) as ViewGroup

    /** [createViews] runs in one commit of the engine. */
    internal fun create(createViews: () -> Unit = ::createBox) {
        BakeNativeCustomViewRegistry.register(object : NativeView<GrowingWidget> {
            override fun definition() = ViewDefinition<GrowingWidget> {
                Name(NAME)
                View { context -> GrowingWidget(context).also { widget = it } }
            }
        })
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.holdHydration = true
        root.nativeHandle = 1L
        ShadowRootWithViews.createViews = { views.commit(createViews) }
    }

    protected fun load(widthDp: Float = 210f, heightDp: Float = 130f) =
        root.loadBundle(ByteArray(1), ByteArray(1), widthDp, heightDp)

    protected fun createBox() {
        views.createView(BOX, HostNodeKind.Custom, typeId)
        views.insertChild(1L, BOX, 0)
        views.setFrame(BOX, 0f, 0f, 200f, 100f)
    }

    /** [sibling] is a view of the host beside the root. */
    protected fun attach(sibling: View? = null) {
        val slot = FrameLayout(activity)
        slot.addView(root, FrameLayout.LayoutParams(420, 260).apply { topMargin = 60 })
        sibling?.let { slot.addView(it, FrameLayout.LayoutParams(100, 50)) }
        activity.setContentView(slot)
    }

    protected fun show(widthDp: Float, heightDp: Float) {
        create()
        attach()
        load(widthDp, heightDp)
        rest()
        assertEquals("size of the root", 420 to 260, root.width to root.height)
        assertEquals("height of the child at first", 40, widget.child.height)
    }

    /** Lets every frame run that is asked for. */
    protected fun rest() {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(200))
        assertFalse("the window rests", activity.window.decorView.isLayoutRequested)
    }

    /** The end of a frame, right before it is drawn. */
    protected fun runPreDraw(window: View = activity.window.decorView) =
        assertFalse("the frame is drawn", window.viewTreeObserver.dispatchOnPreDraw())

    @After
    fun tearDown() {
        ShadowRootWithViews.createViews = null
        ShadowRootWithViews.commits = 0
        BakeNativeCustomViewRegistry.unregister(NAME)
        if (::root.isInitialized) {
            root.dismissModalDialog(clearNativeViewport = false)
            root.nativeHandle = 0L
            root.destroy()
        }
        controller.pause().stop().destroy()
    }

    protected companion object {
        const val NAME = "GrowingWidget"
        const val BOX = 2L
        const val OTHER = 3L
        const val LIST = 4L
        const val HOLDER = 5L
    }
}
