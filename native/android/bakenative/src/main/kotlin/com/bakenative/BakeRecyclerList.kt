package com.bakenative

import android.content.Context
import android.graphics.Canvas
import android.os.Bundle
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import androidx.recyclerview.widget.AdapterListUpdateCallback
import androidx.recyclerview.widget.RecyclerView
import kotlin.math.abs
import kotlin.math.max

/**
 * Native Android RecyclerView-backed List for BakeNative. It takes the changes of a commit in and says when to lay out.
 * What it works with: its box ([BakeListFrame]), where it stands ([BakeListPosition]), whose scroll it is
 * ([BakeListMotion]), the rows as items ([BakeListRowAdapter]) and the goal of a scroll of the app ([BakeListGlide]).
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

    private val frame = BakeListFrame(context.resources.displayMetrics.density)

    /** [frame] has a size. The constructor of View asks for a layout before there is a [frame], and finds false. */
    private var hasViewport = false

    private var configuredItemCount: Int = 0
    private val horizontal get() = frame.horizontal

    internal val metrics = BakeListMetrics(pixelDp = frame.dp(1))

    private val pool = BakeListSlots<View, SlotViewHolder>()
    internal val emptyRows = BakeListEmptyRows(metrics, pool, { post(it) }, ::bindRowsAgain) { measureSlots(initial = false) }
    private val slots = pool.items
    private val slotOwners = pool.owners
    private val pending = BakeListPendingState()
    private var relayoutPosted = false
    private var adapterPrimed = false
    private val motion = BakeListMotion()

    private val glide = BakeListGlide(metrics, object : BakeListMover {
        override val offsetDp get() = liveOffset()
        override val moves get() = motion.isApps
        override fun jumpTo(offsetDp: Float) = this@BakeRecyclerList.jumpTo(offsetDp)
        override fun animateBy(distanceDp: Float) = this@BakeRecyclerList.animateBy(distanceDp)
    })
    private var settlePosted = false

    /** The layouts of a commit run. What the list says about its place waits for the last one. */
    private var isSettling = false
    private val settle = Runnable {
        settlePosted = false
        glide.settle()
    }

    internal var lastSmoothScrollDeltaPxForTest: Pair<Int, Int>? = null
    internal val isProgrammaticSmoothScrollForTest: Boolean
        get() = motion.isApps

    /** Whether it is one of its host's [BakeActiveLists], which writes this. */
    internal var isActive = false

    /** The pass of a row that is a view of the app, from `BakeViewHost.factoryPasses`. */
    internal var passOf: ((View) -> NativeViewPass?)? = null

    private val reports = BakeListReports(metrics, frame)
    internal var onSlotRow by reports::onSlotRow
    internal var onSlotLayout by reports::onSlotLayout
    internal var onContentSize by reports::onContentSize
    internal var onScrollOffset by reports::onScrollOffset
    internal var onScrollEvent by reports::onScrollEvent
    private val binder = BakeListBinder(pool, metrics, reports, emptyRows, ::showInContainer, ::isOffscreen)

    internal val coast = BakeListCoast(this)
    private val innerDrag = BakeInnerDrag(this)

    override fun onInterceptTouchEvent(e: MotionEvent): Boolean {
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> innerDrag.down(e.x, e.y, hitTestDeepestView(this, e.x, e.y))
            MotionEvent.ACTION_MOVE -> if (innerDrag.takes(e.x, e.y)) return false
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> innerDrag.end()
        }
        val takes = !liftsBesideScroll(e) && super.onInterceptTouchEvent(e)
        // A row that scrolled under the border is cut there, so a tap on the border is one on the list.
        return takes || (e.actionMasked == MotionEvent.ACTION_DOWN && frame.isOnBorder(e.x, e.y))
    }

    override fun onTouchEvent(e: MotionEvent): Boolean = liftsBesideScroll(e) || super.onTouchEvent(e)

    /**
     * RecyclerView stops at each finger that lifts, also when that one was down before the app scrolled and did not
     * drag. A new finger, or a drag, has ended the scroll of the app before it lifts.
     */
    private fun liftsBesideScroll(e: MotionEvent): Boolean {
        if (!motion.isApps || !BakeListReader.liftsLastFinger(e)) return false
        stopNestedScroll()
        return true
    }

    private val rowAdapter = BakeListRowAdapter(pool, metrics, frame, binder, emptyRows) { passOf?.invoke(it) }
    private val shownChanges = AdapterListUpdateCallback(rowAdapter)
    private val owedShift = BakeListOwedShift()
    private val linearLayoutManager = BakeListLayoutManager(context, metrics, emptyRows)
    private val position = BakeListPosition(this, linearLayoutManager, metrics, frame)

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
        adapter = rowAdapter
        addOnScrollListener(object : OnScrollListener() {
            override fun onScrollStateChanged(recyclerView: RecyclerView, newState: Int) {
                if (newState == SCROLL_STATE_SETTLING && !motion.isApps) coast.start()
                else if (newState == SCROLL_STATE_IDLE) coast.end()
                if (newState == SCROLL_STATE_DRAGGING) {
                    motion.readerDrags()
                    glide.stop()
                    if (!coast.takesTouch) dismissKeyboardForUserInteraction(recyclerView)
                } else if (newState == SCROLL_STATE_IDLE) {
                    if (motion.rests()) position.laidOutDp().let { if (!it.isNaN()) metrics.onUserScroll(it) }
                    if (glide.hasGoal) postSettle()
                }
            }

            override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
                val moved = dx != 0 || dy != 0
                if (moved && coast.scrolled(dx, dy)) dismissKeyboardForUserInteraction(recyclerView)
                val offset = position.laidOutDp()
                if (!offset.isNaN()) {
                    if (motion.movesReader(moved)) {
                        glide.stop()
                        metrics.onUserScroll(offset)
                    } else {
                        metrics.currentScrollOffsetDp = offset
                    }
                }
                syncCoreGeometry(emitJsScroll = motion.isScroll(moved))
            }
        })
    }

    internal fun setListEdges(edges: BakeListEdges) {
        if (edges == frame.edges) return
        val before = liveOffset()
        takeEdges(edges, before)
        updateViewportMetrics()
        layOutInEdges(before)
    }

    /** [offsetDp] is the offset before, which the rows on the screen say with the old edges alone. */
    private fun takeEdges(edges: BakeListEdges, offsetDp: Float) {
        metrics.currentScrollOffsetDp = offsetDp
        frame.edges.set(edges)
        metrics.portChanged()
    }

    /** The rows go to their new places. */
    private fun layOutInEdges(before: Float) {
        position.pad()
        if (metrics.inCommit) return
        if (glide.hasGoal) {
            glide.resized()
            postSettle()
        }
        if (!adapterPrimed || configuredItemCount <= 0 || !hasViewport) return reports.contentSize()
        motion.byItself {
            scrollToOffsetInternal(if (metrics.pinned) metrics.maxScrollDp() else metrics.currentScrollOffsetDp)
            if (!isComputingLayout) layoutSelfNow()
        }
        syncCoreGeometry(emitJsScroll = abs(liveOffset() - before) > 0.5f)
    }

    internal fun setListFlags(flags: Int) {
        val previous = metrics.flags
        if (previous == flags) return
        glide.stop()
        val wasInverted = metrics.inverted
        metrics.setFlags(flags)
        setHasFixedSize(!metrics.dynamicHeight)
        position.pad()
        val hasFrame = hasViewport
        val initialized = metrics.consumeInitialBottomScroll() != null
        if (!adapterPrimed || slots.isEmpty() || configuredItemCount <= 0) {
            reports.contentSize()
            return
        }
        motion.byItself {
            val reset = wasInverted != metrics.inverted
            if (reset) {
                binder.unbindAll()
                rowAdapter.notifyDataSetChanged()
            }
            metrics.flagAnchor(reset, initialized)?.let { scrollToOffsetInternal(it) }
            if (metrics.flagsNeedLayout(previous, initialized) && hasFrame && !isComputingLayout) layoutSelfNow()
        }
        syncCoreGeometry(emitJsScroll = false)
    }

    fun setListConfig(itemCount: Int, itemHeightDp: Float, isHorizontal: Boolean = false) {
        val count = max(0, itemCount)
        val extent = if (itemHeightDp.isFinite() && itemHeightDp > 0f) itemHeightDp else 64f
        val px = frame.rowPx(extent)
        val before = configuredItemCount
        val shownBefore = metrics.adapterCount
        val rotate = horizontal != isHorizontal
        val resize = rowAdapter.estimatePx != px || abs(metrics.defaultItemExtentDp - extent) > 0.01f
        val wasPinned = metrics.pinned
        val previous = liveOffset()
        metrics.currentScrollOffsetDp = previous
        configuredItemCount = count
        rowAdapter.estimatePx = px
        if (rotate) {
            frame.horizontal = isHorizontal
            linearLayoutManager.orientation = if (horizontal) HORIZONTAL else VERTICAL
        }
        updateViewportMetrics()
        metrics.setConfig(count, extent)
        if (before != count) glide.countChanged()
        if (glide.hasGoal) postSettle()
        position.pad()

        val change = listConfigChange(before, count, adapterPrimed, slots.isNotEmpty() && hasViewport, rotate, resize)
        if (change == ListConfigChange.EMPTY) {
            binder.unbindAll()
            if (adapterPrimed || before != count) {
                motion.byItself {
                    rowAdapter.notifyDataSetChanged()
                    if (hasViewport && !isComputingLayout) layoutSelfNow()
                }
            }
            syncCoreGeometry(emitJsScroll = false)
            return
        }
        if (change == ListConfigChange.WAIT) return reports.contentSize()
        if (change == ListConfigChange.UNCHANGED) return

        val target = metrics.currentScrollOffsetDp
        motion.byItself {
            val shown = metrics.adapterCount
            val start = change.rangeStart(metrics.inverted, shownBefore, shown)
            when (change) {
                ListConfigChange.RESET -> {
                    if (adapterPrimed) binder.unbindAll()
                    rowAdapter.notifyDataSetChanged()
                    adapterPrimed = true
                }
                ListConfigChange.INSERT -> rowAdapter.notifyItemRangeInserted(start, shown - shownBefore)
                ListConfigChange.REMOVE -> {
                    binder.unbindAll(fromRow = count)
                    rowAdapter.notifyItemRangeRemoved(start, shownBefore - shown)
                }
                else -> error("Unexpected list change: $change")
            }
            change.anchor(metrics, wasPinned, previous, target)?.let { scrollToOffsetInternal(it) }
            layoutSelfNow()
            if (change.correctAfterLayout(wasPinned, metrics) { position.laidOutOr(0f) }) {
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
        emptyRows.slotsCame()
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
        // An animation takes the place of a fling. A jump would only move the list under it.
        if (animated) glide.stop() else endScroll()
        val currentDp = liveOffset()
        val target = metrics.onProgrammaticScroll(requested)
        val moves = frame.px(target - currentDp) != 0
        val animates = animated && moves && hasViewport && adapterPrimed && !isComputingLayout
        if (animates) {
            // Keep currentScrollOffsetDp at the actual live position while smoothScrollBy animates,
            // while preserving the target `isPinnedToBottom` state set by `onProgrammaticScroll`.
            metrics.currentScrollOffsetDp = currentDp
        } else {
            motion.appRests()
        }
        glide.start(request, target, animates)
    }

    /** The scroll of the app before this one is over, and a fling. */
    private fun endScroll() {
        glide.stop()
        if (scrollState == SCROLL_STATE_SETTLING) super.stopScroll()
    }

    private fun animateBy(distanceDp: Float) {
        val px = frame.px(distanceDp)
        motion.appAnimates()
        lastSmoothScrollDeltaPxForTest = if (horizontal) px to 0 else 0 to px
        if (horizontal) super.smoothScrollBy(px, 0) else super.smoothScrollBy(0, px)
        if (scrollState == SCROLL_STATE_IDLE) motion.appRests()
    }

    /** A touch that stops the list, and a list that leaves the window, end the scroll of the app. */
    override fun stopScroll() {
        glide.stop()
        super.stopScroll()
    }

    /** The reader moves the list, or Android does it for a focus on a row out of view. The scroll of the app is over. */
    private fun readerTakesOver() {
        if (motion.isApps) stopScroll() else glide.stop()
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
        motion.byItself {
            scrollToOffsetInternal(targetDp)
            if (hasViewport && !isComputingLayout) layoutSelfNow()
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
        position.pad()

        val shows = adapterPrimed && slots.isNotEmpty() && hasViewport
        if (shows) {
            binder.unbindAll()
            rowAdapter.notifyDataSetChanged()
        }
        if (metrics.inCommit) return glide.take(rows)
        if (!shows) {
            reports.contentSize()
            glide.apply(rows)
            return
        }

        motion.byItself {
            scrollToOffsetInternal(targetScrollDp)
            if (!isComputingLayout) layoutSelfNow()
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

    internal fun queueListEdges(edges: BakeListEdges) = pending.next.edges(edges)
    internal fun queueListFlags(flags: Int) = pending.next.flags(flags)
    internal fun queueListConfig(itemCount: Int, itemHeightDp: Float, isHorizontal: Boolean) =
        pending.next.config(itemCount, itemHeightDp, isHorizontal)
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
        val rowsCome = batch.rows.let { it != null && pending.isNewRows(it.seq) }
        var wish = batch.wish(pending.isNewIndex(batch.indexSeq))
        val parts = batch.parts(frame, metrics, rowsCome)
        // They go between `openCommit` and `closeCommit`, where the list only takes them in, and then `settleCommit`.
        val several = !metrics.inCommit && parts > 0 && (parts > 1 || wish != LIST_GOAL_NONE)
        if (several && wish != LIST_GOAL_NONE) endScroll()
        val before = liveOffset()
        var follows = false
        if (several) metrics.openCommit(before)
        try {
            if (batch.hasFrame) {
                updateFrame(batch.left, batch.top, batch.right, batch.bottom) { moved, sizeChanged, bottom ->
                    changed = moved
                    resized = sizeChanged
                    initialized = bottom
                }
            }
            if (batch.hasEdges) setListEdges(batch.edges)
            if (batch.measures && batch.rows == null) measureSlots(initial = false)
            if (batch.hasFlags) setListFlags(batch.flags)
            batch.rows?.let { applyRows(it, if (batch.hasConfig) max(0, batch.count) else it.countAfter(configuredItemCount)) }
            if (batch.hasConfig) setListConfig(batch.count, batch.extent, batch.horizontal)
        } finally {
            if (several) {
                follows = metrics.closeCommit(wish, if (horizontal) batch.x else batch.y)
                binder.tellUnbound()
            }
        }
        // A list without rows has no row to go to.
        if (wish != LIST_GOAL_OFFSET && configuredItemCount <= 0) wish = LIST_GOAL_NONE
        if (several) settleCommit(before, rowsCome, follows, wish)
        batch.items?.let(::applyItems)
        if (batch.hasFrame && !batch.laidOut) applyFrameLayoutAfterMetrics(changed, resized, initialized)
        if (several && wish != LIST_GOAL_NONE) {
            pending.acceptIndex(batch.indexSeq)
        } else {
            if (batch.hasOffset) scrollToDp(batch.x, batch.y, batch.animateOffset)
            if (batch.indexSeq > 0) applyScrollToIndex(batch.indexSeq, batch.index, batch.animateIndex)
        }
        if (batch.geometry && emptyRows.slotsCame() && hasViewport && !isComputingLayout) layoutSelfNow()
        if (batch.geometry && !batch.synced) {
            if (configuredItemCount > 0 && slots.isNotEmpty() && !adapterPrimed && hasViewport && !isComputingLayout) {
                layoutSelfNow()
            } else {
                syncCoreGeometry(emitJsScroll = false)
            }
        }
    }

    /**
     * All parts of a commit are in, and [metrics] has the place that they and a [wish] of the app leave the list. It goes there
     * from [before], and says so once. [follows]: that is its end.
     */
    private fun settleCommit(before: Float, rowsCame: Boolean, follows: Boolean, wish: Int) {
        val scrolls = wish != LIST_GOAL_NONE
        if (scrolls) glide.aim(wish, metrics.currentScrollOffsetDp)
        if (glide.hasGoal) {
            glide.resized()
            postSettle()
        }
        position.pad()
        val end = metrics.maxScrollDp()
        val wasSettling = isSettling
        isSettling = true
        try {
            motion.byItself {
                if (scrolls || (adapterPrimed && configuredItemCount > 0 && hasViewport)) {
                    // RecyclerView would keep a row at its place, and not the offset.
                    scrollToOffsetInternal(metrics.currentScrollOffsetDp)
                }
                if (!isComputingLayout) {
                    layoutSelfNow()
                    val isEnd = !metrics.pinned || !(follows || metrics.maxScrollDp() != end)
                    if (!isEnd && adapterPrimed && abs(metrics.maxScrollDp() - liveOffset()) > 0.5f) {
                        scrollToOffsetInternal(metrics.maxScrollDp())
                        layoutSelfNow()
                    }
                }
            }
        } finally {
            isSettling = wasSettling
        }
        if (scrolls) glide.arrived()
        // A fling goes on by what is left of it, an animated scroll to its goal.
        if (rowsCame && motion.isApps) glide.goOn()
        syncCoreGeometry(emitJsScroll = scrolls || abs(liveOffset() - before) > 0.5f)
    }

    internal fun recordSlotFrameDp(slotView: View, wDp: Float, hDp: Float) = pool.recordFrame(slotView, wDp, hDp)
    internal fun hasBindHandler(): Boolean = binder.onBind != null
    // A slot whose row came or went has the height of its new row, but still its old index.
    internal fun syncDynamicSlotMeasurements(): Boolean {
        val next = pending.next
        if (next.hasOtherParts) next.measures = true
        return next.rows == null && !next.hasOtherParts && measureSlots(initial = false)
    }
    internal fun syncInitialSlotMeasurementsIfNeeded(): Boolean = measureSlots(initial = true)

    internal fun beginTurn() = pool.beginTurn()
    internal var waitsForJs by pool::waitsForJs
    internal fun jsListens() = binder.jsListens()

    private fun measureSlots(initial: Boolean): Boolean {
        val changed = pool.measure(
            metrics, horizontal, initial, ::liveOffset,
            fallback = { frame.dp(if (horizontal) it.width else it.height) },
            resize = { holder, extent -> rowAdapter.resize(holder, extent) },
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

    private fun applyDynamicMeasurementLayout(scrollDeltaDp: Float, targetScrollDp: Float) {
        if (metrics.inCommit) return
        if (!isComputingLayout) return applyMeasuredAnchor(scrollDeltaDp, targetScrollDp)
        val now = position.laidOutOr(targetScrollDp - scrollDeltaDp)
        if (owedShift.add(scrollDeltaDp, targetScrollDp - now)) {
            post { owedShift.pay { moved, shift -> applyMeasuredAnchor(moved, liveOffset() + shift) } }
        }
    }

    private fun applyMeasuredAnchor(scrollDeltaDp: Float, targetScrollDp: Float) {
        position.pad()
        val goal = glide.jumpsTo()
        val moved = abs(scrollDeltaDp) > 0.5f || (!goal.isNaN() && abs(goal - liveOffset()) > 0.5f)
        val pinned = metrics.pinned
        motion.byItself {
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

        if (update.changed) rowAdapter.resize(holder, measuredExtentDp)
        applyDynamicMeasurementLayout(update.scrollDeltaDp, update.newScrollOffsetDp)
    }

    internal fun boundRowForSlotForTest(slotIndex: Int): Int =
        slotOwners[slotIndex]?.takeIf { it.isBound }?.boundRow ?: -1

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        updateFrame(l, t, r, b, ::applyFrameLayoutAfterMetrics)
    }

    private inline fun updateFrame(l: Int, t: Int, r: Int, b: Int, after: (Boolean, Boolean, Boolean) -> Unit) {
        val sizeChanged = frame.width != r - l || frame.height != b - t
        val moved = frame.set(l, t, r, b)
        val changed = moved || width != frame.width || height != frame.height
        hasViewport = frame.hasSize
        if (sizeChanged) metrics.portChanged()
        val initializedBottom = updateViewportMetrics()
        position.pad()
        if (sizeChanged && glide.hasGoal && !metrics.inCommit) {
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
        motion.byItself {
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

    /** The rows go under the border, which [boxBackground] draws below them. */
    override fun dispatchDraw(canvas: Canvas) {
        val edges = frame.edges
        if (edges.borders(horizontal = true) == 0f && edges.borders(horizontal = false) == 0f) return super.dispatchDraw(canvas)
        val save = canvas.save()
        canvas.clipRect(
            frame.px(edges.borderLeft), frame.px(edges.borderTop),
            width - frame.px(edges.borderRight), height - frame.px(edges.borderBottom),
        )
        super.dispatchDraw(canvas)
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
        if (metrics.inCommit) return
        pending.active?.laidOut = true
        if (!hasViewport) {
            // No rows to lay out, but the box is still at its frame (0 tall, as Chromium's).
            layout(frame.left, frame.top, frame.right, frame.bottom)
            return
        }
        updateViewportMetrics()
        position.pad()
        motion.byItself {
            if (configuredItemCount > 0 && slots.isNotEmpty() && !adapterPrimed) {
                rowAdapter.notifyDataSetChanged()
                adapterPrimed = true
                metrics.initialAnchor()?.let { scrollToOffsetInternal(it) }
            }
            metrics.currentScrollOffsetDp.let { if (syncShownRows(it)) scrollToOffsetInternal(it) }
            measure(
                MeasureSpec.makeMeasureSpec(frame.width, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(frame.height, MeasureSpec.EXACTLY),
            )
            layout(frame.left, frame.top, frame.right, frame.bottom)
        }
        syncCoreGeometry(emitJsScroll = false)
    }

    private fun updateViewportMetrics(): Boolean =
        metrics.setScrollport(frame.alongDp, frame.edges.paddingStart(horizontal), frame.edges.paddingEnd(horizontal))

    private fun scrollToOffsetInternal(targetScrollDp: Float) {
        if (metrics.inCommit) return
        metrics.currentScrollOffsetDp = targetScrollDp.coerceIn(0f, metrics.maxScrollDp())
        syncShownRows(metrics.currentScrollOffsetDp)
        position.layOutAt(targetScrollDp)
    }

    private fun liveOffset() = position.offsetDp()

    private fun syncCoreGeometry(emitJsScroll: Boolean) {
        if (metrics.inCommit || isSettling) return
        pending.active?.synced = true
        val scrollDp = liveOffset()
        metrics.currentScrollOffsetDp = scrollDp
        reports.contentSize()
        reports.scrollOffset(scrollDp)
        binder.report()
        if (emitJsScroll) reports.scrollEvent(scrollDp)
    }

    /** A layout takes all rows off first, and puts back those that it still shows. */
    private fun isOffscreen(holder: SlotViewHolder): Boolean =
        (holder.container.parent == null || !holder.container.isAttachedToWindow) && !emptyRows.reach.laysOut(holder.boundRow)

    private fun bindRowsAgain(): Boolean = rowAdapter.bindAgain(this)
}
