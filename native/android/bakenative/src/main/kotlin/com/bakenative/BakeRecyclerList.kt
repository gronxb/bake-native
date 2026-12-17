package com.bakenative

import android.content.Context
import android.graphics.Canvas
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import java.util.Collections
import java.util.WeakHashMap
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

    private val slots = ArrayList<View>()
    private val slotOwners = HashMap<Int, SlotViewHolder>()
    private val slotLastFrameDp = WeakHashMap<View, FloatArray>()
    private val freshFrameSlots = Collections.newSetFromMap(WeakHashMap<View, Boolean>())
    private var relayoutPosted = false
    private var adapterPrimed = false
    private var suppressPinUpdate = false
    private var userInitiatedScroll = false
    private var programmaticSmoothScroll = false

    private var lastPrependSeq: Int = 0
    private var lastScrollIndexSeq: Int = 0

    // Deferred post-commit update queue (populated while `BakeViewHost.deferListSync == true`).
    private var hasPendingFrame = false
    private var pendingFrameL = 0
    private var pendingFrameT = 0
    private var pendingFrameR = 0
    private var pendingFrameB = 0
    private var hasPendingFlags = false
    private var pendingFlags = 0
    private var hasPendingPrepend = false
    private var pendingPrependSeq = 0
    private var pendingPrependDelta = 0
    private var hasPendingConfig = false
    private var pendingItemCount = 0
    private var pendingItemHeightDp = 64f
    private var pendingHorizontal = false
    private var hasPendingScrollTo = false
    private var pendingScrollToX = 0f
    private var pendingScrollToY = 0f
    private var pendingScrollToAnimated = false
    private var hasPendingScrollToIndex = false
    private var pendingScrollToIndexSeq = 0
    private var pendingScrollToIndexTarget = 0
    private var pendingScrollToIndexAnimated = false
    private var pendingGeometrySync = false
    private val pendingUnbindSlots = ArrayList<Int>()
    private var layoutRanInFlush = false
    private var geometrySyncedInFlush = false

    internal var lastSmoothScrollDeltaPxForTest: Pair<Int, Int>? = null
    internal val isProgrammaticSmoothScrollForTest: Boolean
        get() = programmaticSmoothScroll

    private var hasEmittedScroll = false
    private var lastScrollX = Float.NaN
    private var lastScrollY = Float.NaN
    private var lastContentW = Float.NaN
    private var lastContentH = Float.NaN
    private var lastViewportW = Float.NaN
    private var lastViewportH = Float.NaN
    private var lastIsAtEnd = false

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

    private val slotAdapter = SlotAdapter()
    private val linearLayoutManager = LinearLayoutManager(context, VERTICAL, false)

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
                if (newState == SCROLL_STATE_DRAGGING) {
                    userInitiatedScroll = true
                    programmaticSmoothScroll = false
                    dismissKeyboardForUserInteraction(recyclerView)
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
        if (metrics.flags == flags) return
        val prevInverted = metrics.inverted
        val prevDynamic = metrics.dynamicHeight
        val prevAlignOrInv = metrics.alignToEnd || metrics.inverted
        metrics.setFlags(flags)
        setHasFixedSize(!metrics.dynamicHeight)
        updateShortListPadding()

        if (!adapterPrimed || slots.isEmpty() || configuredItemCount <= 0) {
            metrics.consumeInitialBottomScroll()
            reportContentSize()
            return
        }

        val hasViewport = frameR > frameL && frameB > frameT
        val initializedBottom = metrics.consumeInitialBottomScroll() != null
        withSuppressedPinUpdate {
            if (prevInverted != metrics.inverted) {
                unbindAllSlots()
                slotAdapter.notifyDataSetChanged()
                if (metrics.stickyToBottom && metrics.isPinnedToBottom) {
                    scrollToOffsetInternal(metrics.maxScrollDp())
                } else if (initializedBottom || metrics.currentScrollOffsetDp > 0f) {
                    scrollToOffsetInternal(metrics.currentScrollOffsetDp)
                }
                if (hasViewport && !isComputingLayout) {
                    layoutSelfNow()
                }
            } else {
                if (metrics.stickyToBottom && metrics.isPinnedToBottom) {
                    scrollToOffsetInternal(metrics.maxScrollDp())
                } else if (initializedBottom) {
                    scrollToOffsetInternal(metrics.currentScrollOffsetDp)
                }
                if ((prevDynamic != metrics.dynamicHeight || prevAlignOrInv != (metrics.alignToEnd || metrics.inverted) ||
                        initializedBottom || (metrics.stickyToBottom && metrics.isPinnedToBottom)) &&
                    hasViewport && !isComputingLayout
                ) {
                    layoutSelfNow()
                }
            }
        }
        syncCoreGeometry(emitJsScroll = false)
    }

    fun setListConfig(itemCount: Int, itemHeightDp: Float, isHorizontal: Boolean = false) {
        val safeCount = max(0, itemCount)
        val safeHeightDp = if (itemHeightDp.isFinite() && itemHeightDp > 0f) itemHeightDp else 64f
        val nextH = max(1, (safeHeightDp * density).roundToInt())
        val oldCount = configuredItemCount
        val orientationChanged = horizontal != isHorizontal
        val heightChanged = itemHeightPx != nextH || abs(metrics.defaultItemExtentDp - safeHeightDp) > 0.01f
        val countChanged = oldCount != safeCount
        val changed = countChanged || heightChanged || orientationChanged
        val wasPinnedAtBottom = metrics.stickyToBottom && metrics.isPinnedToBottom
        val prevScrollDp = computeCurrentScrollOffsetDp() ?: metrics.currentScrollOffsetDp
        metrics.currentScrollOffsetDp = prevScrollDp

        configuredItemCount = safeCount
        itemHeightPx = nextH
        if (orientationChanged) {
            horizontal = isHorizontal
            linearLayoutManager.orientation = if (isHorizontal) HORIZONTAL else VERTICAL
        }
        updateViewportMetrics()
        metrics.setConfig(safeCount, safeHeightDp)
        updateShortListPadding()

        if (safeCount == 0) {
            unbindAllSlots()
            val hadPrimed = adapterPrimed
            if (hadPrimed || countChanged) {
                withSuppressedPinUpdate {
                    slotAdapter.notifyDataSetChanged()
                    if (frameR > frameL && frameB > frameT && !isComputingLayout) {
                        layoutSelfNow()
                    }
                }
            }
            syncCoreGeometry(emitJsScroll = false)
            return
        }

        if (slots.isEmpty()) {
            reportContentSize()
            return
        }

        val hasViewport = frameR > frameL && frameB > frameT
        if (!hasViewport) {
            reportContentSize()
            return
        }

        if (!changed && adapterPrimed) {
            return
        }

        val targetScrollDp = metrics.currentScrollOffsetDp
        withSuppressedPinUpdate {
            val needsFullReset = !adapterPrimed || orientationChanged || heightChanged || oldCount == 0
            if (needsFullReset) {
                if (adapterPrimed) {
                    unbindAllSlots()
                }
                slotAdapter.notifyDataSetChanged()
                adapterPrimed = true
                if (metrics.stickyToBottom && metrics.isPinnedToBottom) {
                    scrollToOffsetInternal(metrics.maxScrollDp())
                } else if (targetScrollDp > 0f) {
                    scrollToOffsetInternal(targetScrollDp)
                }
                layoutSelfNow()
            } else if (safeCount > oldCount) {
                val added = safeCount - oldCount
                if (metrics.inverted) {
                    slotAdapter.notifyItemRangeInserted(0, added)
                } else {
                    slotAdapter.notifyItemRangeInserted(oldCount, added)
                }
                if (wasPinnedAtBottom) {
                    scrollToOffsetInternal(metrics.maxScrollDp())
                } else if (metrics.inverted && abs(targetScrollDp - prevScrollDp) > 0.5f) {
                    scrollToOffsetInternal(targetScrollDp)
                }
                layoutSelfNow()
                if (wasPinnedAtBottom) {
                    val after = computeCurrentScrollOffsetDp() ?: 0f
                    val targetMax = metrics.maxScrollDp()
                    if (abs(targetMax - after) > 0.5f) {
                        scrollToOffsetInternal(targetMax)
                        layoutSelfNow()
                    }
                }
            } else if (safeCount < oldCount) {
                val removed = oldCount - safeCount
                unbindRowsOutOfRange(safeCount)
                if (metrics.inverted) {
                    slotAdapter.notifyItemRangeRemoved(0, removed)
                } else {
                    slotAdapter.notifyItemRangeRemoved(safeCount, removed)
                }
                if (wasPinnedAtBottom) {
                    scrollToOffsetInternal(metrics.maxScrollDp())
                } else if (metrics.currentScrollOffsetDp > metrics.maxScrollDp()) {
                    scrollToOffsetInternal(metrics.maxScrollDp())
                }
                layoutSelfNow()
            }
        }
        val newScrollDp = computeCurrentScrollOffsetDp() ?: metrics.currentScrollOffsetDp
        syncCoreGeometry(
            emitJsScroll = (wasPinnedAtBottom || metrics.inverted) && abs(newScrollDp - prevScrollDp) > 0.5f,
        )
    }

    fun setBindHandlers(
        onBind: ((slotIndex: Int, position: Int) -> Unit)?,
        onUnbind: ((slotIndex: Int) -> Unit)?,
    ) {
        onBindSlot = onBind
        onUnbindSlot = onUnbind
    }

    fun registerSlot(index: Int, slotView: View) {
        if (slots.contains(slotView)) return
        val insertIdx = if (index in 0..slots.size) index else slots.size
        slots.add(insertIdx, slotView)
        if (insertIdx < slots.size - 1 && slotOwners.isNotEmpty()) {
            val shifted = HashMap<Int, SlotViewHolder>(slotOwners.size)
            for ((oldIdx, owner) in slotOwners) {
                val newIdx = if (oldIdx >= insertIdx) oldIdx + 1 else oldIdx
                owner.slotIndex = newIdx
                shifted[newIdx] = owner
            }
            slotOwners.clear()
            slotOwners.putAll(shifted)
            reportBoundSlotLayouts()
        }
        if (configuredItemCount > 0 && !adapterPrimed && frameR > frameL && frameB > frameT) {
            scheduleRelayout()
        }
    }

    internal fun registerSlotDeferred(index: Int, slotView: View) {
        if (slots.contains(slotView)) return
        val insertIdx = if (index in 0..slots.size) index else slots.size
        slots.add(insertIdx, slotView)
        if (insertIdx < slots.size - 1 && slotOwners.isNotEmpty()) {
            val shifted = HashMap<Int, SlotViewHolder>(slotOwners.size)
            for ((oldIdx, owner) in slotOwners) {
                val newIdx = if (oldIdx >= insertIdx) oldIdx + 1 else oldIdx
                owner.slotIndex = newIdx
                shifted[newIdx] = owner
            }
            slotOwners.clear()
            slotOwners.putAll(shifted)
        }
        pendingGeometrySync = true
    }

    fun unregisterSlot(slotView: View) {
        val removedIdx = slots.indexOf(slotView)
        (slotView.parent as? ViewGroup)?.removeView(slotView)
        slotLastFrameDp.remove(slotView)
        freshFrameSlots.remove(slotView)
        if (removedIdx < 0) return

        // Report removed slot as Unbound (-1) BEFORE shifting remaining slot indices.
        reportSlotLayout(removedIdx, -1, 0f, 0f)

        val removedOwner = slotOwners.remove(removedIdx)
        if (removedOwner != null) {
            val wasBound = removedOwner.isBound || removedOwner.boundRow >= 0
            removedOwner.isBound = false
            removedOwner.boundRow = -1
            removedOwner.slotIndex = -1
            if (wasBound) {
                onUnbindSlot?.invoke(removedIdx)
            }
        }
        slots.removeAt(removedIdx)

        if (slotOwners.isNotEmpty()) {
            val shifted = HashMap<Int, SlotViewHolder>(slotOwners.size)
            for ((oldIdx, owner) in slotOwners) {
                val newIdx = if (oldIdx > removedIdx) oldIdx - 1 else oldIdx
                owner.slotIndex = newIdx
                shifted[newIdx] = owner
            }
            slotOwners.clear()
            slotOwners.putAll(shifted)
        }
        reportBoundSlotLayouts()
        if (slots.isEmpty()) {
            adapterPrimed = false
        }
    }

    internal fun unregisterSlotDeferred(slotView: View) {
        val removedIdx = slots.indexOf(slotView)
        (slotView.parent as? ViewGroup)?.removeView(slotView)
        slotLastFrameDp.remove(slotView)
        freshFrameSlots.remove(slotView)
        if (removedIdx < 0) return

        val removedOwner = slotOwners.remove(removedIdx)
        if (removedOwner != null) {
            val wasBound = removedOwner.isBound || removedOwner.boundRow >= 0
            removedOwner.isBound = false
            removedOwner.boundRow = -1
            removedOwner.slotIndex = -1
            if (wasBound) {
                pendingUnbindSlots.add(removedIdx)
            }
        }
        slots.removeAt(removedIdx)

        if (slotOwners.isNotEmpty()) {
            val shifted = HashMap<Int, SlotViewHolder>(slotOwners.size)
            for ((oldIdx, owner) in slotOwners) {
                val newIdx = if (oldIdx > removedIdx) oldIdx - 1 else oldIdx
                owner.slotIndex = newIdx
                shifted[newIdx] = owner
            }
            slotOwners.clear()
            slotOwners.putAll(shifted)
        }
        pendingGeometrySync = true
        if (slots.isEmpty()) {
            adapterPrimed = false
        }
    }

    val registeredSlotCount: Int
        get() = slots.size

    internal fun scrollToDp(xDp: Float, yDp: Float, animated: Boolean = false) {
        val requested = if (horizontal) xDp else yDp
        if (!requested.isFinite()) return
        val currentDp = computeCurrentScrollOffsetDp() ?: metrics.currentScrollOffsetDp
        val target = metrics.onProgrammaticScroll(requested)
        val deltaDp = target - currentDp
        val deltaPx = (deltaDp * density).roundToInt()
        val hasViewport = frameR > frameL && frameB > frameT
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

    internal fun applyPrepend(seq: Int, delta: Int) {
        if (seq <= 0 || seq == lastPrependSeq || delta <= 0) return
        lastPrependSeq = seq
        val prevScrollDp = computeCurrentScrollOffsetDp() ?: metrics.currentScrollOffsetDp
        metrics.currentScrollOffsetDp = prevScrollDp
        val targetScrollDp = metrics.prepend(delta)
        configuredItemCount = metrics.itemCount
        updateShortListPadding()

        val hasViewport = frameR > frameL && frameB > frameT
        if (!adapterPrimed || slots.isEmpty() || !hasViewport) {
            reportContentSize()
            return
        }

        withSuppressedPinUpdate {
            unbindAllSlots()
            slotAdapter.notifyDataSetChanged()
            scrollToOffsetInternal(targetScrollDp)
            if (!isComputingLayout) {
                layoutSelfNow()
            }
        }
        val newScrollDp = computeCurrentScrollOffsetDp() ?: metrics.currentScrollOffsetDp
        syncCoreGeometry(emitJsScroll = abs(newScrollDp - prevScrollDp) > 0.5f)
    }

    internal fun applyScrollToIndex(seq: Int, index: Int, animated: Boolean) {
        if (seq <= 0 || seq == lastScrollIndexSeq) return
        lastScrollIndexSeq = seq
        if (configuredItemCount <= 0) return
        val target = metrics.scrollOffsetForIndexDp(index)
        if (horizontal) {
            scrollToDp(target, 0f, animated)
        } else {
            scrollToDp(0f, target, animated)
        }
    }

    internal fun queueListFlags(flags: Int) {
        hasPendingFlags = true
        pendingFlags = flags
    }

    internal fun queueListConfig(itemCount: Int, itemHeightDp: Float, isHorizontal: Boolean) {
        hasPendingConfig = true
        pendingItemCount = itemCount
        pendingItemHeightDp = itemHeightDp
        pendingHorizontal = isHorizontal
    }

    internal fun queueScrollTo(xDp: Float, yDp: Float, animated: Boolean) {
        hasPendingScrollTo = true
        pendingScrollToX = xDp
        pendingScrollToY = yDp
        pendingScrollToAnimated = animated
    }

    internal fun queuePrepend(seq: Int, delta: Int) {
        if (seq <= 0 || delta <= 0) return
        hasPendingPrepend = true
        pendingPrependSeq = seq
        pendingPrependDelta = delta
    }

    internal fun queueScrollToIndex(seq: Int, index: Int, animated: Boolean) {
        if (seq <= 0) return
        hasPendingScrollToIndex = true
        pendingScrollToIndexSeq = seq
        pendingScrollToIndexTarget = index
        pendingScrollToIndexAnimated = animated
    }

    internal fun applyFrameDeferred(l: Int, t: Int, r: Int, b: Int) {
        hasPendingFrame = true
        pendingFrameL = l
        pendingFrameT = t
        pendingFrameR = r
        pendingFrameB = b
    }

    internal fun flushPendingUpdates() {
        val unbinds = if (pendingUnbindSlots.isNotEmpty()) {
            ArrayList(pendingUnbindSlots).also { pendingUnbindSlots.clear() }
        } else {
            emptyList()
        }
        val doFrame = hasPendingFrame
        val fL = pendingFrameL
        val fT = pendingFrameT
        val fR = pendingFrameR
        val fB = pendingFrameB
        hasPendingFrame = false

        val doFlags = hasPendingFlags
        val nextFlags = pendingFlags
        hasPendingFlags = false

        val doPrepend = hasPendingPrepend
        val prependSeq = pendingPrependSeq
        val prependDelta = pendingPrependDelta
        hasPendingPrepend = false

        val doConfig = hasPendingConfig
        val cfgCount = pendingItemCount
        val cfgHeight = pendingItemHeightDp
        val cfgHoriz = pendingHorizontal
        hasPendingConfig = false

        val doScrollTo = hasPendingScrollTo
        val stX = pendingScrollToX
        val stY = pendingScrollToY
        val stAnim = pendingScrollToAnimated
        hasPendingScrollTo = false

        val doScrollToIndex = hasPendingScrollToIndex
        val siSeq = pendingScrollToIndexSeq
        val siIdx = pendingScrollToIndexTarget
        val siAnim = pendingScrollToIndexAnimated
        hasPendingScrollToIndex = false

        val needGeo = pendingGeometrySync
        pendingGeometrySync = false

        layoutRanInFlush = false
        geometrySyncedInFlush = false

        for (removedIdx in unbinds) {
            onUnbindSlot?.invoke(removedIdx)
        }

        var frameChanged = false
        var frameSizeChanged = false
        var frameInitializedBottom = false
        if (doFrame) {
            val prevW = frameR - frameL
            val prevH = frameB - frameT
            val nextW = fR - fL
            val nextH = fB - fT
            frameSizeChanged = prevW != nextW || prevH != nextH
            frameChanged = frameL != fL || frameT != fT || frameR != fR || frameB != fB ||
                width != nextW || height != nextH
            frameL = fL
            frameT = fT
            frameR = fR
            frameB = fB
            frameInitializedBottom = updateViewportMetrics()
            updateShortListPadding()
        }

        if (doFlags) {
            setListFlags(nextFlags)
        }
        if (doPrepend) {
            applyPrepend(prependSeq, prependDelta)
        }
        if (doConfig) {
            setListConfig(cfgCount, cfgHeight, cfgHoriz)
        }
        if (doFrame && !layoutRanInFlush) {
            applyFrameLayoutAfterMetrics(frameChanged, frameSizeChanged, frameInitializedBottom)
        }
        if (doScrollTo) {
            scrollToDp(stX, stY, stAnim)
        }
        if (doScrollToIndex) {
            applyScrollToIndex(siSeq, siIdx, siAnim)
        }
        if (needGeo && !geometrySyncedInFlush) {
            if (configuredItemCount > 0 && slots.isNotEmpty() && !adapterPrimed &&
                frameR > frameL && frameB > frameT && !isComputingLayout
            ) {
                layoutSelfNow()
            } else {
                syncCoreGeometry(emitJsScroll = false)
            }
        }
    }

    internal fun recordSlotFrameDp(slotView: View, wDp: Float, hDp: Float) {
        if (!wDp.isFinite() || !hDp.isFinite()) return
        val existing = slotLastFrameDp[slotView]
        if (existing != null) {
            existing[0] = wDp
            existing[1] = hDp
        } else {
            slotLastFrameDp[slotView] = floatArrayOf(wDp, hDp)
        }
        freshFrameSlots.add(slotView)
    }

    /**
     * Post-commit sweep for dynamic-height lists: compares every bound slot's cached Taffy frame
     * (falling back to the view's laid-out size) against `metrics.rowExtentDp(boundRow)` so
     * recycled rows whose Taffy height equals the previous row (elided `setFrame`) are never
     * clipped at `estimatedItemHeight`.
     */
    internal fun hasBindHandler(): Boolean = onBindSlot != null

    internal fun syncDynamicSlotMeasurements(): Boolean {
        if (!metrics.dynamicHeight || slots.isEmpty() || configuredItemCount <= 0) return false
        var curScrollDp = computeCurrentScrollOffsetDp() ?: metrics.currentScrollOffsetDp
        var anyChanged = false
        var totalScrollDelta = 0f
        var targetScrollDp = curScrollDp

        for (slotIdx in 0 until slots.size) {
            val holder = slotOwners[slotIdx] ?: continue
            if (!holder.isBound || holder.boundRow !in 0 until configuredItemCount) continue
            val slotView = slots[slotIdx]
            val cached = slotLastFrameDp[slotView]
            val measuredExtentDp = if (cached != null) {
                if (horizontal) cached[0] else cached[1]
            } else {
                val px = if (horizontal) slotView.width else slotView.height
                if (px > 0) px.toFloat() / density else 0f
            }
            if (!measuredExtentDp.isFinite() || measuredExtentDp <= 0f) continue
            freshFrameSlots.remove(slotView)
            val update = metrics.recordMeasuredExtent(holder.boundRow, measuredExtentDp, curScrollDp)
            if (!update.changed) continue

            anyChanged = true
            totalScrollDelta += update.scrollDeltaDp
            targetScrollDp = update.newScrollOffsetDp
            curScrollDp = update.newScrollOffsetDp
            applyHolderExtentPx(holder, measuredExtentDp)
        }

        if (!anyChanged) return false
        applyDynamicMeasurementLayout(totalScrollDelta, targetScrollDp)
        return true
    }

    /**
     * Applies fresh slot frames recorded during an initial cold-start commit where slots were
     * bound for the first time (`slotIdx == boundRow`) without a follow-up JS commit.
     */
    internal fun syncInitialSlotMeasurementsIfNeeded(): Boolean {
        if (!metrics.dynamicHeight || freshFrameSlots.isEmpty() || configuredItemCount <= 0) {
            freshFrameSlots.clear()
            return false
        }
        var curScrollDp = computeCurrentScrollOffsetDp() ?: metrics.currentScrollOffsetDp
        var anyChanged = false
        var totalScrollDelta = 0f
        var targetScrollDp = curScrollDp

        for (slotIdx in 0 until slots.size) {
            val slotView = slots[slotIdx]
            if (!freshFrameSlots.remove(slotView)) continue
            val holder = slotOwners[slotIdx] ?: continue
            if (!holder.isBound || holder.boundRow != slotIdx || holder.boundRow !in 0 until configuredItemCount) continue
            val cached = slotLastFrameDp[slotView] ?: continue
            val measuredExtentDp = if (horizontal) cached[0] else cached[1]
            if (!measuredExtentDp.isFinite() || measuredExtentDp <= 0f) continue
            val update = metrics.recordMeasuredExtent(holder.boundRow, measuredExtentDp, curScrollDp)
            if (!update.changed) continue

            anyChanged = true
            totalScrollDelta += update.scrollDeltaDp
            targetScrollDp = update.newScrollOffsetDp
            curScrollDp = update.newScrollOffsetDp
            applyHolderExtentPx(holder, measuredExtentDp)
        }
        freshFrameSlots.clear()
        if (!anyChanged) return false
        applyDynamicMeasurementLayout(totalScrollDelta, targetScrollDp)
        return true
    }

    private fun applyHolderExtentPx(holder: SlotViewHolder, extentDp: Float) {
        val newPx = max(1, (extentDp * density).roundToInt())
        val lp = holder.container.layoutParams
        if (lp != null) {
            if (horizontal && lp.width != newPx) {
                lp.width = newPx
                holder.container.layoutParams = lp
            } else if (!horizontal && lp.height != newPx) {
                lp.height = newPx
                holder.container.layoutParams = lp
            }
        }
    }

    private fun applyDynamicMeasurementLayout(scrollDeltaDp: Float, targetScrollDp: Float) {
        val applyAnchorAndLayout = {
            updateShortListPadding()
            val scrollChanged = abs(scrollDeltaDp) > 0.5f ||
                (metrics.stickyToBottom && metrics.isPinnedToBottom)
            withSuppressedPinUpdate {
                if (metrics.stickyToBottom && metrics.isPinnedToBottom) {
                    scrollToOffsetInternal(metrics.maxScrollDp())
                } else if (abs(scrollDeltaDp) > 0.5f) {
                    scrollToOffsetInternal(targetScrollDp)
                }
                if (frameR > frameL && frameB > frameT) {
                    layoutSelfNow()
                }
            }
            syncCoreGeometry(emitJsScroll = scrollChanged)
        }
        if (isComputingLayout) {
            post { applyAnchorAndLayout() }
        } else {
            applyAnchorAndLayout()
        }
    }

    internal fun currentScrollOffsetDp(): Pair<Float, Float> {
        val along = computeCurrentScrollOffsetDp() ?: metrics.currentScrollOffsetDp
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
        if (!measuredExtentDp.isFinite() || measuredExtentDp <= 0f) return

        freshFrameSlots.remove(slotView)
        val dataRow = holder.boundRow
        val curScrollDp = computeCurrentScrollOffsetDp() ?: metrics.currentScrollOffsetDp
        val update = metrics.recordMeasuredExtent(dataRow, measuredExtentDp, curScrollDp)
        if (!update.changed) return

        applyHolderExtentPx(holder, measuredExtentDp)
        applyDynamicMeasurementLayout(update.scrollDeltaDp, update.newScrollOffsetDp)
    }

    internal fun boundRowForSlotForTest(slotIndex: Int): Int =
        slotOwners[slotIndex]?.takeIf { it.isBound }?.boundRow ?: -1

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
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
        applyFrameLayoutAfterMetrics(changed, sizeChanged, initializedBottom)
    }

    private fun applyFrameLayoutAfterMetrics(
        changed: Boolean,
        sizeChanged: Boolean,
        initializedBottom: Boolean,
    ) {
        val nextW = frameR - frameL
        val nextH = frameB - frameT
        if (changed || !adapterPrimed || initializedBottom) {
            withSuppressedPinUpdate {
                if ((sizeChanged || initializedBottom) && adapterPrimed && configuredItemCount > 0 && nextW > 0 && nextH > 0) {
                    if (metrics.stickyToBottom && metrics.isPinnedToBottom) {
                        scrollToOffsetInternal(metrics.maxScrollDp())
                    } else if (initializedBottom) {
                        scrollToOffsetInternal(metrics.currentScrollOffsetDp)
                    } else if (metrics.currentScrollOffsetDp > metrics.maxScrollDp()) {
                        scrollToOffsetInternal(metrics.maxScrollDp())
                    }
                }
                layoutSelfNow()
            }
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
        if (configuredItemCount > 0 && slots.isNotEmpty() && !adapterPrimed && frameR > frameL && frameB > frameT) {
            layoutSelfNow()
        }
    }

    override fun requestLayout() {
        super.requestLayout()
        scheduleRelayout()
    }

    private fun scheduleRelayout() {
        if (!relayoutPosted && frameR > frameL && frameB > frameT) {
            relayoutPosted = true
            post {
                relayoutPosted = false
                layoutSelfNow()
            }
        }
    }

    private fun layoutSelfNow() {
        layoutRanInFlush = true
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
                if (metrics.stickyToBottom && metrics.isPinnedToBottom) {
                    scrollToOffsetInternal(metrics.maxScrollDp())
                } else if (metrics.currentScrollOffsetDp > 0f) {
                    scrollToOffsetInternal(metrics.currentScrollOffsetDp)
                }
            }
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
        val wantClip = padPx == 0
        if (clipToPadding != wantClip) {
            clipToPadding = wantClip
        }
        if (horizontal) {
            if (paddingLeft != padPx || paddingTop != 0 || paddingRight != 0 || paddingBottom != 0) {
                setPadding(padPx, 0, 0, 0)
            }
        } else {
            if (paddingTop != padPx || paddingLeft != 0 || paddingRight != 0 || paddingBottom != 0) {
                setPadding(0, padPx, 0, 0)
            }
        }
    }

    private fun scrollToOffsetInternal(targetScrollDp: Float) {
        val target = metrics.positionForScrollOffset(targetScrollDp) ?: return
        val offsetPx = (target.offsetFromPaddingDp * density).roundToInt()
        linearLayoutManager.scrollToPositionWithOffset(target.adapterPosition, offsetPx)
    }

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

    private fun reportBoundSlotLayouts() {
        for (slotIdx in 0 until slots.size) {
            val owner = slotOwners[slotIdx]
            if (owner != null && owner.isBound && owner.boundRow in 0 until configuredItemCount) {
                val along = metrics.rowTopDp(owner.boundRow)
                if (horizontal) {
                    reportSlotLayout(slotIdx, owner.boundRow, along, 0f)
                } else {
                    reportSlotLayout(slotIdx, owner.boundRow, 0f, along)
                }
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
        geometrySyncedInFlush = true
        val scrollDp = computeCurrentScrollOffsetDp() ?: metrics.currentScrollOffsetDp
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
            val changed = !hasEmittedScroll ||
                abs(xDp - lastScrollX) > 0.01f ||
                abs(yDp - lastScrollY) > 0.01f ||
                abs(contentW - lastContentW) > 0.01f ||
                abs(contentH - lastContentH) > 0.01f ||
                abs(vpW - lastViewportW) > 0.01f ||
                abs(vpH - lastViewportH) > 0.01f ||
                isAtEnd != lastIsAtEnd
            if (changed) {
                hasEmittedScroll = true
                lastScrollX = xDp
                lastScrollY = yDp
                lastContentW = contentW
                lastContentH = contentH
                lastViewportW = vpW
                lastViewportH = vpH
                lastIsAtEnd = isAtEnd
                cb(xDp, yDp, contentW, contentH, vpW, vpH, isAtEnd)
            }
        }
    }

    private fun unbindAllSlots() {
        for ((slotIdx, owner) in slotOwners) {
            val wasBound = owner.isBound || owner.boundRow >= 0
            owner.isBound = false
            owner.boundRow = -1
            if (wasBound && slotIdx in 0 until slots.size) {
                reportSlotLayout(slotIdx, -1, 0f, 0f)
                onUnbindSlot?.invoke(slotIdx)
            }
        }
    }

    private fun unbindRowsOutOfRange(newItemCount: Int) {
        for ((slotIdx, owner) in slotOwners) {
            if ((owner.isBound || owner.boundRow >= 0) && owner.boundRow >= newItemCount) {
                owner.isBound = false
                owner.boundRow = -1
                if (slotIdx in 0 until slots.size) {
                    reportSlotLayout(slotIdx, -1, 0f, 0f)
                    onUnbindSlot?.invoke(slotIdx)
                }
            }
        }
    }

    private class SlotViewHolder(
        val container: FrameLayout,
        var slotIndex: Int,
        var boundRow: Int,
        var isBound: Boolean,
    ) : ViewHolder(container)

    private fun findFreeSlotIndex(): Int {
        for (i in 0 until slots.size) {
            if (i !in slotOwners) return i
        }
        return -1
    }

    private fun attachSlotToHolder(slotIdx: Int, holder: SlotViewHolder) {
        val prevOwner = slotOwners[slotIdx]
        if (prevOwner != null && prevOwner !== holder) {
            val wasBound = prevOwner.isBound || prevOwner.boundRow >= 0
            prevOwner.isBound = false
            prevOwner.boundRow = -1
            prevOwner.slotIndex = -1
            if (wasBound) {
                reportSlotLayout(slotIdx, -1, 0f, 0f)
                onUnbindSlot?.invoke(slotIdx)
            }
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
        val freeIdx = findFreeSlotIndex()
        if (freeIdx >= 0) {
            attachSlotToHolder(freeIdx, holder)
            return freeIdx
        }
        // Reclaim an unbound/detached ViewHolder's slot first (or farthest bound slot if all attached).
        var bestIdx = -1
        var bestOffscreen = false
        var bestDist = -1
        for ((idx, owner) in slotOwners) {
            if (idx !in 0 until slots.size || owner === holder) continue
            val offscreen = !owner.isBound || owner.container.parent == null || !owner.container.isAttachedToWindow
            val dist = abs(owner.boundRow - dataRow)
            if (bestIdx < 0 || (offscreen && !bestOffscreen) || (offscreen == bestOffscreen && dist > bestDist)) {
                bestIdx = idx
                bestOffscreen = offscreen
                bestDist = dist
            }
        }
        if (bestIdx >= 0) {
            attachSlotToHolder(bestIdx, holder)
        }
        return bestIdx
    }

    private inner class SlotAdapter : Adapter<SlotViewHolder>() {
        override fun getItemCount(): Int = if (slots.isEmpty()) 0 else configuredItemCount

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): SlotViewHolder {
            val lp = if (horizontal) {
                LayoutParams(itemHeightPx, LayoutParams.MATCH_PARENT)
            } else {
                LayoutParams(LayoutParams.MATCH_PARENT, itemHeightPx)
            }
            val container = FrameLayout(parent.context).apply { layoutParams = lp }
            val holder = SlotViewHolder(container, slotIndex = -1, boundRow = -1, isBound = false)
            val freeIdx = findFreeSlotIndex()
            if (freeIdx >= 0) {
                attachSlotToHolder(freeIdx, holder)
            }
            return holder
        }

        override fun onBindViewHolder(holder: SlotViewHolder, position: Int) {
            val dataRow = metrics.adapterPosToDataRow(position)
            if (dataRow < 0) return

            val extentPx = max(1, (metrics.rowExtentDp(dataRow) * density).roundToInt())
            val lp = holder.container.layoutParams
            if (lp != null) {
                if (horizontal && lp.width != extentPx) {
                    lp.width = extentPx
                    holder.container.layoutParams = lp
                } else if (!horizontal && lp.height != extentPx) {
                    lp.height = extentPx
                    holder.container.layoutParams = lp
                }
            }
            val slotIdx = acquireSlotFor(holder, dataRow)
            if (slotIdx < 0) return
            holder.boundRow = dataRow
            holder.isBound = true
            val along = metrics.rowTopDp(dataRow)
            if (horizontal) {
                reportSlotLayout(slotIdx, dataRow, along, 0f)
            } else {
                reportSlotLayout(slotIdx, dataRow, 0f, along)
            }
            onBindSlot?.invoke(slotIdx, dataRow)
        }

        override fun onViewRecycled(holder: SlotViewHolder) {
            super.onViewRecycled(holder)
            val slotIdx = holder.slotIndex
            val wasBound = holder.isBound || holder.boundRow >= 0
            holder.isBound = false
            holder.boundRow = -1
            if (slotIdx >= 0 && wasBound) {
                reportSlotLayout(slotIdx, -1, 0f, 0f)
                onUnbindSlot?.invoke(slotIdx)
            }
        }
    }
}
