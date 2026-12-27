package com.bakenative

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.ColorDrawable
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.PixelCopy
import android.view.View
import android.view.ViewTreeObserver
import android.view.Window
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Private evidence for the launch fixture only. Sample once, without waiting for a particular color. */
internal class LaunchCapture(private val root: View) {
    // A second reference in the same surface, away from the five background samples.
    // White blended over this swatch barely changes red, unlike a constant RGB offset.
    private val swatch = ColorDrawable(Color.rgb(224, 160, 64)).apply { setBounds(80, 80, 112, 112) }
    private var draws = 0
    @Volatile private var frame = "no draw"
    private val observer = ViewTreeObserver.OnDrawListener {
        draws++
        frame = "draw=$draws drawingTimeMs=${root.drawingTime} drawNs=${System.nanoTime()}"
    }

    init {
        root.post { root.overlay.add(swatch) }
        root.viewTreeObserver.addOnDrawListener(observer)
    }

    fun remove() {
        root.viewTreeObserver.removeOnDrawListener(observer)
        root.overlay.remove(swatch)
    }

    fun picture(w: AfterRunWindows, window: Window, verify: (Bitmap) -> Unit) {
        val (box, decor) = w.main { root.afterRunFrame() to window.decorView.afterRunFrame() }
        val copy = Bitmap.createBitmap(decor.width(), decor.height(), Bitmap.Config.ARGB_8888)
        val handler = Handler(Looper.getMainLooper())
        val ready = CountDownLatch(1)
        var status = -1
        var copyEnd = 0L
        val automation = w.instrumentation.uiAutomation
        val before = frame
        val copyStart = System.nanoTime()
        PixelCopy.request(window, copy, { result ->
            status = result
            copyEnd = System.nanoTime()
            ready.countDown()
        }, handler)
        val screenStart = System.nanoTime()
        val screen = checkNotNull(automation.takeScreenshot())
        val screenEnd = System.nanoTime()
        val after = frame
        try {
            val layerStart = System.nanoTime()
            val layers = w.shell("dumpsys SurfaceFlinger --list")
            val layerEnd = System.nanoTime()
            val copied = ready.await(5, TimeUnit.SECONDS)
            val dir = File(root.context.filesDir, "launch-probe")
            check(dir.mkdirs() || dir.isDirectory)
            File(dir, "layers.txt").writeText(layers)
            save(dir, "screen", screen)
            if (copied && status == PixelCopy.SUCCESS) save(dir, "window", copy)
            val report = buildString {
                appendLine("before $before, after $after, uptimeMs=${SystemClock.uptimeMillis()}")
                appendLine("windowNs=$copyStart..$copyEnd status=$status screenNs=$screenStart..$screenEnd layersNs=$layerStart..$layerEnd")
                appendLine("root=$box decor=$decor background=#121416 control=#E0A040")
                appendLine(samples("screen", screen, box))
                if (copied && status == PixelCopy.SUCCESS) {
                    val local = Rect(box).apply { offset(-decor.left, -decor.top) }
                    appendLine(samples("window", copy, local))
                }
            }
            File(dir, "samples.txt").writeText(report)
            Log.i("LaunchProbe", report)
            verify(screen)
            check(copied && status == PixelCopy.SUCCESS) { "PixelCopy failed: status=$status" }
            check(layers.isNotBlank()) { "SurfaceFlinger layer list missing" }
        } finally {
            screen.recycle()
            if (ready.count == 0L) copy.recycle()
        }
    }

    private fun samples(name: String, image: Bitmap, box: Rect): String = buildString {
        append("$name ${image.width}x${image.height} config=${image.config} colorSpace=${image.colorSpace}")
        fun point(label: String, x: Int, y: Int) {
            val argb = image.getPixel(x, y).toUInt().toString(16).padStart(8, '0')
            append(" $label($x,$y)=#$argb")
        }
        point("center", box.centerX(), box.centerY())
        val l = box.left + 16
        val t = box.top + 16
        val r = box.right - 17
        val b = box.bottom - 17
        point("tl", l, t)
        point("tr", r, t)
        point("bl", l, b)
        point("br", r, b)
        point("control", box.left + 96, box.top + 96)
    }

    private fun save(dir: File, name: String, image: Bitmap) {
        File(dir, "$name.png").outputStream().use { out ->
            check(image.compress(Bitmap.CompressFormat.PNG, 100, out)) { "Could not save $name" }
        }
    }
}
