package com.bakenative

import android.app.Activity
import android.content.Context
import android.os.Looper
import android.view.View
import android.widget.FrameLayout
import com.bakenative.batch.HostNodeKind
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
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

    companion object {
        var createViews: (() -> Unit)? = null
    }
}

/** A native view whose child has a height of its own, as a label or a Compose view has. */
private class GrowingWidget(context: Context) : FrameLayout(context) {
    var childHeight = 40
    var measures = 0
    var layouts = 0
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
    }

    fun grow(height: Int) {
        childHeight = height
        child.requestLayout()
    }
}

/**
 * `requestLayout()` goes up only while the parent has no request pending. A view on the way that keeps
 * its request after everything came to rest stops every later one of a native view inside it.
 *
 * The root has a fixed size and is smaller than the window. "Waits" is a load with 0 x 0.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [34],
    qualifiers = "xhdpi",
    shadows = [ShadowRootWithViews::class],
    instrumentedPackages = ["com.bakenative"],
)
class NativeChildLayoutRequestTest {
    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    private val activity = controller.get()
    private lateinit var root: BakeNativeRootView
    private lateinit var widget: GrowingWidget

    private fun show(widthDp: Float, heightDp: Float) {
        val typeId = BakeNativeCustomViewRegistry.typeIdFor(NAME)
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
        ShadowRootWithViews.createViews = {
            val views = root.host.batchRegistry
            views.commit {
                views.createView(2L, HostNodeKind.Custom, typeId)
                views.insertChild(1L, 2L, 0)
                views.setFrame(2L, 0f, 0f, 200f, 100f)
            }
        }
        val slot = FrameLayout(activity)
        slot.addView(root, FrameLayout.LayoutParams(420, 260).apply { topMargin = 60 })
        activity.setContentView(slot)
        root.loadBundle(ByteArray(1), ByteArray(1), widthDp, heightDp)
        rest()
        assertEquals("size of the root", 420 to 260, root.width to root.height)
        assertEquals("height of the child at first", 40, widget.child.height)
    }

    private fun rest() {
        shadowOf(Looper.getMainLooper()).idle()
        assertFalse("the window rests", activity.window.decorView.isLayoutRequested)
    }

    /** The views from the widget's child up to the window that hold a request. */
    private fun assertReachesTheWindow(which: String) {
        val kept = generateSequence<View>(widget.child) { it.parent as? View }
            .filter { it.isLayoutRequested }.map { it.javaClass.simpleName }.toList()
        assertEquals("$which: views that hold a request while the window rests", emptyList<String>(), kept)
        widget.grow(widget.childHeight + 40)
        assertTrue("$which: the window has the request", activity.window.decorView.isLayoutRequested)
        rest()
    }

    private fun assertIsMeasuredAndLaidOut() {
        widget.measures = 0
        widget.layouts = 0
        widget.grow(80)
        rest()
        val seen = "measures ${widget.measures > 0}, layouts ${widget.layouts > 0}, height ${widget.child.height}"
        assertEquals("measures true, layouts true, height 80", seen)
    }

    @After
    fun tearDown() {
        ShadowRootWithViews.createViews = null
        BakeNativeCustomViewRegistry.unregister(NAME)
        if (::root.isInitialized) {
            root.nativeHandle = 0L
            root.destroy()
        }
        controller.pause().stop().destroy()
    }

    @Test
    fun theFirstRequestReachesTheWindowAfterALoadThatWaits() {
        show(0f, 0f)
        assertReachesTheWindow("first")
    }

    @Test
    fun theFirstRequestReachesTheWindowAfterALoadOfAKnownSize() {
        show(210f, 130f)
        assertReachesTheWindow("first")
    }

    @Test
    fun theSecondRequestReachesTheWindowAfterALoadOfAKnownSize() {
        show(210f, 130f)
        assertReachesTheWindow("first")
        assertReachesTheWindow("second")
    }

    @Test
    fun theViewIsMeasuredAndLaidOutAfterALoadThatWaits() {
        show(0f, 0f)
        assertIsMeasuredAndLaidOut()
    }

    @Test
    fun theViewIsMeasuredAndLaidOutAfterALoadOfAKnownSize() {
        show(210f, 130f)
        assertIsMeasuredAndLaidOut()
    }

    private companion object {
        const val NAME = "GrowingWidget"
    }
}
