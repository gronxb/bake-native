package com.bakenative

import android.view.View
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ListTimelineTest {
    @get:Rule val coreListGoals = CoreListGoals()


    // -------------------------------------------------------------------------
    // BakeListMetrics pure math tests
    // -------------------------------------------------------------------------

    @Test
    fun fenwickPrefixSumsAndDynamicUpdatesStayExactAcrossResizes() {
        val m = BakeListMetrics()
        m.setFlags(LIST_FLAG_DYNAMIC_HEIGHT)
        m.setViewportExtent(300f)
        m.setConfig(10, 50f)

        assertEquals(500f, m.totalExtentDp(), 0.01f)
        assertEquals(200f, m.maxScrollDp(), 0.01f)

        // Grow beyond initial Fenwick capacity (16 -> 64 -> 256) and measure sparse rows.
        m.setConfig(200, 50f)
        val overrides = mapOf(0 to 80f, 3 to 120f, 15 to 30f, 16 to 95f, 63 to 110f, 64 to 42f, 199 to 77f)
        for ((row, h) in overrides) {
            val u = m.recordMeasuredExtent(row, h, currentScrollDp = 0f)
            assertTrue("row $row should change", u.changed)
        }

        // Verify every prefix sum against naive summation.
        var expected = 0.0
        for (i in 0..200) {
            assertEquals("prefixSum($i)", expected.toFloat(), m.prefixSumDp(i), 0.05f)
            if (i < 200) {
                expected += (overrides[i] ?: 50f).toDouble()
            }
        }

        // Changing default height updates unmeasured rows while keeping measured rows intact.
        m.setConfig(200, 60f)
        assertEquals(80f, m.rowExtentDp(0), 0.01f)
        assertEquals(60f, m.rowExtentDp(1), 0.01f)
        var expectedAfterDefault = 0.0
        for (i in 0 until 200) {
            expectedAfterDefault += (overrides[i] ?: 60f).toDouble()
        }
        assertEquals(expectedAfterDefault.toFloat(), m.totalExtentDp(), 0.1f)

        // Shrinking clears measured heights >= newCount so subsequent growth uses default.
        m.setConfig(10, 60f)
        m.setConfig(20, 60f)
        assertEquals(60f, m.rowExtentDp(15), 0.01f)
        assertEquals(60f, m.rowExtentDp(16), 0.01f)

        // Clearing to 0 resets everything.
        m.setConfig(0, 60f)
        assertEquals(0f, m.totalExtentDp(), 0.01f)
        assertEquals(0f, m.maxScrollDp(), 0.01f)
    }

    @Test
    fun scrollAnchorPreservationAboveVsBelowViewport() {
        val m = BakeListMetrics()
        m.setFlags(LIST_FLAG_DYNAMIC_HEIGHT)
        m.setViewportExtent(200f)
        m.setConfig(10, 50f) // total = 500, maxScroll = 300
        m.onUserScroll(150f) // row 3 starts at 150, rows 0..2 are above viewport

        // Row 1 (oldRowTop = 50 < 150) grows from 50 -> 90 (+40dp): scroll shifts +40 -> 190.
        val aboveGrow = m.recordMeasuredExtent(1, 90f, currentScrollDp = 150f)
        assertTrue(aboveGrow.changed)
        assertEquals(50f, aboveGrow.oldRowTopDp, 0.01f)
        assertEquals(190f, aboveGrow.newScrollOffsetDp, 0.01f)
        assertEquals(40f, aboveGrow.scrollDeltaDp, 0.01f)

        // Row 1 shrinks back 90 -> 70 (-20dp): scroll shifts -20 -> 170.
        val aboveShrink = m.recordMeasuredExtent(1, 70f, currentScrollDp = 190f)
        assertTrue(aboveShrink.changed)
        assertEquals(170f, aboveShrink.newScrollOffsetDp, 0.01f)
        assertEquals(-20f, aboveShrink.scrollDeltaDp, 0.01f)

        // Row 4 (oldRowTop = 220 >= 170) grows 50 -> 120 (+70dp): scroll stays anchored at 170.
        val belowGrow = m.recordMeasuredExtent(4, 120f, currentScrollDp = 170f)
        assertTrue(belowGrow.changed)
        assertEquals(170f, belowGrow.newScrollOffsetDp, 0.01f)
        assertEquals(0f, belowGrow.scrollDeltaDp, 0.01f)

        // Epsilon change <= 0.5dp is ignored.
        val tiny = m.recordMeasuredExtent(4, 120.4f, currentScrollDp = 170f)
        assertFalse(tiny.changed)
    }

    @Test
    fun stickyToBottomStartsPinnedUnpinsOnScrollUpAndRepinsNearBottom() {
        val m = BakeListMetrics()
        m.setFlags(LIST_FLAG_DYNAMIC_HEIGHT or LIST_FLAG_STICKY_BOTTOM)
        m.setViewportExtent(200f)
        m.setConfig(10, 50f) // maxScroll = 300

        assertTrue(m.isPinnedToBottom)
        assertTrue(m.isNearBottom(300f))
        assertTrue(m.isNearBottom(276f)) // exactly 24dp away
        assertFalse(m.isNearBottom(275f)) // 25dp away > 24dp

        // Live height growth while pinned targets newMaxScroll.
        val liveGrow = m.recordMeasuredExtent(9, 100f, currentScrollDp = 300f)
        assertTrue(liveGrow.changed)
        assertEquals(350f, liveGrow.newScrollOffsetDp, 0.01f)
        assertTrue(m.isPinnedToBottom)

        // User scrolls away from bottom (> 24dp) -> disengages pin.
        m.onUserScroll(200f)
        assertFalse(m.isPinnedToBottom)

        // Height growth of bottom row while unpinned does not jump to bottom.
        val unpinnedGrow = m.recordMeasuredExtent(9, 140f, currentScrollDp = 200f)
        assertTrue(unpinnedGrow.changed)
        assertEquals(200f, unpinnedGrow.newScrollOffsetDp, 0.01f)

        // User scrolls back within 24dp -> re-engages pin.
        val curMax = m.maxScrollDp()
        m.onUserScroll(curMax - 20f)
        assertTrue(m.isPinnedToBottom)

        // Programmatic scroll to top disengages, programmatic scroll to bottom re-engages.
        m.onProgrammaticScroll(0f)
        assertFalse(m.isPinnedToBottom)
        m.onProgrammaticScroll(curMax)
        assertTrue(m.isPinnedToBottom)
    }

    @Test
    fun alignToEndAndInvertedUnifiedTopDownCoordinates() {
        // 1. alignToEnd short list
        val align = BakeListMetrics()
        align.setFlags(LIST_FLAG_ALIGN_END)
        align.setViewportExtent(400f)
        align.setConfig(3, 50f) // total = 150 < 400
        assertEquals(400f, align.contentExtentDp(), 0.01f)
        assertEquals(250f, align.topPadDp(), 0.01f)
        assertEquals(0f, align.maxScrollDp(), 0.01f)
        assertEquals(250f, align.rowTopDp(0), 0.01f)
        assertEquals(300f, align.rowTopDp(1), 0.01f)
        assertEquals(350f, align.rowTopDp(2), 0.01f)

        // 2. alignToEnd long list
        align.setConfig(10, 50f) // total = 500 >= 400
        assertEquals(500f, align.contentExtentDp(), 0.01f)
        assertEquals(0f, align.topPadDp(), 0.01f)
        assertEquals(100f, align.maxScrollDp(), 0.01f)
        assertEquals(0f, align.rowTopDp(0), 0.01f)

        // 3. inverted short list with dynamic heights: row 0 sits flush at bottom
        val inv = BakeListMetrics()
        inv.setFlags(LIST_FLAG_INVERTED or LIST_FLAG_DYNAMIC_HEIGHT)
        inv.setViewportExtent(500f)
        inv.setConfig(3, 50f)
        inv.recordMeasuredExtent(0, 40f, 0f)
        inv.recordMeasuredExtent(1, 60f, 0f)
        inv.recordMeasuredExtent(2, 100f, 0f)
        // total = 200, contentHeight = 500, topPad = 300
        assertEquals(200f, inv.totalExtentDp(), 0.01f)
        assertEquals(500f, inv.contentExtentDp(), 0.01f)
        assertEquals(300f, inv.topPadDp(), 0.01f)
        assertEquals(2, inv.adapterPosToDataRow(0))
        assertEquals(1, inv.adapterPosToDataRow(1))
        assertEquals(0, inv.adapterPosToDataRow(2))
        assertEquals(300f, inv.rowTopDp(2), 0.01f) // top row (adapterPos 0)
        assertEquals(400f, inv.rowTopDp(1), 0.01f) // middle row (adapterPos 1)
        assertEquals(460f, inv.rowTopDp(0), 0.01f) // newest row 0 flush at 460 + 40 = 500

        // 4. inverted long list: scroll positioning and above-viewport anchor
        inv.setViewportExtent(120f) // total = 200, maxScroll = 80
        assertEquals(200f, inv.contentExtentDp(), 0.01f)
        assertEquals(0f, inv.topPadDp(), 0.01f)
        assertEquals(80f, inv.maxScrollDp(), 0.01f)
        assertEquals(0f, inv.rowTopDp(2), 0.01f)
        assertEquals(100f, inv.rowTopDp(1), 0.01f)
        assertEquals(160f, inv.rowTopDp(0), 0.01f)

        val target = inv.positionForScrollOffset(80f)
        assertNotNull(target)
        assertEquals(0, target!!.adapterPosition) // dataRow 2 covers [0, 100)
        assertEquals(-80f, target.offsetFromPaddingDp, 0.01f)
        assertEquals(80f, inv.scrollOffsetFromFirstVisible(0, -80f), 0.01f)

        // dataRow 2 (oldRowTop = 0 < 80) grows 100 -> 130 (+30dp): scroll anchors to 80 + 30 = 110.
        inv.onUserScroll(80f)
        val anchor = inv.recordMeasuredExtent(2, 130f, currentScrollDp = 80f)
        assertTrue(anchor.changed)
        assertEquals(110f, anchor.newScrollOffsetDp, 0.01f)
    }

    // -------------------------------------------------------------------------
    // BakeRecyclerList Robolectric tests
    // -------------------------------------------------------------------------

    private fun makeListWithSlots(slotCount: Int): Pair<BakeRecyclerList, List<BakeView>> {
        val ctx = RuntimeEnvironment.getApplication()
        val list = BakeRecyclerList(ctx)
        val slots = (0 until slotCount).map { i ->
            BakeView(ctx).also { v -> list.registerSlot(i, v) }
        }
        return list to slots
    }

    @Test
    fun reportsBoundLayoutAndMarksUnboundOnRecycle() {
        val (list, _) = makeListWithSlots(8)
        val latestLayouts = HashMap<Int, Triple<Int, Float, Float>>()
        val unboundSlots = ArrayList<Int>()
        var lastContentSize: Pair<Float, Float>? = null

        list.onSlotLayout = { slotIdx, row, xDp, yDp ->
            latestLayouts[slotIdx] = Triple(row, xDp, yDp)
            if (row < 0) unboundSlots.add(slotIdx)
        }
        list.onContentSize = { w, h -> lastContentSize = w to h }

        list.setListConfig(20, 50f, false)
        list.applyFrame(0, 0, 300, 200)

        assertEquals(300f to 1000f, lastContentSize)
        val boundInitial = latestLayouts.values.filter { it.first >= 0 }
        assertTrue("expected bound visible rows", boundInitial.size >= 4)
        for ((row, xDp, yDp) in boundInitial) {
            assertEquals(0f, xDp, 0.01f)
            assertEquals(row * 50f, yDp, 0.01f)
        }

        // Scroll far down so earlier rows recycle / unbind.
        list.scrollToDp(0f, 600f, animated = false)
        assertTrue("expected unbound (-1) reports when earlier slots recycle", unboundSlots.isNotEmpty())
        val boundAfterScroll = latestLayouts.values.filter { it.first >= 0 }.map { it.first }.toSet()
        assertTrue("expected row 12 visible after scrolling to 600dp", 12 in boundAfterScroll)
        for ((row, _, yDp) in latestLayouts.values.filter { it.first >= 0 }) {
            assertEquals(row * 50f, yDp, 0.01f)
        }
    }

    @Test
    fun streamingAppendUsesIncrementalInsertWithoutRebindingExistingSlots() {
        val (list, _) = makeListWithSlots(8)
        val bindCountsByRow = HashMap<Int, Int>()
        list.setBindHandlers(
            onBind = { _, row -> bindCountsByRow[row] = (bindCountsByRow[row] ?: 0) + 1 },
            onUnbind = null,
        )

        list.setListConfig(5, 50f, false)
        list.applyFrame(0, 0, 300, 200)

        assertEquals(1, bindCountsByRow[0])
        assertEquals(1, bindCountsByRow[1])
        assertEquals(1, bindCountsByRow[2])
        assertEquals(1, bindCountsByRow[3])

        // Append 3 items -> notifyItemRangeInserted should NOT rebind rows 0..3.
        list.setListConfig(8, 50f, false)
        assertEquals(1, bindCountsByRow[0])
        assertEquals(1, bindCountsByRow[1])
        assertEquals(1, bindCountsByRow[2])
        assertEquals(1, bindCountsByRow[3])
    }

    @Test
    fun itemCountZeroClearsRecyclerAndUnbindsAllSlots() {
        val (list, _) = makeListWithSlots(6)
        val slotRows = HashMap<Int, Int>()
        val unbindCallbacks = ArrayList<Int>()
        var lastContentH = -1f

        list.onSlotLayout = { slotIdx, row, _, _ -> slotRows[slotIdx] = row }
        list.onContentSize = { _, h -> lastContentH = h }
        list.setBindHandlers(onBind = null, onUnbind = { unbindCallbacks.add(it) })

        list.setListConfig(6, 50f, false)
        list.applyFrame(0, 0, 300, 200)
        val boundBefore = slotRows.filterValues { it >= 0 }.keys.toSet()
        assertTrue("expected bound slots before clearing", boundBefore.isNotEmpty())

        list.setListConfig(0, 50f, false)
        assertEquals(0, list.childCount)
        assertEquals(0f, lastContentH, 0.01f)
        for (slotIdx in boundBefore) {
            assertEquals("slot $slotIdx should be marked Unbound (-1)", -1, slotRows[slotIdx])
            assertTrue("slot $slotIdx should receive onUnbind", slotIdx in unbindCallbacks)
        }
    }

    @Test
    fun registerAndUnregisterSlotKeepsOwnerIndicesConsistent() {
        val (list, slots) = makeListWithSlots(4)
        val boundRowsBySlot = HashMap<Int, Int>()
        list.onSlotLayout = { slotIdx, row, _, _ -> boundRowsBySlot[slotIdx] = row }

        list.setListConfig(10, 50f, false)
        list.applyFrame(0, 0, 300, 150) // 3 visible rows -> slots 0, 1, 2 bound

        // Remove middle slot 1 -> former slot 2 shifts to index 1, slot 3 shifts to index 2.
        list.unregisterSlot(slots[1])
        assertEquals(3, list.registeredSlotCount)
        for (i in 0 until list.registeredSlotCount) {
            val row = list.boundRowForSlotForTest(i)
            assertTrue("slot $i row should be valid or -1", row >= -1)
        }

        // Insert a new slot at index 0 -> existing slots shift up by +1 without corruption.
        val extra = BakeView(RuntimeEnvironment.getApplication())
        list.registerSlot(0, extra)
        assertEquals(4, list.registeredSlotCount)

        // Scrolling should cleanly bind using consistent slot indices in 0..3.
        list.scrollToDp(0f, 250f, animated = false)
        assertTrue(boundRowsBySlot.keys.all { it in 0 until 4 })
        assertTrue(boundRowsBySlot.values.any { it == 5 })
    }

    @Test
    fun stickyToBottomAutoFollowsAppendAndRespectsUnpin() {
        val (list, _) = makeListWithSlots(8)
        list.setListFlags(LIST_FLAG_STICKY_BOTTOM)
        list.setListConfig(10, 50f, false) // total = 500, viewport = 200, maxScroll = 300
        list.applyFrame(0, 0, 300, 200)

        assertTrue(list.metrics.isPinnedToBottom)
        assertEquals(300f, list.currentScrollOffsetDp().second, 1f)

        // Streaming append while pinned -> follows new end (total = 600, maxScroll = 400).
        list.setListConfig(12, 50f, false)
        assertTrue(list.metrics.isPinnedToBottom)
        assertEquals(400f, list.currentScrollOffsetDp().second, 1f)

        // Programmatic scroll to top disengages sticky pin.
        list.scrollToDp(0f, 0f, animated = false)
        assertFalse(list.metrics.isPinnedToBottom)
        assertEquals(0f, list.currentScrollOffsetDp().second, 1f)

        // Appending while unpinned keeps current position near top.
        list.setListConfig(15, 50f, false)
        assertFalse(list.metrics.isPinnedToBottom)
        assertEquals(0f, list.currentScrollOffsetDp().second, 1f)

        // Scrolling back to end re-engages sticky pin.
        list.scrollToDp(0f, list.metrics.maxScrollDp(), animated = false)
        assertTrue(list.metrics.isPinnedToBottom)
    }

    @Test
    fun dynamicHeightSetFrameUpdatesMetricsAnchorContentSizeAndScrollEvent() {
        val ctx = RuntimeEnvironment.getApplication()
        val dispatched = ArrayList<Triple<String, Double, Any?>>()
        var lastSlotLayout: List<Any>? = null
        var lastContentSize: Pair<Float, Float>? = null
        var lastScrollOffset: Pair<Float, Float>? = null

        val host = BakeViewHost(
            context = ctx,
            onDispatchEvent = { _, type, payload, extra -> dispatched.add(Triple(type, payload, extra)) },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
            onSetScrollOffset = { _, x, y -> lastScrollOffset = x to y },
        ).apply {
            onSetListSlotLayout = { _, slotIdx, row, x, y ->
                lastSlotLayout = listOf(slotIdx, row, x, y)
            }
            onSetListContentSize = { _, w, h ->
                lastContentSize = w to h
            }
        }

        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        val slotViews = (0 until 8).map { i ->
            (host.createView(VIEW_KIND_VIEW) as BakeView).also { v ->
                host.insertChild(list, v, i)
            }
        }
        host.setHandlers(list, 1234L, HANDLER_SCROLL)
        host.setListFlags(list, LIST_FLAG_DYNAMIC_HEIGHT)
        host.setListConfig(list, 10, 50f, false)
        host.setFrame(list, 0f, 0f, 300f, 200f)

        assertEquals(300f to 500f, lastContentSize)
        assertNotNull(lastSlotLayout)

        // Find the slot currently bound to row 0 and grow it via host.setFrame to 110dp.
        val row0SlotIdx = (0 until slotViews.size).first { list.boundRowForSlotForTest(it) == 0 }
        host.setFrame(slotViews[row0SlotIdx], 0f, 0f, 300f, 110f)

        assertEquals(110f, list.metrics.rowExtentDp(0), 0.01f)
        assertEquals(560f, list.metrics.totalExtentDp(), 0.01f)
        assertEquals(300f to 560f, lastContentSize)
        assertEquals(110f, list.metrics.rowTopDp(1), 0.01f)

        // Test host.setScrollTo and verify JS "scroll" event payload JSON.
        dispatched.clear()
        host.setScrollTo(list, 0f, 150f, animated = false)
        assertEquals(0f to 150f, lastScrollOffset)
        val scrollEv = dispatched.lastOrNull { it.first == "scroll" }
        assertNotNull("expected JS scroll event", scrollEv)
        val json = JSONObject(scrollEv!!.third as String)
        assertEquals(0.0, json.getDouble("x"), 0.1)
        assertEquals(150.0, json.getDouble("y"), 1.0)
        assertEquals(300.0, json.getDouble("contentWidth"), 0.1)
        assertEquals(560.0, json.getDouble("contentHeight"), 0.1)
        assertEquals(300.0, json.getDouble("viewportWidth"), 0.1)
        assertEquals(200.0, json.getDouble("viewportHeight"), 0.1)
        assertFalse(json.getBoolean("isAtEnd"))
    }

    @Test
    fun alignToEndAndInvertedShortListPaddingAndRowPositions() {
        // alignToEnd short list
        val (alignList, _) = makeListWithSlots(4)
        val alignPos = HashMap<Int, Float>()
        alignList.onSlotLayout = { _, row, _, yDp -> if (row >= 0) alignPos[row] = yDp }
        alignList.setListFlags(LIST_FLAG_ALIGN_END)
        alignList.setListConfig(2, 50f, false)
        alignList.applyFrame(0, 0, 300, 300)

        assertEquals(200, alignList.paddingTop)
        assertFalse(alignList.clipToPadding)
        assertEquals(200f, alignPos[0]!!, 0.5f)
        assertEquals(250f, alignPos[1]!!, 0.5f)

        // inverted short list: adapter pos 0 -> dataRow 1 at y=200, adapter pos 1 -> dataRow 0 at y=250
        val (invList, _) = makeListWithSlots(4)
        val invPos = HashMap<Int, Float>()
        val boundOrder = ArrayList<Int>()
        invList.onSlotLayout = { _, row, _, yDp -> if (row >= 0) invPos[row] = yDp }
        invList.setBindHandlers(onBind = { _, row -> boundOrder.add(row) }, onUnbind = null)
        invList.setListFlags(LIST_FLAG_INVERTED)
        invList.setListConfig(2, 50f, false)
        invList.applyFrame(0, 0, 300, 300)

        assertEquals(200, invList.paddingTop)
        assertFalse(invList.clipToPadding)
        assertEquals(listOf(1, 0), boundOrder)
        assertEquals(200f, invPos[1]!!, 0.5f)
        assertEquals(250f, invPos[0]!!, 0.5f)
    }

    // -------------------------------------------------------------------------
    // Adversarial review regression tests (C1, C3, C4, H1, H2, M3, M4)
    // -------------------------------------------------------------------------

    @Test
    fun c1DeferredListSyncPreventsMidCommitCallbacksAndFlushesCleanly() {
        val ctx = RuntimeEnvironment.getApplication()
        val dispatched = ArrayList<String>()
        val slotLayoutCalls = ArrayList<Int>()
        val contentSizeCalls = ArrayList<Pair<Float, Float>>()
        val scrollOffsetCalls = ArrayList<Pair<Float, Float>>()

        val host = BakeViewHost(
            context = ctx,
            onDispatchEvent = { _, type, _, _ -> dispatched.add(type) },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
            onSetScrollOffset = { _, x, y -> scrollOffsetCalls.add(x to y) },
        ).apply {
            onSetListSlotLayout = { _, slotIdx, _, _, _ -> slotLayoutCalls.add(slotIdx) }
            onSetListContentSize = { _, w, h -> contentSizeCalls.add(w to h) }
        }

        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        host.setHandlers(list, 4242L, HANDLER_SCROLL)

        // Simulate `Doc::commit` with `deferListSync = true`: ZERO host->core or JS callbacks may fire.
        host.deferListSync = true
        val slotViews = (0 until 6).map { i ->
            (host.createView(VIEW_KIND_VIEW) as BakeView).also { v ->
                host.insertChild(list, v, i)
            }
        }
        host.setListFlags(list, LIST_FLAG_DYNAMIC_HEIGHT)
        host.setListConfig(list, 12, 50f, false)
        host.setFrame(list, 0f, 0f, 300f, 200f)
        host.setFrame(slotViews[0], 0f, 0f, 300f, 110f)
        host.setScrollTo(list, 0f, 50f, false)

        assertTrue("no JS events during commit", dispatched.isEmpty())
        assertTrue("no slot layout callbacks during commit", slotLayoutCalls.isEmpty())
        assertTrue("no content size callbacks during commit", contentSizeCalls.isEmpty())
        assertTrue("no scroll offset callbacks during commit", scrollOffsetCalls.isEmpty())

        // Release `&mut Doc` and flush pending list updates.
        host.deferListSync = false
        host.flushPendingListUpdates()

        assertTrue("expected bind events after flush", "bind" in dispatched)
        assertTrue("expected slot layout sync after flush", slotLayoutCalls.isNotEmpty())
        assertTrue("expected content size sync after flush", contentSizeCalls.isNotEmpty())
        assertTrue("expected scroll offset sync after flush", scrollOffsetCalls.isNotEmpty())
        assertEquals(50f, list.currentScrollOffsetDp().second, 1f)
    }

    @Test
    fun c3ReportsMinusOneForNeverBoundPoolSlotsAndUnregisterSlotBeforeShift() {
        val (list, slots) = makeListWithSlots(8)
        val layoutLog = ArrayList<Triple<Int, Int, Float>>()
        val latestBySlot = HashMap<Int, Triple<Int, Float, Float>>()

        list.onSlotLayout = { slotIdx, row, xDp, yDp ->
            layoutLog.add(Triple(slotIdx, row, yDp))
            latestBySlot[slotIdx] = Triple(row, xDp, yDp)
        }

        // 20 items of 50dp in a 200dp viewport -> 4 visible rows bound, 4 pool slots NEVER bound.
        list.setListConfig(20, 50f, false)
        list.applyFrame(0, 0, 300, 200)

        assertEquals("all 8 pool slots must be reported", (0 until 8).toSet(), latestBySlot.keys)
        val neverBound = latestBySlot.filterValues { it.first == -1 }
        assertTrue("expected >= 4 never-bound slots reported as -1", neverBound.size >= 4)
        for ((_, layout) in neverBound) {
            assertEquals(-1, layout.first)
            assertEquals(0f, layout.second, 0.001f)
            assertEquals(0f, layout.third, 0.001f)
        }

        // Unregister bound slot 1: must report (1, -1, 0f) BEFORE re-syncing shifted remaining slots.
        layoutLog.clear()
        latestBySlot.clear()
        list.unregisterSlot(slots[1])

        assertTrue("expected slot layout calls on unregisterSlot", layoutLog.isNotEmpty())
        assertEquals(
            "first report on unregisterSlot must mark removed slot 1 as -1",
            Triple(1, -1, 0f),
            layoutLog.first(),
        )
        // Remaining 7 slots (0..6) must all be re-synced after index shift.
        assertEquals((0 until 7).toSet(), latestBySlot.keys)
    }

    @Test
    fun h1SyncDynamicSlotMeasurementsUnclipsRecycledRowWithElidedSetFrame() {
        val ctx = RuntimeEnvironment.getApplication()
        var lastContentSize: Pair<Float, Float>? = null

        val host = BakeViewHost(
            context = ctx,
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        ).apply {
            onSetListContentSize = { _, w, h -> lastContentSize = w to h }
        }

        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        val slotViews = (0 until 4).map { i ->
            (host.createView(VIEW_KIND_VIEW) as BakeView).also { v ->
                host.insertChild(list, v, i)
            }
        }
        host.setHandlers(list, 777L, HANDLER_SCROLL)
        host.setListFlags(list, LIST_FLAG_DYNAMIC_HEIGHT)
        host.setListConfig(list, 20, 50f, false)
        host.setFrame(list, 0f, 0f, 300f, 200f)

        // Row 0 is measured at 120dp via `setFrame` -> caches 120dp on that slot view.
        val row0SlotIdx = (0 until slotViews.size).first { list.boundRowForSlotForTest(it) == 0 }
        host.setFrame(slotViews[row0SlotIdx], 0f, 0f, 300f, 120f)
        assertEquals(120f, list.metrics.rowExtentDp(0), 0.01f)

        // Scroll far down so `row0SlotIdx` is recycled to a new unmeasured row (still 50dp estimated).
        list.scrollToDp(0f, 700f, animated = false)
        val recycledRow = list.boundRowForSlotForTest(row0SlotIdx)
        assertTrue("expected slot $row0SlotIdx recycled to a later row, got $recycledRow", recycledRow > 0)
        assertEquals(50f, list.metrics.rowExtentDp(recycledRow), 0.01f)

        // Simulate next commit where Taffy lays out `recycledRow` at 120dp (same as row 0) so
        // `cb_set_frame` is ELIDED and no list mutations happen during the commit.
        host.deferListSync = true
        host.deferListSync = false
        host.flushPendingListUpdates()

        // `syncDynamicSlotMeasurements()` must recover 120dp from cached frame -> never clipped at 50dp!
        assertEquals(120f, list.metrics.rowExtentDp(recycledRow), 0.01f)
        // Total = 18 * 50 + 120 (row 0) + 120 (recycledRow) = 1140dp.
        assertEquals(1140f, list.metrics.totalExtentDp(), 0.5f)
        assertEquals(1140f, lastContentSize!!.second, 0.5f)
    }

    @Test
    fun h2InvertedWithoutStickyStartsAtBottomAndAnchorsOnOlderHistoryAppend() {
        // Pure BakeListMetrics check
        val m = BakeListMetrics()
        m.setFlags(LIST_FLAG_INVERTED) // stickyToBottom = false
        m.setConfig(10, 50f) // total = 500
        assertFalse(m.initializedSticky)
        assertTrue(m.setViewportExtent(200f)) // maxScroll = 300
        assertTrue(m.initializedSticky)
        assertFalse(m.isPinnedToBottom)
        assertEquals(300f, m.currentScrollOffsetDp, 0.01f)

        // User scrolls up to 100dp (viewing rows 7, 6, 5, 4), then 5 older items append (10 -> 15).
        m.onUserScroll(100f)
        m.setConfig(15, 50f) // total = 750 (+250dp)
        assertEquals(350f, m.currentScrollOffsetDp, 0.01f)

        // BakeRecyclerList Robolectric check
        val (list, _) = makeListWithSlots(8)
        list.setListFlags(LIST_FLAG_INVERTED)
        list.setListConfig(10, 50f, false)
        list.applyFrame(0, 0, 300, 200)

        assertFalse(list.metrics.isPinnedToBottom)
        assertTrue(list.metrics.initializedSticky)
        assertEquals(300f, list.currentScrollOffsetDp().second, 1f)
        val initialRows = (0 until 8).map { list.boundRowForSlotForTest(it) }.filter { it >= 0 }.toSet()
        assertTrue("expected newest row 0 visible at bottom", 0 in initialRows)

        // Scroll up to 100dp (rows 7, 6, 5, 4 visible), then append 5 older items (10 -> 15).
        list.scrollToDp(0f, 100f, animated = false)
        assertEquals(100f, list.currentScrollOffsetDp().second, 1f)
        val beforeAppendRows = (0 until 8).map { list.boundRowForSlotForTest(it) }.filter { it >= 0 }.toSet()
        assertTrue(7 in beforeAppendRows)

        list.setListConfig(15, 50f, false)
        assertEquals(350f, list.currentScrollOffsetDp().second, 1f)
        val afterAppendRows = (0 until 8).map { list.boundRowForSlotForTest(it) }.filter { it >= 0 }.toSet()
        assertTrue("row 7 must stay visible after older-history append", 7 in afterAppendRows)
    }

    @Test
    fun c4DynamicScrollToIndexNormalAndInvertedAlignment() {
        // 1. Pure BakeListMetrics: normal dynamic list
        val normal = BakeListMetrics()
        normal.setFlags(LIST_FLAG_DYNAMIC_HEIGHT)
        normal.setViewportExtent(200f)
        normal.setConfig(10, 50f)
        normal.recordMeasuredExtent(0, 100f, 0f)
        normal.recordMeasuredExtent(1, 150f, 0f)
        normal.recordMeasuredExtent(2, 80f, 0f)
        // row 2 top = 100 + 150 = 250dp (NOT 2 * 50 = 100dp)
        assertEquals(250f, normal.scrollOffsetForIndexDp(2), 0.01f)
        assertEquals(0f, normal.scrollOffsetForIndexDp(0), 0.01f)
        // Clamps past end to maxScrollDp()
        assertEquals(normal.maxScrollDp(), normal.scrollOffsetForIndexDp(999), 0.01f)

        // 2. Pure BakeListMetrics: inverted dynamic list
        val inv = BakeListMetrics()
        inv.setFlags(LIST_FLAG_INVERTED or LIST_FLAG_DYNAMIC_HEIGHT)
        inv.setViewportExtent(200f)
        inv.setConfig(5, 100f) // total = 500, maxScroll = 300
        inv.recordMeasuredExtent(0, 80f, 300f) // total = 480, maxScroll = 280
        inv.recordMeasuredExtent(1, 120f, 280f) // total = 500, maxScroll = 300
        // row 0: top = 420, ext = 80 -> 420 + 80 - 200 = 300 (flush at bottom)
        assertEquals(300f, inv.scrollOffsetForIndexDp(0), 0.01f)
        // row 1: top = 300, ext = 120 -> 300 + 120 - 200 = 220
        assertEquals(220f, inv.scrollOffsetForIndexDp(1), 0.01f)
        // row 4 (oldest at top): top = 0, ext = 100 -> 0 + 100 - 200 = -100 -> clamped to 0
        assertEquals(0f, inv.scrollOffsetForIndexDp(4), 0.01f)

        // 3. BakeViewHost.applyListScrollToIndex + seq deduplication
        val ctx = RuntimeEnvironment.getApplication()
        val host = BakeViewHost(
            context = ctx,
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        )
        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        val slotViews = (0 until 8).map { i ->
            (host.createView(VIEW_KIND_VIEW) as BakeView).also { v ->
                host.insertChild(list, v, i)
            }
        }
        host.setListFlags(list, LIST_FLAG_DYNAMIC_HEIGHT)
        host.setListConfig(list, 10, 50f, false)
        host.setFrame(list, 0f, 0f, 300f, 200f)
        val row0Slot = (0 until slotViews.size).first { list.boundRowForSlotForTest(it) == 0 }
        val row1Slot = (0 until slotViews.size).first { list.boundRowForSlotForTest(it) == 1 }
        host.setFrame(slotViews[row0Slot], 0f, 0f, 300f, 100f)
        host.setFrame(slotViews[row1Slot], 0f, 0f, 300f, 150f)

        host.applyListScrollToIndex(list, seq = 1, index = 2, animated = false)
        assertEquals(250f, list.currentScrollOffsetDp().second, 1f)

        // Scroll elsewhere and resend stale seq = 1 -> must be ignored.
        list.scrollToDp(0f, 0f, animated = false)
        host.applyListScrollToIndex(list, seq = 1, index = 2, animated = false)
        assertEquals(0f, list.currentScrollOffsetDp().second, 1f)

        // New seq = 2 -> scrolls again.
        host.applyListScrollToIndex(list, seq = 2, index = 2, animated = false)
        assertEquals(250f, list.currentScrollOffsetDp().second, 1f)
    }

    @Test
    fun m3AnimatedScrollUsesSmoothScrollByAndPreservesStickyPin() {
        val (list, _) = makeListWithSlots(8)
        list.setListFlags(LIST_FLAG_STICKY_BOTTOM)
        list.setListConfig(10, 50f, false) // total = 500, viewport = 200, maxScroll = 300
        list.applyFrame(0, 0, 300, 200)

        // Instant scroll to top disengages sticky pin without smooth scrolling.
        list.scrollToDp(0f, 0f, animated = false)
        assertFalse(list.metrics.isPinnedToBottom)
        assertFalse(list.isProgrammaticSmoothScrollForTest)
        assertEquals(0f, list.currentScrollOffsetDp().second, 1f)

        // Animated scroll to bottom invokes smoothScrollBy(0, +300px) and sets pinned = true.
        list.scrollToDp(0f, 300f, animated = true)
        assertTrue(list.metrics.isPinnedToBottom)
        assertTrue(list.isProgrammaticSmoothScrollForTest)
        assertEquals(0 to 300, list.lastSmoothScrollDeltaPxForTest)

        // Simulate an early intermediate scroll step (still far from bottom): pin must NOT be clobbered!
        list.scrollBy(0, 20)
        assertTrue("sticky pin must stay true during programmatic smooth scroll", list.metrics.isPinnedToBottom)

        // Instant scroll clears programmaticSmoothScroll and jumps directly.
        list.scrollToDp(0f, 150f, animated = false)
        assertFalse(list.isProgrammaticSmoothScrollForTest)
        assertFalse(list.metrics.isPinnedToBottom)
        assertEquals(150f, list.currentScrollOffsetDp().second, 1f)
    }

    @Test
    fun rowsAtTheFrontMoveMeasuredHeightsAndKeepThePlace() {
        // 1. A normal list: the measured heights and the offset move.
        val normal = BakeListMetrics()
        normal.setFlags(LIST_FLAG_DYNAMIC_HEIGHT)
        normal.setViewportExtent(200f)
        normal.setConfig(6, 50f)
        normal.recordMeasuredExtent(0, 110f, 0f)
        normal.recordMeasuredExtent(2, 90f, 0f)
        normal.onUserScroll(150f)

        val shiftedNormalScroll = normal.applyRows(rowsAtTheFront(3, 1), 9)
        assertEquals(9, normal.itemCount)
        assertEquals(50f, normal.rowExtentDp(0), 0.01f)
        assertEquals(50f, normal.rowExtentDp(1), 0.01f)
        assertEquals(50f, normal.rowExtentDp(2), 0.01f)
        assertEquals(110f, normal.rowExtentDp(3), 0.01f)
        assertEquals(50f, normal.rowExtentDp(4), 0.01f)
        assertEquals(90f, normal.rowExtentDp(5), 0.01f)
        assertEquals(300f, shiftedNormalScroll, 0.01f)
        // Verify Fenwick prefix sums match naive summation after rebuild.
        var expectedSum = 0f
        for (i in 0..9) {
            assertEquals("prefixSum($i)", expectedSum, normal.prefixSumDp(i), 0.05f)
            if (i < 9) expectedSum += normal.rowExtentDp(i)
        }

        // 2. An inverted list: newer rows come below the screen.
        val inv = BakeListMetrics()
        inv.setFlags(LIST_FLAG_INVERTED or LIST_FLAG_DYNAMIC_HEIGHT)
        inv.setViewportExtent(200f)
        inv.setConfig(6, 50f)
        inv.recordMeasuredExtent(0, 110f, inv.currentScrollOffsetDp)
        inv.onUserScroll(100f)
        val shiftedInvScroll = inv.applyRows(rowsAtTheFront(2, 1), 8)
        assertEquals(8, inv.itemCount)
        assertEquals(50f, inv.rowExtentDp(0), 0.01f)
        assertEquals(50f, inv.rowExtentDp(1), 0.01f)
        assertEquals(110f, inv.rowExtentDp(2), 0.01f)
        assertEquals(100f, shiftedInvScroll, 0.01f)

        // 3. One commit with the rows and their number: the rows count once.
        val ctx = RuntimeEnvironment.getApplication()
        val host = BakeViewHost(
            context = ctx,
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        )
        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        val slotViews = (0 until 8).map { i ->
            (host.createView(VIEW_KIND_VIEW) as BakeView).also { v ->
                host.insertChild(list, v, i)
            }
        }
        host.setListFlags(list, LIST_FLAG_DYNAMIC_HEIGHT)
        host.setListConfig(list, 6, 50f, false)
        host.setFrame(list, 0f, 0f, 300f, 200f)
        val row0Slot = (0 until slotViews.size).first { list.boundRowForSlotForTest(it) == 0 }
        host.setFrame(slotViews[row0Slot], 0f, 0f, 300f, 110f)
        list.scrollToDp(0f, 110f, animated = false)

        host.deferListSync = true
        host.setListConfig(list, 9, 50f, false)
        host.applyListRows(list, 1, intArrayOf(0, 0, 3), 1, 4)
        assertEquals("a queued change does not count as applied", 0, host.appliedListRows(list))
        host.deferListSync = false
        host.flushPendingListUpdates()

        assertEquals(1, host.appliedListRows(list))
        assertEquals(9, list.metrics.itemCount)
        assertEquals(110f, list.metrics.rowExtentDp(3), 0.01f)
        assertEquals(50f, list.metrics.rowExtentDp(0), 0.01f)
        assertEquals(260f, list.currentScrollOffsetDp().second, 1f)
    }

    private fun rowsAtTheFront(added: Int, row: Int) = BakeListRows(1, intArrayOf(0, 0, added), row, row + added)
}
