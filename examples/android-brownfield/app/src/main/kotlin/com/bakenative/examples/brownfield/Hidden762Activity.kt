package com.bakenative.examples.brownfield

import android.app.Dialog
import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.addCallback
import androidx.fragment.app.FragmentActivity
import com.bakenative.BakeNativeRootView
import com.bakenative.BakeNativeScreen
import kotlin.math.roundToInt

/** Test only (#762): the host hides a root with a screen stack, as a plain view or with its dialog. It counts its Backs. */
class Hidden762Activity : FragmentActivity() {
    private var backs = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(null)
        val count = TextView(this).apply { text = "Host backs: 0" }
        // Before any stack adds a callback of its own, so a page that takes Back goes first.
        onBackPressedDispatcher.addCallback(this) { count.text = "Host backs: ${++backs}" }
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            fitsSystemWindows = true
            setBackgroundColor(Color.LTGRAY)
            addView(count)
        }
        if (intent.getBooleanExtra("dialog", false)) inDialog(column) else inCard(column)
        setContentView(column)
    }

    private fun px(dp: Int) = (dp * resources.displayMetrics.density).roundToInt()

    /** Offset and smaller than the window. */
    private fun newCard() = FrameLayout(this).apply {
        val width = resources.displayMetrics.widthPixels - px(32)
        val root = BakeNativeRootView(this@Hidden762Activity)
        BakeNativeScreen.installStack(this@Hidden762Activity, root)
        addView(root, FrameLayout.LayoutParams(width, px(HEIGHT)).apply { leftMargin = px(16) })
        root.loadBundleFromAssets("react/screen-stack", width / resources.displayMetrics.density, HEIGHT.toFloat())
    }

    private fun button(label: String, onClick: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        setOnClickListener { onClick() }
    }

    private fun inCard(column: LinearLayout) {
        val card = newCard()
        column.addView(button("Card gone") { card.visibility = View.GONE })
        column.addView(button("Card invisible") { card.visibility = View.INVISIBLE })
        column.addView(button("Card shown") { card.visibility = View.VISIBLE })
        column.addView(card, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
    }

    private fun inDialog(column: LinearLayout) {
        val dialog = Dialog(this)
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(button("Dialog hidden") { dialog.hide() })
            addView(newCard())
        }
        dialog.setContentView(content)
        column.addView(button("Dialog shown") { dialog.show() })
    }

    private companion object {
        const val HEIGHT = 420
    }
}
