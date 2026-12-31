package com.bakenative.batch

import java.nio.ByteBuffer
import java.nio.ByteOrder

internal data class DecodedCustomPayload(
    val customTypeId: Int,
    val accentArgb: Int,
    val utf8: String,
    val floats: List<Float>,
)

/** Array fixture adapter. Production JNI receives the packed buffer directly. */
internal fun fixtureBuffer(ops: ByteArray, ints: IntArray, floats: FloatArray, strings: Array<String>): ByteBuffer {
    val offset = (ops.size + 3) and -4
    val buffer = ByteBuffer.allocateDirect(offset + 4 * (ints.size + floats.size + strings.size))
        .order(ByteOrder.nativeOrder())
    buffer.put(ops)
    buffer.position(offset)
    for (word in ints) buffer.putInt(word)
    for (value in floats) buffer.putFloat(value)
    for (id in strings.indices) buffer.putInt(id)
    return buffer
}

internal fun decodeCommitBatch(
    ops: ByteArray, ints: IntArray, floats: FloatArray, strings: Array<String>, sink: BakeBatchSink,
) {
    BakeCommitBatchDecoder(sink).decode(
        fixtureBuffer(ops, ints, floats, strings), ops.size, ints.size, floats.size, strings.size, 0, strings,
    )
}

/** Owned traces for wire fixtures and offline comparisons with bake_host::HostCall. */
internal sealed interface DecodedBatchOp {
    data class CreateView(val view: Long, val kind: HostNodeKind, val customType: Int) : DecodedBatchOp
    data class ReleaseView(val view: Long) : DecodedBatchOp
    data class InsertChild(val parent: Long, val child: Long, val index: Int) : DecodedBatchOp
    data class RemoveChild(val parent: Long, val child: Long) : DecodedBatchOp
    data class SetFrame(val view: Long, val x: Float, val y: Float, val w: Float, val h: Float) : DecodedBatchOp
    data class ApplyPaint(val view: Long, val visual: DecodedPaint) : DecodedBatchOp
    data class SetTransform(val view: Long, val transform: DecodedTransform2D, val ox: Float, val oy: Float) : DecodedBatchOp
    data class SetText(val view: Long, val runs: DecodedTextRuns) : DecodedBatchOp
    data class SetTextInsets(
        val view: Long, val top: Float, val right: Float, val bottom: Float, val left: Float, val unbroken: Boolean,
    ) : DecodedBatchOp
    data class SetImage(val view: Long, val image: DecodedImage) : DecodedBatchOp
    data class SetControl(val view: Long, val patch: DecodedControlPatch) : DecodedBatchOp
    data class SetCustom(val view: Long, val payload: DecodedCustomPayload) : DecodedBatchOp
    data class SetSticky(val view: Long, val sticky: DecodedStickyConstraint?) : DecodedBatchOp
    data class SetScrollTo(val view: Long, val x: Float, val y: Float, val animated: Boolean) : DecodedBatchOp
    data class SetPageHeight(val view: Long, val height: Float) : DecodedBatchOp
    data class SetHandlers(val view: Long, val nodeId: Long, val mask: Int) : DecodedBatchOp
    data class SetScrollHandlers(
        val view: Long, val nodeId: Long, val mask: Int, val interval: Float, val paging: Boolean, val events: Boolean,
    ) : DecodedBatchOp
    data class SetA11y(val view: Long, val a11y: DecodedA11y) : DecodedBatchOp
    data class SetFocus(val view: Long, val focused: Boolean, val keyboard: Boolean = true) : DecodedBatchOp
    data class ShowKeyboard(val view: Long) : DecodedBatchOp
    data class SetListConfig(val view: Long, val config: DecodedListConfig) : DecodedBatchOp
    data class ListScrollTo(val view: Long, val offset: Float, val animated: Boolean) : DecodedBatchOp
}

internal fun decodeCommitBatchToList(
    ops: ByteArray,
    ints: IntArray,
    floats: FloatArray,
    strings: Array<String>,
): List<DecodedBatchOp> = buildList {
    decodeCommitBatch(ops, ints, floats, strings, RecordingBatchSink(this))
}

internal class RecordingBatchSink(private val calls: MutableList<DecodedBatchOp>) : BakeBatchSink {
    override fun createView(view: Long, kind: HostNodeKind, customType: Int) {
        calls.add(DecodedBatchOp.CreateView(view, kind, customType))
    }

    override fun releaseView(view: Long) {
        calls.add(DecodedBatchOp.ReleaseView(view))
    }

    override fun insertChild(parent: Long, child: Long, index: Int) {
        calls.add(DecodedBatchOp.InsertChild(parent, child, index))
    }

    override fun removeChild(parent: Long, child: Long) {
        calls.add(DecodedBatchOp.RemoveChild(parent, child))
    }

    override fun setFrame(view: Long, x: Float, y: Float, w: Float, h: Float) {
        calls.add(DecodedBatchOp.SetFrame(view, x, y, w, h))
    }

    override fun applyPaint(view: Long, visual: DecodedPaint) {
        calls.add(DecodedBatchOp.ApplyPaint(view, visual.copy(
            contour = visual.contour.copyOf(), joins = visual.joins.copyOf(), stroke = visual.stroke.copy(),
            radiusY = visual.radiusY.copy(), endpoints = visual.endpoints.copy(), box = visual.box.copy(),
            radius = visual.radius.copy(), borderWidths = visual.borderWidths.copy(), borderColors = visual.borderColors.copy(),
            shadow = visual.shadow.copy(), gradient = visual.gradient.copy(
                colors = visual.gradient.colors.copy(), stops = visual.gradient.stops.copy(),
            ),
            inlineBoxes = visual.inlineBoxes.mapTo(ArrayList()) { it.copy() },
            inlineFragments = visual.inlineFragments.mapTo(ArrayList()) { it.copy() },
        )))
    }

    override fun setTransform(view: Long, transform: DecodedTransform2D, ox: Float, oy: Float) {
        calls.add(DecodedBatchOp.SetTransform(view, transform.copy(), ox, oy))
    }

    override fun setText(view: Long, runs: DecodedTextRuns) {
        calls.add(DecodedBatchOp.SetText(view, runs.copy(insets = runs.insets.copy(), runs = runs.runs.map { it.copy() })))
    }

    override fun setTextInsets(view: Long, top: Float, right: Float, bottom: Float, left: Float, unbroken: Boolean) {
        calls.add(DecodedBatchOp.SetTextInsets(view, top, right, bottom, left, unbroken))
    }

    override fun setImage(view: Long, image: DecodedImage) {
        calls.add(DecodedBatchOp.SetImage(view, image.copy(insets = image.insets.copy())))
    }

    override fun setControl(view: Long, patch: DecodedControlPatch) {
        calls.add(DecodedBatchOp.SetControl(view, patch.copy()))
    }

    override fun setCustom(view: Long, type: Int, accent: Int, utf8: String, values: BatchFloats) {
        calls.add(DecodedBatchOp.SetCustom(view, DecodedCustomPayload(type, accent, utf8, List(values.size) { values[it] })))
    }

    override fun setSticky(view: Long, sticky: DecodedStickyConstraint?) {
        calls.add(DecodedBatchOp.SetSticky(view, sticky?.copy()))
    }

    override fun setScrollTo(view: Long, x: Float, y: Float, animated: Boolean) {
        calls.add(DecodedBatchOp.SetScrollTo(view, x, y, animated))
    }

    override fun setPageHeight(view: Long, height: Float) {
        calls.add(DecodedBatchOp.SetPageHeight(view, height))
    }

    override fun setHandlers(view: Long, nodeId: Long, mask: Int) {
        calls.add(DecodedBatchOp.SetHandlers(view, nodeId, mask))
    }

    override fun setScrollHandlers(view: Long, nodeId: Long, mask: Int, interval: Float, paging: Boolean, events: Boolean) {
        calls.add(DecodedBatchOp.SetScrollHandlers(view, nodeId, mask, interval, paging, events))
    }

    override fun setA11y(view: Long, a11y: DecodedA11y) {
        calls.add(DecodedBatchOp.SetA11y(view, a11y.copy()))
    }

    override fun setFocus(view: Long, focused: Boolean, keyboard: Boolean) {
        calls.add(DecodedBatchOp.SetFocus(view, focused, keyboard))
    }

    override fun showKeyboard(view: Long) {
        calls.add(DecodedBatchOp.ShowKeyboard(view))
    }

    override fun setTransformDirect(view: Long, transform: DecodedTransform2D, ox: Float, oy: Float) {
        error("Direct calls cannot be packed")
    }

    override fun setOpacityDirect(view: Long, opacity: Float) {
        error("Direct calls cannot be packed")
    }

    override fun setListConfig(view: Long, config: DecodedListConfig) {
        calls.add(DecodedBatchOp.SetListConfig(view, config.copy()))
    }

    override fun listScrollTo(view: Long, offset: Float, animated: Boolean) {
        calls.add(DecodedBatchOp.ListScrollTo(view, offset, animated))
    }
}
