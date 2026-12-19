package com.bakenative.batch

import java.util.Collections

/** Validate the entire wire input before the first mutation. Both passes use the same schema.
 * Only dispatch constructs payloads. The caller keeps the four lanes stable until return.
 */
internal fun decodeCommitBatch(
    ops: ByteArray,
    ints: IntArray,
    floats: FloatArray,
    strings: Array<String>,
    sink: BakeBatchSink,
) {
    val reader = BatchReader(ints, floats, strings)
    reader.read(ops, null)
    reader.read(ops, sink)
}

private class BatchReader(
    private val ints: IntArray,
    private val floats: FloatArray,
    private val strings: Array<String>,
) {
    private var i = 0
    private var f = 0
    private var s = 0
    private var op = 0

    private fun int(): Int {
        require(i < ints.size) { "op $op missing int at $i" }
        return ints[i++]
    }

    private fun byte() = int().also { require(it in 0..255) { "op $op invalid byte $it" } }
    private fun flag() = when (val value = int()) {
        0 -> false
        1 -> true
        else -> throw IllegalArgumentException("op $op invalid flag $value")
    }

    private fun wide(): Long {
        val lo = int().toLong() and 0xffff_ffffL
        val hi = int().toLong() and 0xffff_ffffL
        return (hi shl 32) or lo
    }

    private fun takeFloats(count: Int): Int {
        require(count in 0..(floats.size - f)) { "op $op invalid float count $count at $f" }
        val start = f
        f += count
        return start
    }

    private fun takeStrings(count: Int): Int {
        require(count <= strings.size - s) { "op $op missing $count strings at $s" }
        val start = s
        s += count
        return start
    }

    private fun quad(at: Int) = FloatQuad(floats[at], floats[at + 1], floats[at + 2], floats[at + 3])

    fun read(ops: ByteArray, sink: BakeBatchSink?) {
        i = 0
        f = 0
        s = 0
        for (index in ops.indices) {
            op = index
            val tag = ops[index].toInt() and 255
            require(tag in OP_CREATE_VIEW..OP_SET_FOCUS) { "op $op unknown Android batch opcode $tag" }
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
                    sink?.setFrame(view, floats[p], floats[p + 1], floats[p + 2], floats[p + 3])
                }
                OP_SET_VISUAL -> visual(view, sink)
                OP_SET_TRANSFORM -> {
                    val p = takeFloats(8)
                    sink?.setTransform(
                        view,
                        DecodedTransform2D(
                            floats[p], floats[p + 1], floats[p + 2], floats[p + 3], floats[p + 4], floats[p + 5],
                        ),
                        floats[p + 6], floats[p + 7],
                    )
                }
                OP_SET_TEXT -> text(view, sink)
                OP_SET_IMAGE -> {
                    val fit = byte()
                    val src = strings[takeStrings(1)]
                    val p = takeFloats(8)
                    sink?.setImage(view, DecodedImage(fit, src, floats[p], floats[p + 1], floats[p + 2], floats[p + 3], quad(p + 4)))
                }
                OP_SET_CONTROL -> control(view, sink)
                OP_SET_CUSTOM -> {
                    val type = int()
                    val accent = int()
                    val p = takeFloats(int())
                    val utf8 = strings[takeStrings(1)]
                    sink?.setCustom(view, DecodedCustomPayload(type, accent, utf8, floats.copyOfRange(p, f).asList()))
                }
                OP_SET_STICKY -> if (flag()) {
                    val mask = int()
                    val p = takeFloats(12)
                    sink?.setSticky(view, DecodedStickyConstraint(
                        mask,
                        floats[p], floats[p + 1], floats[p + 2], floats[p + 3],
                        floats[p + 4], floats[p + 5], floats[p + 6], floats[p + 7],
                        floats[p + 8], floats[p + 9], floats[p + 10], floats[p + 11],
                    ))
                } else {
                    sink?.setSticky(view, null)
                }
                OP_SET_SCROLL_TO -> {
                    val p = takeFloats(2)
                    val animated = flag()
                    sink?.setScrollTo(view, floats[p], floats[p + 1], animated)
                }
                OP_SET_LIST_CONFIG -> {
                    val count = int()
                    val horizontal = byte()
                    val flags = int()
                    val height = floats[takeFloats(1)]
                    sink?.setListConfig(view, DecodedListConfig(count, horizontal, flags, height))
                }
                OP_LIST_SCROLL_TO -> {
                    val offset = floats[takeFloats(1)]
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
                    sink?.setA11y(view, DecodedA11y(role, level, flags, strings[p], strings[p + 1], strings[p + 2], strings[p + 3]))
                }
                OP_SET_FOCUS -> {
                    val focused = flag()
                    sink?.setFocus(view, focused)
                }
            }
        }
        require(i == ints.size && f == floats.size && s == strings.size) {
            "trailing batch operands: ${ints.size - i} ints, ${floats.size - f} floats, ${strings.size - s} strings"
        }
    }

    private fun visual(view: Long, sink: BakeBatchSink?) {
        val bg = int()
        val curve = byte()
        val border = int()
        val top = int()
        val right = int()
        val bottom = int()
        val left = int()
        val style = byte()
        val shadow = int()
        val count = byte()
        val c0 = int()
        val c1 = int()
        val c2 = int()
        val c3 = int()
        val clip = flag()
        val z = int()
        val backgroundClip = byte()
        // The final two floats are reserved by the shared wire format.
        val p = takeFloats(22)
        sink?.setVisual(view, DecodedVisual(
            bg, quad(p), curve, floats[p + 4], quad(p + 5), border, ColorQuad(top, right, bottom, left),
            style, floats[p + 9],
            DecodedShadow(shadow, floats[p + 10], floats[p + 11], floats[p + 12], floats[p + 13], floats[p + 14]),
            DecodedGradient(floats[p + 15], count, ColorQuad(c0, c1, c2, c3), quad(p + 16)),
            clip, z, backgroundClip,
        ))
    }

    private fun text(view: Long, sink: BakeBatchSink?) {
        val count = int()
        val maxLines = byte()
        val align = byte()
        val overflow = byte()
        val direction = byte()
        val transform = byte()
        val insets = takeFloats(4)
        require(count >= 0 && count <= (ints.size - i) / 4 &&
            count <= (floats.size - f) / 3 && count <= (strings.size - s) / 2) {
            "op $op invalid text run count $count"
        }
        val runs = if (sink != null) ArrayList<DecodedTextRun>(count) else null
        repeat(count) {
            val argb = int()
            val weight = int()
            require(weight in 0..65535) { "op $op invalid weight $weight" }
            val italic = byte()
            val decoration = byte()
            val p = takeFloats(3)
            val t = takeStrings(2)
            runs?.add(DecodedTextRun(
                strings[t], strings[t + 1], argb, weight, italic, decoration, floats[p], floats[p + 1], floats[p + 2],
            ))
        }
        sink?.setText(view, DecodedTextRuns(
            maxLines, align, overflow, direction, transform, quad(insets), Collections.unmodifiableList(checkNotNull(runs)),
        ))
    }

    private fun control(view: Long, sink: BakeBatchSink?) {
        val code = byte()
        val kind = requireNotNull(ControlKind.entries.getOrNull(code)) { "op $op invalid control kind $code" }
        val p = takeStrings(2)
        val color = int()
        val checked = byte()
        val disabled = byte()
        val readOnly = byte()
        val secure = byte()
        val multiline = byte()
        val value = wide()
        val min = wide()
        val max = wide()
        val step = wide()
        sink?.setControl(view, DecodedControlPatch(
            kind, strings[p], strings[p + 1], color, checked, disabled, readOnly, secure, multiline,
            Double.fromBits(value), Double.fromBits(min), Double.fromBits(max), Double.fromBits(step),
        ))
    }
}
