package com.bakenative

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Bundle
import android.os.Debug
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import kotlin.math.roundToInt

internal object Probe514 {
    var validate = false
    var checkRanges: ((BakeText) -> Unit)? = null
    var measured = 0
    var afterMeasure = 0
    var finalPrepare = 0
    var different = 0
    var applied = 0
    fun reset() {
        measured = 0
        afterMeasure = 0
        finalPrepare = 0
        different = 0
        applied = 0
    }
}

/** Private experiment. The release runner opens this activity once per member of a paired block. */
class List514Activity : Activity() {
    private val density get() = resources.displayMetrics.density
    private val clock get() = SystemClock.elapsedRealtimeNanos()
    private fun live() = Debug.getNativeHeapAllocatedSize()
    private fun managed() = Runtime.getRuntime().let { it.totalMemory() - it.freeMemory() }
    private fun allocated() = Debug.getRuntimeStat("art.gc.bytes-allocated")?.toLongOrNull() ?: -1L

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val result = TextView(this)
        setContentView(result)
        result.post {
            val output = runCatching {
                if (intent.getBooleanExtra("alloc", false)) {
                    return@runCatching "ALLOC514 " + intent.getStringExtra("run") + " " + allocations514() + " END514"
                }
                val source = assets.open("list514.js").bufferedReader().use { it.readText() }
                val rotation = intent.getStringExtra("rotation")!!.toInt()
                Probe514.validate = intent.getBooleanExtra("validate", false)
                if (Probe514.validate) checkSnapping()
                val parts = (0..2).map { sample((rotation + it) % 3, source) }
                "LIST514 " + intent.getStringExtra("run") + " " + parts.joinToString(" ") + " END514"
            }.getOrElse { "FAILED514 " + it.stackTraceToString() }
            val label = TextView(this)
            label.text = output
            label.contentDescription = output
            setContentView(label)
        }
    }

    internal fun findList(v: View): BakeRecyclerList? {
        if (v is BakeRecyclerList) return v
        if (v is ViewGroup) for (i in 0 until v.childCount) {
            findList(v.getChildAt(i))?.let { return it }
        }
        return null
    }

    private fun checkSnapping() {
        val root = BakeNativeRootView(this)
        setContentView(root)
        try {
            root.loadBundle(null, assets.open("edge514.js").use { it.readBytes() }, 320f, 640f)
            val node = root.host.handlerBindings.keys.first()
            fun change(type: String, value: Float) {
                check(root.jniDispatchEvent(root.nativeHandle, node, type, value.toDouble(), null))
                root.measure(View.MeasureSpec.makeMeasureSpec((320 * density).roundToInt(), View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec((640 * density).roundToInt(), View.MeasureSpec.EXACTLY))
                root.layout(0, 0, root.measuredWidth, root.measuredHeight)
            }
            fun label(v: View): BakeText? {
                if (v is BakeText) return v
                if (v is ViewGroup) for (i in 0 until v.childCount) {
                    label(v.getChildAt(i))?.let { return it }
                }
                return null
            }
            change("x514", 0f)
            val text = checkNotNull(label(root))
            var advance = 0f
            for (i in 0..63) {
                change("size514", 16f + i / 32f)
                advance = text.paint.measureText("after a forced break")
                if (advance % 1f in 0.4f..0.8f) break
            }
            check(advance % 1f in 0.4f..0.8f)
            change("width514", kotlin.math.ceil(advance * 64f) / (64f * density))
            var shrank = false
            var grew = false
            fun lines() = text.inlineFragments.maxOfOrNull { it.line + 1 } ?: text.dumpLineCount()
            for (i in 0..15) {
                change("x514", i / (16f * density))
                shrank = shrank || text.width < advance
                grew = grew || text.width > advance
                check(lines() == 2) { "unexpected lines at $i, width=$advance vs " + text.width }
                val bitmap = Bitmap.createBitmap(text.width, (48 * density).roundToInt(), Bitmap.Config.ARGB_8888)
                bitmap.eraseColor(android.graphics.Color.WHITE)
                text.draw(Canvas(bitmap))
                check((bitmap.height / 2 until bitmap.height).any { y ->
                    (bitmap.width * 7 / 8 until bitmap.width).any { x ->
                        android.graphics.Color.red(bitmap.getPixel(x, y)) < 160
                    }
                }) { "missing last word" }
                bitmap.recycle()
            }
            check(shrank && grew)
            Probe514.checkRanges?.invoke(text)
            change("width514", advance / density - 20f)
            check(lines() >= 3) { "genuinely narrower label did not wrap" }
        } finally {
            root.destroy()
        }
    }

    private fun sample(script: Int, source: String): String {
        val w = (320 * density).roundToInt()
        val h = (640 * density).roundToInt()
        val image = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(image)
        val ws = View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY)
        val hs = View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY)
        fun attach(empty: Boolean): Pair<BakeNativeRootView, Long> {
            val data = ("var script514=$script,empty514=$empty;\n" + source).toByteArray()
            val t = clock
            val root = BakeNativeRootView(this)
            setContentView(root)
            root.loadBundle(null, data, 320f, 640f)
            root.startHermesIfNeeded()
            root.measure(ws, hs)
            root.layout(0, 0, w, h)
            root.draw(canvas)
            return root to (clock - t)
        }
        Probe514.reset()
        val (root, mount) = attach(false)
        try {
            val list = checkNotNull(findList(root))
            val node = root.host.handlerBindings.keys.first()
            fun dispatch(name: String) {
                check(root.jniDispatchEvent(root.nativeHandle, node, name, 0.0, null)) { name }
            }
            dispatch("mounted514")
            val counts = listOf(Probe514.measured, Probe514.finalPrepare, Probe514.afterMeasure)
            if (Probe514.validate) {
                dispatch("change514")
                dispatch("idle514")
                repeat(128) {
                    list.scrollBy(0, (48 * density).roundToInt())
                    list.draw(canvas)
                }
                dispatch("checked514")
                return "$script=" + (counts + Probe514.different).joinToString(",")
            }
            val rows = mutableListOf<Long>(mount)
            fun phase(name: String, action: () -> Unit) {
                repeat(30) { action() }
                val calls = Probe514.applied
                val measures = Probe514.measured
                val samples = LongArray(200)
                repeat(samples.size) { i ->
                    val t = clock
                    action()
                    samples[i] = clock - t
                }
                if (name == "idle") check(calls == Probe514.applied && measures == Probe514.measured)
                if (name == "edit") check(Probe514.applied - calls == samples.size)
                samples.sort()
                rows.add((samples[99] + samples[100]) / 2)
                rows.add(samples[189])
                val a = allocated()
                val before = live()
                repeat(200) { action() }
                val delta = live() - before
                val b = allocated()
                rows.add(if (a >= 0 && b >= a) (b - a) / 200 else -1L)
                rows.add(delta / 200)
            }
            phase("edit") { dispatch("change514") }
            phase("idle") { dispatch("idle514") }
            val step = (48 * density).roundToInt()
            phase("scroll") {
                list.scrollBy(0, step)
                list.draw(canvas)
            }
            dispatch("checked514")
            check(list.computeVerticalScrollOffset() > step * 100)
            val mismatch = Probe514.different
            fun retained(empty: Boolean): Long {
                Runtime.getRuntime().gc()
                val before = live() + managed()
                val (test, _) = attach(empty)
                Runtime.getRuntime().gc()
                val bytes = live() + managed() - before
                test.destroy()
                return bytes
            }
            val empty = retained(true)
            rows.add((retained(false) - empty) / 24)
            rows.addAll(counts.map { it.toLong() })
            rows.add(mismatch.toLong())
            return "$script=" + rows.joinToString(",")
        } finally {
            root.destroy()
            image.recycle()
        }
    }
}
