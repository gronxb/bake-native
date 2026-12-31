package com.bakenative.batch

import com.bakenative.FONT_SYNTHESIS_ALL
import com.bakenative.FONT_SYNTHESIS_WEIGHT
import com.bakenative.batch.DecodedBatchOp.*
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeCommitBatchDecoderTest {
    // Literal lanes from bake-host-android/src/batch/tests.rs, independent of Kotlin tags.
    private val name = "한글\u0000🌄"
    private val ops = byteArrayOf(1, 3, 5, 8, 8, 9, 10, 11, 11, 17, 12, 12, 7, 13, 18, 19, 20, 4, 2)
    private val ints = intArrayOf(
        2, 0, 12, 501,
        1, 0, 2, 0, 7,
        2, 0,
        2, 0, 2, 4, 3, 2, 1, 3 or (1 shl 4),
        0xff00_0102.toInt(), 700, 3, 2, 0x80ee_aa22.toInt(), 500, 14, 1,
        2, 0, 0, 0, 0, 0, 0, 0,
        2, 0, 2,
        2, 0, 3, 0xff00_0080.toInt(), 1, 0, 1, 0, 1,
        1, 0x3ff0_0000, -1, -0x10_0001, -1, 0x7fef_ffff, 0, 0x10_0000,
        2, 0, -1, 0xaa00_ffff.toInt(), 3,
        2, 0, 0, 0, 0,
        2, 0, 12, 3, Int.MIN_VALUE + 1,
        2, 0, 1, 15, 2, 0, 0,
        2, 0,
        2, 0, 1, 2, 0, 0,
        2, 0, 1,
        1, 0,
        1, 0, 2, 0, 2, 0,
    )
    private val floats = floatArrayOf(
        11f, 12f, 13f, 14f,
        1f, 2f, 3f, 4f, 18.5f, -0.25f, 24f, 12f, 0.5f, 15f,
        0f, 0f, 0f, 0f,
        0.25f, 6f, 0.75f, -5f, 4f, 3f, 2f, 1f,
        -Float.MAX_VALUE, 2f, Float.MAX_VALUE,
        1f, 2f, 3f, 4f, 5f, 6f, 7f, 8f, 9f, 10f, 11f, 12f,
        1f, 2f, 3f, 4f, 5f, 6f, 7f, 8f,
        15f, 16f,
        17f, 18f, 19f, 20f,
        21f,
    )
    private val strings = arrayOf(
        name, "serif", "Example", "", name, name, "Example", name, "", name, "42", "id", "Example",
    )

    @Test
    fun wireLayoutForTreeAndViewMutations() {
        val decoded = decodeCommitBatchToList(ops, ints, floats, strings)
        // An owned trace survives the next JNI flush reusing the source lanes.
        floats.fill(0f)
        strings.fill("")
        ints.fill(0)
        val quad = FloatQuad(1f, 2f, 3f, 4f)
        assertEquals(listOf(
            CreateView(2, HostNodeKind.Custom, 501),
            InsertChild(1, 2, 7),
            SetFrame(2, 11f, 12f, 13f, 14f),
            SetText(2, DecodedTextRuns(4, 3, 2, 1, 3, quad, listOf(
                DecodedTextRun(name, "serif", 0xff00_0102.toInt(), 700, 1, 2, 18.5f, -0.25f, 24f, FONT_SYNTHESIS_WEIGHT),
                DecodedTextRun("Example", "", 0x80ee_aa22.toInt(), 500, 0, 1, 12f, 0.5f, 15f, FONT_SYNTHESIS_ALL, true),
            ), true)),
            SetText(2, DecodedTextRuns(0, 0, 0, 0, 0, FloatQuad(0f, 0f, 0f, 0f), emptyList())),
            SetImage(2, DecodedImage(2, name, 0.25f, 6f, 0.75f, -5f, FloatQuad(4f, 3f, 2f, 1f))),
            SetControl(2, DecodedControlPatch(
                ControlKind.Slider, name, "Example", 0xff00_0080.toInt(), 1, 0, 1, 0, 1,
                Math.nextUp(1.0), -Double.MAX_VALUE, Double.MAX_VALUE, java.lang.Double.MIN_NORMAL,
            )),
            SetCustom(2, DecodedCustomPayload(-1, 0xaa00_ffff.toInt(), name, listOf(-Float.MAX_VALUE, 2f, Float.MAX_VALUE))),
            SetCustom(2, DecodedCustomPayload(0, 0, "", emptyList())),
            SetA11y(2, DecodedA11y(12, 3, Int.MIN_VALUE + 1, name, "42", "id", "Example")),
            SetSticky(2, DecodedStickyConstraint(15, 1f, 2f, 3f, 4f, 5f, 6f, 7f, 8f, 9f, 10f, 11f, 12f)),
            SetSticky(2, null),
            SetTransform(2, DecodedTransform2D(1f, 2f, 3f, 4f, 5f, 6f), 7f, 8f),
            SetScrollTo(2, 15f, 16f, true),
            SetFocus(2, false),
            SetTextInsets(2, 17f, 18f, 19f, 20f, true),
            SetPageHeight(1, 21f),
            RemoveChild(1, 2),
            ReleaseView(2),
        ), decoded)
    }

    @Test
    fun eachFocusChangeHasItsOwnValue() {
        fun decoded(change: Int) = decodeCommitBatchToList(byteArrayOf(18), intArrayOf(2, 0, change), floatArrayOf(), emptyArray())
        assertEquals(listOf(SetFocus(2, false)), decoded(0))
        assertEquals(listOf(SetFocus(2, true)), decoded(1))
        assertEquals(listOf(SetFocus(2, true, keyboard = false)), decoded(2))
        assertEquals(listOf(ShowKeyboard(2)), decoded(3))
        assertThrows(IllegalArgumentException::class.java) { decoded(4) }
    }

    @Test
    fun scrollOptionsShareTheBindingAndPlainBindingsClearThem() {
        val id = 0x12345678_90abcdefL
        assertEquals(listOf(
            SetScrollHandlers(2, id, -1, 72.5f, true, false),
            SetHandlers(2, id, -1),
        ), decodeCommitBatchToList(
            byteArrayOf(21, 16),
            intArrayOf(2, 0, id.toInt(), 0x12345678, -1, 1, 0, 2, 0, id.toInt(), 0x12345678, -1),
            floatArrayOf(72.5f), emptyArray(),
        ))
    }

    @Test
    fun wireLayoutForRecycledListsAndHandlers() {
        assertEquals(listOf(
            CreateView(2, HostNodeKind.List, 0),
            SetListConfig(2, DecodedListConfig(-1, 1, Int.MIN_VALUE, 7.25f, 8f, 12f)),
            ListScrollTo(2, -3.5f, true),
            SetHandlers(2, 0x12345678_90abcdefL, -1),
        ), decodeCommitBatchToList(
            byteArrayOf(1, 14, 15, 16),
            intArrayOf(2, 0, 4, 0, 2, 0, -1, 1, Int.MIN_VALUE, 2, 0, 1, 2, 0, 0x90abcdef.toInt(), 0x12345678, -1),
            floatArrayOf(7.25f, 8f, 12f, -3.5f), emptyArray(),
        ))
    }

    @Test
    fun exceptionalFloatBitsSurviveBothWireRepresentations() {
        val narrow = listOf(
            0f, -0f, Float.POSITIVE_INFINITY, Float.NEGATIVE_INFINITY,
            Float.fromBits(0x7fc0_1234), Float.fromBits(0xffc5_6789.toInt()),
        )
        val wide = listOf(
            0.0, -0.0, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY,
            Double.fromBits(0x7ff8_0123_4567_89abL), Double.fromBits(0xfffa_bcde_f012_3456uL.toLong()),
            -3.125, 12.75,
        )
        for (i in wide.indices) {
            val a = List(4) { narrow[(i + it) % narrow.size] }
            val b = List(4) { wide[(i + it) % wide.size].toRawBits() }
            val flags = List(5) { if (it == i) 1 else 0 }
            val words = b.flatMap { listOf(it.toInt(), (it ushr 32).toInt()) }
            val result = decodeCommitBatchToList(
                byteArrayOf(5, 10),
                intArrayOf(-1, -1, 1, 0, 0, 0) + flags + words,
                a.toFloatArray(), arrayOf("", ""),
            )
            val frame = result[0] as SetFrame
            assertEquals(-1L, frame.view)
            assertEquals(a.map { it.toRawBits() }, listOf(frame.x, frame.y, frame.w, frame.h).map { it.toRawBits() })
            val patch = (result[1] as SetControl).patch
            with(patch) {
                assertEquals(flags, listOf(checked, disabled, readOnly, secure, multiline))
                assertEquals(b, listOf(numericValue, min, max, step).map { it.toRawBits() })
            }
        }
    }

    @Test
    fun wireDiscriminantsAreIndependentOfTheAndroidFactory() {
        assertEquals(
            "View Text Image ScrollView List TextInput Switch Slider ActivityIndicator Modal Svg WebView Custom Root",
            HostNodeKind.entries.joinToString(" "),
        )
        assertEquals("None TextInput Switch Slider ActivityIndicator Modal", ControlKind.entries.joinToString(" "))
        for (kind in HostNodeKind.entries) {
            val result = decodeCommitBatchToList(
                byteArrayOf(1), intArrayOf(-1, 1, kind.ordinal, -1), floatArrayOf(), emptyArray(),
            )
            assertEquals(CreateView(0x1_ffff_ffffL, kind, -1), result.single())
        }
        for (kind in ControlKind.entries) {
            val result = decodeCommitBatchToList(
                byteArrayOf(10), intArrayOf(1, 0, kind.ordinal, 0, 255) + IntArray(12), floatArrayOf(), arrayOf("", ""),
            )
            val patch = (result.single() as SetControl).patch
            assertEquals(kind, patch.kind)
            assertEquals(255, patch.checked)
        }
    }

    private fun reject(
        tags: ByteArray = ops, words: IntArray = ints, numbers: FloatArray = floats, text: Array<String> = strings,
    ): String {
        val calls = mutableListOf<DecodedBatchOp>()
        val error = assertThrows(IllegalArgumentException::class.java) {
            decodeCommitBatch(tags, words, numbers, text, RecordingBatchSink(calls))
        }
        assertTrue(calls.isEmpty())
        return error.message!!
    }

    @Test
    fun everyTruncationAndTrailingOperandFailsBeforeDispatch() {
        for (n in ops.indices) reject(tags = ops.copyOf(n))
        for (n in ints.indices) reject(words = ints.copyOf(n))
        for (n in floats.indices) reject(numbers = floats.copyOf(n))
        for (n in strings.indices) reject(text = strings.copyOfRange(0, n))
        reject(words = ints + 0)
        reject(numbers = floats + 0f)
        reject(text = strings + "")
        assertTrue(decodeCommitBatchToList(byteArrayOf(), intArrayOf(), floatArrayOf(), emptyArray()).isEmpty())
    }

    /** The generator writes `OP_LAST` from the list that Rust writes its commands from. 6 is paint, which comes in the prefix. */
    @Test
    fun knowsEveryCommandOfRust() {
        for (tag in (1..OP_LAST) - 6) {
            val error = runCatching {
                decodeCommitBatchToList(byteArrayOf(tag.toByte()), intArrayOf(1, 0), floatArrayOf(), emptyArray())
            }.exceptionOrNull()
            assertFalse("command $tag: $error", error?.message.orEmpty().contains("unknown"))
        }
    }

    @Test
    fun rejectsInvalidEnumsFlagsCountsAndNarrowIntegers() {
        fun bad(tag: Int, vararg data: Int) = reject(byteArrayOf(tag.toByte()), intArrayOf(1, 0) + data)
        for (tag in listOf(0, 6, OP_LAST + 1, 255)) assertTrue(bad(tag).contains("opcode $tag"))
        assertTrue(bad(1, 14, 0).contains("view kind"))
        assertTrue(bad(10, 6).contains("control kind"))
        for (tag in listOf(12, 13, 15)) assertTrue(bad(tag, 2).contains("flag"))
        assertTrue(bad(18, 4).contains("focus change"))
        for (n in listOf(-1, Int.MAX_VALUE)) {
            assertTrue(bad(8, n, 0, 0, 0, 0, 0).contains("text run count"))
            assertTrue(bad(11, 0, 0, n).contains("float count"))
        }
        assertTrue(bad(14, 1, 256, 1).contains("byte"))
        assertTrue(bad(19, 2).contains("flag"))
        assertTrue(bad(8, 1, 0, 0, 0, 0, 0, 0, 65536, 0, 0).contains("weight"))
    }

    @Test
    fun oneCommitRoutesListCallsAndDirectOverridesBypassIt() {
        val calls = mutableListOf<DecodedBatchOp>()
        val views = RecordingBatchSink(calls)
        val listCalls = mutableListOf<DecodedBatchOp>()
        val registry = object : BakeViewRegistry, BakeViewMutations by views {
            override val lists = RecordingBatchSink(listCalls)
            var commits = 0
            var opacity: Pair<Long, Float>? = null
            var transform: SetTransform? = null
            override fun commit(apply: () -> Unit) {
                apply()
                commits++
            }
            override fun setOpacityDirect(view: Long, opacity: Float) {
                this.opacity = view to opacity
            }
            override fun setTransformDirect(view: Long, transform: DecodedTransform2D, ox: Float, oy: Float) {
                this.transform = SetTransform(view, transform, ox, oy)
            }
        }
        val applier = BakeCommitBatchApplier(registry)
        val listOps = byteArrayOf(1, 3, 14, 15)
        val listInts = intArrayOf(3, 0, 4, 0, 1, 0, 3, 0, 0, 3, 0, 42, 1, 5, 3, 0, 1)
        applier.flushCommitBatch(ops + listOps, ints + listInts, floats + floatArrayOf(28f, 0f, 0f, 56f), strings)
        assertEquals(1, registry.commits)
        assertEquals(decodeCommitBatchToList(ops, ints, floats, strings) +
            listOf(CreateView(3, HostNodeKind.List, 0), InsertChild(1, 3, 0)), calls)
        assertEquals(listOf(SetListConfig(3, DecodedListConfig(42, 1, 5, 28f)), ListScrollTo(3, 56f, true)), listCalls)
        val matrix = DecodedTransform2D(1f, 0f, 0f, 1f, -2f, 3f)
        applier.setTransformDirect(3, matrix, 4f, 5f)
        applier.setOpacityDirect(3, 0.25f)
        assertEquals(SetTransform(3, matrix, 4f, 5f), registry.transform)
        assertEquals(3L to 0.25f, registry.opacity)
        assertEquals(1, registry.commits)
    }
}
