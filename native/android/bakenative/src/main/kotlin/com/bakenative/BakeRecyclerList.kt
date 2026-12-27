package com.bakenative

import android.content.Context
import android.graphics.Canvas
import android.os.Bundle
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

    internal val metrics = BakeListMetrics(pixelDp = 1f / density)

    private val pool = BakeListSlots<View, SlotViewHolder>()
    internal val emptyRows = BakeListEmptyRows(metrics, pool, { post(it) }, ::bindRowsAgain) { measureSlots(initial = false) }
    private val slots = pool.items
    private val slotOwners = pool.owners
    private val pending = BakeListPendingState()
    private val hasViewport get() = frameR > frameL && frameB > frameT
    private var relayoutPosted = false
    private var adapterPrimed = false
    private var suppressPinUpdate = false
    private var userInitiatedScroll = false
    private var programmaticSmoothScroll = false

    private val glide = BakeListGlide(metrics, object : BakeListMover {
        override val offsetDp get() = liveOffset()
        override val moves get() = programmaticSmoothScroll
        override fun jumpTo(offsetDp: Float) = this@BakeRecyclerList.jumpTo(offsetDp)
        override fun animateBy(distanceDp: Float) = this@BakeRecyclerList.animateBy(distanceDp)
    })
    private var settlePosted = false
    private val settle = Runnable {
        settlePosted = false
        glide.settle()
    }

    internal var lastSmoothScrollDeltaPxForTest: Pair<Int, Int>? = null
    internal val isProgrammaticSmoothScrollForTest: Boolean
        get() = programmaticSmoothScroll

    /** Whether it is one of its host's [BakeActiveLists], which writes this. */
    internal var isActive = false

    /** The pass of a row that is a view of the app, from `BakeViewHost.factoryPasses`. */
    internal var passOf: ((View) -> NativeViewPass?)? = null

    private val reports = BakeListReports(metrics, object : BakeListBox {
        override val horizontal get() = this@BakeRecyclerList.horizontal
        override val widthDp get() = viewportWidthDp()
        override val heightDp get() = viewportHeightDp()
    })
    internal var onSlotRow by reports::onSlotRow
    internal var onSlotLayout by reports::onSlotLayout
    internal var onContentSize by reports::onContentSize
    internal var onScrollOffset by reports::onScrollOffset
    internal var onScrollEvent by reports::onScrollEvent
    private val binder = BakeListBinder(pool, metrics, reports, emptyRows, ::attachSlot, ::isOffscreen)

    internal val coast = BakeListCoast(this)
    private val innerDrag = BakeInnerDrag(this)

    override fun onInterceptTouchEvent(e: MotionEvent): Boolean {
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> innerDrag.down(e.x, e.y, hitTestDeepestView(this, e.x, e.y))
            MotionEvent.ACTION_MOVE -> if (innerDrag.takes(e.x, e.y)) return false
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> innerDrag.end()
        }
        return !liftsBesideScroll(e) && super.onInterceptTouchEvent(e)
    }

    override fun onTouchEvent(e: MotionEvent): Boolean = liftsBesideScroll(e) || super.onTouchEvent(e)

    /**
     * RecyclerView stops at each finger that lifts, also when that one was down before the app scrolled and did not
     * drag. A new finger, or a drag, has ended the scroll of the app before it lifts.
     */
    private fun liftsBesideScroll(e: MotionEvent): Boolean {
        if (!programmaticSmoothScroll || !BakeListReader.liftsLastFinger(e)) return false
        stopNestedScroll()
        return true
    }

    private val slotAdapter = SlotAdapter()
    private val shownChanges = AdapterListUpdateCallback(slotAdapter)
    private val owedShift = BakeListOwedShift()
    private val linearLayoutManager = BakeListLayoutManager(context, metrics, emptyRows)
    private val masonryLayoutManager = BakeMasonryLayoutManager(density, metrics)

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
                    glide.stop()
                    if (!coast.takesTouch) dismissKeyboardForUserInteraction(recyclerView)
                } else if (newState == SCROLL_STATE_IDLE) {
                    if (userInitiatedScroll && !suppressPinUpdate) {
                        val offset = computeCurrentScrollOffsetDp()
                        if (!offset.isNaN()) metrics.onUserScroll(offset)
                    }
                    userInitiatedScroll = false
                    programmaticSmoothScroll = false
                    if (glide.hasGoal) postSettle()
                }
            }

            override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
                val moved = dx != 0 || dy != 0
                if (moved && coast.scrolled(dx, dy)) dismissKeyboardForUserInteraction(recyclerView)
                val offset = computeCurrentScrollOffsetDp()
                if (!offset.isNaN()) {
                    if (!suppressPinUpdate && !programmaticSmoothScroll && (userInitiatedScroll || moved)) {
                        glide.stop()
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
        glide.stop()
        val wasInverted = metrics.inverted
        val wasMasonry = metrics.masonry
        val wasColumns = metrics.numColumns
        metrics.setFlags(flags)
        setHasFixedSize(!metrics.dynamicHeight)
        if (wasMasonry != metrics.masonry) layoutManager = if (metrics.masonry) masonryLayoutManager else linearLayoutManager
        updateShortListPadding()
        val initialized = metrics.consumeInitialBottomScroll() != null
        if (!adapterPrimed || slots.isEmpty() || configuredItemCount <= 0) return reports.contentSize()
        withSuppressedPinUpdate {
            val reset = metrics.flagsNeedReset(wasInverted, wasMasonry, wasColumns)
            if (reset) { binder.unbindAll(); slotAdapter.notifyDataSetChanged() }
            metrics.flagAnchor(reset, initialized)?.let { scrollToOffsetInternal(it) }
            if (metrics.flagsNeedLayout(previous, initialized) && hasViewport && !isComputingLayout) layoutSelfNow()
        }
        syncCoreGeometry(emitJsScroll = false)
    }

    fun setListConfig(itemCount: Int, itemHeightDp: Float, isHorizontal: Boolean = false) {
        setListConfigInternal(itemCount, itemHeightDp, isHorizontal, metrics.columnGapDp, metrics.rowGapDp)
    }

    internal fun setListConfigInternal(
        itemCount: Int, itemHeightDp: Float, isHorizontal: Boolean = false, columnGapDp: Float = 0f, rowGapDp: Float = 0f,
    ) {
        val count = max(0, itemCount)
        val extent = if (itemHeightDp.isFinite() && itemHeightDp > 0f) itemHeightDp else 64f
        val px = max(1, (extent * density).roundToInt())
        val before = configuredItemCount
        val shownBefore = metrics.adapterCount
        val rotate = horizontal != isHorizontal
        val resize = itemHeightPx != px || abs(metrics.defaultItemExtentDp - extent) > 0.01f || metrics.gapsChanged(columnGapDp, rowGapDp)
        val wasPinned = metrics.pinned
        val previous = liveOffset()
        metrics.currentScrollOffsetDp = previous
        configuredItemCount = count
        itemHeightPx = px
        if (rotate) { horizontal = isHorizontal; linearLayoutManager.orientation = if (horizontal) HORIZONTAL else VERTICAL }
        updateViewportMetrics()
        metrics.setConfig(count, extent, columnGapDp, rowGapDp)
        if (before != count) glide.countChanged()
        if (glide.hasGoal) postSettle()
        updateShortListPadding()

        val change = listConfigChange(before, count, adapterPrimed, slots.isNotEmpty() && hasViewport, rotate, resize)
        if (change == ListConfigChange.EMPTY) {
            binder.unbindAll()
            if (adapterPrimed || before != count) {
                withSuppressedPinUpdate {
                    slotAdapter.notifyDataSetChanged()
                    if (hasViewport && !isComputingLayout) layoutSelfNow()
                }
            }
            syncCoreGeometry(emitJsScroll = false)
            return
        }
        if (change == ListConfigChange.WAIT) return reports.contentSize()
        if (change == ListConfigChange.UNCHANGED) return

        val target = metrics.currentScrollOffsetDp
        withSuppressedPinUpdate {
            val shown = metrics.adapterCount
            val start = change.rangeStart(metrics.inverted, shownBefore, shown)
            when (change) {
                ListConfigChange.RESET -> {
                    if (adapterPrimed) binder.unbindAll()
                    slotAdapter.notifyDataSetChanged()
                    adapterPrimed = true
                }
                ListConfigChange.INSERT -> slotAdapter.notifyItemRangeInserted(start, shown - shownBefore)
                ListConfigChange.REMOVE -> {
                    binder.unbindAll(fromRow = count)
                    slotAdapter.notifyItemRangeRemoved(start, shownBefore - shown)
                }
                else -> error("Unexpected list change: $change")
            }
            change.anchor(metrics, wasPinned, previous, target)?.let { scrollToOffsetInternal(it) }
            layoutSelfNow()
            if (change.correctAfterLayout(wasPinned, metrics) { computeCurrentScrollOffsetDp().orIfNaN(0f) }) {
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
        binder.onBind = onBind
        binder.onUnbind = onUnbind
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
        if (shifted) binder.report()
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
        if (!deferred) reports.unbound(index)
        pool.remove(index) {
            if (deferred) pending.next.unbinds.add(it) else binder.onUnbind?.invoke(it)
        }
        if (deferred) pending.next.geometry = true else binder.report()
        if (slots.isEmpty()) adapterPrimed = false
    }

    val registeredSlotCount: Int
        get() = slots.size

    internal fun scrollToDp(xDp: Float, yDp: Float, animated: Boolean = false) =
        scrollAlong(LIST_GOAL_OFFSET, if (horizontal) xDp else yDp, animated)

    /** [request] is a row or one of `LIST_GOAL_*`, and [requested] is its offset. */
    private fun scrollAlong(request: Int, requested: Float, animated: Boolean) {
        if (!requested.isFinite()) return
        glide.stop()
        // An animation takes the place of a fling. A jump would only move the list under it.
        if (!animated && scrollState == SCROLL_STATE_SETTLING) super.stopScroll()
        val currentDp = liveOffset()
        val target = metrics.onProgrammaticScroll(requested)
        val moves = ((target - currentDp) * density).roundToInt() != 0
        val animates = animated && moves && hasViewport && adapterPrimed && !isComputingLayout
        if (animates) {
            // Keep currentScrollOffsetDp at the actual live position while smoothScrollBy animates,
            // while preserving the target `isPinnedToBottom` state set by `onProgrammaticScroll`.
            metrics.currentScrollOffsetDp = currentDp
        } else {
            programmaticSmoothScroll = false
        }
        glide.start(request, target, animates)
    }

    private fun animateBy(distanceDp: Float) {
        val px = (distanceDp * density).roundToInt()
        userInitiatedScroll = false
        programmaticSmoothScroll = true
        lastSmoothScrollDeltaPxForTest = if (horizontal) px to 0 else 0 to px
        if (horizontal) super.smoothScrollBy(px, 0) else super.smoothScrollBy(0, px)
        if (scrollState == SCROLL_STATE_IDLE) programmaticSmoothScroll = false
    }

    /** A touch that stops the list, and a list that leaves the window, end the scroll of the app. */
    override fun stopScroll() {
        glide.stop()
        super.stopScroll()
    }

    /** The reader moves the list, or Android does it for a focus on a row out of view. The scroll of the app is over. */
    private fun readerTakesOver() {
        if (programmaticSmoothScroll) stopScroll() else glide.stop()
    }

    override fun scrollBy(x: Int, y: Int) {
        if ((if (horizontal) x else y) != 0) readerTakesOver()
        super.scrollBy(x, y)
    }

    override fun smoothScrollBy(dx: Int, dy: Int) {
        if ((if (horizontal) dx else dy) != 0) readerTakesOver()
        super.smoothScrollBy(dx, dy)
    }

    override fun onGenericMotionEvent(event: MotionEvent): Boolean {
        if (BakeListReader.turnsWheel(event, horizontal)) readerTakesOver()
        return super.onGenericMotionEvent(event)
    }

    override fun performAccessibilityAction(action: Int, arguments: Bundle?): Boolean {
        if (BakeListReader.scrolls(action)) readerTakesOver()
        return super.performAccessibilityAction(action, arguments)
    }

    /** In a new turn: a layout is running, or the last frame of an animation has rows without a height. */
    private fun postSettle() {
        if (settlePosted) return
        settlePosted = true
        post(settle)
    }

    private fun jumpTo(targetDp: Float) {
        // Without a layout there is no live offset to read.
        metrics.currentScrollOffsetDp = targetDp
        withSuppressedPinUpdate {
            scrollToOffsetInternal(targetDp)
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
            reports.contentSize()
            glide.apply(rows)
            return
        }

        withSuppressedPinUpdate {
            binder.unbindAll()
            slotAdapter.notifyDataSetChanged()
            scrollToOffsetInternal(targetScrollDp)
            if (!isComputingLayout) {
                layoutSelfNow()
            }
        }
        // A fling goes on by what is left of it, an animated scroll to its goal.
        glide.apply(rows)
        syncCoreGeometry(emitJsScroll = abs(liveOffset() - prevScrollDp) > 0.5f)
    }

    /** The rows `from, until, ...` got another item. */
    internal fun applyItems(rows: IntArray) {
        for (i in rows.indices step 2) metrics.measureAgain(rows[i], rows[i + 1])
        if (metrics.emptyRowsChanged && hasViewport && !isComputingLayout) layoutSelfNow()
    }

    /** [goal] is a row or [LIST_GOAL_END]. */
    internal fun applyScrollToIndex(seq: Int, goal: Int, animated: Boolean) {
        if (!pending.acceptIndex(seq)) return
        if (configuredItemCount <= 0) return
        scrollAlong(goal, metrics.offsetOf(goal), animated)
    }

    internal fun queueListFlags(flags: Int) = pending.next.flags(flags)
    internal fun queueListConfig(itemCount: Int, itemHeightDp: Float, isHorizontal: Boolean, columnGapDp: Float = 0f, rowGapDp: Float = 0f) =
        pending.next.config(itemCount, itemHeightDp, isHorizontal, columnGapDp, rowGapDp)
    internal fun queueScrollTo(xDp: Float, yDp: Float, animated: Boolean) = pending.queueOffset(xDp, yDp, animated)
    // The core joins a change with the ones that are still in the queue, so the last one has them all.
    internal fun queueRows(rows: BakeListRows) { pending.next.rows = rows }
    internal fun queueItems(rows: IntArray) = pending.next.items(rows)
    internal fun queueScrollToIndex(seq: Int, index: Int, animated: Boolean) = pending.queueIndex(seq, index, animated)
    internal fun applyFrameDeferred(l: Int, t: Int, r: Int, b: Int) = pending.next.frame(l, t, r, b)

    internal fun flushPendingUpdates() = pending.flush { batch ->
        for (i in batch.unbinds.indices) binder.onUnbind?.invoke(batch.unbinds[i])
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
        if (batch.hasConfig) setListConfigInternal(batch.count, batch.extent, batch.horizontal, batch.columnGap, batch.rowGap)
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
    internal fun hasBindHandler(): Boolean = binder.onBind != null
    // A slot whose row came or went has the height of its new row, but still its old index.
    internal fun syncDynamicSlotMeasurements(): Boolean = pending.next.rows == null && measureSlots(initial = false)
    internal fun syncInitialSlotMeasurementsIfNeeded(): Boolean = measureSlots(initial = true)

    internal fun beginTurn() = pool.beginTurn()
    internal var waitsForJs by pool::waitsForJs
    internal fun jsListens() = binder.jsListens()

    private fun measureSlots(initial: Boolean): Boolean {
        val changed = pool.measure(
            metrics, horizontal, initial, ::liveOffset,
            fallback = { (if (horizontal) it.width else it.height) / density },
            resize = ::applyHolderExtentPx,
            layout = ::applyDynamicMeasurementLayout,
        )
        if (!changed && metrics.emptyRowsChanged) applyDynamicMeasurementLayout(0f, liveOffset())
        emptyRows.measured()
        if (glide.hasGoal) postSettle()
        return changed
    }

    /** Before a layout: the items are the rows for the scroll [offsetDp]. */
    private fun syncShownRows(offsetDp: Float): Boolean =
        adapterPrimed && !isComputingLayout && emptyRows.mustChooseAt(offsetDp) && emptyRows.sync(offsetDp, shownChanges, binder.onBind)

    private fun applyHolderExtentPx(holder: SlotViewHolder, extentDp: Float) {
        val newPx = if (extentDp > 0f) max(1, (extentDp * density).roundToInt()) else 0
        val lp = holder.container.layoutParams ?: return
        if ((if (horizontal) lp.width else lp.height) == newPx) return
        if (horizontal) lp.width = newPx else lp.height = newPx
        holder.container.layoutParams = lp
    }

    private fun applyDynamicMeasurementLayout(scrollDeltaDp: Float, targetScrollDp: Float) {
        if (!isComputingLayout) return applyMeasuredAnchor(scrollDeltaDp, targetScrollDp)
        val now = computeCurrentScrollOffsetDp().orIfNaN(targetScrollDp - scrollDeltaDp)
        if (owedShift.add(scrollDeltaDp, targetScrollDp - now)) {
            post { owedShift.pay { moved, shift -> applyMeasuredAnchor(moved, liveOffset() + shift) } }
        }
    }

    private fun applyMeasuredAnchor(scrollDeltaDp: Float, targetScrollDp: Float) {
        updateShortListPadding()
        val goal = glide.jumpsTo()
        val moved = abs(scrollDeltaDp) > 0.5f || (!goal.isNaN() && abs(goal - liveOffset()) > 0.5f)
        val pinned = metrics.pinned
        withSuppressedPinUpdate {
            if (pinned || moved) scrollToOffsetInternal(if (pinned) metrics.maxScrollDp() else goal.orIfNaN(targetScrollDp))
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
        if (glide.hasGoal) postSettle()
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
        if (sizeChanged && glide.hasGoal) {
            glide.resized()
            postSettle()
        }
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
                    initializedBottom || glide.hasGoal -> scrollToOffsetInternal(metrics.currentScrollOffsetDp)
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
            metrics.currentScrollOffsetDp.let { if (syncShownRows(it)) scrollToOffsetInternal(it) }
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
        metrics.currentScrollOffsetDp = targetScrollDp.coerceIn(0f, metrics.maxScrollDp())
        if (metrics.masonry) {
            masonryLayoutManager.scrollToOffsetDp(metrics.currentScrollOffsetDp)
            return
        }
        syncShownRows(metrics.currentScrollOffsetDp)
        val target = metrics.positionForScrollOffset(targetScrollDp) ?: return
        val offsetPx = (target.offsetFromPaddingDp * density).roundToInt()
        linearLayoutManager.scrollToPositionWithOffset(target.adapterPosition, offsetPx)
    }

    private fun liveOffset() = computeCurrentScrollOffsetDp().orIfNaN(metrics.currentScrollOffsetDp)

    /** `NaN` when no row is laid out. A `Float?` would be an object for each question. */
    private fun computeCurrentScrollOffsetDp(): Float {
        if (configuredItemCount <= 0) return 0f
        if (metrics.masonry) return masonryLayoutManager.scrollOffsetDp()
        val first = linearLayoutManager.firstInView() ?: return Float.NaN
        val adapterPos = getChildAdapterPosition(first)
        if (adapterPos == NO_POSITION) return Float.NaN
        val childStartDp = (if (horizontal) first.left else first.top).toFloat() / density
        return metrics.scrollOffsetFromFirstVisible(adapterPos, childStartDp)
    }

    private fun syncCoreGeometry(emitJsScroll: Boolean) {
        pending.active?.synced = true
        val scrollDp = liveOffset()
        metrics.currentScrollOffsetDp = scrollDp
        reports.contentSize()
        reports.scrollOffset(scrollDp)
        binder.report()
        if (emitJsScroll) reports.scrollEvent(scrollDp)
    }

    private fun attachSlot(slotView: View, holder: SlotViewHolder) {
        (slotView.parent as? ViewGroup)?.removeView(slotView)
        val childLp = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT,
        )
        holder.container.addView(slotView, childLp)
    }

    /** A layout takes all rows off first, and puts back those that it still shows. */
    private fun isOffscreen(holder: SlotViewHolder): Boolean =
        (holder.container.parent == null || !holder.container.isAttachedToWindow) && !emptyRows.reach.has(holder.boundRow)

    private fun bindRowsAgain(): Boolean {
        var waits = false
        for (i in 0 until childCount) {
            // A row that says its height at once lays the list out: the next look goes on.
            val holder = getChildViewHolder(getChildAt(i) ?: return true) as SlotViewHolder
            val row = metrics.adapterPosToDataRow(holder.bindingAdapterPosition)
            if (!holder.isBound && row >= 0 && !binder.bind(holder, row, again = true)) waits = true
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
                binder.give(freeIdx, holder)
            }
            return holder
        }

        override fun onBindViewHolder(holder: SlotViewHolder, position: Int) {
            val dataRow = metrics.adapterPosToDataRow(position)
            if (dataRow < 0) return

            applyHolderExtentPx(holder, metrics.rowExtentDp(dataRow))
            if (!binder.bind(holder, dataRow)) emptyRows.unbound()
        }

        override fun onViewRecycled(holder: SlotViewHolder) {
            super.onViewRecycled(holder)
            binder.recycled(holder)
        }
    }
}
