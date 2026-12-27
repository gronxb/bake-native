package com.bakenative

import android.app.Activity
import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import org.junit.Assert.assertEquals
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.concurrent.TimeUnit

/** Robolectric keeps no recordings between two pictures on API 28, so FlatPaintRedrawDeviceTest checks that version. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w400dp-h800dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FlatPaintRedrawTest : FlatPaintCases() {
    override fun open(): Activity = Robolectric.buildActivity(Activity::class.java).setup().get()

    override fun main(work: () -> Unit) = work()

    override fun window(activity: Activity): Bitmap {
        val main = shadowOf(Looper.getMainLooper())
        // A scroll asks for its redraw in the next frame.
        main.idleFor(50, TimeUnit.MILLISECONDS)
        val decor = activity.window.decorView
        val bitmap = Bitmap.createBitmap(decor.width, decor.height, Bitmap.Config.ARGB_8888)
        var result = -1
        PixelCopy.request(activity.window, bitmap, { result = it }, Handler(Looper.getMainLooper()))
        main.idle()
        assertEquals("SETUP: a picture of the window", PixelCopy.SUCCESS, result)
        return bitmap
    }
}
