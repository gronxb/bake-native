package com.bakenative

import android.view.View
import android.widget.FrameLayout
import com.bakenative.batch.HostNodeKind
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Views of `register(name) { context -> … }`. The engine sets their place, and a ViewGroup needs a measure too. */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "xhdpi",
    shadows = [ShadowRootWithViews::class],
    instrumentedPackages = ["com.bakenative"],
)
class FactoryViewLayoutTest : NativeChildTest() {
    private lateinit var group: FrameLayout
    private var measuredWithoutWindow = false

    private fun createGroup() {
        val id = BakeNativeCustomViewRegistry.typeIdFor(GROUP)
        BakeNativeCustomViewRegistry.register(GROUP) { context ->
            object : FrameLayout(context) {
                override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                    if (!isAttachedToWindow) measuredWithoutWindow = true
                    super.onMeasure(widthMeasureSpec, heightMeasureSpec)
                }
            }.also {
                it.addView(View(context), FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, 40))
                group = it
            }
        }
        create {
            views.createView(BOX, HostNodeKind.Custom, id)
            views.insertChild(1L, BOX, 0)
            views.setFrame(BOX, 0f, 0f, 200f, 100f)
        }
    }

    private fun assertChild(width: Int) {
        val child = group.getChildAt(0)
        assertEquals("$width x 40", "${child.width} x ${child.height}")
        assertEquals("measured without a window", false, measuredWithoutWindow)
    }

    @After
    fun unregister() = BakeNativeCustomViewRegistry.unregister(GROUP)

    @Test
    fun itsChildrenHaveASize() {
        createGroup()
        attach()
        load()
        assertChild(400)
        views.commit { views.setFrame(BOX, 0f, 0f, 150f, 100f) }
        assertChild(300)
    }

    @Test
    fun itsChildrenHaveASizeWhenTheRootLoadsBeforeItIsAttached() {
        createGroup()
        load()
        attach()
        rest()
        assertChild(400)
    }

    private companion object {
        const val GROUP = "PlainGroup"
    }
}
