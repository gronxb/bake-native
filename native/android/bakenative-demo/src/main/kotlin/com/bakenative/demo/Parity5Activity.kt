package com.bakenative.demo

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.MotionEvent
import android.view.WindowInsets
import android.widget.FrameLayout
import com.bakenative.BakeHeaderView
import com.bakenative.BakeNativeRootView
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale
import kotlin.math.roundToInt

/**
 * Signal Engine (`BakeNativeRootView`) parity5 Android test host.
 *
 * Driven over adb by `tests/e2e/parity5/android.e2e.ts`:
 *   am start -W -n com.bakenative.demo/.Parity5Activity --es bundle <dir> --es out <dir>
 *     --es scheme light|dark [--es size WxH] [--ez hold true] [--es font "Bake Parity Sans"]
 *     [--es innerScroll id=x,y;...] [--es tap testid;...]
 */
class Parity5Activity : Activity() {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var view: BakeNativeRootView
    private lateinit var out: File
    private var next: (() -> Unit)? = null
    private val errors = JSONArray()
    private var scheme = "light"
    private var innerScroll: List<Pair<String, FloatArray>> = emptyList()
    private var innerScrolled: JSONObject? = null
    private var taps: List<String> = emptyList()
    private var size: IntArray? = null
    private val opened = JSONObject()
    private var hasBaked = false

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val n = next ?: return
            next = null
            n()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        intent.getStringExtra("bench")?.toIntOrNull()?.let { n ->
            val v = BakeNativeRootView(this).apply { isAppRoot = true }
            setContentView(v)
            v.postDelayed({
                val bench = com.bakenative.BakeBench
                fun median(values: LongArray): Long { values.sort(); return values[values.size / 2] }
                fun allocated() = android.os.Debug.getRuntimeStat("art.gc.bytes-allocated").toLong()
                val out = StringBuilder("BENCH ${packageName.substringAfterLast('.')}")
                for ((scene, name) in listOf(10 to "plain", 11 to "boxes")) {
                    v.benchStep(scene)
                    for (mode in 0..2) {
                        bench.mode = mode
                        repeat(n / 2) { v.benchStep(1) }
                    }
                    bench.mode = 0
                    val total = LongArray(n)
                    val before = allocated()
                    for (i in 0 until n) total[i] = v.benchStep(1)
                    val bytes = (allocated() - before) / n
                    bench.mode = 1
                    val rust = LongArray(n)
                    val kotlin = LongArray(n)
                    for (i in 0 until n) {
                        bench.batch = 0L
                        val t = v.benchStep(1)
                        kotlin[i] = bench.batch
                        rust[i] = t - bench.batch
                    }
                    bench.mode = 2
                    val text = LongArray(n)
                    val paint = LongArray(n)
                    val decode = LongArray(n)
                    for (i in 0 until n) {
                        bench.batch = 0L
                        bench.text = 0L
                        bench.paint = 0L
                        v.benchStep(1)
                        text[i] = bench.text
                        paint[i] = bench.paint
                        decode[i] = bench.batch - bench.text - bench.paint
                    }
                    bench.mode = 0
                    // Each sample: a commit, its first draw, and a second draw without a commit.
                    val draw = LongArray((n / 10).coerceAtLeast(20))
                    val redraw = LongArray(draw.size)
                    val frame = LongArray(draw.size)
                    fun record(picture: android.graphics.Picture): Long {
                        val canvas = picture.beginRecording(v.width, v.height)
                        val t = System.nanoTime()
                        v.draw(canvas)
                        val ns = System.nanoTime() - t
                        picture.endRecording()
                        return ns
                    }
                    for (i in draw.indices) {
                        val commit = v.benchStep(1)
                        draw[i] = record(android.graphics.Picture())
                        frame[i] = commit + draw[i]
                        redraw[i] = record(android.graphics.Picture())
                    }
                    // What those draws recorded, with each of the two texts.
                    for (shot in 1..2) {
                        v.benchStep(1)
                        val picture = android.graphics.Picture()
                        record(picture)
                        val bitmap = android.graphics.Bitmap.createBitmap(v.width, v.height, android.graphics.Bitmap.Config.ARGB_8888)
                        val canvas = android.graphics.Canvas(bitmap)
                        canvas.drawColor(-1)
                        canvas.drawPicture(picture)
                        java.io.File(getExternalFilesDir(null), "$name-$shot.png").outputStream().use {
                            bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
                        }
                        bitmap.recycle()
                    }
                    out.append(" $name.total=${median(total)} $name.rust=${median(rust)} $name.kotlin=${median(kotlin)}")
                    out.append(" $name.text=${median(text)} $name.paint=${median(paint)} $name.decode=${median(decode)}")
                    out.append(" $name.draw=${median(draw)} $name.redraw=${median(redraw)} $name.frame=${median(frame)} $name.bytes=$bytes")
                    v.benchStep(0)
                }
                out.append(" END")
                android.util.Log.i("FullBench", out.toString())
                setContentView(android.widget.TextView(this).apply { text = out; textSize = 14f; setPadding(40, 200, 40, 40); setTextColor(-0x1000000); setBackgroundColor(-1) })
            }, 500)
            return
        }
        val bundleRel = intent.getStringExtra("bundle") ?: return fail("--es bundle <dir> is required")
        val outRel = intent.getStringExtra("out") ?: return fail("--es out <dir> is required")
        val bundle = File(filesDir, bundleRel)
        out = File(filesDir, outRel)
        out.mkdirs()
        out.listFiles()?.forEach { it.delete() }

        scheme = intent.getStringExtra("scheme") ?: "light"
        innerScroll = (intent.getStringExtra("innerScroll") ?: "").split(';').mapNotNull { e ->
            val kv = e.split('=')
            val xy = kv.getOrNull(1)?.split(',')?.mapNotNull { it.toFloatOrNull() }
            if (kv.size == 2 && xy?.size == 2) kv[0] to xy.toFloatArray() else null
        }
        taps = (intent.getStringExtra("tap") ?: "").split(';').filter { it.isNotEmpty() }
        size = intent.getStringExtra("size")?.split('x')?.mapNotNull { it.toIntOrNull() }?.takeIf { it.size == 2 }?.toIntArray()
        val hold = intent.getBooleanExtra("hold", true)
        val family = intent.getStringExtra("font") ?: "Bake Parity Sans"

        val fontsDir = File(bundle, "fonts")
        val fonts = fontsDir.listFiles { f -> f.extension.lowercase() in setOf("ttf", "otf") }.orEmpty()
        if (fonts.isEmpty()) return fail("no fonts in $fontsDir")
        for (f in fonts) {
            val own = f.nameWithoutExtension.substringBefore('-').replace(Regex("(?<=[a-z0-9])(?=[A-Z])"), " ")
            BakeNativeRootView.registerFont(if (own == "Bake Parity Sans") family else own, f)
        }
        BakeNativeRootView.setDefaultFontFamily(family)
        com.bakenative.BakeNativeCustomViewRegistry.register("EnrichedMarkdown") { viewCtx ->
            bakenative.app.enrichedmarkdown.EnrichedMarkdownView(viewCtx)
        }

        val dark = scheme == "dark"
        val localeTag = intent.getStringExtra("locale")?.takeIf { it.isNotBlank() } ?: "en-US"
        val locale = Locale.forLanguageTag(localeTag)
        Locale.setDefault(locale)
        val ctx = ContextThemeWrapper(this, android.R.style.Theme_Material_Light_NoActionBar).apply {
            applyOverrideConfiguration(Configuration().apply {
                setLocale(locale)
                uiMode = Configuration.UI_MODE_TYPE_NORMAL or if (dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
            })
        }
        window.decorView.setBackgroundColor(if (dark) 0xff000000.toInt() else 0xffffffff.toInt())
        val frame = FrameLayout(this)
        frame.setOnApplyWindowInsetsListener { v, insets ->
            val b = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            v.setPadding(b.left, b.top, b.right, b.bottom)
            WindowInsets.CONSUMED
        }

        val hbcFile = File(bundle, "app.hbc")
        if (!hbcFile.isFile) return fail("app.hbc missing in $bundle")
        val bakedFile = listOf(File(bundle, "frame.baked"), File(bundle, "app.baked")).firstOrNull { it.isFile }
        hasBaked = bakedFile != null
        opened.put("frame", bakedFile?.name ?: JSONObject.NULL).put("locale", locale.toLanguageTag())

        view = BakeNativeRootView(ctx).apply {
            isAppRoot = true
            bundleDir = bundle
            headerInHostBar = false
            holdHydration = hold && hasBaked
        }

        val d = resources.displayMetrics.density
        val lp = size?.let { FrameLayout.LayoutParams((it[0] * d).roundToInt(), (it[1] * d).roundToInt()) }
            ?: FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
        lp.gravity = Gravity.TOP or Gravity.START
        frame.addView(view, lp)
        setContentView(frame)

        registerReceiver(receiver, IntentFilter(ACTION_NEXT), RECEIVER_EXPORTED)

        val wantW = size?.get(0)?.toFloat() ?: (resources.displayMetrics.widthPixels / d)
        val wantH = size?.get(1)?.toFloat() ?: (resources.displayMetrics.heightPixels / d)
        val hbcBytes = hbcFile.readBytes()
        val bakedBytes = bakedFile?.readBytes()

        view.loadBundle(bakedBytes, hbcBytes, wantW, wantH)

        view.post {
            val want = size
            val fitW = frame.width - frame.paddingLeft - frame.paddingRight
            val fitH = frame.height - frame.paddingTop - frame.paddingBottom
            if (want != null && (view.width != (want[0] * d).roundToInt() || view.height != (want[1] * d).roundToInt() ||
                    view.width > fitW || view.height > fitH)) {
                fail("view is ${view.width}x${view.height} px, the cell asked for ${want[0]}x${want[1]} dp; ${fitW}x$fitH px fit inside the system bars")
                return@post
            }
            if (hold && hasBaked) {
                main.postDelayed({ snapshotPhase() }, 450)
            } else {
                waitHydrated()
            }
        }
    }

    override fun onDestroy() {
        runCatching { unregisterReceiver(receiver) }
        if (::view.isInitialized) {
            view.destroy()
        }
        super.onDestroy()
    }

    private fun snapshotPhase() {
        if (!view.isSnapshotHeld) {
            return fail("the snapshot is not held (bakedLoaded=${view.metrics.bakedLoaded}, hydrated=${view.isHydrated})")
        }
        write("snapshot.json", base().put("phase", "frame"))
        next = {
            view.hydrate()
            waitHydrated()
        }
    }

    private fun waitHydrated() {
        val end = SystemClock.uptimeMillis() + 30_000
        fun poll() {
            if (view.isHydrated) {
                main.postDelayed({ tapThen(taps) { scrollThenDump() } }, 600)
                return
            }
            if (SystemClock.uptimeMillis() > end) return fail("no hydrated screen after 30 s; errors: $errors")
            main.postDelayed(::poll, 20)
        }
        poll()
    }

    /**
     * Taps each target (`data-testid` or `text:<label>`) in turn as a finger would (a down and an
     * up at its center, through the window), scrolling into view and restoring scroll when needed,
     * letting each settle before the next; then [then].
     */
    private fun tapThen(ids: List<String>, then: () -> Unit) {
        val id = ids.firstOrNull() ?: return then()
        val decor = window.decorView
        val decorAt = IntArray(2).also { decor.getLocationInWindow(it) }
        if (id.startsWith("text:")) {
            val label = id.removePrefix("text:")
            val dump = JSONObject(view.layoutDumpJson())
            val nodes = dump.optJSONArray("nodes") ?: JSONArray()
            var fallback: FloatArray? = null
            var preferred: FloatArray? = null
            for (i in 0 until nodes.length()) {
                val n = nodes.getJSONObject(i)
                val rect = n.optJSONArray("rect") ?: continue
                val w = rect.optDouble(2, 0.0).toFloat()
                val h = rect.optDouble(3, 0.0).toFloat()
                if (w <= 0f || h <= 0f) continue
                val txt = n.optString("text", "").trim()
                if (txt != label) continue
                val pt = floatArrayOf(
                    rect.optDouble(0, 0.0).toFloat() + w / 2f,
                    rect.optDouble(1, 0.0).toFloat() + h / 2f,
                )
                val tag = n.optString("tag", "")
                val role = n.optString("role", "")
                if (tag == "button" || role == "button" || role == "styledButton" || role == "tab" || role == "combobox") {
                    preferred = pt
                    break
                }
                if (fallback == null) fallback = pt
            }
            val pt = preferred ?: fallback ?: return fail("--es tap: no view with text $label")
            val density = resources.displayMetrics.density
            val scrollArr = dump.optJSONArray("scroll")
            val sx0 = scrollArr?.optDouble(0, 0.0)?.toFloat() ?: 0f
            val sy0 = scrollArr?.optDouble(1, 0.0)?.toFloat() ?: 0f
            val vpHDp = view.height / density
            val needScroll = pt[1] < sy0 + 4f || pt[1] > sy0 + vpHDp - 4f
            var curScrollX = sx0
            var curScrollY = sy0
            if (needScroll) {
                val scrolled = view.scrollContainerForTest(null, sx0, (pt[1] - vpHDp / 2f).coerceAtLeast(0f))
                if (scrolled != null) {
                    curScrollX = scrolled[0]
                    curScrollY = scrolled[1]
                }
            }
            val dispatch: () -> Unit = {
                val viewAt = IntArray(2).also { view.getLocationInWindow(it) }
                val x = (viewAt[0] - decorAt[0]) + (pt[0] - curScrollX) * density
                val y = (viewAt[1] - decorAt[1]) + (pt[1] - curScrollY) * density
                val t = SystemClock.uptimeMillis()
                for ((action, time) in listOf(MotionEvent.ACTION_DOWN to t, MotionEvent.ACTION_UP to t + 50)) {
                    val e = MotionEvent.obtain(t, time, action, x, y, 0)
                    decor.dispatchTouchEvent(e)
                    e.recycle()
                }
                if (needScroll) {
                    main.postDelayed({
                        view.scrollContainerForTest(null, sx0, sy0)
                        main.postDelayed({ tapThen(ids.drop(1), then) }, 500)
                    }, 150)
                } else {
                    main.postDelayed({ tapThen(ids.drop(1), then) }, 600)
                }
            }
            if (needScroll) main.postDelayed(dispatch, 200) else dispatch()
            return
        }
        val target = view.transitionSource(id) ?: return fail("--es tap: no view with data-testid $id")
        val at = IntArray(2).also { target.getLocationInWindow(it) }
        val x = (at[0] - decorAt[0] + target.width / 2f)
        val y = (at[1] - decorAt[1] + target.height / 2f)
        val t = SystemClock.uptimeMillis()
        for ((action, time) in listOf(MotionEvent.ACTION_DOWN to t, MotionEvent.ACTION_UP to t + 50)) {
            val e = MotionEvent.obtain(t, time, action, x, y, 0)
            decor.dispatchTouchEvent(e)
            e.recycle()
        }
        main.postDelayed({ tapThen(ids.drop(1), then) }, 600)
    }

    private fun scrollThenDump() {
        if (innerScroll.isEmpty()) return dumpPhase(0)
        val got = JSONObject()
        for ((id, xy) in innerScroll) {
            val o = view.scrollContainerForTest(id.takeIf { it != "root" }, xy[0], xy[1])
                ?: return fail("--es innerScroll: no inner scroll container with data-testid $id")
            got.put(id, JSONArray(listOf(o[0].toDouble(), o[1].toDouble())))
        }
        innerScrolled = got
        main.postDelayed({ dumpPhase(0) }, 600)
    }

    private fun dumpPhase(i: Int) {
        val name = if (i == 0) "hydrated" else "hydrated-again"
        val tree = JSONObject(view.layoutDumpJson())
        val m = view.metrics
        val adopted = m.bakedLoaded && m.viewsCreatedOnAdopt == 0
        val phaseStr = if (m.bakedLoaded) "adopted" else "mounted"
        val launch = JSONObject()
            .put("phase", phaseStr)
            .put("matched", m.adoptedNodes)
            .put("viewsCreated", m.viewsCreatedOnAdopt)
            .put("detail", if (adopted) "adopted" else "bakedLoaded=${m.bakedLoaded} viewsCreatedOnAdopt=${m.viewsCreatedOnAdopt}")
        val diffCount = if (m.bakedLoaded && m.viewsCreatedOnAdopt > 0) m.viewsCreatedOnAdopt else 0
        val adoption = JSONObject()
            .put("visible_differences", diffCount)
            .put("check", if (diffCount > 0) "$diffCount view(s) created during adoption" else "")
            .put("adopted_nodes", m.adoptedNodes)
        val d = base()
            .put("phase", phaseStr)
            .put("tree", tree)
            .put("launch", launch)
            .put("adoption", adoption)
        innerScrolled?.let { d.put("innerScrolled", it) }
        write("$name.json", d)
        next = if (i == 0) {
            { main.postDelayed({ dumpPhase(1) }, 400) }
        } else {
            {
                write("done.json", JSONObject().put("ok", true))
                if (!intent.getBooleanExtra("stay", false)) finish()
            }
        }
    }

    private fun base(): JSONObject {
        val d = resources.displayMetrics.density.toDouble()
        val at = IntArray(2)
        view.getLocationOnScreen(at)
        val insets = view.chromeInsetsPx()
        val topPx = insets[0]
        val tabPx = insets[1]
        val pageH = (view.height - topPx - tabPx).coerceAtLeast(0)
        val o = JSONObject()
            .put("bundle", opened)
            .put("viewport", JSONArray(listOf(r3(view.width / d), r3(pageH / d))))
            .put("scale", d)
            .put("fontScale", r3(resources.configuration.fontScale.toDouble()))
            .put("colorScheme", scheme)
            .put("os", "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}) ${Build.MODEL}")
            .put("window", JSONArray(listOf(r3(view.width / d), r3(view.height / d))))
            .put("screen", JSONArray(listOf(at[0], at[1], view.width, view.height)))
            .put("page", JSONArray(listOf(at[0], at[1] + topPx, view.width, pageH)))
            .put("pageInView", r3(topPx / d))
            .put("errors", errors)
        // Read the pinned view itself so the bar and page geometry are checked independently.
        for (i in 0 until view.childCount) {
            val header = view.getChildAt(i) as? BakeHeaderView ?: continue
            if (!header.isShown || header.alpha == 0f) continue
            val frame = listOf(r3(header.x / d), r3(header.y / d), r3(header.width / d), r3(header.height / d))
            o.put("navigationBar", JSONObject().put("frame", JSONArray(frame)))
            break
        }
        if (tabPx > 0) {
            o.put("tabBar", JSONArray(listOf(0.0, r3((view.height - tabPx) / d), r3(view.width / d), r3(tabPx / d))))
        }
        return o
    }

    private fun fail(message: String) {
        Log.e(TAG, message)
        if (::out.isInitialized) write("error.json", JSONObject().put("error", message))
    }

    private fun write(name: String, o: JSONObject) {
        val tmp = File(out, "$name.tmp")
        tmp.writeText(o.toString(1))
        tmp.renameTo(File(out, name))
    }

    private companion object {
        const val TAG = "Parity5"
        const val ACTION_NEXT = "com.bakenative.parity5.NEXT"
        fun r3(v: Double) = Math.round(v * 1000.0) / 1000.0
    }
}
