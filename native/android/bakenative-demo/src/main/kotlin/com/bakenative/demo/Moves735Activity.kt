package com.bakenative.demo

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.Choreographer
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowInsets
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.animation.slideInVertically
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.coordinatorlayout.widget.CoordinatorLayout
import androidx.fragment.app.FragmentActivity
import com.bakenative.BakeNativeRootView
import com.bakenative.Probe735
import com.google.android.material.bottomsheet.BottomSheetBehavior
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * What a root does while something else moves it, for #735: pictures, commits, `resize` and
 * `safeArea` before, during and after each movement. Every case has an activity of its own.
 *
 *   --es group 0..3   --es side <label>
 */
class Moves735Activity : FragmentActivity() {
    private class Phase(val name: String, val ms: Long, val start: () -> Unit)

    private class Case(val name: String, val show: Moves735Activity.(FrameLayout) -> List<Phase>)

    private class Shot(val name: String, val picture: Bitmap)

    private class Row(val name: String) {
        val shots = ArrayList<Shot>()
        val notes = ArrayList<String>()
    }

    private companion object {
        const val TAG = "Moves735"
        const val REST_MS = 1800L
        const val MOVE_MS = 700
        const val CASES_IN_GROUP = 3
        const val KEYBOARD_GROUP = 3
        const val SLOW_MOVE_MS = 1500

        /** The movement is sampled once in a frame, so a smaller lead proves nothing. */
        const val CLEARLY_MS = 50L
        const val CARD_DP = 200
        const val SCROLL_FRAMES = 90
        val rows = ArrayList<Row>()
        val CASES = listOf(
            Case("Material bottom sheet") { sheet(it, mounted = false) },
            Case("Material bottom sheet, root added with mount()") { sheet(it, mounted = true) },
            Case("Compose offset slide of a full screen") { slide(it, layer = false) },
            Case("Compose AnimatedVisibility slide of a full screen") { appear(it) },
            Case("Compose graphicsLayer slide of a full screen") { slide(it, layer = true) },
            Case("Compose card under the bar, pushed down") { composePushed(it) },
            Case("Compose list") { composeList(it) },
            Case("List of plain views") { viewList(it) },
            Case("Plain card under the bar, pushed down") { viewPushed(it) },
        )
        val KEYBOARD_CASES = listOf(
            Case("Bottom sheet, keyboard after it rests") { keyboardSheet(it, whileMoving = false) },
            Case("Bottom sheet, keyboard with the slide") { keyboardSheet(it, whileMoving = true) },
            Case("Compose, up from below in 1.5 s, keyboard with the slide") { keyboardSlide(it, from = 0.6f) },
            Case("Compose, down from above in 1.5 s, keyboard with the slide") { keyboardSlide(it, from = -0.4f) },
            // The control of the verdict: this one must never print KEYBOARD RESTED FIRST.
            Case("Control, down from above in 1.5 s, keyboard opened after 1.4 s") {
                keyboardSlide(it, from = -0.4f, keyboardAfterMs = 1400)
            },
        )
    }

    private val main = Handler(Looper.getMainLooper())
    private val density get() = resources.displayMetrics.density
    private val windowHeight get() = window.decorView.height
    private lateinit var root: BakeNativeRootView
    private var statusBar = 0
    private var navigationBar = 0
    private var page = "page735"

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(null)
        if (Build.VERSION.SDK_INT >= 30) window.setDecorFitsSystemWindows(false)
        val group = intent.getStringExtra("group")?.toIntOrNull() ?: 0
        val index = intent.getIntExtra("index", 0)
        if (index == 0) rows.clear()
        val stage = FrameLayout(this).apply { setBackgroundColor(Color.LTGRAY) }
        setContentView(stage)
        val cases = if (group == KEYBOARD_GROUP) KEYBOARD_CASES else CASES.drop(group * CASES_IN_GROUP).take(CASES_IN_GROUP)
        if (group == KEYBOARD_GROUP) page = "keyboard735"
        if (index >= cases.size) return showSheet(stage, group)
        stage.post {
            readBars(stage.rootWindowInsets)
            val case = cases[index]
            val row = Row(case.name).also { rows.add(it) }
            val phases = case.show(this, stage)
            main.postDelayed({
                shoot(row, "before") {
                    run(row, phases) {
                        // Without the flags of `am start`: NEW_TASK would hand the start to this activity, which ends.
                        val next = Intent(this, Moves735Activity::class.java).putExtras(intent)
                        startActivity(next.putExtra("index", index + 1))
                        finish()
                    }
                }
            }, REST_MS)
        }
    }

    private fun readBars(insets: WindowInsets?) {
        if (insets == null) return
        if (Build.VERSION.SDK_INT >= 30) {
            statusBar = insets.getInsets(WindowInsets.Type.statusBars()).top
            navigationBar = insets.getInsets(WindowInsets.Type.navigationBars()).bottom
        } else {
            @Suppress("DEPRECATION")
            statusBar = insets.systemWindowInsetTop
            @Suppress("DEPRECATION")
            navigationBar = insets.systemWindowInsetBottom
        }
    }

    // --- the cases -------------------------------------------------------------------------------

    private fun newRoot(heightPx: Int): BakeNativeRootView {
        root = BakeNativeRootView(this)
        root.bundleAssetPrefix = page
        fun asset(name: String) = assets.open("$page/$name").use { it.readBytes() }
        root.loadBundle(asset("frame.baked"), asset("app.hbc"), window.decorView.width / density, heightPx / density)
        return root
    }

    private fun openKeyboard() {
        fun field(view: View): EditText? = view as? EditText
            ?: (view as? ViewGroup)?.let { group -> (0 until group.childCount).firstNotNullOfOrNull { field(group.getChildAt(it)) } }
        field(root)?.requestFocus()
        // Waits for the field's connection to the keyboard, which showSoftInput() does not.
        if (Build.VERSION.SDK_INT >= 30) window.insetsController?.show(WindowInsets.Type.ime())
    }

    private fun keyboardSheet(stage: FrameLayout, whileMoving: Boolean): List<Phase> {
        val behavior = addSheet(stage, mounted = false, peekPx = 0)
        fun expand() { behavior.state = BottomSheetBehavior.STATE_EXPANDED }
        if (whileMoving) {
            return listOf(Phase("sheet and keyboard", 1800) { expand(); openKeyboard() })
        }
        return listOf(Phase("sheet", 1000) { expand() }, Phase("keyboard", 1800) { openKeyboard() })
    }

    /** Longer than any keyboard animation, so that a keyboard that opens at once rests first. */
    private fun keyboardSlide(stage: FrameLayout, from: Float, keyboardAfterMs: Long = 0): List<Phase> {
        var shown by mutableStateOf(false)
        val start = windowHeight * from
        compose(stage) {
            val y = remember { Animatable(start) }
            LaunchedEffect(shown) { if (shown) y.animateTo(0f, tween(SLOW_MOVE_MS)) }
            AndroidView(
                factory = { newRoot(windowHeight) },
                modifier = Modifier.offset { IntOffset(0, y.value.roundToInt()) }.fillMaxSize(),
            )
        }
        return listOf(Phase("slide and keyboard", 2500) {
            shown = true
            if (keyboardAfterMs == 0L) openKeyboard() else main.postDelayed({ openKeyboard() }, keyboardAfterMs)
        })
    }

    private fun sheet(stage: FrameLayout, mounted: Boolean): List<Phase> {
        val sheetBehavior = addSheet(stage, mounted, peekPx = (300 * density).roundToInt())
        return listOf(
            Phase("to full height", 1000) { sheetBehavior.state = BottomSheetBehavior.STATE_EXPANDED },
            Phase("back", 1000) { sheetBehavior.state = BottomSheetBehavior.STATE_COLLAPSED },
        )
    }

    private fun addSheet(stage: FrameLayout, mounted: Boolean, peekPx: Int): BottomSheetBehavior<View> {
        val coordinator = CoordinatorLayout(this)
        val sheet = FrameLayout(this).apply { setBackgroundColor(Color.WHITE) }
        if (mounted) {
            BakeNativeRootView(this).also { root = it }.mount(sheet) { view, widthDp, heightDp ->
                fun asset(name: String) = assets.open("$page/$name").use { it.readBytes() }
                view.bundleAssetPrefix = page
                view.loadBundle(asset("frame.baked"), asset("app.hbc"), widthDp, heightDp)
            }
        } else {
            sheet.addView(newRoot(windowHeight), FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        }
        val sheetBehavior = BottomSheetBehavior<View>().apply { peekHeight = peekPx }
        coordinator.addView(
            sheet,
            CoordinatorLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT).apply { behavior = sheetBehavior },
        )
        stage.addView(coordinator, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        return sheetBehavior
    }

    private fun compose(stage: FrameLayout, content: @Composable () -> Unit) =
        stage.addView(ComposeView(this).apply { setContent(content) }, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))

    private fun slide(stage: FrameLayout, layer: Boolean): List<Phase> {
        var shown by mutableStateOf(false)
        val below = windowHeight.toFloat()
        compose(stage) {
            val y = remember { Animatable(below) }
            LaunchedEffect(shown) { y.animateTo(if (shown) 0f else below, tween(MOVE_MS)) }
            val move = if (layer) {
                Modifier.graphicsLayer { translationY = y.value }
            } else {
                Modifier.offset { IntOffset(0, y.value.roundToInt()) }
            }
            AndroidView(factory = { newRoot(windowHeight) }, modifier = move.fillMaxSize())
        }
        return listOf(Phase("slides in", 1000) { shown = true }, Phase("slides out", 1000) { shown = false })
    }

    private fun appear(stage: FrameLayout): List<Phase> {
        var shown by mutableStateOf(false)
        // Read once here, so that "before" has a root to report. The slide creates its own.
        newRoot(windowHeight)
        compose(stage) {
            AnimatedVisibility(visible = shown, enter = slideInVertically(tween(MOVE_MS)) { it }) {
                AndroidView(factory = { newRoot(windowHeight) }, modifier = Modifier.fillMaxSize())
            }
        }
        return listOf(Phase("slides in", 1200) { shown = true })
    }

    private fun composePushed(stage: FrameLayout): List<Phase> {
        var above by mutableStateOf(0.dp)
        compose(stage) {
            Column(Modifier.fillMaxSize()) {
                Spacer(Modifier.height(above))
                AndroidView(factory = { newCard() }, modifier = Modifier.fillMaxWidth().height(CARD_DP.dp))
            }
        }
        return listOf(Phase("pushed down", 500) { above = 120.dp })
    }

    private fun composeList(stage: FrameLayout): List<Phase> {
        val scroll = ScrollState(0)
        compose(stage) {
            Column(Modifier.fillMaxSize().verticalScroll(scroll)) {
                Spacer(Modifier.height(LIST_TOP_DP.dp))
                AndroidView(factory = { newCard() }, modifier = Modifier.fillMaxWidth().height(CARD_DP.dp))
                Spacer(Modifier.height(1500.dp))
            }
        }
        return scrollPhases { scroll.dispatchRawDelta(it.toFloat()) }
    }

    private fun viewList(stage: FrameLayout): List<Phase> {
        val column = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        fun add(view: View, heightDp: Int) =
            column.addView(view, LinearLayout.LayoutParams(MATCH_PARENT, (heightDp * density).roundToInt()))
        add(View(this), LIST_TOP_DP)
        add(newCard(), CARD_DP)
        add(View(this), 1500)
        val scroll = ScrollView(this).apply { addView(column) }
        stage.addView(scroll, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        return scrollPhases { scroll.scrollBy(0, it) }
    }

    private fun viewPushed(stage: FrameLayout): List<Phase> {
        val column = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val above = View(this)
        column.addView(above, LinearLayout.LayoutParams(MATCH_PARENT, 0))
        // In a slot of its own, as a host usually adds it: the slot moves, the root does not move in it.
        val slot = FrameLayout(this).apply { addView(newCard()) }
        column.addView(slot, LinearLayout.LayoutParams(MATCH_PARENT, (CARD_DP * density).roundToInt()))
        stage.addView(column, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        return listOf(
            Phase("pushed down", 500) { above.layoutParams = above.layoutParams.apply { height = (120 * density).roundToInt() } },
        )
    }

    private fun newCard() = newRoot((CARD_DP * density).roundToInt())

    /** One step in every frame: the whole card passes the status bar, then comes back. */
    private fun scrollPhases(scrollBy: (Int) -> Unit): List<Phase> {
        val way = ((LIST_TOP_DP + CARD_DP) * density).roundToInt() + 20
        val step = max(1, way / SCROLL_FRAMES)
        fun go(sign: Int) {
            var left = SCROLL_FRAMES
            val frame = object : Choreographer.FrameCallback {
                override fun doFrame(now: Long) {
                    if (left-- == 0) return
                    scrollBy(sign * step)
                    Choreographer.getInstance().postFrameCallback(this)
                }
            }
            Choreographer.getInstance().postFrameCallback(frame)
        }
        return listOf(
            Phase("scrolls up past the bar, $step px a frame", 1900) { go(1) },
            Phase("scrolls back", 1900) { go(-1) },
        )
    }

    // --- the measurement -------------------------------------------------------------------------

    private fun run(row: Row, phases: List<Phase>, done: () -> Unit) {
        val phase = phases.firstOrNull() ?: return done()
        Probe735.reset()
        var frames = 0
        var movingFrames = 0
        var commitsWhileMoving = 0
        var seen = 0
        var place = top(root)
        val insets = LinkedHashSet<Int>()
        var sampling = true
        val startedAt = SystemClock.uptimeMillis()
        var lastMoveAt = startedAt
        // A callback runs before the layout of its frame, so it sees what the frame before it did.
        val sample = object : Choreographer.FrameCallback {
            override fun doFrame(now: Long) {
                if (!sampling) return
                val now735 = top(root)
                frames++
                insets.add(Probe735.insetTopPx(root))
                if (now735 != place) {
                    movingFrames++
                    lastMoveAt = SystemClock.uptimeMillis()
                    commitsWhileMoving += Probe735.commits.size - seen
                }
                seen = Probe735.commits.size
                place = now735
                Choreographer.getInstance().postFrameCallback(this)
            }
        }
        Choreographer.getInstance().postFrameCallback(sample)
        phase.start()
        main.postDelayed({ shoot(row, "during: ${phase.name}") {} }, phase.ms * 2 / 5)
        main.postDelayed({
            sampling = false
            val commits = Probe735.commits.toList()
            row.notes.add(
                "${phase.name}: moved in $movingFrames of $frames frames, ${commits.size} commits " +
                    "($commitsWhileMoving while moving, at ${commits.map { it.first }.distinct().size} places, " +
                    "pages ${summary(commits.map { it.second.roundToInt() })} dp), ${Probe735.resizes} resize, " +
                    "${Probe735.safeAreas} safeArea, top insets seen ${summary(insets.toList())} px",
            )
            if (page == "keyboard735") row.notes.add(keyboardTimes(phase.name, startedAt, lastMoveAt))
            shoot(row, "after: ${phase.name}") { run(row, phases.drop(1), done) }
        }, phase.ms + 600)
    }

    private fun keyboardTimes(phase: String, startedAt: Long, lastMoveAt: Long): String {
        val told = Probe735.keyboard.toList()
        val moved = lastMoveAt - startedAt
        if (told.isEmpty()) return "$phase: root moved until $moved ms, no keyboard event"
        // Only what the keyboard itself did counts. The root's report at rest always follows its last movement.
        val own = told.filter { !it.atRest }
        val ended = own.lastOrNull()
        val ahead = if (ended == null) 0 else lastMoveAt - ended.atMs
        val order = when {
            ended == null || ended.state != "didShow" -> "INVALID: the keyboard never came to rest"
            ahead >= CLEARLY_MS -> "KEYBOARD RESTED FIRST, $ahead ms before the root"
            else -> "the root rested first or at the same time"
        }
        val ownTimes = own.map { it.atMs - startedAt }
        val reports = told.filter { it.atRest }.map { "${it.overlapPx} px at ${it.atMs - startedAt} ms" }
        return "$phase: root moved until $moved ms, the keyboard's own events ${ownTimes.firstOrNull()}.." +
            "${ownTimes.lastOrNull()} ms ($order), own end ${ended?.overlapPx} px, reports at rest $reports, last ${told.last().state} with an overlap of " +
            "${told.last().overlapPx} px, all ${summary(told.map { it.overlapPx })} px"
    }

    /** The end of the field against the keyboard's top: below 0 it is under the keyboard. */
    private fun keyboard(): String {
        if (page != "keyboard735") return ""
        val keyboard = Probe735.imePx(root)
        val last = root.transitionSource("last") ?: return ", FAULT: no field"
        val fieldTop = top(last) + last.height
        val fieldBottom = fieldTop + (FIELD_DP * density).roundToInt()
        if (keyboard == 0) {
            val barTop = windowHeight - navigationBar
            val underBar = max(0, min(fieldBottom, windowHeight) - max(fieldTop, barTop))
            val outside = (fieldBottom - max(fieldTop, windowHeight)).coerceAtLeast(0)
            return ", no keyboard, line ends ${barTop - fieldTop} px above the bar, " +
                "field $fieldTop..$fieldBottom: $underBar px under the bar, $outside px below the window"
        }
        val room = windowHeight - keyboard - fieldBottom
        val verdict = if (room < 0) "UNDER THE KEYBOARD by ${-room} px" else "$room px above the keyboard"
        return ", keyboard $keyboard px, field ends at $fieldBottom: $verdict, overlap read now ${Probe735.overlapPx(root)} px"
    }

    private fun summary(values: List<Int>): String {
        val distinct = values.distinct()
        return if (distinct.size <= 4) distinct.toString() else "${distinct.first()}..${distinct.last()} (${distinct.size} values)"
    }

    private fun top(view: View) = IntArray(2).also { view.getLocationInWindow(it) }[1]

    /** What a person sees of the root: its place, its insets, and what the bars cover of its lines. */
    private fun describe(): String {
        if (!root.isAttachedToWindow) return "no root yet"
        val first = root.transitionSource("first")
        val last = root.transitionSource("last")
        if (first == null || last == null) return "FAULT: the page has no lines"
        val firstTop = top(first)
        val lastBottom = top(last) + last.height
        val coveredTop = if (firstTop + first.height > 0) max(0, statusBar - firstTop) else 0
        val coveredBottom = if (lastBottom - last.height < windowHeight) {
            max(0, min(windowHeight, lastBottom) - (windowHeight - navigationBar))
        } else {
            0
        }
        return "root ${top(root)}..${top(root) + root.height}, page ${Probe735.pageDp(root).roundToInt()} dp, " +
            "insets ${Probe735.insetTopPx(root)}/${Probe735.insetBottomPx(root)} px, " +
            "covered: first line $coveredTop px, last line $coveredBottom px" + keyboard()
    }

    private fun shoot(row: Row, name: String, then: () -> Unit) {
        val state = describe()
        val decor = window.decorView
        val picture = Bitmap.createBitmap(decor.width, decor.height, Bitmap.Config.ARGB_8888)
        fun finish(how: String) {
            val tint = Paint().apply { color = Color.argb(90, 220, 38, 38) }
            Canvas(picture).apply {
                drawRect(0f, 0f, width.toFloat(), statusBar.toFloat(), tint)
                drawRect(0f, (height - navigationBar).toFloat(), width.toFloat(), height.toFloat(), tint)
                // The keyboard is a window of its own, which this picture does not contain.
                val keyboard = if (page == "keyboard735" && root.isAttachedToWindow) Probe735.imePx(root) else 0
                tint.color = Color.argb(150, 55, 65, 81)
                drawRect(0f, (height - keyboard).toFloat(), width.toFloat(), height.toFloat(), tint)
            }
            row.shots.add(Shot(name, picture))
            row.notes.add("$name: $state$how")
            then()
        }
        fun draw(why: String) {
            decor.draw(Canvas(picture))
            finish(" (drawn, $why)")
        }
        try {
            PixelCopy.request(window, Rect(0, 0, decor.width, decor.height), picture, { result ->
                if (result == PixelCopy.SUCCESS) finish("") else draw("copy gave $result")
            }, main)
        } catch (e: IllegalArgumentException) {
            draw(e.toString())
        }
    }

    private fun showSheet(stage: FrameLayout, group: Int) {
        val sheet = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(12, (48 * density).roundToInt(), 12, 0)
            setBackgroundColor(Color.WHITE)
        }
        sheet.post { readBars(sheet.rootWindowInsets) }
        val title = text("", 10f)
        sheet.addView(title)
        for (row in rows) {
            sheet.addView(text(row.name, 10f))
            val pictures = LinearLayout(this)
            for (shot in row.shots) {
                pictures.addView(
                    LinearLayout(this).apply {
                        orientation = LinearLayout.VERTICAL
                        setPadding(4, 4, 4, 4)
                        addView(text(shot.name, 6f))
                        addView(ImageView(context).apply {
                            setImageBitmap(shot.picture)
                            adjustViewBounds = true
                        })
                    },
                    LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f),
                )
            }
            // Five columns everywhere, so that every picture has the same scale.
            repeat(5 - row.shots.size) { pictures.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f)) }
            sheet.addView(pictures)
            sheet.addView(text(row.notes.joinToString("\n"), 6f))
            row.notes.forEach { Log.i(TAG, "RESULT ${row.name} | $it") }
        }
        val scroll = ScrollView(this).apply { addView(sheet) }
        stage.addView(scroll, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        // Scaled down until one screenshot shows all of it.
        scroll.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
            val scale = minOf(1f, scroll.height.toFloat() / sheet.height)
            sheet.pivotX = 0f
            sheet.pivotY = 0f
            sheet.scaleX = scale
            sheet.scaleY = scale
        }
        stage.post {
            readBars(stage.rootWindowInsets)
            val bars = if (statusBar == 0) "FAULT: this device has no status bar" else "bars $statusBar/$navigationBar px"
            title.text = "DONE group $group ${intent.getStringExtra("side").orEmpty()}, $bars, window $windowHeight px"
            Log.i(TAG, if (statusBar == 0) bars else "DONE $group")
        }
    }

    private fun text(value: String, sp: Float) = TextView(this).apply {
        text = value
        textSize = sp
        setTextColor(Color.BLACK)
    }
}

private const val LIST_TOP_DP = 80
private const val FIELD_DP = 40
