package com.bakenative

import android.content.Context
import android.graphics.Canvas
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.recyclerview.widget.AdapterListUpdateCallback
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Native Android RecyclerView-backed List for BakeNative:
 * - Adopts baked cold-start slots `0..poolSize-1` with `viewsCreatedOnAdopt = 0`.
 * - Dispatches isolated per-slot `onBind(slotIndex, position)` and `onUnbind(slotIndex)`.
 * - Supports dynamic row heights (Fenwick prefix sums + scroll anchoring), `stickyToBottom`,
 *   `alignToEnd`, and `inverted` modes in a unified top-down coordinate system.
 * - Clips its own viewport in `draw(canvas)` so scrolled-off rows never overdraw sibling headers.
 */
class BakeRecyclerList(context: Context) : RecyclerView(context), BakeFramedView {
    private val boxBackground = BakeBoxDrawable()

    /** Each side's border width, px, when they differ (after `applyVisual`). */
    internal fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) =
        boxBackground.applyBorderWidths(top, right, bottom, left)

    private val density: Float = context.resources.displayMetrics.density

    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0

    private var configuredItemCount: Int = 0
    private var itemHeightPx: Int = (64f * density).roundToInt()
    private var horizontal: Boolean = false

    internal val metrics = BakeListMetrics()

    private val pool = BakeListSlots<View, SlotViewHolder>()
    internal val emptyRows = BakeListEmptyRows(metrics, pool, { post(it) }, ::bindEmptyRowsAgain) { measureSlots(initial = false) }
    private val slots = pool.items
    private val slotOwners = pool.owners
    private val pending = BakeListPendingState()
    private val scrollEvents = BakeListScrollEvents()
    private val hasViewport get() = frameR > frameL && frameB > frameT
    private var relayoutPosted = false
    private var adapterPrimed = false
    private var suppressPinUpdate = false
    private var userInitiatedScroll = false
    private var programmaticSmoothScroll = false

    /** The row that an animated `scrollToIndex` goes to, or -1. */
    private var smoothGoalRow = -1

    internal var lastSmoothScrollDeltaPxForTest: Pair<Int, Int>? = null
    internal val isProgrammaticSmoothScrollForTest: Boolean
        get() = programmaticSmoothScroll

    /** Whether it is one of its host's [BakeActiveLists], which writes this. */
    internal var isActive = false

    /** The pass of a row that is a view of the app, from `BakeViewHost.factoryPasses`. */
    internal var passOf: ((View) -> NativeViewPass?)? = null

    private var onBindSlot: ((slotIndex: Int, position: Int) -> Unit)? = null
    private var onUnbindSlot: ((slotIndex: Int) -> Unit)? = null

    /** The core places a slot in page coordinates (client rects, accessibility frames) at the row
     *  this recycler bound it to, less the list's scroll (dp): the host reports both. */
    internal var onSlotRow: ((slotIndex: Int, row: Int) -> Unit)? = null
    internal var onSlotLayout: ((slotIndex: Int, row: Int, xDp: Float, yDp: Float) -> Unit)? = null
    internal var onContentSize: ((widthDp: Float, heightDp: Float) -> Unit)? = null
    internal var onScrollOffset: ((xDp: Float, yDp: Float) -> Unit)? = null
    internal var onScrollEvent: (
        (
            xDp: Float,
            yDp: Float,
            contentWidthDp: Float,
            contentHeightDp: Float,
            viewportWidthDp: Float,
            viewportHeightDp: Float,
            isAtEnd: Boolean,
        ) -> Unit
    )? = null

    internal val coast = BakeListCoast(this)
    private val innerDrag = BakeInnerDrag(this)

    override fun onInterceptTouchEvent(e: MotionEvent): Boolean {
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> innerDrag.down(e.x, e.y, hitTestDeepestView(this, e.x, e.y))
            MotionEvent.ACTION_MOVE -> if (innerDrag.takes(e.x, e.y)) return false
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> innerDrag.end()
        }
        return super.onInterceptTouchEvent(e)
    }

    private val slotAdapter = SlotAdapter()
    private val shownChanges = AdapterListUpdateCallback(slotAdapter)
    private val linearLayoutManager = BakeListLayoutManager(context, metrics)

    init {
        layoutManager = linearLayoutManager
        setHasFixedSize(true)
        itemAnimator = null
        // Keep cache size 0 so scrolled-off rows immediately return to RecycledViewPool
        // instead of holding fixed JS virtual-list slots hostage offscreen.
        setItemViewCacheSize(0)
        recycledViewPool.setMaxRecycledViews(0, 32)
        isVerticalScrollBarEnabled = false
        isHorizontalScrollBarEnabled = false
        overScrollMode = OVER_SCROLL_NEVER
        adapter = slotAdapter
        addOnScrollListener(object : OnScrollListener() {
            override fun onScrollStateChanged(recyclerView: RecyclerView, newState: Int) {
                if (newState == SCROLL_STATE_SETTLING && !programmaticSmoothScroll) coast.start()
                else if (newState == SCROLL_STATE_IDLE) coast.end()
                if (newState == SCROLL_STATE_DRAGGING) {
                    userInitiatedScroll = true
                    programmaticSmoothScroll = false
                    if (!coast.takesTouch) dismissKeyboardForUserInteraction(recyclerView)
                } else if (newState == SCROLL_STATE_IDLE) {
                    if (userInitiatedScroll && !suppressPinUpdate) {
                        computeCurrentScrollOffsetDp()?.let { metrics.onUserScroll(it) }
                    }
                    userInitiatedScroll = false
                    programmaticSmoothScroll = false
                }
            }

            override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
                val moved = dx != 0 || dy != 0
                if (moved && coast.scrolled(dx, dy)) dismissKeyboardForUserInteraction(recyclerView)
                val offset = computeCurrentScrollOffsetDp()
                if (offset != null) {
                    if (!suppressPinUpdate && !programmaticSmoothScroll && (userInitiatedScroll || moved)) {
                        metrics.onUserScroll(offset)
                    } else {
                        metrics.currentScrollOffsetDp = offset
                    }
                }
                syncCoreGeometry(
                    emitJsScroll = !suppressPinUpdate && (userInitiatedScroll || moved || programmaticSmoothScroll),
                )
            }
        })
    }

    internal fun setListFlags(flags: Int) {
        val previous = metrics.flags
        if (previous == flags) return
        val wasInverted = metrics.inverted
        metrics.setFlags(flags)
        setHasFixedSize(!metrics.dynamicHeight)
        updateShortListPadding()
        val hasFrame = hasViewport
        val initialized = metrics.consumeInitialBottomScroll() != null
        if (!adapterPrimed || slots.isEmpty() || configuredItemCount <= 0) {
            reportContentSize()
            return
        }
        withSuppressedPinUpdate {
            val reset = wasInverted != metrics.inverted
            if (reset) {
                unbindSlots()
                slotAdapter.notifyDataSetChanged()
            }
            metrics.flagAnchor(reset, initialized)?.let { scrollToOffsetInternal(it) }
            if (metrics.flagsNeedLayout(previous, initialized) && hasFrame && !isComputingLayout) layoutSelfNow()
        }
        syncCoreGeometry(emitJsScroll = false)
    }

    fun setListConfig(itemCount: Int, itemHeightDp: Float, isHorizontal: Boolean = false) {
        val count = max(0, itemCount)
        val extent = if (itemHeightDp.isFinite() && itemHeightDp > 0f) itemHeightDp else 64f
        val px = max(1, (extent * density).roundToInt())
        val before = configuredItemCount
        val shownBefore = metrics.adapterCount
        val rotate = horizontal != isHorizontal
        val resize = itemHeightPx != px || abs(metrics.defaultItemExtentDp - extent) > 0.01f
        val wasPinned = metrics.pinned
        val previous = liveOffset()
        metrics.currentScrollOffsetDp = previous
        configuredItemCount = count
        itemHeightPx = px
        if (rotate) {
            horizontal = isHorizontal
            linearLayoutManager.orientation = if (horizontal) HORIZONTAL else VERTICAL
        }
        updateViewportMetrics()
        metrics.setConfig(count, extent)
        updateShortListPadding()

        val change = listConfigChange(before, count, adapterPrimed, slots.isNotEmpty() && hasViewport, rotate, resize)
        if (change == ListConfigChange.EMPTY) {
            unbindSlots()
            if (adapterPrimed || before != count) {
                withSuppressedPinUpdate {
                    slotAdapter.notifyDataSetChanged()
                    if (hasViewport && !isComputingLayout) layoutSelfNow()
                }
            }
            syncCoreGeometry(emitJsScroll = false)
            return
        }
        if (change == ListConfigChange.WAIT) return reportContentSize()
        if (change == ListConfigChange.UNCHANGED) return

        val target = metrics.currentScrollOffsetDp
        withSuppressedPinUpdate {
            val shown = metrics.adapterCount
            val start = change.rangeStart(metrics.inverted, shownBefore, shown)
            when (change) {
                ListConfigChange.RESET -> {
                    if (adapterPrimed) unbindSlots()
                    slotAdapter.notifyDataSetChanged()
                    adapterPrimed = true
                }
                ListConfigChange.INSERT -> slotAdapter.notifyItemRangeInserted(start, shown - shownBefore)
                ListConfigChange.REMOVE -> {
                    unbindSlots(fromRow = count)
                    slotAdapter.notifyItemRangeRemoved(start, shownBefore - shown)
                }
                else -> error("Unexpected list change: $change")
            }
            change.anchor(metrics, wasPinned, previous, target)?.let { scrollToOffsetInternal(it) }
            layoutSelfNow()
            if (change.correctAfterLayout(wasPinned, metrics) { computeCurrentScrollOffsetDp() ?: 0f }) {
                scrollToOffsetInternal(metrics.maxScrollDp())
                layoutSelfNow()
            }
        }
        syncCoreGeometry(emitJsScroll = (wasPinned || metrics.inverted) && abs(liveOffset() - previous) > 0.5f)
    }

    fun setBindHandlers(
        onBind: ((slotIndex: Int, position: Int) -> Unit)?,
        onUnbind: ((slotIndex: Int) -> Unit)?,
    ) {
        onBindSlot = onBind
        onUnbindSlot = onUnbind
    }

    fun registerSlot(index: Int, slotView: View): Unit = insertSlot(index, slotView, deferred = false)

    internal fun registerSlotDeferred(index: Int, slotView: View): Unit = insertSlot(index, slotView, deferred = true)

    private fun insertSlot(index: Int, slotView: View, deferred: Boolean) {
        if (slots.contains(slotView)) return
        val shifted = pool.insert(index, slotView)
        if (deferred) {
            pending.next.geometry = true
            return
        }
        if (shifted) reportBoundSlotLayouts()
        if (configuredItemCount > 0 && !adapterPrimed && hasViewport) scheduleRelayout()
    }

    fun unregisterSlot(slotView: View): Unit = removeSlot(slotView, deferred = false)

    internal fun unregisterSlotDeferred(slotView: View): Unit = removeSlot(slotView, deferred = true)

    private fun removeSlot(slotView: View, deferred: Boolean) {
        val index = slots.indexOf(slotView)
        (slotView.parent as? ViewGroup)?.removeView(slotView)
        pool.forgetFrame(slotView)
        if (index < 0) return
        // Direct observers must see the old index unbound before later slots shift.
        if (!deferred) reportSlotLayout(index, -1, 0f, 0f)
        pool.remove(index) {
            if (deferred) pending.next.unbinds.add(it) else onUnbindSlot?.invoke(it)
        }
        if (deferred) pending.next.geometry = true else reportBoundSlotLayouts()
        if (slots.isEmpty()) adapterPrimed = false
    }

    val registeredSlotCount: Int
        get() = slots.size

    internal fun scrollToDp(xDp: Float, yDp: Float, animated: Boolean = false) {
        val requested = if (horizontal) xDp else yDp
        if (!requested.isFinite()) return
        smoothGoalRow = -1
        val currentDp = liveOffset()
        val target = metrics.onProgrammaticScroll(requested)
        val deltaDp = target - currentDp
        val deltaPx = (deltaDp * density).roundToInt()
        if (animated && deltaPx != 0 && hasViewport && adapterPrimed && !isComputingLayout) {
            val dxPx = if (horizontal) deltaPx else 0
            val dyPx = if (horizontal) 0 else deltaPx
            userInitiatedScroll = false
            programmaticSmoothScroll = true
            // Keep currentScrollOffsetDp at the actual live position while smoothScrollBy animates,
            // while preserving the target `isPinnedToBottom` state set by `onProgrammaticScroll`.
            metrics.currentScrollOffsetDp = currentDp
            lastSmoothScrollDeltaPxForTest = dxPx to dyPx
            smoothScrollBy(dxPx, dyPx)
            return
        }
        programmaticSmoothScroll = false
        withSuppressedPinUpdate {
            scrollToOffsetInternal(target)
            if (hasViewport && !isComputingLayout) {
                layoutSelfNow()
            }
        }
        syncCoreGeometry(emitJsScroll = true)
    }

    internal val appliedRows: Int get() = pending.lastRows

    /** [count] is the number of rows of the same commit. */
    internal fun applyRows(rows: BakeListRows, count: Int = rows.countAfter(configuredItemCount)) {
        if (!pending.acceptRows(rows.seq)) return
        val prevScrollDp = liveOffset()
        metrics.currentScrollOffsetDp = prevScrollDp
        val targetScrollDp = metrics.applyRows(rows, count)
        configuredItemCount = metrics.itemCount
        updateShortListPadding()

        if (!adapterPrimed || slots.isEmpty() || !hasViewport) {
            reportContentSize()
            return
        }

        withSuppressedPinUpdate {
            unbindSlots()
            slotAdapter.notifyDataSetChanged()
            scrollToOffsetInternal(targetScrollDp)
            if (!isComputingLayout) {
                layoutSelfNow()
            }
        }
        // A fling and an animated scroll go on by what is left of them. Rows can come between here and the goal.
        smoothGoalRow = if (programmaticSmoothScroll && smoothGoalRow >= 0) rows.rowAfter(smoothGoalRow) else -1
        if (smoothGoalRow >= 0) {
            val leftPx = ((metrics.scrollOffsetForIndexDp(smoothGoalRow) - liveOffset()) * density).roundToInt()
            if (horizontal) smoothScrollBy(leftPx, 0) else smoothScrollBy(0, leftPx)
        }
        syncCoreGeometry(emitJsScroll = abs(liveOffset() - prevScrollDp) > 0.5f)
    }

    /** The rows `from, until, ...` got another item. */
    internal fun applyItems(rows: IntArray) {
        for (i in rows.indices step 2) metrics.measureAgain(rows[i], rows[i + 1])
        if (metrics.emptyRowsChanged && hasViewport && !isComputingLayout) layoutSelfNow()
    }

    internal fun applyScrollToIndex(seq: Int, index: Int, animated: Boolean) {
        if (!pending.acceptIndex(seq)) return
        if (configuredItemCount <= 0) return
        val target = metrics.scrollOffsetForIndexDp(index)
        if (horizontal) {
            scrollToDp(target, 0f, animated)
        } else {
            scrollToDp(0f, target, animated)
        }
        smoothGoalRow = index
    }

    internal fun queueListFlags(flags: Int) = pending.next.flags(flags)
    internal fun queueListConfig(itemCount: Int, itemHeightDp: Float, isHorizontal: Boolean) =
        pending.next.config(itemCount, itemHeightDp, isHorizontal)
    internal fun queueScrollTo(xDp: Float, yDp: Float, animated: Boolean) = pending.next.offset(xDp, yDp, animated)
    // The core joins a change with the ones that are still in the queue, so the last one has them all.
    internal fun queueRows(rows: BakeListRows) { pending.next.rows = rows }
    internal fun queueItems(rows: IntArray) = pending.next.items(rows)
    internal fun queueScrollToIndex(seq: Int, index: Int, animated: Boolean) = pending.next.index(seq, index, animated)
    internal fun applyFrameDeferred(l: Int, t: Int, r: Int, b: Int) = pending.next.frame(l, t, r, b)

    internal fun flushPendingUpdates() = pending.flush { batch ->
        for (i in batch.unbinds.indices) onUnbindSlot?.invoke(batch.unbinds[i])
        var changed = false
        var resized = false
        var initialized = false
        if (batch.hasFrame) {
            updateFrame(batch.left, batch.top, batch.right, batch.bottom) { moved, sizeChanged, bottom ->
                changed = moved
                resized = sizeChanged
                initialized = bottom
            }
        }
        if (batch.hasFlags) setListFlags(batch.flags)
        batch.rows?.let { applyRows(it, if (batch.hasConfig) max(0, batch.count) else it.countAfter(configuredItemCount)) }
        if (batch.hasConfig) setListConfig(batch.count, batch.extent, batch.horizontal)
        batch.items?.let(::applyItems)
        if (batch.hasFrame && !batch.laidOut) applyFrameLayoutAfterMetrics(changed, resized, initialized)
        if (batch.hasOffset) scrollToDp(batch.x, batch.y, batch.animateOffset)
        if (batch.indexSeq > 0) applyScrollToIndex(batch.indexSeq, batch.index, batch.animateIndex)
        if (batch.geometry && !batch.synced) {
            if (configuredItemCount > 0 && slots.isNotEmpty() && !adapterPrimed && hasViewport && !isComputingLayout) {
                layoutSelfNow()
            } else {
                syncCoreGeometry(emitJsScroll = false)
            }
        }
    }

    internal fun recordSlotFrameDp(slotView: View, wDp: Float, hDp: Float) = pool.recordFrame(slotView, wDp, hDp)
    internal fun hasBindHandler(): Boolean = onBindSlot != null
    // A slot whose row came or went has the height of its new row, but still its old index.
    internal fun syncDynamicSlotMeasurements(): Boolean = pending.next.rows == null && measureSlots(initial = false)
    internal fun syncInitialSlotMeasurementsIfNeeded(): Boolean = measureSlots(initial = true)

    internal fun beginTurn() = pool.beginTurn()

    private fun measureSlots(initial: Boolean): Boolean {
        val changed = pool.measure(
            metrics, horizontal, initial, ::liveOffset,
            fallback = { (if (horizontal) it.width else it.height) / density },
            resize = ::applyHolderExtentPx,
            layout = ::applyDynamicMeasurementLayout,
        )
        if (!changed && metrics.emptyRowsChanged) applyDynamicMeasurementLayout(0f, liveOffset())
        emptyRows.measured()
        return changed
    }

    /** Before a layout: the items are the rows for the scroll [offsetDp]. */
    private fun syncShownRows(offsetDp: Float): Boolean =
        metrics.emptyRowsChanged && adapterPrimed && !isComputingLayout && emptyRows.sync(offsetDp, shownChanges, onBindSlot)

    private fun applyHolderExtentPx(holder: SlotViewHolder, extentDp: Float) {
        val newPx = if (extentDp > 0f) max(1, (extentDp * density).roundToInt()) else 0
        val lp = holder.container.layoutParams ?: return
        if ((if (horizontal) lp.width else lp.height) == newPx) return
        if (horizontal) lp.width = newPx else lp.height = newPx
        holder.container.layoutParams = lp
    }

    private fun applyDynamicMeasurementLayout(scrollDeltaDp: Float, targetScrollDp: Float) {
        if (isComputingLayout) {
            post { applyMeasuredAnchor(scrollDeltaDp, targetScrollDp) }
        } else {
            applyMeasuredAnchor(scrollDeltaDp, targetScrollDp)
        }
    }

    private fun applyMeasuredAnchor(scrollDeltaDp: Float, targetScrollDp: Float) {
        updateShortListPadding()
        val moved = abs(scrollDeltaDp) > 0.5f
        val pinned = metrics.pinned
        withSuppressedPinUpdate {
            if (pinned || moved) scrollToOffsetInternal(if (pinned) metrics.maxScrollDp() else targetScrollDp)
            if (hasViewport) layoutSelfNow()
        }
        syncCoreGeometry(emitJsScroll = moved || pinned)
    }

    internal fun currentScrollOffsetDp(): Pair<Float, Float> {
        val along = liveOffset()
        return if (horizontal) along to 0f else 0f to along
    }

    /**
     * Called when `BakeViewHost.setFrame` lays out a slot view inside this list (when not deferred).
     * In dynamic-height mode, updates [metrics], holder container height, scroll anchor,
     * and reports updated slot origins + content size to `bake-core`.
     */
    internal fun onSlotMeasured(slotView: View, widthDp: Float, heightDp: Float) {
        recordSlotFrameDp(slotView, widthDp, heightDp)
        if (!metrics.dynamicHeight) return
        val slotIdx = slots.indexOf(slotView)
        if (slotIdx < 0) return
        val holder = slotOwners[slotIdx] ?: return
        if (!holder.isBound || holder.boundRow < 0) return

        val measuredExtentDp = if (horizontal) widthDp else heightDp
        if (!measuredExtentDp.isFinite() || measuredExtentDp < 0f) return

        pool.consumeFrame(slotView)
        val dataRow = holder.boundRow
        val curScrollDp = liveOffset()
        val update = metrics.recordMeasuredExtent(dataRow, measuredExtentDp, curScrollDp)
        if (!update.changed && !metrics.emptyRowsChanged) return

        if (update.changed) applyHolderExtentPx(holder, measuredExtentDp)
        applyDynamicMeasurementLayout(update.scrollDeltaDp, update.newScrollOffsetDp)
    }

    internal fun boundRowForSlotForTest(slotIndex: Int): Int =
        slotOwners[slotIndex]?.takeIf { it.isBound }?.boundRow ?: -1

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        updateFrame(l, t, r, b, ::applyFrameLayoutAfterMetrics)
    }

    private inline fun updateFrame(l: Int, t: Int, r: Int, b: Int, after: (Boolean, Boolean, Boolean) -> Unit) {
        val prevW = frameR - frameL
        val prevH = frameB - frameT
        val nextW = r - l
        val nextH = b - t
        val sizeChanged = prevW != nextW || prevH != nextH
        val changed = frameL != l || frameT != t || frameR != r || frameB != b ||
            width != nextW || height != nextH
        frameL = l
        frameT = t
        frameR = r
        frameB = b
        val initializedBottom = updateViewportMetrics()
        updateShortListPadding()
        after(changed, sizeChanged, initializedBottom)
    }

    private fun applyFrameLayoutAfterMetrics(
        changed: Boolean,
        sizeChanged: Boolean,
        initializedBottom: Boolean,
    ) {
        if (!changed && adapterPrimed && !initializedBottom) return
        withSuppressedPinUpdate {
            if ((sizeChanged || initializedBottom) && adapterPrimed && configuredItemCount > 0 && hasViewport) {
                when {
                    metrics.pinned -> scrollToOffsetInternal(metrics.maxScrollDp())
                    initializedBottom -> scrollToOffsetInternal(metrics.currentScrollOffsetDp)
                    metrics.currentScrollOffsetDp > metrics.maxScrollDp() -> scrollToOffsetInternal(metrics.maxScrollDp())
                }
            }
            layoutSelfNow()
        }
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        applyBoxBackground(boxBackground, bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle)
        if (alpha != opacity) alpha = opacity
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
    }

    override fun draw(canvas: Canvas) {
        // Parent BakeView sets clipChildren = false, so RecyclerView clips its own viewport
        // to prevent scrolled-off ViewHolders from drawing over sibling headers.
        val save = canvas.save()
        canvas.clipRect(0, 0, width, height)
        super.draw(canvas)
        canvas.restoreToCount(save)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (configuredItemCount > 0 && slots.isNotEmpty() && !adapterPrimed && hasViewport) {
            layoutSelfNow()
        }
    }

    override fun requestLayout() {
        super.requestLayout()
        scheduleRelayout()
    }

    private fun scheduleRelayout() {
        if (!relayoutPosted && hasViewport) {
            relayoutPosted = true
            post {
                relayoutPosted = false
                layoutSelfNow()
            }
        }
    }

    private fun layoutSelfNow() {
        pending.active?.laidOut = true
        val w = frameR - frameL
        val h = frameB - frameT
        if (w <= 0 || h <= 0) {
            // No rows to lay out, but the box is still at its frame (0 tall, as Chromium's).
            layout(frameL, frameT, frameR, frameB)
            return
        }
        updateViewportMetrics()
        updateShortListPadding()
        withSuppressedPinUpdate {
            if (configuredItemCount > 0 && slots.isNotEmpty() && !adapterPrimed) {
                slotAdapter.notifyDataSetChanged()
                adapterPrimed = true
                metrics.initialAnchor()?.let { scrollToOffsetInternal(it) }
            }
            if (metrics.emptyRowsChanged) metrics.currentScrollOffsetDp.let { if (syncShownRows(it)) scrollToOffsetInternal(it) }
            measure(
                MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY),
            )
            layout(frameL, frameT, frameR, frameB)
        }
        syncCoreGeometry(emitJsScroll = false)
    }

    private inline fun withSuppressedPinUpdate(block: () -> Unit) {
        val prev = suppressPinUpdate
        suppressPinUpdate = true
        try {
            block()
        } finally {
            suppressPinUpdate = prev
        }
    }

    private fun viewportWidthDp(): Float = max(0, frameR - frameL).toFloat() / density

    private fun viewportHeightDp(): Float = max(0, frameB - frameT).toFloat() / density

    private fun updateViewportMetrics(): Boolean =
        metrics.setViewportExtent(if (horizontal) viewportWidthDp() else viewportHeightDp())

    private fun updateShortListPadding() {
        val padPx = (metrics.topPadDp() * density).roundToInt().coerceAtLeast(0)
        if (clipToPadding != (padPx == 0)) clipToPadding = padPx == 0
        val left = if (horizontal) padPx else 0
        val top = if (horizontal) 0 else padPx
        if (paddingLeft != left || paddingTop != top || paddingRight != 0 || paddingBottom != 0) {
            setPadding(left, top, 0, 0)
        }
    }

    private fun scrollToOffsetInternal(targetScrollDp: Float) {
        syncShownRows(targetScrollDp)
        val target = metrics.positionForScrollOffset(targetScrollDp) ?: return
        val offsetPx = (target.offsetFromPaddingDp * density).roundToInt()
        linearLayoutManager.scrollToPositionWithOffset(target.adapterPosition, offsetPx)
    }

    private fun liveOffset() = computeCurrentScrollOffsetDp() ?: metrics.currentScrollOffsetDp

    private fun computeCurrentScrollOffsetDp(): Float? {
        if (configuredItemCount <= 0) return 0f
        val first = getChildAt(0) ?: return null
        val adapterPos = getChildAdapterPosition(first)
        if (adapterPos == NO_POSITION) return null
        val childStartDp = (if (horizontal) first.left else first.top).toFloat() / density
        return metrics.scrollOffsetFromFirstVisible(adapterPos, childStartDp)
    }

    private fun reportSlotLayout(slotIndex: Int, row: Int, xDp: Float, yDp: Float) {
        val layoutCb = onSlotLayout
        if (layoutCb != null) {
            layoutCb(slotIndex, row, xDp, yDp)
        } else {
            onSlotRow?.invoke(slotIndex, row)
        }
    }

    private fun reportBoundSlot(index: Int, row: Int) {
        val along = metrics.rowTopDp(row)
        reportSlotLayout(index, row, if (horizontal) along else 0f, if (horizontal) 0f else along)
    }

    private fun reportBoundSlotLayouts() {
        for (slotIdx in 0 until slots.size) {
            val owner = slotOwners[slotIdx]
            if (owner != null && owner.isBound && owner.boundRow in 0 until configuredItemCount) {
                reportBoundSlot(slotIdx, owner.boundRow)
            } else {
                reportSlotLayout(slotIdx, -1, 0f, 0f)
            }
        }
    }

    private fun reportContentSize() {
        val vpW = viewportWidthDp()
        val vpH = viewportHeightDp()
        val contentW = if (horizontal) metrics.contentExtentDp() else vpW
        val contentH = if (horizontal) vpH else metrics.contentExtentDp()
        onContentSize?.invoke(contentW, contentH)
    }

    private fun syncCoreGeometry(emitJsScroll: Boolean) {
        pending.active?.synced = true
        val scrollDp = liveOffset()
        metrics.currentScrollOffsetDp = scrollDp
        val vpW = viewportWidthDp()
        val vpH = viewportHeightDp()
        val contentW = if (horizontal) metrics.contentExtentDp() else vpW
        val contentH = if (horizontal) vpH else metrics.contentExtentDp()
        onContentSize?.invoke(contentW, contentH)

        val xDp = if (horizontal) scrollDp else 0f
        val yDp = if (horizontal) 0f else scrollDp
        onScrollOffset?.invoke(xDp, yDp)

        reportBoundSlotLayouts()

        if (emitJsScroll) {
            val cb = onScrollEvent ?: return
            val isAtEnd = metrics.isNearBottom(scrollDp)
            if (scrollEvents.changed(xDp, yDp, contentW, contentH, vpW, vpH, isAtEnd)) {
                cb(xDp, yDp, contentW, contentH, vpW, vpH, isAtEnd)
            }
        }
    }

    private fun reportUnbound(index: Int) {
        reportSlotLayout(index, -1, 0f, 0f)
        onUnbindSlot?.invoke(index)
    }

    private fun unbindSlots(fromRow: Int = -1) {
        for ((index, owner) in slotOwners) {
            if (owner.boundRow >= fromRow && owner.unbind() && index in slots.indices) reportUnbound(index)
        }
    }

    private class SlotViewHolder(
        val container: FrameLayout,
        override var slotIndex: Int,
        override var boundRow: Int,
        override var isBound: Boolean,
        override var boundAt: Int = 0,
    ) : ViewHolder(container), BakeSlotOwner

    private fun attachSlotToHolder(slotIdx: Int, holder: SlotViewHolder) {
        val prevOwner = slotOwners[slotIdx]
        if (prevOwner != null && prevOwner !== holder) {
            if (metrics.isEmpty(prevOwner.boundRow)) emptyRows.unbound()
            if (prevOwner.unbind(release = true)) reportUnbound(slotIdx)
        }
        val slotView = slots[slotIdx]
        (slotView.parent as? ViewGroup)?.removeView(slotView)
        val childLp = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT,
        )
        holder.container.addView(slotView, childLp)
        holder.slotIndex = slotIdx
        slotOwners[slotIdx] = holder
    }

    private fun acquireSlotFor(holder: SlotViewHolder, dataRow: Int): Int {
        if (holder.slotIndex in 0 until slots.size) return holder.slotIndex
        val slotIdx = pool.slotFor(dataRow, holder, metrics::isEmpty) { it.container.parent == null || !it.container.isAttachedToWindow }
        if (slotIdx >= 0) attachSlotToHolder(slotIdx, holder)
        return slotIdx
    }

    private fun bindSlot(holder: SlotViewHolder, dataRow: Int): Boolean {
        val slotIdx = acquireSlotFor(holder, dataRow)
        if (slotIdx < 0) return false
        holder.boundRow = dataRow
        holder.isBound = true
        pool.bound(holder)
        reportBoundSlot(slotIdx, dataRow)
        onBindSlot?.invoke(slotIdx, dataRow)
        emptyRows.bound(dataRow, pool.isFlat(slotIdx, horizontal))
        return true
    }

    private fun bindEmptyRowsAgain(): Boolean {
        var waits = false
        for (i in 0 until childCount) {
            val holder = getChildViewHolder(getChildAt(i)) as SlotViewHolder
            val row = metrics.adapterPosToDataRow(holder.bindingAdapterPosition)
            if (!holder.isBound && metrics.isEmpty(row) && !bindSlot(holder, row)) waits = true
        }
        return waits
    }

    private inner class SlotAdapter : Adapter<SlotViewHolder>() {
        override fun getItemCount(): Int = if (slots.isEmpty()) 0 else metrics.adapterCount

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): SlotViewHolder {
            val lp = if (horizontal) {
                LayoutParams(itemHeightPx, LayoutParams.MATCH_PARENT)
            } else {
                LayoutParams(LayoutParams.MATCH_PARENT, itemHeightPx)
            }
            val container = BakeSlotContainer(parent.context) { passOf?.invoke(it) }.apply { layoutParams = lp }
            val holder = SlotViewHolder(container, slotIndex = -1, boundRow = -1, isBound = false)
            val freeIdx = pool.free()
            if (freeIdx >= 0) {
                attachSlotToHolder(freeIdx, holder)
            }
            return holder
        }

        override fun onBindViewHolder(holder: SlotViewHolder, position: Int) {
            val dataRow = metrics.adapterPosToDataRow(position)
            if (dataRow < 0) return

            applyHolderExtentPx(holder, metrics.rowExtentDp(dataRow))
            if (!bindSlot(holder, dataRow)) emptyRows.unbound()
        }

        override fun onViewRecycled(holder: SlotViewHolder) {
            super.onViewRecycled(holder)
            val slotIdx = holder.slotIndex
            if (holder.unbind() && slotIdx >= 0) reportUnbound(slotIdx)
        }
    }
}
