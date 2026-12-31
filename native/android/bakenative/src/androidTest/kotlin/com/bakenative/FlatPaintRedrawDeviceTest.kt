package com.bakenative

import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import android.view.PixelCopy
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** The cases on a real display, from the pixels that the GPU drew. */
class FlatPaintRedrawDeviceTest : FlatPaintCases() {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val thread = HandlerThread("flat paint").apply { start() }
    private var opened: Activity? = null

    override fun open(): Activity = instrumentation.startActivitySync(
        Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    ).also { opened = it }

    @After fun finish() {
        main { opened?.finish() }
        thread.quitSafely()
    }

    override fun main(work: () -> Unit) =
        if (Looper.myLooper() == Looper.getMainLooper()) work() else instrumentation.runOnMainSync(work)

    override fun window(activity: Activity): Bitmap {
        instrumentation.waitForIdleSync()
        // A page that stays as it was has no frame to wait for, and a mark in the window would be a change of its own.
        SystemClock.sleep(300)
        val decor = activity.window.decorView
        val bitmap = Bitmap.createBitmap(decor.width, decor.height, Bitmap.Config.ARGB_8888)
        val done = CountDownLatch(1)
        var result = -1
        PixelCopy.request(activity.window, bitmap, { result = it; done.countDown() }, Handler(thread.looper))
        assertTrue("SETUP: PixelCopy answered", done.await(10, TimeUnit.SECONDS))
        assertEquals("SETUP: a picture of the window", PixelCopy.SUCCESS, result)
        return bitmap
    }
}
