package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Debug
import android.view.View
import kotlin.math.roundToInt

// Calls into the separately built Rust allocator. Only primitives cross JNI.
private external fun counter514(op: Int): Long

// Separate launch. ART counters are process-wide; the two heap sizes are live deltas only.
// The control includes the dispatch, draw and counter overhead, with no commit.
internal fun List514Activity.allocations514(): String {
    val density = resources.displayMetrics.density
    val w = (320 * density).roundToInt()
    val h = (640 * density).roundToInt()
    val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val ws = View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY)
    val hs = View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY)
    val step = (48 * density).roundToInt()
    val runtime = Runtime.getRuntime()
    fun used() = runtime.totalMemory() - runtime.freeMemory()
    fun art(key: String) = Debug.getRuntimeStat(key)?.toLongOrNull() ?: -1L
    fun delta(before: Long, after: Long) = if (before >= 0 && after >= before) after - before else -1L
    var hooks = -1L
    fun sample(name: String): String {
        val row = name == "row"
        val five = name == "five"
        val event = when (name) {
            "control" -> "control514"
            "idle" -> "idle514"
            else -> "change514"
        }
        val file = if (row) "list514.js" else "alloc514.js"
        val source = "var script514=0,empty514=false,five514=$five;\n" +
            assets.open(file).bufferedReader().use { it.readText() }
        Probe514.reset()
        val root = BakeNativeRootView(this)
        setContentView(root)
        try {
            root.loadBundle(null, source.toByteArray(), 320f, 640f)
            root.startHermesIfNeeded()
            fun draw() {
                root.measure(ws, hs)
                root.layout(0, 0, w, h)
                root.draw(canvas)
            }
            draw()
            val node = root.host.handlerBindings.keys.first()
            val list = if (row) checkNotNull(findList(root)) else null
            fun dispatch(type: String) {
                check(root.jniDispatchEvent(root.nativeHandle, node, type, 0.0, null))
            }
            fun stepOnce() {
                if (list != null) list.scrollBy(0, step) else dispatch(event)
                draw()
            }
            if (hooks < 0) {
                hooks = counter514(0)
                check(hooks >= 0) { "Rust alloc/realloc/alloc_zeroed self-test failed" }
            }
            repeat(16) { stepOnce() }
            val calls = Probe514.applied
            val measures = Probe514.measured
            val bytes = art("art.gc.bytes-allocated")
            val objects = art("art.gc.objects-allocated")
            val native = Debug.getNativeHeapAllocatedSize()
            val heap = used()
            val iterations = 128
            counter514(1)
            try {
                repeat(iterations) { stepOnce() }
            } finally {
                counter514(2)
            }
            val managedDelta = used() - heap
            val nativeDelta = Debug.getNativeHeapAllocatedSize() - native
            val objectDelta = delta(objects, art("art.gc.objects-allocated"))
            val byteDelta = delta(bytes, art("art.gc.bytes-allocated"))
            val edits = Probe514.applied - calls
            val measured = Probe514.measured - measures
            when (name) {
                "control", "idle" -> check(edits == 0 && measured == 0)
                "row" -> {
                    dispatch("checked514")
                    check(edits > 0)
                }
                else -> check(edits == iterations)
            }
            val rustBytes = counter514(3)
            val rustCalls = counter514(4)
            val libcBytes = counter514(5)
            val libcCalls = counter514(6)
            return "$name=$iterations,$edits,$measured,$byteDelta,$objectDelta,$managedDelta,$nativeDelta,-1," +
                "$hooks,$rustBytes,$rustCalls,$libcBytes,$libcCalls"
        } finally {
            root.destroy()
        }
    }
    return try {
        listOf("control", "idle", "short", "five", "row").joinToString(" ") { sample(it) }
    } finally {
        if (hooks >= 0) counter514(7)
        bitmap.recycle()
    }
}
