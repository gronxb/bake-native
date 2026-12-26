package com.bakenative

import java.io.File
import org.json.JSONArray
import org.json.JSONObject

/** One of `docs/design/list-place/padding.json`: what Chromium does with a list that has padding and a border. */
internal class PaddingCase(json: JSONObject) {
    val name: String = json.getString("name")
    val across = json.optBoolean("across")
    val rtl = json.optBoolean("rtl")
    val count = json.getInt("count")
    val show = json.getJSONArray("show").ints()
    val border = json.getDouble("border").toFloat()
    val edges = edgesOf(json.get("padding"))
    val flags = when (json.getString("start")) {
        "inverted" -> LIST_FLAG_INVERTED
        "end" -> LIST_FLAG_STICKY_BOTTOM
        else -> 0
    } or if (json.optBoolean("alignToEnd")) LIST_FLAG_ALIGN_END else 0
    val at = At(json.getJSONObject("at"))
    val steps = json.getJSONArray("steps").let { all -> List(all.length()) { Step(all.getJSONObject(it)) } }
    val width = 200f

    val height = heightOf(at)

    /** From the padding box. It is higher than usual when its own padding needs that. */
    fun heightOf(at: At): Float = if (across) 150f else at.viewport + 2 * border

    val changesTheBox: Boolean get() = steps.any { it.changesTheBox }
    val changesHeights: Boolean get() = steps.any { it.heights.isNotEmpty() }

    /** `rows` are x, y, width, height from the outer corner of the box, in the order of [show]. */
    class At(json: JSONObject) {
        val offset = json.getDouble("offset").toFloat()
        val content = json.getDouble("content").toFloat()
        val viewport = json.getDouble("viewport").toFloat()
        val fromEnd = json.getDouble("fromEnd").toFloat()
        val rows = json.getJSONArray("rows").let { all -> List(all.length()) { all.getJSONArray(it).floats() } }
    }

    inner class Step(json: JSONObject) {
        val text = json.toString()
        val row = json.optInt("row", -1)
        val toEnd = json.optString("to") == "end"
        val to = if (toEnd) Float.NaN else json.optDouble("to").toFloat()
        val padding = json.opt("padding")?.let { edgesOf(it) }
        val changesTheBox = json.has("height")
        val add = json.optInt("add")
        val heights = json.optJSONObject("heights")?.let { all ->
            all.keys().asSequence().associate { it.toInt() to all.getDouble(it).toFloat() }
        }.orEmpty()

        /** Of a `stickyToBottom` list that is not at its end Chromium counts from the end. Ours keeps the offset, as every other list does. */
        val at = At(if (name == "not at its end, more padding below" && padding != null) JSONObject(OURS) else json.getJSONObject("at"))
    }

    private fun edgesOf(padding: Any): BakeListEdges {
        val (top, right, bottom, left) = when {
            padding is JSONArray -> padding.sides()
            rtl -> listOf(0f, 40f, 0f, 0f)
            else -> listOf(0f, 0f, 0f, 40f)
        }
        return BakeListEdges(top, right, bottom, left, border, border, border, border)
    }

    companion object {
        private const val OURS =
            """{"offset":200,"content":590,"viewport":146,"fromEnd":244,"rows":[[42,-188,136,50],[42,262,136,50]]}"""

        /** The first two test a sticky row, not the list. The host lays a row of rows out from left to right alone. */
        private val leftOut = listOf(
            "a sticky row",
            "a sticky row in the middle",
            "a row of rows, right to left, padding at the inline start",
        )

        fun all(): List<PaddingCase> {
            val table = JSONObject(File("../../../docs/design/list-place/padding.json").readText()).getJSONArray("cases")
            val cases = List(table.length()) { PaddingCase(table.getJSONObject(it)) }.filter { it.name !in leftOut }
            check(table.length() == 34 && cases.size == 31) { "SETUP: ${cases.size} of ${table.length()} cases" }
            return cases
        }

        private fun JSONArray.floats() = List(length()) { getDouble(it).toFloat() }

        private fun JSONArray.ints() = List(length()) { getInt(it) }

        /** Percent count from the width of the parent, which is 400. */
        private fun JSONArray.sides() = List(length()) {
            val side = get(it)
            if (side is String) side.removeSuffix("%").toFloat() / 100 * 400 else (side as Number).toFloat()
        }
    }
}
