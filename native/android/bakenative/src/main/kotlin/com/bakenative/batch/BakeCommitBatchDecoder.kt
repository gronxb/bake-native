package com.bakenative.batch

import com.bakenative.BakeListEdges
import java.nio.ByteBuffer

/** One decoder per host. Validate every operand before the first view mutation.
 * Payloads are borrowed until their sink call returns. Recording sinks take copies.
 */
internal class BakeCommitBatchDecoder(
    private val sink: BakeBatchSink,
    private val registry: BakeViewRegistry? = null,
) {
    private val input = BatchInput()
    private val paint = BakePaintApplier()
    private val transform = DecodedTransform2D()
    private val image = DecodedImage()
    private val custom = BatchFloats(input)
    private val sticky = DecodedStickyConstraint()
    private val list = DecodedListConfig()
    private val a11y = DecodedA11y()
    private val patch = DecodedControlPatch()
    private val pool = ArrayList<DecodedTextRun>()
    private val runs = ArrayList<DecodedTextRun>()
    private val text = DecodedTextRuns(runs = runs)
    private val dispatch: () -> Unit = { read(sink) }

    fun decode(
        buffer: ByteBuffer, ops: Int, ints: Int, floats: Int, ids: Int, base: Int, additions: Array<String>?,
    ) {
        check(!input.active) { "Nested Android batch" }
        try {
            input.bind(buffer, ops, ints, floats, ids, base, additions)
            read(null)
            if (registry == null) dispatch() else registry.commit(dispatch)
            input.finish()
        } finally {
            input.release()
            clearRuns()
            image.src = ""
            patch.value = ""
            patch.placeholder = ""
            a11y.label = ""
            a11y.value = ""
            a11y.testId = ""
            a11y.hint = ""
        }
    }

    private fun clearRuns() {
        for (index in runs.indices) {
            runs[index].text = ""
            runs[index].fontFamily = ""
        }
        runs.clear()
    }

    private var i = 0
    private var f = 0
    private var s = 0
    private var op = 0

    private fun int(): Int {
        require(i < input.ints) { "op $op missing int at $i" }
        return input.int(i++)
    }

    private fun byte() = int().also { require(it in 0..255) { "op $op invalid byte $it" } }
    private fun flag() = when (val value = int()) {
        0 -> false
        1 -> true
        else -> throw IllegalArgumentException("op $op invalid flag $value")
    }

    private fun unknown(tag: Int): Nothing = throw IllegalArgumentException("op $op unknown Android batch opcode $tag")

    private fun wide(): Long {
        val lo = int().toLong() and 0xffff_ffffL
        val hi = int().toLong() and 0xffff_ffffL
        return (hi shl 32) or lo
    }

    /** Padding, then border: top, right, bottom, left. */
    private fun readEdges(at: Int, edges: BakeListEdges) {
        edges.paddingTop = input.float(at)
        edges.paddingRight = input.float(at + 1)
        edges.paddingBottom = input.float(at + 2)
        edges.paddingLeft = input.float(at + 3)
        edges.borderTop = input.float(at + 4)
        edges.borderRight = input.float(at + 5)
        edges.borderBottom = input.float(at + 6)
        edges.borderLeft = input.float(at + 7)
    }

    private fun takeFloats(count: Int): Int {
        require(count in 0..(input.floats - f)) { "op $op invalid float count $count at $f" }
        val start = f
        f += count
        return start
    }

    private fun takeStrings(count: Int): Int {
        require(count <= input.ids - s) { "op $op missing $count strings at $s" }
        val start = s
        s += count
        return start
    }

    private fun quad(out: FloatQuad, at: Int) {
        out.first = input.float(at)
        out.second = input.float(at + 1)
        out.third = input.float(at + 2)
        out.fourth = input.float(at + 3)
    }

    private fun read(sink: BakeBatchSink?) {
        i = 0
        f = 0
        s = 0
        var direct = if (input.prefix == 0) 0 else 8
        for (index in 0..input.ops) {
            while (direct < input.prefix) {
                require(input.prefix - direct >= 32)
                val sequence = input.bytes.getInt(direct)
                require(sequence in index..input.ops)
                if (sequence != index) break
                direct = paint.record(input.bytes, direct, input.prefix, sink)
            }
            if (index == input.ops) break
            op = index
            val tag = input.tag(index)
            if (tag !in OP_CREATE_VIEW..OP_LAST) unknown(tag)
            val view = wide()
            when (tag) {
                OP_CREATE_VIEW -> {
                    val code = byte()
                    val kind = requireNotNull(HostNodeKind.entries.getOrNull(code)) { "op $op invalid view kind $code" }
                    val customType = int()
                    sink?.createView(view, kind, customType)
                }
                OP_RELEASE_VIEW -> sink?.releaseView(view)
                OP_INSERT_CHILD -> {
                    val child = wide()
                    val position = int()
                    sink?.insertChild(view, child, position)
                }
                OP_REMOVE_CHILD -> {
                    val child = wide()
                    sink?.removeChild(view, child)
                }
                OP_SET_FRAME -> {
                    val p = takeFloats(4)
                    sink?.setFrame(view, input.float(p), input.float(p + 1), input.float(p + 2), input.float(p + 3))
                }
                OP_SET_TRANSFORM -> {
                    val p = takeFloats(8)
                    if (sink != null) {
                        transform.a = input.float(p)
                        transform.b = input.float(p + 1)
                        transform.c = input.float(p + 2)
                        transform.d = input.float(p + 3)
                        transform.tx = input.float(p + 4)
                        transform.ty = input.float(p + 5)
                        sink.setTransform(view, transform, input.float(p + 6), input.float(p + 7))
                    }
                }
                OP_SET_TEXT -> text(view, sink)
                OP_SET_TEXT_INSETS -> {
                    val p = takeFloats(4)
                    val unbroken = flag()
                    sink?.setTextInsets(
                        view, input.float(p), input.float(p + 1), input.float(p + 2), input.float(p + 3), unbroken,
                    )
                }
                OP_SET_IMAGE -> {
                    val fit = byte()
                    val src = input.string(takeStrings(1))
                    val p = takeFloats(8)
                    if (sink != null) {
                        image.objectFit = fit
                        image.src = src
                        image.posXPct = input.float(p)
                        image.posXPx = input.float(p + 1)
                        image.posYPct = input.float(p + 2)
                        image.posYPx = input.float(p + 3)
                        quad(image.insets, p + 4)
                        sink.setImage(view, image)
                    }
                }
                OP_SET_CONTROL -> control(view, sink)
                OP_SET_CUSTOM -> {
                    val type = int()
                    val accent = int()
                    val p = takeFloats(int())
                    val utf8 = input.string(takeStrings(1))
                    custom.start = p
                    custom.size = f - p
                    sink?.setCustom(view, type, accent, utf8, custom)
                }
                OP_SET_STICKY -> if (flag()) {
                    val mask = int()
                    val p = takeFloats(12)
                    if (sink != null) {
                        sticky.edgeMask = mask
                        sticky.insetTop = input.float(p)
                        sticky.insetRight = input.float(p + 1)
                        sticky.insetBottom = input.float(p + 2)
                        sticky.insetLeft = input.float(p + 3)
                        sticky.flowX = input.float(p + 4)
                        sticky.flowY = input.float(p + 5)
                        sticky.flowW = input.float(p + 6)
                        sticky.flowH = input.float(p + 7)
                        sticky.limitX = input.float(p + 8)
                        sticky.limitY = input.float(p + 9)
                        sticky.limitW = input.float(p + 10)
                        sticky.limitH = input.float(p + 11)
                        sink.setSticky(view, sticky)
                    }
                } else {
                    sink?.setSticky(view, null)
                }
                OP_SET_SCROLL_TO -> {
                    val p = takeFloats(2)
                    val animated = flag()
                    sink?.setScrollTo(view, input.float(p), input.float(p + 1), animated)
                }
                OP_SET_PAGE_HEIGHT -> {
                    val height = input.float(takeFloats(1))
                    sink?.setPageHeight(view, height)
                }
                OP_SET_LIST_CONFIG -> {
                    val count = int()
                    val horizontal = byte()
                    val flags = int()
                    val at = takeFloats(9)
                    list.itemCount = count
                    list.horizontal = horizontal
                    list.flags = flags
                    list.itemHeight = input.float(at)
                    readEdges(at + 1, list.edges)
                    sink?.setListConfig(view, list)
                }
                OP_LIST_SCROLL_TO -> {
                    val offset = input.float(takeFloats(1))
                    val animated = flag()
                    sink?.listScrollTo(view, offset, animated)
                }
                OP_SET_HANDLERS -> {
                    val node = wide()
                    val mask = int()
                    sink?.setHandlers(view, node, mask)
                }
                OP_SET_A11Y -> {
                    val role = byte()
                    val level = byte()
                    val flags = int()
                    val p = takeStrings(4)
                    if (sink != null) {
                        a11y.role = role
                        a11y.headingLevel = level
                        a11y.flags = flags
                        a11y.label = input.string(p)
                        a11y.value = input.string(p + 1)
                        a11y.testId = input.string(p + 2)
                        a11y.hint = input.string(p + 3)
                        sink.setA11y(view, a11y)
                    }
                }
                OP_SET_FOCUS -> {
                    val change = int()
                    require(change in 0..3) { "op $op invalid focus change $change" }
                    if (change == 3) sink?.showKeyboard(view)
                    else sink?.setFocus(view, focused = change != 0, keyboard = change != 2)
                }
                else -> unknown(tag)
            }
        }
        require(i == input.ints && f == input.floats && s == input.ids) {
            "trailing batch operands: ${input.ints - i} ints, ${input.floats - f} floats, ${input.ids - s} strings"
        }
    }

    private fun text(view: Long, sink: BakeBatchSink?) {
        val count = int()
        val maxLines = byte()
        val align = byte()
        val overflow = byte()
        val direction = byte()
        // Bits 0 to 3: text-transform. Bit 4: unbroken lines.
        val transform = byte()
        val insets = takeFloats(4)
        require(count >= 0 && count <= (input.ints - i) / 4 &&
            count <= (input.floats - f) / 3 && count <= (input.ids - s) / 2) {
            "op $op invalid text run count $count"
        }
        if (sink != null) clearRuns()
        repeat(count) {
            val argb = int()
            val weight = int()
            require(weight in 0..65535) { "op $op invalid weight $weight" }
            // Bit 0: italic. Bits 1 and 2: font-synthesis. Bit 3: joins the run before.
            val style = byte()
            val decoration = byte()
            val p = takeFloats(3)
            val t = takeStrings(2)
            if (sink != null) {
                if (it == pool.size) pool.add(DecodedTextRun())
                val run = pool[it]
                run.text = input.string(t)
                run.fontFamily = input.string(t + 1)
                run.argb = argb
                run.weight = weight
                run.italic = style and 1
                run.textDecoration = decoration
                run.fontSize = input.float(p)
                run.letterSpacing = input.float(p + 1)
                run.lineHeight = input.float(p + 2)
                run.synthesis = (style shr 1) and 3
                run.joinsPrevious = style and 8 != 0
                runs.add(run)
            }
        }
        if (sink == null) return
        text.maxLines = maxLines
        text.textAlign = align
        text.textOverflow = overflow
        text.direction = direction
        text.textTransform = transform and 15
        text.unbroken = transform and 16 != 0
        quad(text.insets, insets)
        sink.setText(view, text)
    }

    private fun control(view: Long, sink: BakeBatchSink?) {
        val code = byte()
        val kind = requireNotNull(ControlKind.entries.getOrNull(code)) { "op $op invalid control kind $code" }
        val p = takeStrings(2)
        patch.kind = kind
        patch.placeholderArgb = int()
        patch.checked = byte()
        patch.disabled = byte()
        patch.readOnly = byte()
        patch.secure = byte()
        patch.multiline = byte()
        patch.numericValue = Double.fromBits(wide())
        patch.min = Double.fromBits(wide())
        patch.max = Double.fromBits(wide())
        patch.step = Double.fromBits(wide())
        if (sink == null) return
        patch.value = input.string(p)
        patch.placeholder = input.string(p + 1)
        sink.setControl(view, patch)
    }
}
