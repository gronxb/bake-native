package com.bakenative.batch

import android.app.Activity
import android.os.Looper
import android.view.MotionEvent
import android.text.Spanned
import android.text.TextPaint
import android.text.style.CharacterStyle
import android.text.style.MetricAffectingSpan
import android.widget.Button
import android.widget.CheckBox
import android.widget.ProgressBar
import android.widget.RadioButton
import android.widget.SeekBar
import android.widget.Spinner
import com.bakenative.BakeHeaderView
import com.bakenative.BakeTabBarView
import com.bakenative.BakeImageView
import com.bakenative.HANDLER_LOAD
import com.bakenative.HANDLER_FOCUS
import com.bakenative.HANDLER_BLUR
import com.bakenative.BakeControlView
import com.bakenative.BakeRecyclerList
import com.bakenative.BakeScroll
import com.bakenative.HANDLER_SCROLL
import com.bakenative.BakeScrollLimit
import com.bakenative.BakeText
import com.bakenative.BakeTextInput
import com.bakenative.BakeView
import com.bakenative.BakeViewHost
import com.bakenative.CoreListGoals
import com.bakenative.ensureLayout
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AndroidBatchRegistryTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private val root = BakeView(RuntimeEnvironment.getApplication())
    private var commits = 0
    private val callbacks = mutableListOf<String>()
    private val host = BakeViewHost(
        context = root.context,
        onDispatchEvent = { _, type, _, _ -> callbacks.add(type) },
        onSetScrollOffset = { _, _, _ -> callbacks.add("offset") },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
        onNativeCommit = { commits++ },
    ).also { it.rootViewProvider = { root } }

    @Test
    fun pressingTheTopLayerTransfersFocusOnlyToTheCoreTarget() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        activity.setContentView(root)
        val main = shadowOf(Looper.getMainLooper())
        main.idle()
        val batch = host.batchRegistry
        val paint = DecodedPaint(opacity = 1f)
        val fixed = DecodedStickyConstraint(edgeMask = 16)
        batch.commit {
            batch.createView(2, HostNodeKind.View, 0)
            batch.insertChild(1, 2, 0)
            for (layer in listOf(3L, 5L)) {
                batch.createView(layer, HostNodeKind.Modal, 0)
                batch.createView(layer + 1, HostNodeKind.View, 0)
                batch.insertChild(layer, layer + 1, 0)
                batch.setFrame(layer, 0f, 0f, 100f, 100f)
            }
            batch.setFrame(2, 0f, 0f, 100f, 100f)
            batch.setFrame(4, 0f, 0f, 100f, 40f)
            batch.setFrame(6, 0f, 60f, 100f, 40f)
            batch.applyPaint(3, paint)
            batch.setSticky(3, fixed)
            batch.insertChild(2, 3, 0)
            batch.setFocus(4, true)
        }
        main.idle()
        val a = host.resolveView(4)!!
        val b = host.resolveView(6)!!
        assertSame(a, root.findFocus())
        a.setOnClickListener {
            // Core raises the second layer and sends blur A, focus B in the same commit.
            batch.commit {
                batch.insertChild(2, 3, 0)
                batch.insertChild(2, 5, 1)
                batch.setFocus(4, false)
                batch.setFocus(6, true)
            }
        }

        // Opening a lower layer repaints both ranks. Only the new layer needs a fixed constraint.
        batch.commit {
            batch.applyPaint(3, paint)
            batch.applyPaint(5, paint)
            batch.setSticky(5, fixed)
            batch.insertChild(2, 5, 0)
            batch.insertChild(2, 3, 1)
        }
        main.idle()
        assertSame(a, root.findFocus())
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
            val event = MotionEvent.obtain(100, 100, action, 10f, 10f, 0)
            try { root.dispatchTouchEvent(event) } finally { event.recycle() }
        }
        main.idle()
        assertSame(b, root.findFocus())
        assertFalse(a.isFocused)
    }

    @Test
    fun fixedGeometryCannotRaiseAnOrdinaryBatchChildAboveTheLastPaintedSibling() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        activity.setContentView(root)
        val main = shadowOf(Looper.getMainLooper())
        main.idle()
        val batch = host.batchRegistry
        val paint = DecodedPaint(opacity = 1f)
        var pressed = 0L
        batch.commit {
            for (id in 2L..3L) {
                batch.createView(id, HostNodeKind.View, 0)
                batch.setFrame(id, 0f, 0f, 100f, 100f)
                batch.applyPaint(id, paint)
                batch.insertChild(1, id, (id - 2).toInt())
                host.resolveView(id)!!.setOnClickListener { pressed = id }
            }
        }
        // A geometry-only update neither repaints nor changes the sibling order.
        batch.commit { batch.setSticky(2, DecodedStickyConstraint(edgeMask = 16)) }
        main.idle()
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
            val event = MotionEvent.obtain(100, 100, action, 10f, 10f, 0)
            try { root.dispatchTouchEvent(event) } finally { event.recycle() }
        }
        main.idle()
        assertEquals(3L, pressed)
    }

    @Test
    fun flattenedDescendantInvalidatesTheRecordingParent() {
        var redraws = 0
        val owner = object : BakeView(root.context) {
            override fun invalidate() { redraws++; super.invalidate() }
        }
        val group = com.bakenative.BakePaintGroup(root.context)
        val leaf = com.bakenative.BakePaintGroup(root.context)
        owner.addView(group)
        group.addView(leaf)
        group.flatPaint = true
        leaf.flatPaint = true
        redraws = 0
        leaf.invalidate()
        assertTrue(redraws > 0)
    }

    @Test
    fun orderedDirectRecordsUseTheCreatedSlotAndKeepItsBoundsThroughPromotion() {
        // Create, frame, clip + fill, attach. All direct records follow one legacy op.
        val buffer = java.nio.ByteBuffer.allocateDirect(316).order(java.nio.ByteOrder.nativeOrder())
        buffer.put(0, 254.toByte()).putInt(4, 296)
        buffer.putInt(8, 1).putInt(12, 5).putLong(16, 2)
        buffer.putFloat(24, 5f).putFloat(28, 7f).putFloat(32, 100f).putFloat(36, 80f)
        buffer.putInt(40, 1).putInt(44, 6).putLong(48, 2).putInt(56, 2)
        buffer.putFloat(64, 1f).putInt(68, 0x20000)
        buffer.putInt(72, 3).putFloat(104, 70f).putFloat(108, 70f)
        buffer.putInt(136, 1).putInt(168, -65536)
        buffer.putInt(200, 1).putInt(204, 3).putLong(208, 1)
        buffer.putInt(232, 8).putLong(264, 2)
        buffer.put(296, 1).putLong(300, 2)
        host.flushCommitBatch(buffer, 297, 4, 0, 0, 0, null)
        val child = root.getChildAt(0) as BakeView
        assertTrue(child.flatPaint)
        assertEquals(-65536, child.box.bgArgb)
        val bounds = child.left to child.top
        val w = 100f * host.density
        val h = 80f * host.density
        assertEquals(70f * host.density, child.box.radii[0], 0f)
        host.setOpacityDirect(2, 0.5f)
        assertFalse(child.flatPaint)
        assertSame(child, host.resolveView(2))
        assertEquals(bounds, child.left to child.top)
    }

    // Rust's document_builtin_batches_match_android_registry_fixture verifies the full wire data.
    private fun replayBuiltins(index: Int) = host.replayFixture("android-builtins.json", index)

    @Test
    fun documentChromeSurvivesMovesAndReleasesExactlyOnce() {
        val titles = mutableListOf<String>()
        host.onHeaderUpdated = { titles.add(it.headerTitleText) }
        replayBuiltins(0)
        val header = root.getChildAt(0) as BakeHeaderView
        val tabs = root.getChildAt(1) as BakeTabBarView
        assertEquals("Inbox", header.headerTitleText)
        assertEquals(1, tabs.childCount)
        host.removeChild(root, header)
        host.insertChild(root, header, 0)
        replayBuiltins(1)
        assertEquals(listOf("Inbox", "Mail"), titles)
        assertEquals(1, host.headerViewCount)
        assertEquals(1, host.tabBarViewCount)
        replayBuiltins(2)
        assertEquals(0, root.childCount)
        assertEquals(0, host.headerViewCount)
        assertEquals(0, host.tabBarViewCount)
        replayBuiltins(0)
        host.batchRegistry.reset()
        assertEquals(0, host.headerViewCount)
        assertEquals(0, host.tabBarViewCount)
    }

    @Test
    fun documentControlsKeepTheirWidgetsAcrossValueOnlyUpdates() {
        replayBuiltins(0)
        fun widget(index: Int) = (root.getChildAt(index) as BakeControlView).getChildAt(0)
        val checkbox = widget(2) as CheckBox
        val radio = widget(3) as RadioButton
        val select = widget(4) as Spinner
        val progress = widget(5) as ProgressBar
        val meter = widget(6) as ProgressBar
        assertEquals(BakeControlView.KIND_PROGRESS, (progress.parent as BakeControlView).declaredKind)
        assertEquals(BakeControlView.KIND_METER, (meter.parent as BakeControlView).declaredKind)
        val slider = widget(11) as SeekBar
        assertTrue(checkbox.isChecked)
        assertFalse(radio.isChecked)
        assertFalse(radio.isEnabled)
        assertEquals("b", select.selectedItem)
        assertFalse(select.isEnabled)
        assertEquals(250, progress.progress)
        assertEquals(750, meter.progress)
        assertFalse(meter.isEnabled)
        assertEquals(250, slider.progress)
        replayBuiltins(1)
        assertFalse(checkbox.isChecked)
        assertTrue(radio.isChecked && radio.isEnabled)
        assertEquals("a", select.selectedItem)
        assertTrue(select.isEnabled)
        assertEquals(500, progress.progress)
        assertFalse(progress.isEnabled)
        assertEquals(125, meter.progress)
        assertTrue(meter.isEnabled)
        assertEquals(800, slider.progress)
    }

    @Test
    fun documentPickerValuesReachNativeButtons() {
        replayBuiltins(0)
        listOf(
            BakeControlView.KIND_DATE to "2026-12-20",
            BakeControlView.KIND_TIME to "13:42",
            BakeControlView.KIND_DATETIME to "2026-12-20T13:42",
            BakeControlView.KIND_COLOR to "#123456",
        ).forEachIndexed { i, (kind, value) ->
            val control = root.getChildAt(i + 7) as BakeControlView
            assertEquals(kind, control.declaredKind)
            val button = control.getChildAt(0) as Button
            assertEquals(value, button.contentDescription)
        }
    }

    @Test
    fun oneFlushConfiguresARealRecyclerAndReleasesItsSlot() {
        // IDs with identical low words must resolve to different host slots.
        host.flushCommitBatch(
            byteArrayOf(1, 1, 3, 3, 5, 14, 15),
            intArrayOf(
                2, 0, 4, 0, 2, 1, 0, 0,
                1, 0, 2, 0, 0, 2, 0, 2, 1, 0,
                2, 0, 2, 0, 40, 1, 1, 2, 0, 0,
            ),
            floatArrayOf(0f, 0f, 50f, 50f, 50f, 0f, 0f, 150f), emptyArray(),
        )
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        val list = root.getChildAt(0) as BakeRecyclerList
        assertEquals(1, commits)
        assertFalse(host.deferListSync)
        assertTrue(host.pendingListSyncs.isEmpty())
        assertFalse(list.hasFixedSize())
        assertEquals(40, list.adapter!!.itemCount)
        assertEquals(150f, list.currentScrollOffsetDp().first, 1f)
        val row = host.resolveView(0x1_00000002L) as BakeView
        host.setOpacityDirect(0x1_00000002L, 0.375f)
        host.setTransformDirect(0x1_00000002L, 1f, 0f, 0f, 1f, 3f, -4f, 50f, 50f)
        assertEquals(0.375f, row.alpha, 0.001f)
        assertEquals(3f * host.density, row.translationX, 0.001f)
        assertEquals(-4f * host.density, row.translationY, 0.001f)
        assertEquals(1, commits)

        host.flushCommitBatch(
            byteArrayOf(4, 2, 4, 2, 1),
            intArrayOf(2, 0, 2, 1, 2, 1, 1, 0, 2, 0, 2, 0, 3, 0, 1, 0),
            floatArrayOf(), emptyArray(),
        )
        assertEquals(2, commits)
        assertEquals(0, root.childCount)
        assertTrue(host.activeLists.isEmpty())
        assertTrue(host.resolveView(3) is BakeText)
        assertThrows(IllegalArgumentException::class.java) { host.setOpacityDirect(2, 0f) }
    }

    @Test
    fun releaseRemovesOnlyTheMatchingFullWidthId() {
        val registry = host.batchRegistry
        val high = 0x1_00000002L
        registry.createView(2, HostNodeKind.View, 0)
        registry.createView(high, HostNodeKind.Text, 0)
        val lowView = requireNotNull(host.resolveView(2))
        val highView = requireNotNull(host.resolveView(high))
        registry.releaseView(2)
        assertNull(host.resolveView(2))
        assertNull(registry.idOf(lowView))
        assertSame(highView, host.resolveView(high))
        assertEquals(high, registry.idOf(highView))
        assertThrows(IllegalArgumentException::class.java) { registry.releaseView(2) }
    }

    @Test
    fun legacyVisualTagIsRejectedBeforeViewCreation() {
        assertThrows(IllegalArgumentException::class.java) {
            host.flushCommitBatch(
                byteArrayOf(1, 6), intArrayOf(2, 0, 0, 0, 2, 0) + IntArray(17),
                FloatArray(22), emptyArray(),
            )
        }
        assertNull(host.resolveView(2))
        assertEquals(0, host.viewsCreated)
    }

    @Test
    fun resetRetiresGenerationalBindingsAndAllowsFirstViewIdAgain() {
        val id = 0x1_00000002L
        val nodeId = 0x3_00000007L
        assertSame(root, host.resolveView(1))
        host.flushCommitBatch(
            byteArrayOf(1, 3, 16),
            intArrayOf(2, 1, 0, 0, 1, 0, 2, 1, 0, 2, 1, 7, 3, 1),
            floatArrayOf(), emptyArray(),
        )
        val old = root.getChildAt(0)
        assertSame(old, host.resolveView(id))
        assertEquals(id, host.batchRegistry.idOf(old))
        assertEquals(nodeId, host.handlerBinding(nodeId)?.nodePtr)
        host.batchRegistry.reset()
        assertNull(host.resolveView(id))
        assertNull(host.batchRegistry.idOf(old))
        assertNull(host.handlerBinding(nodeId))
        assertEquals(0, root.childCount)
        host.flushCommitBatch(byteArrayOf(1), intArrayOf(2, 1, 0, 0), floatArrayOf(), emptyArray())
        assertNotSame(old, host.resolveView(id))
    }

    @Test
    fun contentUpdatesKeepCssTextExtras() {
        host.flushCommitBatch(byteArrayOf(1), intArrayOf(2, 0, 1, 0), floatArrayOf(), emptyArray())
        val text = host.resolveView(2) as BakeText
        text.applyTextExtras("sans-serif, serif, monospace", 3, "", 0, 3f)
        host.flushCommitBatch(
            byteArrayOf(8), intArrayOf(2, 0, 1, 1, 0, 0, 0, 0, -1, 400, 0, 0),
            floatArrayOf(0f, 0f, 0f, 0f, 16f, 0f, 20f), arrayOf("updated", "sans-serif"),
        )
        assertEquals("updated", text.textValue)
        val families = BakeText::class.java.getDeclaredField("fontFamilies").apply { isAccessible = true }
        assertEquals(listOf("sans-serif", "serif", "monospace"), families.get(text))
        text.applyRunFamily("cursive")
        assertEquals(listOf("cursive"), families.get(text))
        assertEquals(3f, text.underlineOffsetDp, 0f)
    }

    @Test
    fun scrollOptionChangesKeepListenersOnlyForTheSameNodeAndMask() {
        val registry = host.batchRegistry
        registry.createView(2, HostNodeKind.ScrollView, 0)
        val scroll = registry.lookup(2) as BakeScroll
        registry.setScrollHandlers(2, 17, HANDLER_SCROLL, 72.5f, false, true)
        val phase = requireNotNull(scroll.onScrollPhase)
        val binding = requireNotNull(host.nodeViews[17L])
        registry.setScrollHandlers(2, 17, HANDLER_SCROLL, 80f, true, false)
        assertSame(phase, scroll.onScrollPhase)
        registry.setHandlers(2, 17, HANDLER_SCROLL)
        assertSame(phase, scroll.onScrollPhase)
        assertSame(binding, host.nodeViews[17L])

        registry.setScrollHandlers(2, 17, 0, 80f, false, false)
        assertNull(scroll.onScrollPhase)
        registry.setHandlers(2, 17, HANDLER_SCROLL)
        val rebound = requireNotNull(scroll.onScrollPhase)
        registry.setScrollHandlers(2, 0x100000011L, HANDLER_SCROLL, 80f, false, true)
        assertNotSame(rebound, scroll.onScrollPhase)
        assertEquals(0x100000011L, scroll.scrollLimitNode)
        registry.releaseView(2)
        assertNull(scroll.onScrollPhase)
        assertEquals(0L, scroll.scrollLimitNode)
    }

    @Test
    fun scrollFocusAndBlurDoNotCallNativeUntilTheBatchReturns() {
        host.onScrollLimit = BakeScrollLimit { _, _ -> callbacks.add("limit"); 100f }
        val registry = host.batchRegistry
        registry.createView(2, HostNodeKind.ScrollView, 0)
        registry.createView(3, HostNodeKind.TextInput, 0)
        root.isFocusableInTouchMode = true
        registry.insertChild(1, 3, 0)
        registry.setHandlers(2, 7, 0)
        registry.setHandlers(3, 8, HANDLER_FOCUS or HANDLER_BLUR)
        host.flushCommitBatch(
            byteArrayOf(13, 18, 18), intArrayOf(2, 0, 0, 3, 0, 1, 3, 0, 0),
            floatArrayOf(0f, 23f), emptyArray(),
        )
        assertEquals(emptyList<String>(), callbacks)
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        assertEquals(listOf("limit", "limit", "offset", "focus", "blur"), callbacks)
    }

    @Test
    fun resetAndFailedBatchesDiscardQueuedCommands() {
        val registry = host.batchRegistry
        registry.createView(2, HostNodeKind.TextInput, 0)
        registry.setHandlers(2, 7, HANDLER_FOCUS)
        host.flushCommitBatch(byteArrayOf(18), intArrayOf(2, 0, 1), floatArrayOf(), emptyArray())
        registry.reset()
        registry.createView(2, HostNodeKind.TextInput, 0)
        registry.setHandlers(2, 7, HANDLER_FOCUS)
        assertThrows(IllegalArgumentException::class.java) {
            host.flushCommitBatch(byteArrayOf(18, 18), intArrayOf(2, 0, 1, 99, 0, 1), floatArrayOf(), emptyArray())
        }
        assertFalse(registry.applying)
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        assertTrue(callbacks.isEmpty())
    }

    @Test
    fun directOpacityRestoresHiddenControlsAndUpdatesTextEffects() {
        val registry = host.batchRegistry
        registry.createView(2, HostNodeKind.Switch, 0)
        registry.createView(3, HostNodeKind.Text, 0)
        val control = host.resolveView(2) as BakeControlView
        host.setVisual(control, 0, 0f, 0f, 0f, 0f, 0f, 0, 0f, 0, 0f)
        assertTrue(control.drawsNothing)
        host.setOpacityDirect(2, 0.6f)
        assertFalse(control.drawsNothing)
        assertEquals(0.6f, control.alpha, 0f)
        host.setOpacityDirect(2, 0f)
        assertTrue(control.drawsNothing)
        assertEquals(1f, control.alpha, 0f)
        host.setOpacityDirect(3, 0.3f)
        assertEquals(0.3f, (host.resolveView(3) as BakeText).visualOpacity, 0f)
    }

    @Test
    fun capturedImageEventsCannotReachReusedIdsAfterReload() {
        val registry = host.batchRegistry
        fun image(): BakeImageView {
            registry.createView(2, HostNodeKind.Image, 0)
            registry.setHandlers(2, 7, HANDLER_LOAD)
            return host.resolveView(2) as BakeImageView
        }
        val load = BakeImageView::class.java.getDeclaredField("onLoadListener").apply { isAccessible = true }
        val error = BakeImageView::class.java.getDeclaredField("onErrorListener").apply { isAccessible = true }
        val old = image()
        val staleLoad = load.get(old) as Function0<*>
        @Suppress("UNCHECKED_CAST")
        val staleError = error.get(old) as (String) -> Unit
        registry.reset()
        val current = image()
        staleLoad()
        staleError("late")
        (load.get(current) as Function0<*>).invoke()
        assertEquals(listOf("load"), callbacks)
        assertNull(load.get(old))
        assertNull(error.get(old))
        assertNull(old.onNaturalSize)
    }

    @Test
    fun moduleServiceDeliversStructuredArgumentsAndSettlesOnce() {
        var received: List<Any?>? = null
        val settled = mutableListOf<Triple<Long, Boolean, Any?>>()
        host.registerModule("Host") { _, args -> received = args; "done" }
        host.onSettlePromise = { id, ok, value -> settled.add(Triple(id, ok, value)) }
        host.invokeModuleJson(13, "Host", "record", """[true,null,{"count":2}]""")
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        assertEquals(listOf(true, null, mapOf("count" to 2.0)), received)
        assertEquals(listOf(Triple(13L, true, "done")), settled)
    }

    @Test
    fun invalidWireAndWrongListTargetsRestoreCommitState() {
        host.flushCommitBatch(byteArrayOf(1), intArrayOf(2, 0, 0, 0), floatArrayOf(), emptyArray())
        assertThrows(IllegalArgumentException::class.java) {
            host.flushCommitBatch(byteArrayOf(2, 1), intArrayOf(2, 0), floatArrayOf(), emptyArray())
        }
        assertTrue(host.resolveView(2) is BakeView)
        assertThrows(IllegalArgumentException::class.java) {
            host.flushCommitBatch(byteArrayOf(15), intArrayOf(2, 0, 1), floatArrayOf(20f), emptyArray())
        }
        assertFalse(host.deferListSync)
        assertEquals(1, commits)
    }

    @Test
    fun stylesUseUtf16OffsetsAndEmptyRunsClearTheView() {
        host.flushCommitBatch(
            byteArrayOf(1, 8, 17),
            intArrayOf(
                2, 0, 1, 0, 2, 0, 2, 1, 0, 0, 0, 0,
                -1, 400, 0, 0, -65536, 700, 1, 1,
                2, 0, 0, 0, 0,
            ),
            floatArrayOf(0f, 0f, 0f, 0f, 12f, 0f, 18f, 18f, 1f, 22f),
            arrayOf("🌄", "", "가", "serif", "label", "", "title", "hint"),
        )
        val text = host.resolveView(2) as BakeText
        assertEquals("🌄가", text.textValue)
        assertEquals("title", text.tag)
        assertEquals("hint", text.createAccessibilityNodeInfo().hintText)
        val source = text.ensureLayout(200f).text as Spanned
        val span = source.getSpans(2, 3, MetricAffectingSpan::class.java).single()
        assertEquals(2, source.getSpanStart(span))
        val paint = TextPaint()
        for (style in source.getSpans(2, 3, CharacterStyle::class.java)) style.updateDrawState(paint)
        assertEquals(-65536, paint.color)
        assertEquals(18f * host.density, paint.textSize, 0.001f)
        assertTrue(paint.isUnderlineText)
        val heights = source.getSpans(0, source.length, android.text.style.LineHeightSpan::class.java).single()
        val metrics = paint.fontMetricsInt
        heights.chooseHeight(source, 0, source.length, 0, 0, metrics)
        assertEquals(22f * host.density, (metrics.descent - metrics.ascent).toFloat(), 0.5f)
        host.flushCommitBatch(byteArrayOf(8), intArrayOf(2, 0, 0, 0, 0, 0, 0, 0), FloatArray(4), emptyArray())
        assertEquals("", text.textValue)
        assertNull(text.styledText)
    }

    @Test
    fun controlPatchesUseNativeWidgetKindsAndSliderBounds() {
        val registry = AndroidBatchRegistry(host)
        registry.createView(2, HostNodeKind.TextInput, 0)
        val patch = DecodedControlPatch(
            ControlKind.TextInput, "5", "value", -1, 0, 0, 1, 0, 1, 5.0, 2.0, 8.0, 0.25,
        )
        registry.setControl(2, patch)
        val input = registry.lookup(2) as BakeTextInput
        assertEquals("5", input.text.toString())
        assertEquals("value", input.hint)
        assertTrue(input.isMultiline)
        assertNull(input.keyListener)
        registry.setControl(2, patch.copy(readOnly = 0, multiline = 0))
        assertFalse(input.isMultiline)
        assertNotNull(input.keyListener)
        registry.createView(3, HostNodeKind.Slider, 0)
        registry.setControl(3, patch.copy(kind = ControlKind.Slider))
        val slider = (registry.lookup(3) as BakeControlView).getChildAt(0) as SeekBar
        assertEquals(slider.max / 2, slider.progress)
    }
}
