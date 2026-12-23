package com.bakenative.demo

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Insets
import android.graphics.Paint
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowInsets
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.fragment.app.FragmentActivity
import com.bakenative.BakeHeaderView
import com.bakenative.BakeNativeCustomView
import com.bakenative.BakeNativeCustomViewRegistry
import com.bakenative.BakeNativeRootView
import org.json.JSONObject
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Pictures for #722. Every case gets an activity of its own, so each one goes through a real first
 * layout and a real first dispatch of the window insets. The last activity shows all pictures.
 *
 *   --es page first-load | header   --es side "<label>"   --es only <case> (stay on that case)
 */
class Pictures404Activity : FragmentActivity() {
    private class Shot(val label: String, val picture: Bitmap, val notes: String)

    /** One load of the first-load page. */
    private class Load(val label: String, val sizeKnown: Boolean, val baked: Boolean, val hold: Boolean)

    private companion object {
        const val TAG = "Pictures404"
        const val SETTLE_MS = 2000L
        val shots = ArrayList<Shot>()
        var waiting = ""

        // Each pair is the known size, then the root's own size. The last pair is the control: two
        // equal loads, so its difference is the noise of the measurement.
        val LOADS = listOf(
            Load("baked, held: known size", true, true, true),
            Load("baked, held: own size", false, true, true),
            Load("baked: known size", true, true, false),
            Load("baked: own size", false, true, false),
            Load("not baked: known size", true, false, false),
            Load("not baked: own size", false, false, false),
            Load("control: known size", true, true, false),
            Load("control: known size again", true, true, false),
        )
        val TOPS = listOf(
            "root at the window's top",
            "24 px under the status bar",
            "root right below the bar",
            "root 56 dp below the bar",
        )
    }

    private val main = Handler(Looper.getMainLooper())
    private val density get() = resources.displayMetrics.density
    private val page get() = intent.getStringExtra("page") ?: "first-load"
    private var fakeBar = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(null)
        if (Build.VERSION.SDK_INT >= 30) window.setDecorFitsSystemWindows(false)
        BakeNativeCustomViewRegistry.register("Badge404") { Badge404(it) }
        val only = intent.getStringExtra("only")?.toIntOrNull()
        val case = only ?: intent.getIntExtra("case", 0)
        if (case == 0) {
            shots.clear()
            waiting = ""
        }
        val stage = FrameLayout(this).apply { setBackgroundColor(Color.WHITE) }
        setContentView(stage)
        val next = { if (only == null) nextCase(case + 1) }
        if (page == "header") {
            if (case >= TOPS.size) return showSheet(stage)
            stage.post { headerCase(stage, case, next) }
        } else {
            if (case >= LOADS.size) return showSheet(stage)
            if (case == 0) waiting = answersWhileWaiting()
            firstLoadCase(stage, LOADS[case], next)
        }
    }

    private fun nextCase(case: Int) {
        startActivity(Intent(intent).putExtra("case", case))
        finish()
    }

    private fun asset(path: String) = assets.open(path).use { it.readBytes() }

    private fun load(root: BakeNativeRootView, wDp: Float, hDp: Float, baked: Boolean) {
        root.bundleAssetPrefix = page
        root.loadBundle(if (baked) asset("$page/frame.baked") else null, asset("$page/app.hbc"), wDp, hDp)
    }

    // --- the first load ----------------------------------------------------------------------

    private fun firstLoadCase(stage: FrameLayout, load: Load, next: () -> Unit) {
        val w = (300 * density).roundToInt()
        val h = (232 * density).roundToInt()
        val root = BakeNativeRootView(this)
        root.holdHydration = load.hold
        if (load.sizeKnown) load(root, w / density, h / density, load.baked) else load(root, 0f, 0f, load.baked)
        stage.addView(
            root,
            FrameLayout.LayoutParams(w, h).apply {
                leftMargin = (24 * density).roundToInt()
                topMargin = (96 * density).roundToInt()
            },
        )
        main.postDelayed({
            val views = ArrayList<View>().also { collect(root, it) }
            val waitingForLayout = views.filter { it.isLayoutRequested }.map { it.javaClass.simpleName }
            val notes = "${views.size} views, waiting for a layout: ${waitingForLayout.ifEmpty { "none" }}"
            capture(root) { picture, how -> done(Shot(load.label, picture, "$notes, $how"), next) }
        }, SETTLE_MS)
    }

    private fun collect(view: View, into: MutableList<View>) {
        if (view.visibility == View.GONE) return
        into.add(view)
        if (view is ViewGroup) for (i in 0 until view.childCount) collect(view.getChildAt(i), into)
    }

    /** What the reading methods return while a bundle waits for its first layout. */
    private fun answersWhileWaiting(): String {
        val root = BakeNativeRootView(this)
        load(root, 0f, 0f, true)
        val answers = listOf<Pair<String, () -> Any?>>(
            "contentHeightDp" to { root.contentHeightDp() },
            "handleBackPress" to { root.handleBackPress() },
            "transitionSource" to { root.transitionSource("any") },
            "chromeInsetsPx" to { root.chromeInsetsPx().toList() },
            "scrollContainerForTest" to { root.scrollContainerForTest(null, 0f, 0f)?.toList() },
            "layoutDumpJson" to { root.layoutDumpJson().take(60) },
            "loadStylesheet" to { root.loadStylesheet(".a{color:red}") },
        ).joinToString { (name, call) -> "$name=${runCatching(call).getOrElse { it.toString() }}" }
        root.destroy()
        Log.i(TAG, "while waiting: $answers")
        return answers
    }

    // --- the header and the status bar ---------------------------------------------------------

    private fun headerCase(stage: FrameLayout, case: Int, next: () -> Unit) {
        val real = stage.rootWindowInsets?.getInsetsIgnoringVisibilityCompat() ?: 0
        val bar = if (real > 0) real else (40 * density).roundToInt()
        if (real == 0) {
            // Without a status bar on this device the same insets are dispatched by hand.
            fakeBar = true
            stage.setOnApplyWindowInsetsListener { _, _ -> statusBarInsets(bar) }
            stage.requestApplyInsets()
        }
        val top = listOf(0, bar - 24, bar, bar + (56 * density).roundToInt())[case]
        val root = BakeNativeRootView(this)
        root.headerInHostBar = false
        root.ignoresSafeArea = false
        root.installScreenStack(this)
        load(root, 0f, 0f, true)
        stage.addView(root, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT).apply { topMargin = top })
        main.postDelayed({
            headerShot(stage, root, bar, "${TOPS[case]}: Home", "Home", "home-line") {
                root.sendEvent("push404")
                main.postDelayed({
                    headerShot(stage, root, bar, "${TOPS[case]}: Detail, pushed", "Detail", "detail-line", next)
                }, SETTLE_MS)
            }
        }, SETTLE_MS)
    }

    private fun WindowInsets.getInsetsIgnoringVisibilityCompat(): Int =
        if (Build.VERSION.SDK_INT >= 30) {
            getInsetsIgnoringVisibility(WindowInsets.Type.statusBars()).top
        } else {
            @Suppress("DEPRECATION")
            systemWindowInsetTop
        }

    private fun statusBarInsets(bar: Int): WindowInsets =
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsets.Builder().setInsets(WindowInsets.Type.statusBars(), Insets.of(0, bar, 0, 0)).build()
        } else {
            @Suppress("DEPRECATION")
            WindowInsets.Builder().setSystemWindowInsets(Insets.of(0, bar, 0, 0)).build()
        }

    private fun top(view: View) = IntArray(2).also { view.getLocationInWindow(it) }[1]

    private fun headerShot(
        stage: View, root: BakeNativeRootView, bar: Int, label: String, title: String, lineId: String, next: () -> Unit,
    ) {
        val views = ArrayList<View>().also { collect(root, it) }
        val header = views.filterIsInstance<BakeHeaderView>().firstOrNull { it.height > 0 && title(it, title) != null }
        val titleView = header?.let { title(it, title) }
        val line = root.transitionSource(lineId)
        val notes = if (header == null || titleView == null || line == null) {
            "FAULT: header=${header != null} title=${titleView != null} first line=${line != null}"
        } else {
            val headerBottom = top(header) + header.height
            val covered = max(0, bar - top(titleView))
            val lineCovered = max(0, max(bar, headerBottom) - top(line))
            val extra = top(header) + header.paddingTop - max(bar, top(root))
            "bar 0..$bar${if (fakeBar) " (by hand)" else ""}, root ${top(root)}, " +
                "header ${top(header)}..$headerBottom padding ${header.paddingTop}, " +
                "title ${top(titleView)}, first line ${top(line)}. " +
                "Covered: title $covered px, first line $lineCovered px. Empty above the header's content: $extra px"
        }
        capture(stage) { picture, how ->
            val strip = Bitmap.createBitmap(picture, 0, 0, picture.width, (bar + 176 * density).roundToInt())
                .copy(Bitmap.Config.ARGB_8888, true)
            Canvas(strip).drawRect(
                0f, 0f, strip.width.toFloat(), bar.toFloat(),
                Paint().apply { color = Color.argb(90, 220, 38, 38) },
            )
            done(Shot(label, strip, "$notes. $how"), next)
        }
    }

    private fun title(view: View, text: String): TextView? = when {
        view.visibility != View.VISIBLE -> null
        view is TextView -> view.takeIf { it.text.toString() == text && it.height > 0 }
        view is ViewGroup -> (0 until view.childCount).firstNotNullOfOrNull { title(view.getChildAt(it), text) }
        else -> null
    }

    // --- pictures ------------------------------------------------------------------------------

    private fun done(shot: Shot, next: () -> Unit) {
        Log.i(TAG, "${shot.label} | ${shot.notes}")
        shots.add(shot)
        next()
    }

    /** What the window really shows, or a software drawing where the device cannot copy it. */
    private fun capture(view: View, then: (Bitmap, String) -> Unit) {
        val at = IntArray(2).also { view.getLocationInWindow(it) }
        val picture = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        fun drawn(why: String) {
            view.draw(Canvas(picture))
            then(picture, "drawn ($why)")
        }
        try {
            val area = Rect(at[0], at[1], at[0] + view.width, at[1] + view.height)
            PixelCopy.request(window, area, picture, { result ->
                if (result == PixelCopy.SUCCESS) then(picture, "copied") else drawn("copy gave $result")
            }, main)
        } catch (e: IllegalArgumentException) {
            drawn(e.toString())
        }
    }

    private fun pixels(b: Bitmap) = IntArray(b.width * b.height).also { b.getPixels(it, 0, b.width, 0, 0, b.width, b.height) }

    /** Pixels that differ, and the second picture with those pixels in red. */
    private fun compare(a: Bitmap, b: Bitmap): Pair<Int, Bitmap> {
        if (a.width != b.width || a.height != b.height) return max(a.width * a.height, b.width * b.height) to b
        val first = pixels(a)
        val second = pixels(b)
        var count = 0
        for (i in first.indices) if (first[i] != second[i]) {
            second[i] = Color.RED
            count++
        }
        return count to Bitmap.createBitmap(second, b.width, b.height, Bitmap.Config.ARGB_8888)
    }

    // --- the sheet -----------------------------------------------------------------------------

    private fun showSheet(stage: FrameLayout) {
        val sheet = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(12, (48 * density).roundToInt(), 12, 0)
        }
        stage.addView(sheet, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        val lines = ArrayList<String>()
        for (pair in shots.chunked(2)) {
            val row = LinearLayout(this)
            var marked = pair.last().picture
            if (page == "first-load") {
                val (count, picture) = compare(pair[0].picture, pair[1].picture)
                marked = picture
                val colours = pixels(pair[0].picture).toHashSet().size
                val same = if (pair[0].notes == pair[1].notes) "same views" else "VIEWS DIFFER: ${pair[0].notes} / ${pair[1].notes}"
                val line = "${pair[1].label}: $count pixels different, $colours colours, $same"
                lines.add(line)
                Log.i(TAG, "RESULT $line")
            }
            pair.forEachIndexed { i, shot -> row.addView(column(shot, if (i == 1) marked else shot.picture), LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f)) }
            sheet.addView(row)
        }
        val head = listOf("DONE $page ${intent.getStringExtra("side").orEmpty()}") + lines
        sheet.addView(text(head.joinToString("\n"), 9f), 0)
        if (waiting.isNotEmpty()) sheet.addView(text("While a bundle waits: $waiting", 7f))
        Log.i(TAG, "DONE $page")
    }

    private fun column(shot: Shot, picture: Bitmap) = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(6, 6, 6, 6)
        addView(text(shot.label, 8f))
        addView(ImageView(context).apply {
            setImageBitmap(picture)
            adjustViewBounds = true
        })
        if (page == "header") addView(text(shot.notes, 6f))
    }

    private fun text(value: String, sp: Float) = TextView(this).apply {
        text = value
        textSize = sp
        setTextColor(Color.BLACK)
    }
}

/** Places its two texts in its own `onLayout`, like any view that needs a real Android layout. */
private class Badge404(context: android.content.Context) : ViewGroup(context), BakeNativeCustomView {
    private val dot = TextView(context).apply { setBackgroundColor(Color.rgb(190, 24, 93)) }
    private val label = TextView(context).apply { setTextColor(Color.WHITE) }

    init {
        setBackgroundColor(Color.rgb(30, 64, 175))
        addView(dot)
        addView(label)
    }

    override fun applyCustomPayload(payload: String) {
        label.text = JSONObject(payload).optString("label")
    }

    override fun setCustomEventEmitter(emitter: ((event: String, payloadJson: String?) -> Unit)?) = Unit

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
        val side = MeasureSpec.makeMeasureSpec(measuredHeight / 2, MeasureSpec.EXACTLY)
        dot.measure(side, side)
        label.measure(
            MeasureSpec.makeMeasureSpec(measuredWidth, MeasureSpec.AT_MOST),
            MeasureSpec.makeMeasureSpec(measuredHeight, MeasureSpec.AT_MOST),
        )
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        val gap = (b - t) / 4
        dot.layout(gap, gap, gap + dot.measuredWidth, gap + dot.measuredHeight)
        val x = dot.right + gap
        val y = (b - t - label.measuredHeight) / 2
        label.layout(x, y, x + label.measuredWidth, y + label.measuredHeight)
    }
}
