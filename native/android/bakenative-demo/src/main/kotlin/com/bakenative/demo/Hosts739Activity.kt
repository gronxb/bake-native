package com.bakenative.demo

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.MotionEvent
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.fragment.app.FragmentActivity
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import androidx.viewpager2.widget.ViewPager2
import com.bakenative.BakeNativeRootView
import kotlin.math.roundToInt

/**
 * A root that its host takes out of the window and puts back, for #739. The page is tapped twice
 * and gets a text; after the return it must hold both, have run its timer, and count one more tap.
 * Every host has an activity of its own.
 */
class Hosts739Activity : FragmentActivity() {
    private class Move(val away: () -> Unit, val back: () -> Unit)

    private class Case(val name: String, val show: Hosts739Activity.(FrameLayout) -> Move)

    private class Shot(val name: String, val picture: Bitmap)

    private class Row(val name: String) {
        val shots = ArrayList<Shot>()
        val notes = ArrayList<String>()
    }

    /** What JavaScript shows in the last field. */
    private data class State(val count: Int, val typed: String, val ticks: Int)

    private companion object {
        const val TAG = "Hosts739"
        const val CARD_DP = 160
        const val TOP_DP = 120
        const val AWAY_MS = 2000L
        const val SETTLE_MS = 600L
        const val FAR = 30
        const val TYPED = "abc"
        val STATE = Regex("count=(\\d+);typed=(.*);ticks=(\\d+)")
        val rows = ArrayList<Row>()
        val CASES = listOf(
            Case("removeView, then addView") { removeAndAdd(it) },
            Case("RecyclerView row, scrolled away and back") { recycler(it) },
            Case("LazyColumn item with onReset, scrolled away and back") { lazyColumn(it) },
            Case("ViewPager2 page, four pages away and back") { pager(it) },
        )
    }

    private val main = Handler(Looper.getMainLooper())
    private val density get() = resources.displayMetrics.density
    private val cardPx get() = (CARD_DP * density).roundToInt()
    private val roots = ArrayList<BakeNativeRootView>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(null)
        val index = intent.getIntExtra("index", 0)
        if (index == 0) rows.clear()
        val stage = FrameLayout(this).apply { setBackgroundColor(Color.LTGRAY) }
        setContentView(stage)
        if (index >= CASES.size) return showSheet(stage)
        // Away from the bars, so that no inset moves the lines of the page.
        val place = FrameLayout(this)
        stage.addView(
            place,
            FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT).apply { topMargin = (TOP_DP * density).roundToInt() },
        )
        stage.post {
            val case = CASES[index]
            val row = Row(case.name).also { rows.add(it) }
            val move = case.show(this, place)
            measure(row, move) {
                startActivity(Intent(intent).putExtra("index", index + 1))
                finish()
            }
        }
    }

    // --- the hosts -------------------------------------------------------------------------------

    private fun newRoot(): BakeNativeRootView {
        val root = BakeNativeRootView(this).also { roots.add(it) }
        root.ignoresSafeArea = true
        root.bundleAssetPrefix = "page739"
        fun asset(name: String) = assets.open("page739/$name").use { it.readBytes() }
        root.loadBundle(
            asset("frame.baked"), asset("app.hbc"), window.decorView.width / density, CARD_DP.toFloat(),
        )
        return root
    }

    private fun removeAndAdd(place: FrameLayout): Move {
        val root = newRoot()
        fun add() = place.addView(root, FrameLayout.LayoutParams(MATCH_PARENT, cardPx))
        add()
        return Move({ place.removeView(root) }, { add() })
    }

    /** The first item is the root, all others are plain. */
    private inner class Items(val size: Int, val heightPx: Int) : RecyclerView.Adapter<RecyclerView.ViewHolder>() {
        override fun getItemCount() = size
        override fun getItemViewType(position: Int) = if (position == 0) 1 else 0
        override fun onBindViewHolder(holder: RecyclerView.ViewHolder, position: Int) = Unit
        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): RecyclerView.ViewHolder {
            val view = if (viewType == 1) newRoot() else text("plain", 14f)
            view.layoutParams = RecyclerView.LayoutParams(MATCH_PARENT, heightPx)
            return object : RecyclerView.ViewHolder(view) {}
        }
    }

    private fun recycler(place: FrameLayout): Move {
        val list = RecyclerView(this)
        list.layoutManager = LinearLayoutManager(this)
        list.adapter = Items(FAR + 10, cardPx)
        place.addView(list, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        return Move({ list.scrollToPosition(FAR) }, { list.scrollToPosition(0) })
    }

    private fun lazyColumn(place: FrameLayout): Move {
        val state = LazyListState()
        val view = ComposeView(this).apply {
            setContent {
                LazyColumn(state = state) {
                    item(contentType = "root") {
                        AndroidView(
                            factory = { newRoot() },
                            modifier = Modifier.fillMaxWidth().height(CARD_DP.dp),
                            onReset = { },
                            onRelease = { it.destroy() },
                        )
                    }
                    items(count = FAR + 10, contentType = { "plain" }) {
                        Spacer(Modifier.fillMaxWidth().height(CARD_DP.dp))
                    }
                }
            }
        }
        place.addView(view, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        return Move({ state.requestScrollToItem(FAR) }, { state.requestScrollToItem(0) })
    }

    private fun pager(place: FrameLayout): Move {
        val pager = ViewPager2(this)
        pager.adapter = Items(5, MATCH_PARENT)
        place.addView(pager, FrameLayout.LayoutParams(MATCH_PARENT, cardPx))
        return Move({ pager.setCurrentItem(4, false) }, { pager.setCurrentItem(0, false) })
    }

    // --- the measurement -------------------------------------------------------------------------

    private fun measure(row: Row, move: Move, done: () -> Unit) {
        untilReady(row, SystemClock.uptimeMillis() + 8000, done) { root ->
            tap(root) {
                tap(root) {
                    fields(root).first().append(TYPED)
                    later(SETTLE_MS) { comeAndGo(row, move, root, done) }
                }
            }
        }
    }

    private fun untilReady(row: Row, end: Long, done: () -> Unit, then: (BakeNativeRootView) -> Unit) {
        val root = roots.lastOrNull()
        val state = root?.let { state(it) }
        when {
            // The timer has run, so the page hears events.
            root != null && state != null && state.ticks > 1 -> then(root)
            SystemClock.uptimeMillis() < end -> later(100) { untilReady(row, end, done, then) }
            else -> {
                row.notes.add("FAULT: the page did not start, it shows $state")
                shoot(row, "not started", done)
            }
        }
    }

    private fun comeAndGo(row: Row, move: Move, root: BakeNativeRootView, done: () -> Unit) {
        val before = state(root)
        val sound = before?.count == 2 && before.typed == TYPED
        row.notes.add((if (sound) "" else "FAULT, the start is wrong: ") + "before: $before")
        shoot(row, "before") {
            move.away()
            later(AWAY_MS) {
                val left = !root.isAttachedToWindow
                row.notes.add((if (left) "" else "FAULT, the root never left: ") + "away: attached ${!left}")
                shoot(row, "away") {
                    move.back()
                    later(SETTLE_MS) { afterReturn(row, root, before, done) }
                }
            }
        }
    }

    private fun afterReturn(row: Row, old: BakeNativeRootView, before: State?, done: () -> Unit) {
        val shown = roots.lastOrNull { it.isAttachedToWindow }
        val back = shown?.let { state(it) }
        val ran = (back?.ticks ?: 0) - (before?.ticks ?: 0)
        row.notes.add(
            "${verdict(shown === old)} the same view is back (${roots.size} roots made); " +
                "${verdict(back?.count == 2 && back.typed == TYPED)} the page shows $back; " +
                "${verdict(shown?.let { fields(it).firstOrNull()?.text?.toString() } == TYPED)} the field holds the text; " +
                "${verdict(ran >= 4)} the timer ran $ran times since \"before\"",
        )
        shoot(row, "back") {
            if (shown == null) return@shoot done()
            tap(shown) {
                val last = state(shown)
                row.notes.add(
                    "${verdict(last?.count == 3)} one more tap: $last; " +
                        "${verdict((last?.ticks ?: 0) > (back?.ticks ?: 0))} the timer still runs",
                )
                shoot(row, "back, one more tap", done)
            }
        }
    }

    private fun verdict(good: Boolean) = if (good) "OK" else "RED"

    /** A finger on the button, sent through the window. */
    private fun tap(root: View, then: () -> Unit) {
        val at = IntArray(2).also { root.getLocationInWindow(it) }
        val x = at[0] + root.width / 2f
        val y = at[1] + 24 * density
        val start = SystemClock.uptimeMillis()
        fun send(action: Int) {
            val event = MotionEvent.obtain(start, SystemClock.uptimeMillis(), action, x, y, 0)
            window.decorView.dispatchTouchEvent(event)
            event.recycle()
        }
        send(MotionEvent.ACTION_DOWN)
        later(60) {
            send(MotionEvent.ACTION_UP)
            later(SETTLE_MS, then)
        }
    }

    private fun fields(view: View): List<EditText> = when (view) {
        is EditText -> listOf(view)
        is ViewGroup -> (0 until view.childCount).flatMap { fields(view.getChildAt(it)) }
        else -> emptyList()
    }

    private fun state(root: View): State? =
        fields(root).firstNotNullOfOrNull { STATE.matchEntire(it.text.toString()) }
            ?.destructured?.let { (count, typed, ticks) -> State(count.toInt(), typed, ticks.toInt()) }

    private fun later(ms: Long, then: () -> Unit) {
        main.postDelayed({ then() }, ms)
    }

    private fun shoot(row: Row, name: String, then: () -> Unit) {
        val decor = window.decorView
        // Only the place of the card and a little around it.
        val part = Rect(0, ((TOP_DP - 16) * density).roundToInt(), decor.width, ((TOP_DP + CARD_DP + 16) * density).roundToInt())
        val picture = Bitmap.createBitmap(part.width(), part.height(), Bitmap.Config.ARGB_8888)
        fun finish(how: String) {
            row.shots.add(Shot(name + how, picture))
            then()
        }
        fun draw(why: String) {
            decor.draw(Canvas(picture).apply { translate(0f, -part.top.toFloat()) })
            finish(" (drawn, $why)")
        }
        try {
            PixelCopy.request(window, part, picture, { result ->
                if (result == PixelCopy.SUCCESS) finish("") else draw("copy gave $result")
            }, main)
        } catch (e: IllegalArgumentException) {
            draw(e.toString())
        }
    }

    private fun showSheet(stage: FrameLayout) {
        val sheet = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(12, (48 * density).roundToInt(), 12, 0)
            setBackgroundColor(Color.WHITE)
        }
        val notes = rows.flatMap { it.notes }
        val red = notes.sumOf { note -> note.split("; ").count { it.startsWith("RED") } }
        val faults = notes.count { it.startsWith("FAULT") }
        sheet.addView(text("DONE ${rows.size} hosts, $red red, $faults faults", 12f))
        for (row in rows) {
            sheet.addView(text(row.name, 11f))
            val pictures = LinearLayout(this)
            for (shot in row.shots) {
                pictures.addView(
                    LinearLayout(this).apply {
                        orientation = LinearLayout.VERTICAL
                        setPadding(4, 4, 4, 4)
                        addView(text(shot.name, 7f))
                        addView(ImageView(context).apply {
                            setImageBitmap(shot.picture)
                            adjustViewBounds = true
                        })
                    },
                    LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f),
                )
            }
            sheet.addView(pictures)
            for (note in row.notes) {
                sheet.addView(text(note.replace("; ", "\n"), 7f))
                Log.i(TAG, "RESULT ${row.name} | $note")
            }
        }
        stage.addView(ScrollView(this).apply { addView(sheet) }, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        Log.i(TAG, "DONE $red red, $faults faults")
    }

    private fun text(value: String, sp: Float) = TextView(this).apply {
        text = value
        textSize = sp
        setTextColor(Color.BLACK)
    }
}
