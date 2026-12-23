package com.bakenative

import android.os.Looper
import android.view.View
import android.view.View.MeasureSpec
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.fragment.app.FragmentActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowWebView
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter
import java.util.concurrent.TimeUnit

/** Takes its size as the platform's web view does. Robolectric's own ignores both calls, so it would always be 0 x 0. */
@Implements(WebView::class)
class SizedWebView : ShadowWebView() {
    @Implementation
    fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        ReflectionHelpers.callInstanceMethod<Any?>(
            View::class.java, realView, "setMeasuredDimension",
            int(MeasureSpec.getSize(widthMeasureSpec)), int(MeasureSpec.getSize(heightMeasureSpec)),
        )
    }

    @Implementation
    fun setFrame(left: Int, top: Int, right: Int, bottom: Int): Boolean = Shadow.directlyOn<Boolean, View>(
        realView, View::class.java, "setFrame", int(left), int(top), int(right), int(bottom),
    )

    private fun int(value: Int) = ClassParameter.from(Int::class.javaPrimitiveType!!, value)
}

/**
 * The page in a `<WebView>` fills its box. The core places the box with `layout` alone, and no measure pass of Android
 * reaches what is inside.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 35], qualifiers = "xhdpi", shadows = [SizedWebView::class])
class WebViewSizeTest {
    private val main = shadowOf(Looper.getMainLooper())
    private val activity = Robolectric.buildActivity(FragmentActivity::class.java).setup().get()

    /** Offset and smaller than the window. */
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
    }
    private val screen = BakeView(activity)
    private val box = root.host.createCustomView(9, BakeWebView.CUSTOM_TYPE_ID) as BakeWebView

    init {
        val window = FrameLayout(activity).also { activity.setContentView(it) }
        window.addView(root, FrameLayout.LayoutParams(600, 800).apply { topMargin = 112; leftMargin = 20 })
        root.pageScrollView.addView(screen)
        root.host.setFrame(screen, 0f, 0f, 300f, 400f)
        settle()
    }

    private fun settle() = main.idleFor(1, TimeUnit.SECONDS)
    private fun attach() = screen.addView(box).also { settle() }
    private fun load() = box.applyCustomPayload("""{"html":"<input>"}""").also { settle() }

    private fun frame(widthDp: Float, heightDp: Float) {
        root.host.setFrame(box, 8f, 24f, widthDp, heightDp)
        settle()
    }

    private fun assertPageFills(width: Int, height: Int) {
        assertTrue("SETUP: not in the window", box.isAttachedToWindow)
        assertEquals("SETUP: the box", "$width x $height", "${box.width} x ${box.height}")
        val page = (0 until box.childCount).map { box.getChildAt(it) }.filterIsInstance<WebView>().single()
        assertEquals("the page", "0,0 $width x $height", "${page.left},${page.top} ${page.width} x ${page.height}")
    }

    @Test
    fun thePageFillsABoxThatHasItsSizeAlready() {
        attach()
        frame(280f, 80f)
        load()
        assertPageFills(560, 160)
    }

    @Test
    fun thePageFillsABoxThatGetsItsSizeLater() {
        attach()
        load()
        frame(280f, 80f)
        assertPageFills(560, 160)
    }

    @Test
    fun thePageFillsABoxThatWasReadyBeforeItCameIntoTheWindow() {
        frame(280f, 80f)
        load()
        attach()
        assertPageFills(560, 160)
    }

    @Test
    fun thePageFollowsEveryNewSizeOfItsBox() {
        attach()
        load()
        for ((width, height) in listOf(280f to 80f, 200f to 300f, 280f to 40f)) {
            frame(width, height)
            assertPageFills((width * 2).toInt(), (height * 2).toInt())
        }
    }

    /** The control: without it the tests above could be red because of the stand-in. */
    @Test
    fun thePlatformsViewTakesTheSizeItIsGiven() {
        val page = WebView(activity)
        page.measure(
            MeasureSpec.makeMeasureSpec(560, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(160, MeasureSpec.EXACTLY),
        )
        page.layout(0, 0, page.measuredWidth, page.measuredHeight)
        assertEquals("560 x 160", "${page.width} x ${page.height}")
    }
}
