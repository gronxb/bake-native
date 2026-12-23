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
import android.widget.ScrollView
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
 *   --es page first-load | height | header   --es side "<label>"   --es only <case> (stay on that case)
 */
class Pictures404Activity : FragmentActivity() {
    private class Shot(val label: String, val picture: Bitmap, val notes: String, val cardPx: Int = 0)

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
        /** Every case runs with a baked frame (left), then without one (right). */
        val HEIGHTS = listOf(
            "known size",
            "wrap_content in a scroll view",
            "host sets the height from the content",
            "GONE at first, in a scroll view",
        )
        val TOPS = listOf(
            "root at the window's top",
            "24 px under the status bar",
            "root right below the bar",
            "root 56 dp below the bar",
            "platform action bar hid and came back",
        )
        const val ACTION_BAR_CASE = 4
    }

    private val main = Handler(Looper.getMainLooper())
    private val density get() = resources.displayMetrics.density
    private val page get() = intent.getStringExtra("page") ?: "first-load"
    private var fakeBar = false
    private var bottomBar = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        val only = intent.getStringExtra("only")?.toIntOrNull()
        val case = only ?: intent.getIntExtra("case", 0)
        if (page == "header" && case == ACTION_BAR_CASE) setTheme(android.R.style.Theme_DeviceDefault_Light)
        super.onCreate(null)
        if (Build.VERSION.SDK_INT >= 30) window.setDecorFitsSystemWindows(false)
        BakeNativeCustomViewRegistry.register("Badge404") { Badge404(it) }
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
        } else if (page == "height") {
            if (case >= HEIGHTS.size * 2) return showHeights(stage)
            heightCase(stage, case / 2, case % 2 == 0, next)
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
        val bundle = if (page == "header") "header" else "first-load"
        root.bundleAssetPrefix = bundle
        root.loadBundle(if (baked) asset("$bundle/frame.baked") else null, asset("$bundle/app.hbc"), wDp, hDp)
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

    // --- cards without a height at first -------------------------------------------------------

    private fun heightCase(stage: FrameLayout, kind: Int, baked: Boolean, next: () -> Unit) {
        val w = (300 * density).roundToInt()
        val root = BakeNativeRootView(this)
        val place = FrameLayout.LayoutParams(w, (400 * density).roundToInt()).apply {
            leftMargin = (24 * density).roundToInt()
            topMargin = (96 * density).roundToInt()
        }
        when (kind) {
            0 -> {
                load(root, w / density, 400f, baked)
                stage.addView(root, place)
            }
            2 -> {
                root.onContentHeight = { dp ->
                    root.layoutParams = root.layoutParams.apply { height = (dp * density).roundToInt() }
                }
                load(root, 0f, 0f, baked)
                stage.addView(root, place.apply { height = 0 })
            }
            else -> {
                root.fitsContent = true
                if (kind == 3) root.visibility = View.GONE
                load(root, 0f, 0f, baked)
                stage.addView(ScrollView(this).apply { addView(root, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)) }, place)
                if (kind == 3) main.postDelayed({ root.visibility = View.VISIBLE }, SETTLE_MS / 4)
            }
        }
        main.postDelayed({
            val label = "${if (baked) "baked" else "not baked"}: ${HEIGHTS[kind]}"
            val card = root.transitionSource("card")?.height ?: 0
            capture(root) { picture, how -> done(Shot(label, picture, "root ${root.height} px, card $card px, $how", card), next) }
        }, SETTLE_MS)
    }

    /** Each picture against the known size of its column, whose card has the height to reach. */
    private fun showHeights(stage: FrameLayout) {
        val sheet = newSheet(stage)
        val lines = ArrayList<String>()
        shots.chunked(2).forEachIndexed { kind, pair ->
            val row = LinearLayout(this)
            pair.forEachIndexed { i, shot ->
                val reference = shots[i]
                val expected = reference.cardPx
                var shown = shot.picture
                if (expected <= 0 || expected > reference.picture.height) {
                    lines.add("${shot.label}: FAULT, the known size shows no card")
                } else {
                    val known = Bitmap.createBitmap(reference.picture, 0, 0, reference.picture.width, expected)
                    if (kind == 0) {
                        shown = known
                    } else if (shot.picture.height != expected) {
                        lines.add("${shot.label}: HEIGHT ${shot.picture.height} px, expected $expected px")
                    } else {
                        val (count, marked) = compare(known, shot.picture)
                        shown = marked
                        lines.add("${shot.label}: $count pixels different, height $expected px")
                    }
                }
                row.addView(column(shot, shown), LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
            }
            sheet.addView(row)
        }
        lines.forEach { Log.i(TAG, "RESULT $it") }
        sheet.addView(text((listOf("DONE height") + lines).joinToString("\n"), 8f), 0)
        Log.i(TAG, "DONE height")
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
        val real = stage.rootWindowInsets?.let(::barHeights) ?: (0 to 0)
        val bar = if (real.first > 0) real.first else (40 * density).roundToInt()
        bottomBar = if (real.second > 0) real.second else (48 * density).roundToInt()
        if (real.first == 0 || real.second == 0) {
            // A device without one of the bars gets the insets of both by hand.
            fakeBar = true
            val decor = window.decorView
            decor.setOnApplyWindowInsetsListener { view, _ -> view.onApplyWindowInsets(barInsets(bar, bottomBar)) }
            decor.requestApplyInsets()
        }
        val top = listOf(0, bar - 24, bar, bar + (56 * density).roundToInt(), 0)[case]
        if (case == ACTION_BAR_CASE) {
            main.postDelayed({ actionBar?.hide() }, 500)
            main.postDelayed({ actionBar?.show() }, 1100)
        }
        val root = BakeNativeRootView(this)
        root.headerInHostBar = false
        root.ignoresSafeArea = false
        root.installScreenStack(this)
        load(root, 0f, 0f, true)
        stage.addView(root, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT).apply { topMargin = top })
        main.postDelayed({
            headerShot(root, bar, "${TOPS[case]}: Home", "Home", "home-line") {
                root.sendEvent("push404")
                main.postDelayed({
                    headerShot(root, bar, "${TOPS[case]}: Detail, pushed", "Detail", "detail-line", next)
                }, SETTLE_MS)
            }
        }, SETTLE_MS)
    }

    /** Heights of the status bar and of the navigation bar. */
    private fun barHeights(insets: WindowInsets): Pair<Int, Int> =
        if (Build.VERSION.SDK_INT >= 30) {
            insets.getInsetsIgnoringVisibility(WindowInsets.Type.statusBars()).top to
                insets.getInsetsIgnoringVisibility(WindowInsets.Type.navigationBars()).bottom
        } else {
            @Suppress("DEPRECATION")
            insets.systemWindowInsetTop to insets.systemWindowInsetBottom
        }

    private fun barInsets(top: Int, bottom: Int): WindowInsets =
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsets.Builder()
                .setInsets(WindowInsets.Type.statusBars(), Insets.of(0, top, 0, 0))
                .setInsets(WindowInsets.Type.navigationBars(), Insets.of(0, 0, 0, bottom))
                .build()
        } else {
            @Suppress("DEPRECATION")
            WindowInsets.Builder().setSystemWindowInsets(Insets.of(0, top, 0, bottom)).build()
        }

    private fun top(view: View) = IntArray(2).also { view.getLocationInWindow(it) }[1]

    private fun headerShot(
        root: BakeNativeRootView, bar: Int, label: String, title: String, lineId: String, next: () -> Unit,
    ) {
        val views = ArrayList<View>().also { collect(root, it) }
        val header = views.filterIsInstance<BakeHeaderView>().firstOrNull { it.height > 0 && title(it, title) != null }
        val titleView = header?.let { title(it, title) }
        val line = root.transitionSource(lineId)
        val last = root.transitionSource("$lineId-last")
        val decor = window.decorView
        val notes = if (header == null || titleView == null || line == null || last == null) {
            "FAULT: header=${header != null} title=${titleView != null} lines=${line != null} ${last != null}"
        } else {
            val headerBottom = top(header) + header.height
            val covered = max(0, bar - top(titleView))
            val lineCovered = max(0, max(bar, headerBottom) - top(line))
            val extra = top(header) + header.paddingTop - max(bar, top(root))
            val bottomLimit = decor.height - bottomBar
            val lastBottom = top(last) + last.height
            "bar 0..$bar${if (fakeBar) " (by hand)" else ""}, root ${top(root)}, " +
                "header ${top(header)}..$headerBottom padding ${header.paddingTop}, " +
                "title ${top(titleView)}, first line ${top(line)}. " +
                "Covered: title $covered px, first line $lineCovered px. Empty above the header's content: $extra px. " +
                "Bottom: last line ends $lastBottom, navigation bar from $bottomLimit, " +
                "covered ${max(0, lastBottom - bottomLimit)} px, empty ${max(0, bottomLimit - lastBottom)} px"
        }
        capture(decor) { picture, how ->
            // The top and the bottom of the window, with both bars tinted red.
            val w = picture.width
            val topPart = (bar + 176 * density).roundToInt()
            val bottomPart = (bottomBar + 64 * density).roundToInt()
            val gap = (8 * density).roundToInt()
            val strip = Bitmap.createBitmap(w, topPart + gap + bottomPart, Bitmap.Config.ARGB_8888)
            val tint = Paint().apply { color = Color.argb(90, 220, 38, 38) }
            Canvas(strip).apply {
                drawBitmap(picture, Rect(0, 0, w, topPart), Rect(0, 0, w, topPart), null)
                drawBitmap(
                    picture, Rect(0, picture.height - bottomPart, w, picture.height),
                    Rect(0, topPart + gap, w, strip.height), null,
                )
                drawRect(0f, 0f, w.toFloat(), bar.toFloat(), tint)
                drawRect(0f, (strip.height - bottomBar).toFloat(), w.toFloat(), strip.height.toFloat(), tint)
            }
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
        if (view.width <= 0 || view.height <= 0) {
            return then(Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888), "EMPTY ${view.width} x ${view.height}")
        }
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

    private fun newSheet(stage: FrameLayout) = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(12, (48 * density).roundToInt(), 12, 0)
        // Scaled down until one screenshot shows all of it.
        val sheet = this
        val scroll = ScrollView(context).apply { addView(sheet) }
        stage.addView(scroll, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        scroll.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
            val scale = minOf(1f, scroll.height.toFloat() / sheet.height)
            sheet.pivotX = 0f
            sheet.pivotY = 0f
            sheet.scaleX = scale
            sheet.scaleY = scale
        }
    }

    private fun showSheet(stage: FrameLayout) {
        val sheet = newSheet(stage)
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
        if (page != "first-load") addView(text(shot.notes, 6f))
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
