package com.bakenative.vnext

/** Owned traces for wire fixtures and offline comparisons with bake_host::HostCall. */
internal sealed interface DecodedBatchOp {
    data class CreateView(val view: Long, val kind: HostNodeKind, val customType: Int) : DecodedBatchOp
    data class ReleaseView(val view: Long) : DecodedBatchOp
    data class InsertChild(val parent: Long, val child: Long, val index: Int) : DecodedBatchOp
    data class RemoveChild(val parent: Long, val child: Long) : DecodedBatchOp
    data class SetFrame(val view: Long, val x: Float, val y: Float, val w: Float, val h: Float) : DecodedBatchOp
    data class SetVisual(val view: Long, val visual: DecodedVisual) : DecodedBatchOp
    data class SetTransform(val view: Long, val transform: DecodedTransform2D, val ox: Float, val oy: Float) : DecodedBatchOp
    data class SetText(val view: Long, val runs: DecodedTextRuns) : DecodedBatchOp
    data class SetImage(val view: Long, val image: DecodedImage) : DecodedBatchOp
    data class SetControl(val view: Long, val patch: DecodedControlPatch) : DecodedBatchOp
    data class SetCustom(val view: Long, val payload: DecodedCustomPayload) : DecodedBatchOp
    data class SetSticky(val view: Long, val sticky: DecodedStickyConstraint?) : DecodedBatchOp
    data class SetScrollTo(val view: Long, val x: Float, val y: Float, val animated: Boolean) : DecodedBatchOp
    data class SetHandlers(val view: Long, val nodeId: Long, val mask: Int) : DecodedBatchOp
    data class SetA11y(val view: Long, val a11y: DecodedA11y) : DecodedBatchOp
    data class SetFocus(val view: Long, val focused: Boolean) : DecodedBatchOp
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

    override fun setVisual(view: Long, visual: DecodedVisual) {
        calls.add(DecodedBatchOp.SetVisual(view, visual))
    }

    override fun setTransform(view: Long, transform: DecodedTransform2D, ox: Float, oy: Float) {
        calls.add(DecodedBatchOp.SetTransform(view, transform, ox, oy))
    }

    override fun setText(view: Long, runs: DecodedTextRuns) {
        calls.add(DecodedBatchOp.SetText(view, runs))
    }

    override fun setImage(view: Long, image: DecodedImage) {
        calls.add(DecodedBatchOp.SetImage(view, image))
    }

    override fun setControl(view: Long, patch: DecodedControlPatch) {
        calls.add(DecodedBatchOp.SetControl(view, patch))
    }

    override fun setCustom(view: Long, payload: DecodedCustomPayload) {
        calls.add(DecodedBatchOp.SetCustom(view, payload))
    }

    override fun setSticky(view: Long, sticky: DecodedStickyConstraint?) {
        calls.add(DecodedBatchOp.SetSticky(view, sticky))
    }

    override fun setScrollTo(view: Long, x: Float, y: Float, animated: Boolean) {
        calls.add(DecodedBatchOp.SetScrollTo(view, x, y, animated))
    }

    override fun setHandlers(view: Long, nodeId: Long, mask: Int) {
        calls.add(DecodedBatchOp.SetHandlers(view, nodeId, mask))
    }

    override fun setA11y(view: Long, a11y: DecodedA11y) {
        calls.add(DecodedBatchOp.SetA11y(view, a11y))
    }

    override fun setFocus(view: Long, focused: Boolean) {
        calls.add(DecodedBatchOp.SetFocus(view, focused))
    }

    override fun setTransformDirect(view: Long, transform: DecodedTransform2D, ox: Float, oy: Float) {
        error("Direct calls cannot be packed")
    }

    override fun setOpacityDirect(view: Long, opacity: Float) {
        error("Direct calls cannot be packed")
    }

    override fun setListConfig(view: Long, config: DecodedListConfig) {
        calls.add(DecodedBatchOp.SetListConfig(view, config))
    }

    override fun listScrollTo(view: Long, offset: Float, animated: Boolean) {
        calls.add(DecodedBatchOp.ListScrollTo(view, offset, animated))
    }
}
