package com.bakenative.demo

import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Choreographer
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.ViewTreeObserver
import android.view.WindowInsets
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.coordinatorlayout.widget.CoordinatorLayout
import androidx.fragment.app.FragmentActivity
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.bakenative.BakeNativeRootView
import com.bakenative.Probe735
import com.google.android.material.bottomsheet.BottomSheetBehavior
import kotlin.math.roundToInt

/**
 * The insets in the first pictures of a card, for #735. The first six hosts show
 * the card 120 dp below the top of the window, where no bar covers it, and never move it: any inset in
 * a picture is one of a place where the card never was. The sheets are as low, but touch the lower bar.
 */
class First735Activity : FragmentActivity() {
    /** What one drawn frame shows. */
    private data class Picture(val top: Int, val insetTop: Int, val insetBottom: Int, val pageDp: Int)

    private class Host(val name: String, val show: First735Activity.(FrameLayout) -> Unit)

    private companion object {
        const val TAG = "Moves735"
        const val TOP_DP = 120
        const val CARD_DP = 200
        const val WATCH_MS = 1500L
        const val RESIZED_FRAMES = 20
        val HOSTS = listOf(
            Host("FrameLayout with a margin") { frame(it) },
            Host("Compose Column") { stage -> compose(stage) { InColumn() } },
            Host("Compose LazyColumn") { stage -> compose(stage) { InLazyColumn() } },
            Host("Compose Scaffold with a top bar") { stage -> compose(stage) { InScaffold() } },
            Host("RecyclerView that fills its parent") { list(it, fills = true) },
            Host("RecyclerView with wrap_content") { list(it, fills = false) },
            Host("Material bottom sheet, collapsed") { sheet(it) },
            Host("Compose ModalBottomSheet") { stage -> compose(stage) { InModalSheet() } },
        )
    }

    private val main = Handler(Looper.getMainLooper())
    private val density get() = resources.displayMetrics.density
    private val lines = ArrayList<String>()
    private val pictures = ArrayList<Picture>()
    private var root: BakeNativeRootView? = null
    private lateinit var stage: FrameLayout
    private var statusBar = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(null)
        if (Build.VERSION.SDK_INT >= 30) window.setDecorFitsSystemWindows(false)
        stage = FrameLayout(this).apply { setBackgroundColor(Color.WHITE) }
        setContentView(stage)
        // The window rests before the first host comes, as when an app opens a screen or a card.
        main.postDelayed({
            val insets = stage.rootWindowInsets
            @Suppress("DEPRECATION")
            statusBar = if (Build.VERSION.SDK_INT >= 30) {
                insets.getInsets(WindowInsets.Type.statusBars()).top
            } else {
                insets.systemWindowInsetTop
            }
            run(0)
        }, 1000)
    }

    private fun run(index: Int) {
        val host = HOSTS.getOrNull(index) ?: return resizeSheet()
        pictures.clear()
        root = null
        Probe735.reset()
        host.show(this, stage)
        main.postDelayed({
            val line = "${host.name}: ${summary()}, ${Probe735.commits.size} commits, ${Probe735.resizes} resize, " +
                "${Probe735.safeAreas} safeArea"
            lines.add(line)
            Log.i(TAG, "RESULT $line")
            root = null
            stage.removeAllViews()
            main.postDelayed({ run(index + 1) }, 300)
        }, WATCH_MS)
    }

    /** Every change from one drawn frame to the next, with the frame it came in. */
    private fun summary(): String {
        if (pictures.isEmpty()) return "FAULT: no frame was drawn"
        val changes = ArrayList<String>()
        var last: Picture? = null
        pictures.forEachIndexed { index, picture ->
            val before = last
            last = picture
            val same = before != null && before.copy(top = picture.top) == picture
            if (!same) {
                changes.add(
                    "frame ${index + 1} at ${picture.top} px: insets ${picture.insetTop}/${picture.insetBottom} px, " +
                        "page ${picture.pageDp} dp",
                )
            }
        }
        val verdict = if (changes.size == 1) "RIGHT FROM THE FIRST PICTURE" else "CHANGES"
        return "$verdict, ${pictures.size} frames, ends at ${pictures.last().top} px; ${changes.joinToString(" -> ")}"
    }

    // --- the hosts -------------------------------------------------------------------------------

    private fun newRoot(heightPx: Int = px(CARD_DP)): BakeNativeRootView {
        val view = BakeNativeRootView(this)
        view.bundleAssetPrefix = "page735"
        fun asset(name: String) = assets.open("page735/$name").use { it.readBytes() }
        view.loadBundle(asset("frame.baked"), asset("app.hbc"), window.decorView.width / density, heightPx / density)
        root = view
        val location = IntArray(2)
        val drawn = ViewTreeObserver.OnDrawListener {
            if (root === view && view.isAttachedToWindow && view.width > 0) {
                view.getLocationInWindow(location)
                pictures.add(
                    Picture(
                        location[1], Probe735.insetTopPx(view), Probe735.insetBottomPx(view),
                        Probe735.pageDp(view).roundToInt(),
                    ),
                )
            }
        }
        view.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) = view.viewTreeObserver.addOnDrawListener(drawn)
            override fun onViewDetachedFromWindow(v: View) = view.viewTreeObserver.removeOnDrawListener(drawn)
        })
        return view
    }

    private fun px(dp: Int) = (dp * density).roundToInt()

    private fun frame(stage: FrameLayout) = stage.addView(
        newRoot(),
        FrameLayout.LayoutParams(MATCH_PARENT, px(CARD_DP)).apply { topMargin = px(TOP_DP) },
    )

    private fun compose(stage: FrameLayout, content: @Composable () -> Unit) =
        stage.addView(ComposeView(this).apply { setContent(content) }, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))

    @Composable
    private fun Card() = AndroidView(factory = { newRoot() }, modifier = Modifier.fillMaxWidth().height(CARD_DP.dp))

    @Composable
    private fun InColumn() = Column(Modifier.fillMaxSize()) {
        Spacer(Modifier.height(TOP_DP.dp))
        Card()
    }

    @Composable
    private fun InLazyColumn() = LazyColumn(Modifier.fillMaxSize()) {
        item { Spacer(Modifier.height(TOP_DP.dp)) }
        item { Card() }
    }

    @Composable
    private fun InScaffold() = Scaffold(topBar = { Spacer(Modifier.fillMaxWidth().height(TOP_DP.dp)) }) { room ->
        Column(Modifier.padding(room)) { Card() }
    }

    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    private fun InModalSheet() = ModalBottomSheet(onDismissRequest = {}) { Card() }

    private fun list(stage: FrameLayout, fills: Boolean) {
        val column = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        column.addView(View(this), LinearLayout.LayoutParams(MATCH_PARENT, px(TOP_DP)))
        val list = RecyclerView(this).apply {
            layoutManager = LinearLayoutManager(context)
            adapter = object : RecyclerView.Adapter<RecyclerView.ViewHolder>() {
                override fun getItemCount() = 1
                override fun onCreateViewHolder(parent: ViewGroup, viewType: Int) =
                    object : RecyclerView.ViewHolder(
                        newRoot().apply { layoutParams = RecyclerView.LayoutParams(MATCH_PARENT, px(CARD_DP)) },
                    ) {}

                override fun onBindViewHolder(holder: RecyclerView.ViewHolder, position: Int) = Unit
            }
        }
        val params = if (fills) {
            LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f)
        } else {
            LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
        }
        column.addView(list, params)
        stage.addView(column, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
    }

    private fun sheet(stage: FrameLayout) {
        val coordinator = CoordinatorLayout(this)
        val sheet = FrameLayout(this)
        sheet.addView(newRoot(window.decorView.height), FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        coordinator.addView(
            sheet,
            CoordinatorLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT).apply {
                behavior = BottomSheetBehavior<View>().apply { peekHeight = px(300) }
            },
        )
        stage.addView(coordinator, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
    }

    // --- a sheet whose host animates its height ----------------------------------------------------

    /**
     * A Material sheet that stands on the lower edge of the window and grows by 12 px in each of 20
     * frames. Only the navigation bar covers it, with the same part in every frame.
     */
    private fun resizeSheet() {
        val coordinator = CoordinatorLayout(this)
        val sheet = FrameLayout(this)
        val start = px(300)
        sheet.addView(newRoot(start), FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        val params = CoordinatorLayout.LayoutParams(MATCH_PARENT, start)
        params.behavior = BottomSheetBehavior<View>().apply { state = BottomSheetBehavior.STATE_EXPANDED }
        coordinator.addView(sheet, params)
        stage.addView(coordinator, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        val frames = ArrayList<String>()
        val counts = ArrayList<Int>()
        fun note() {
            counts.add(Probe735.commits.size)
            frames.add(
                "at ${root?.let { view -> IntArray(2).also(view::getLocationInWindow)[1] }} px: " +
                    "${Probe735.commits.size} commits, ${Probe735.told}",
            )
            Probe735.reset()
        }
        // A callback runs before the layout of its frame, so it reads what the frame before it did.
        val grow = object : Choreographer.FrameCallback {
            var frame = 0

            override fun doFrame(now: Long) {
                if (frame > 0) note()
                if (frame++ == RESIZED_FRAMES) return
                sheet.layoutParams = sheet.layoutParams.apply { height = start + 12 * frame }
                Choreographer.getInstance().postFrameCallback(this)
            }
        }
        main.postDelayed({
            Probe735.reset()
            Choreographer.getInstance().postFrameCallback(grow)
        }, WATCH_MS)
        main.postDelayed({
            val line = "Sheet resized in ${frames.size} frames: commits in each $counts; afterwards " +
                "${Probe735.commits.size} commits, ${Probe735.told}; first ${frames.take(2)}; last ${frames.takeLast(1)}"
            lines.add(if (frames.size == RESIZED_FRAMES) line else "FAULT: $line")
            Log.i(TAG, "RESULT ${lines.last()}")
            frames.forEachIndexed { index, text -> Log.i(TAG, "RESIZED ${index + 1} $text") }
            root = null
            stage.removeAllViews()
            finishSheet()
        }, WATCH_MS * 2)
    }

    // --- the sheet -------------------------------------------------------------------------------

    private fun finishSheet() {
        val bars = if (statusBar == 0) "FAULT: this device has no status bar" else "status bar $statusBar px"
        val title = "DONE first pictures, ${intent.getStringExtra("side").orEmpty()}, $bars"
        stage.addView(TextView(this).apply {
            text = (listOf(title) + lines).joinToString("\n\n")
            textSize = 11f
            setTextColor(Color.BLACK)
            setPadding(24, px(48), 24, 0)
        })
        Log.i(TAG, title)
    }
}
