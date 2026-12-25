package com.bakenative.demo

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.graphics.Point
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager
import android.view.inspector.WindowInspector
import android.widget.FrameLayout
import com.bakenative.BakeHeaderView
import com.bakenative.BakeNativeRootView
import com.bakenative.parityLayoutDumpJson
import com.bakenative.presentedWindows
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
 *     --es scheme light|dark [--es size WxH|window] [--ez hold true] [--es font "Bake Parity Sans"]
 *     [--es innerScroll id=x,y;...] [--es tap testid;...] [--es readyText text]
 * `size window`: the root fills the window and the system bars are hidden (tests/e2e/parity5/full-window.ts).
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
    private var readyText: String? = null
    private var size: IntArray? = null
    private var fullWindow = false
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
        readyText = intent.getStringExtra("readyText")
        size = intent.getStringExtra("size")?.split('x')?.mapNotNull { it.toIntOrNull() }?.takeIf { it.size == 2 }?.toIntArray()
        fullWindow = intent.getStringExtra("size") == "window"
        if (fullWindow) {
            if (Build.VERSION.SDK_INT >= 30) window.setDecorFitsSystemWindows(false)
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = if (Build.VERSION.SDK_INT >= 30) {
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                } else {
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                }
            }
        }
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
            if (fullWindow) return@setOnApplyWindowInsetsListener allConsumed(insets)
            val (left, top, right, bottom) = barInsets(insets)
            v.setPadding(left, top, right, bottom)
            allConsumed(insets)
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
        if (fullWindow) hideSystemBars()

        registerReceiver(receiver, IntentFilter(ACTION_NEXT), RECEIVER_EXPORTED)

        val whole = if (fullWindow) windowBounds() else null
        val wantW = size?.get(0)?.toFloat() ?: ((whole?.width() ?: resources.displayMetrics.widthPixels) / d)
        val wantH = size?.get(1)?.toFloat() ?: ((whole?.height() ?: resources.displayMetrics.heightPixels) / d)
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
                main.postDelayed({ barsHiddenThen { snapshotPhase() } }, 450)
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
                main.postDelayed({ whenReady { tapThen(taps) { barsHiddenThen { scrollThenDump() } } } }, 600)
                return
            }
            if (SystemClock.uptimeMillis() > end) return fail("no hydrated screen after 30 s; errors: $errors")
            main.postDelayed(::poll, 20)
        }
        poll()
    }

    /** Runs [then] once the page shows `readyText`: a screen that loads takes no tap before. */
    private fun whenReady(then: () -> Unit) {
        val text = readyText ?: return then()
        val end = SystemClock.uptimeMillis() + 30_000
        fun poll() {
            val nodes = JSONObject(view.layoutDumpJson()).optJSONArray("nodes") ?: JSONArray()
            if ((0 until nodes.length()).any { nodes.getJSONObject(it).optString("text", "").trim() == text }) return then()
            if (SystemClock.uptimeMillis() > end) return fail("--es readyText: no text \"$text\" after 30 s")
            main.postDelayed(::poll, 50)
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
                val rootAt = IntArray(2).also { view.getLocationInWindow(it) }
                val x = (rootAt[0] - decorAt[0]) + (pt[0] - curScrollX) * density
                val y = (rootAt[1] - decorAt[1]) + (pt[1] - curScrollY) * density
                val target = view.deepestViewAt(x + decorAt[0], y + decorAt[1])
                val problem = when {
                    target == null || target === view -> "no view at text $label, so its state is unknown"
                    isDisabled(target) -> "text $label is disabled"
                    else -> null
                }
                if (problem != null) fail("--es tap: $problem") else {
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
            }
            if (needScroll) main.postDelayed(dispatch, 200) else dispatch()
            return
        }
        val target = view.transitionSource(id) ?: return fail("--es tap: no view with data-testid $id")
        if (isDisabled(target)) return fail("--es tap: $id is disabled")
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

    /** Whether [target] or a view around it is disabled: a tap there does nothing. */
    private fun isDisabled(target: View): Boolean =
        generateSequence(target) { it.parent as? View }
            .takeWhile { it !== view }
            .any { it.createAccessibilityNodeInfo()?.isEnabled == false }

    /** The view a finger at this point of the window touches; the topmost child wins. */
    private fun View.deepestViewAt(x: Float, y: Float): View? {
        val at = IntArray(2).also { getLocationInWindow(it) }
        if (!isShown || x < at[0] || y < at[1] || x >= at[0] + width || y >= at[1] + height) return null
        val group = this as? ViewGroup ?: return this
        return (group.childCount - 1 downTo 0).firstNotNullOfOrNull { group.getChildAt(it).deepestViewAt(x, y) } ?: this
    }

    /** Every window of the app: an open Modal has one, and the bars are those the front window asks for. */
    private fun ownWindows(): Set<View> {
        // In onCreate the activity's own window is not in the list yet, and takes the request all the same.
        if (Build.VERSION.SDK_INT >= 30) return WindowInspector.getGlobalWindowViews().toSet() + window.decorView
        // A held first frame shows its Modal too.
        return (if (view.isHydrated || view.isSnapshotHeld) view.presentedWindows() else emptySet()) + window.decorView
    }

    private fun hideSystemBars() {
        for (decor in ownWindows()) {
            if (Build.VERSION.SDK_INT >= 30) {
                decor.windowInsetsController?.hide(WindowInsets.Type.systemBars())
            } else {
                @Suppress("DEPRECATION")
                decor.systemUiVisibility = (decor.systemUiVisibility or BARS_HIDDEN) and BARS_KEPT.inv()
            }
        }
    }

    /** All of the window, with what the system bars cover. The app has the whole display. */
    private fun windowBounds(): Rect {
        if (Build.VERSION.SDK_INT >= 30) return windowManager.currentWindowMetrics.bounds
        @Suppress("DEPRECATION")
        val size = Point().also(windowManager.defaultDisplay::getRealSize)
        return Rect(0, 0, size.x, size.y)
    }

    /**
     * Runs [then] once no window of the app has a system bar and each is laid out without them. Android says so when
     * the bars begin to fade, which takes 1.5 s: before a capture the runner waits until their pixels stand still.
     */
    private fun barsHiddenThen(then: () -> Unit) {
        if (!fullWindow) return then()
        hideSystemBars()
        val end = SystemClock.uptimeMillis() + 10_000
        fun poll() {
            val waiting = ownWindows().filter { it.isLayoutRequested || it.rootWindowInsets?.let(::hasSystemBars) != false }
            if (waiting.isEmpty()) return then()
            if (SystemClock.uptimeMillis() > end) return fail("the system bars are not hidden after 10 s, in ${waiting.size} window(s)")
            main.postDelayed(::poll, 50)
        }
        main.postDelayed(::poll, 50)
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
        val tree = JSONObject(view.parityLayoutDumpJson())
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
        // As on iOS: the window that a Modal fills, and the page's place in it.
        (tree.remove("presented") as? JSONObject)?.let {
            val (w, h) = it.getJSONArray("window").let { a -> a.getDouble(0) to a.getDouble(1) }
            val (x, y) = it.getJSONArray("root").let { a -> a.getDouble(0) to a.getDouble(1) }
            val page = d.getJSONArray("viewport")
            d.put("window", JSONArray(listOf(r3(w), r3(h))))
                .put("viewportInWindow", JSONArray(listOf(r3(x), r3(y + d.getDouble("pageInView")), page.get(0), page.get(1))))
        }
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
            .put("window", windowDp(d))
            .put("screen", JSONArray(listOf(at[0], at[1], view.width, view.height)))
            .put("page", JSONArray(listOf(at[0], at[1] + topPx, view.width, pageH)))
            .put("pageInView", r3(topPx / d))
            .put("errors", errors)
        if (fullWindow) window.decorView.rootWindowInsets?.let { o.put("barsPx", JSONArray(barSizes(it).toList())) }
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

    /** The real window of a full-window cell, else the view. */
    private fun windowDp(d: Double): JSONArray {
        val whole = if (fullWindow) windowBounds() else null
        return JSONArray(listOf(r3((whole?.width() ?: view.width) / d), r3((whole?.height() ?: view.height) / d)))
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

        /** Before Android 11: no bars, also after a touch, and the layout does not leave room for them. */
        @Suppress("DEPRECATION")
        const val BARS_HIDDEN = View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
            View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION

        /** With it, which the window of a Modal has, the insets are those of the bars also while they are hidden. */
        @Suppress("DEPRECATION")
        const val BARS_KEPT = View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        fun r3(v: Double) = Math.round(v * 1000.0) / 1000.0
    }
}
