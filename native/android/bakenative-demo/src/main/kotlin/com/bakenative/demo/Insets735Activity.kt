package com.bakenative.demo

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.View
import android.view.WindowInsets
import android.widget.FrameLayout
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.fragment.app.FragmentActivity

/**
 * For #735: which insets a view in a Compose list gets at its place, and which its window reports at the same moment.
 * It needs no page, so the view is a plain one. A place counts only if it lies under the status bar.
 */
class Insets735Activity : FragmentActivity() {
    private class Seen(val top: Int, val given: Int, val window: Int)

    private val main = Handler(Looper.getMainLooper())
    private val scroll = ScrollState(0)
    private val seen = ArrayList<Seen>()
    private lateinit var card: View

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(null)
        window.setDecorFitsSystemWindows(false)
        card = object : FrameLayout(this) {
            override fun onApplyWindowInsets(insets: WindowInsets): WindowInsets {
                if (isAttachedToWindow) note(insets)
                return super.onApplyWindowInsets(insets)
            }
        }
        setContentView(ComposeView(this).apply {
            setContent {
                Column(Modifier.fillMaxSize().verticalScroll(scroll)) {
                    Spacer(Modifier.height(100.dp))
                    AndroidView(factory = { card }, modifier = Modifier.fillMaxWidth().height(200.dp))
                    Spacer(Modifier.height(1500.dp))
                }
            }
        })
        main.postDelayed({ stopAt(PLACES) }, REST_MS)
    }

    private fun top() = IntArray(2).also { card.getLocationInWindow(it) }[1]

    private fun statusBar(insets: WindowInsets) = insets.getInsets(WindowInsets.Type.statusBars()).top

    private fun note(insets: WindowInsets) {
        val now = Seen(top(), statusBar(insets), statusBar(card.rootWindowInsets))
        seen.add(now)
        Log.i(TAG, "at ${now.top}: given ${now.given}, window ${now.window}")
    }

    private fun stopAt(places: List<Int>) {
        if (places.isEmpty()) return judge()
        scroll.dispatchRawDelta((top() - places.first()).toFloat())
        main.postDelayed({
            Log.i(TAG, "rests at ${top()}, expected ${places.first()}")
            stopAt(places.drop(1))
        }, REST_MS)
    }

    private fun judge() {
        val bar = statusBar(card.rootWindowInsets)
        for (place in PLACES) {
            val last = seen.lastOrNull { it.top == place }
            when {
                bar <= PLACES.max() -> Log.e(TAG, "FAULT: the status bar has $bar px, so no place lies under it")
                last == null -> Log.e(TAG, "FAULT: no insets came at $place")
                last.window != bar -> Log.e(TAG, "FAULT: at $place the window reports ${last.window}, not $bar")
                last.given != bar - place -> Log.e(TAG, "FAULT: at $place the view gets ${last.given}, not ${bar - place}")
                else -> Log.i(TAG, "RESULT at $place: given ${last.given}, window ${last.window}")
            }
        }
        Log.i(TAG, "DONE")
    }

    private companion object {
        const val TAG = "Insets735"
        const val REST_MS = 1000L
        val PLACES = listOf(40, 20)
    }
}
