package com.bakenative

import android.app.Dialog
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** A page of 300 x 240 at (24, 100) in its window, and a Modal in a dialog that fills the window. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = WINDOW_400_BY_800)
class ParityLayoutDumpTest {
    private val activity = visibleActivity().get()
    private val decor = activity.window.decorView as ViewGroup
    private val root = FrameLayout(activity)
    private val inPage = View(activity).also(root::addView)

    init {
        decor.addView(root)
        placePage()
    }

    private fun placePage() {
        decor.layout(0, 0, 400, 800)
        root.layout(24, 100, 324, 340)
    }

    private fun dialog(width: Int, height: Int): View {
        val view = View(activity)
        val dialog = Dialog(activity, android.R.style.Theme_Translucent_NoTitleBar).apply { setContentView(view); show() }
        // The looper attaches the dialog's window, and lays out both windows in its own way: the sizes come after it.
        shadowOf(Looper.getMainLooper()).idle()
        dialog.window!!.decorView.layout(0, 0, width, height)
        placePage()
        return view
    }

    private fun nodes(vararg paths: String) = JSONArray(
        paths.mapIndexed { i, path -> JSONObject().put("path", path).put("node_ptr", i + 1L).put("rect", JSONArray(listOf(1, 2, 3, 4))) },
    )

    private fun marked(paths: List<String>, views: List<View?>): JSONObject {
        val dump = JSONObject().put("nodes", nodes(*paths.toTypedArray()))
        markPresented(root, nodes(*paths.toTypedArray()), dump) { views[it.toInt() - 1] }
        return dump
    }

    private fun JSONObject.presentedPaths(): List<String> {
        val nodes = getJSONArray("nodes")
        return (0 until nodes.length()).map(nodes::getJSONObject).filter { it.optBoolean("inPresentedWindow") }.map { it.getString("path") }
    }

    @Test
    fun namesWhatTheDialogShowsAndTheDialogsOwnSize() {
        val modal = dialog(390, 777)
        // `1/0` is a run of text without a view: it is where its parent is.
        val dump = marked(listOf("0", "0/0", "1", "1/0"), listOf(inPage, null, modal, null))
        assertEquals(listOf("1", "1/0"), dump.presentedPaths())
        val density = activity.resources.displayMetrics.density.toDouble()
        val presented = dump.getJSONObject("presented")
        // The size of the dialog's window as it is, not that of the page or of the screen.
        assertEquals("${JSONArray(listOf(390 / density, 777 / density))}", "${presented.getJSONArray("window")}")
        assertEquals("${JSONArray(listOf(24 / density, 100 / density))}", "${presented.getJSONArray("root")}")
        // The core's boxes stay as they are.
        assertEquals("[1,2,3,4]", "${dump.getJSONArray("nodes").getJSONObject(2).getJSONArray("rect")}")
    }

    @Test
    fun aPageWithoutAModalSaysNothing() {
        val dump = marked(listOf("0", "0/0", "1"), listOf(inPage, null, View(activity)))
        assertEquals(emptyList<String>(), dump.presentedPaths())
        assertFalse(dump.has("presented"))
    }

    @Test
    fun twoWindowsHaveNoCommonCorner() {
        val views = listOf(dialog(400, 800), dialog(400, 300))
        assertThrows(IllegalStateException::class.java) { marked(listOf("0", "1"), views) }
    }
}
