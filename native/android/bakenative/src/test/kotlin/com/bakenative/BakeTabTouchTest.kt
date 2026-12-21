package com.bakenative

import android.os.Looper
import android.view.MotionEvent
import android.widget.FrameLayout
import androidx.fragment.app.FragmentActivity
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeTabTouchTest {
    @Test
    fun initialPageReceivesTapsUntilTheFragmentHostHasContent() {
        val activity = Robolectric.buildActivity(FragmentActivity::class.java).setup().get()
        val root = FrameLayout(activity).also { activity.setContentView(it) }
        val slot = BakeView(activity).also { root.addView(it) }
        val page = BakeView(activity).also { slot.addView(it) }
        val views = mapOf("bn-tab-places" to slot, "bn-root-places" to page)
        val stack = BakeScreenStack(activity, root, views::get, popped = {})
        val clicks = mutableListOf<String>()
        page.setOnClickListener { clicks.add("places") }
        stack.call("stack", listOf("places", "activate"))
        slot.applyFrame(0, 0, 360, 640)
        page.applyFrame(0, 0, 360, 640)
        val host = activity.supportFragmentManager.primaryNavigationFragment!!.requireView() as BakeView
        assertEquals(360, host.width)

        fun tap() {
            for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
                val event = MotionEvent.obtain(100L, 100L, action, 80f, 80f, 0)
                try {
                    slot.dispatchTouchEvent(event)
                } finally {
                    event.recycle()
                }
            }
            shadowOf(Looper.getMainLooper()).idle()
        }

        tap()
        assertEquals(listOf("places"), clicks)
        val detail = BakeView(activity).also { host.addView(it) }
        detail.applyFrame(0, 0, 360, 640)
        detail.setOnClickListener { clicks.add("museum") }
        tap()
        assertEquals(listOf("places", "museum"), clicks)
    }
}
