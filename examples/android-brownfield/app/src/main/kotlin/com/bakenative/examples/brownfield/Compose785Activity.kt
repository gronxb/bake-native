package com.bakenative.examples.brownfield

import android.content.Context
import android.graphics.Rect
import android.os.Bundle
import android.util.Log
import android.view.View
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.AbstractComposeView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.sp
import com.bakenative.BakeNativeCustomViewRegistry
import com.bakenative.BakeNativeRootView
import com.bakenative.NativeView
import com.bakenative.ViewDefinition
import java.io.FileDescriptor
import java.io.PrintWriter
import kotlin.math.roundToInt

/** Only Compose draws this pink, so a pink pixel shows that the Compose content is on the screen. */
class Compose785Card(context: Context) : AbstractComposeView(context) {
    var label by mutableStateOf("")

    @Composable
    override fun Content() {
        Box(Modifier.fillMaxSize().background(Color(0xFFE11D8F)), contentAlignment = Alignment.Center) {
            BasicText(label, style = TextStyle(color = Color.White, fontSize = 16.sp))
        }
    }
}

/**
 * Test only (#785): Compose views in a root that is offset and smaller than the window.
 * With `--ez early true` the root loads first and gets into the window 1.5 s later.
 * With `--ez hidden true` too it is hidden then, and the host shows it 6 s later.
 * With `--ez late true` the page has one more card without a box, and shows it 6 s later.
 */
class Compose785Activity : ComponentActivity() {
    private val cards = mutableListOf<Compose785Card>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(null)
        BakeNativeCustomViewRegistry.register(object : NativeView<Compose785Card> {
            override fun definition() = ViewDefinition<Compose785Card> {
                Name("Compose785")
                View { context -> Compose785Card(context).also { cards += it } }
                Prop<String>("label") { view, label -> view.label = label }
            }
        })
        val metrics = resources.displayMetrics
        fun px(dp: Int) = (dp * metrics.density).roundToInt()
        val width = metrics.widthPixels - px(2 * SIDE)
        val height = metrics.heightPixels - px(TOP + BOTTOM)
        val root = BakeNativeRootView(this)
        val window = FrameLayout(this).apply { setBackgroundColor(android.graphics.Color.LTGRAY) }
        val place = FrameLayout.LayoutParams(width, height).apply { setMargins(px(SIDE), px(TOP), 0, 0) }
        setContentView(window)
        fun load() =
            root.loadBundleFromAssets("react/screen-stack", width / metrics.density, height / metrics.density)
        val hidden = intent.getBooleanExtra("hidden", false)
        if (hidden) root.visibility = View.INVISIBLE
        if (intent.getBooleanExtra("late", false)) root.initialProps = mapOf("late" to true)
        if (!intent.getBooleanExtra("early", false)) {
            window.addView(root, place)
            load()
            return
        }
        load()
        window.postDelayed({
            Log.i("Compose785", "views before the attach: ${cards.size}")
            window.addView(root, place)
        }, 1500)
        if (!hidden) return
        window.postDelayed({
            val ready = cards.count { it.isAttachedToWindow && (it.parent as View).width > 0 && !it.isShown }
            Log.i("Compose785", "hidden views in the window: $ready")
            root.visibility = View.VISIBLE
        }, 7500)
    }

    /** `adb shell dumpsys activity <this>`: where each shown card is, and how much of it. */
    override fun dump(prefix: String, fd: FileDescriptor?, writer: PrintWriter, args: Array<out String>?) {
        val visible = Rect()
        val at = IntArray(2)
        for (card in cards) {
            if (!card.isAttachedToWindow || !card.isShown || !card.getGlobalVisibleRect(visible)) continue
            card.getLocationOnScreen(at)
            writer.println(
                "CARD|${card.label}|${at[0]}|${at[1]}|${card.width}|${card.height}|${visible.width()}|${visible.height()}",
            )
        }
    }

    private companion object {
        const val SIDE = 12
        const val TOP = 72
        const val BOTTOM = 96
    }
}
