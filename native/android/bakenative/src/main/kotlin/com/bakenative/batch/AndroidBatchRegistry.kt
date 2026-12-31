package com.bakenative.batch

import android.util.LongSparseArray
import android.view.View
import com.bakenative.BakeView
import com.bakenative.setListConfigImpl
import com.bakenative.setVisualImpl
import com.bakenative.BakeBoxDrawable
import com.bakenative.BakeImageView
import com.bakenative.CUSTOM_TYPE_VIDEO
import com.bakenative.CUSTOM_TYPE_CONTROL
import com.bakenative.CUSTOM_TYPE_AUTHOR_CONTROL
import com.bakenative.CUSTOM_TYPE_HEADER
import com.bakenative.CUSTOM_TYPE_TABBAR
import com.bakenative.CUSTOM_TYPE_CHECKBOX
import com.bakenative.CUSTOM_TYPE_RADIO
import com.bakenative.CUSTOM_TYPE_SELECT
import com.bakenative.CUSTOM_TYPE_PROGRESS
import com.bakenative.CUSTOM_TYPE_METER
import com.bakenative.CUSTOM_TYPE_DATE
import com.bakenative.CUSTOM_TYPE_TIME
import com.bakenative.CUSTOM_TYPE_DATETIME
import com.bakenative.CUSTOM_TYPE_COLOR
import com.bakenative.VIEW_KIND_HEADER
import com.bakenative.VIEW_KIND_TABBAR
import com.bakenative.VIEW_KIND_VIDEO
import com.bakenative.BakeChart
import com.bakenative.BakeSvgView
import com.bakenative.BakeControlView
import com.bakenative.BakeRecyclerList
import com.bakenative.BakeScroll
import com.bakenative.BakeStickyConstraint
import com.bakenative.BakeStickyHelper
import com.bakenative.BakeText
import com.bakenative.BakeTextInput
import com.bakenative.applyInlinePaint
import com.bakenative.BakeViewHost
import com.bakenative.BakeWebView
import com.bakenative.VIEW_KIND_CONTROL
import com.bakenative.VIEW_KIND_CUSTOM
import com.bakenative.VIEW_KIND_IMAGE
import com.bakenative.VIEW_KIND_INPUT
import com.bakenative.VIEW_KIND_LIST
import com.bakenative.VIEW_KIND_MODAL
import com.bakenative.VIEW_KIND_SCROLL
import com.bakenative.VIEW_KIND_SVG
import com.bakenative.VIEW_KIND_TEXT
import com.bakenative.VIEW_KIND_VIEW
import com.bakenative.flushPendingListUpdates
import com.bakenative.releaseViewResources
import com.bakenative.setA11yImpl
import com.bakenative.setFocusImpl
import com.bakenative.setListFlags
import com.bakenative.setTextInsets
import com.bakenative.setTransformMatrix
import com.bakenative.showKeyboardSoon

/** One registry per host. Rust allocates monotonically from 2, reserving 1 for the supplied root. */
internal class AndroidBatchRegistry(private val host: BakeViewHost) : BakeViewRegistry {
    private val views = LongSparseArray<View>()
    private val ids = java.util.IdentityHashMap<View, Long>()

    fun idOf(view: View): Long? = ids[view]

    fun lookup(id: Long): View? {
        if (id == 1L) return host.rootViewProvider?.invoke()
        return views[id]
    }

    private fun resolve(id: Long) = requireNotNull(lookup(id)) { "Unknown Android view $id" }

    var generation = 0L
        private set
    var applying = false
        private set

    private val deferredActions = ArrayDeque<() -> Unit>()

    fun afterBatch(action: () -> Unit) {
        if (applying) deferredActions.addLast(action) else action()
    }

    private fun command(id: Long, action: (View) -> Unit) {
        val target = resolve(id)
        afterBatch { if (lookup(id) === target) action(target) }
    }

    private var draining = false

    fun drainActions() {
        check(!applying)
        // An action can dispatch JS, whose own commit appends to the same FIFO.
        if (draining) return
        draining = true
        try {
            while (deferredActions.isNotEmpty()) deferredActions.removeFirst().invoke()
        } finally {
            deferredActions.clear()
            draining = false
        }
    }

    fun reset() {
        generation++
        deferredActions.clear()
        while (views.size() > 0) {
            val id = views.keyAt(views.size() - 1)
            lookup(id)?.let { (it.parent as? android.view.ViewGroup)?.removeView(it) }
            releaseView(id)
        }
        host.pendingCommit = false
        host.hoverPointerNode = 0L
        host.handlerBindings.clear()
        host.nodeViews.clear()
        host.viewNodePtrs.clear()
    }

    override fun commit(apply: () -> Unit) {
        check(!applying) { "Nested Android batch" }
        val deferred = host.deferListSync
        host.deferListSync = true
        applying = true
        try {
            apply()
            host.deferListSync = deferred
            if (!deferred && host.pendingListSyncs.isNotEmpty()) {
                afterBatch { host.flushPendingListUpdates() }
            }
            host.onCommit()
        } catch (failure: Throwable) {
            deferredActions.clear()
            throw failure
        } finally {
            host.deferListSync = deferred
            applying = false
        }
        // Root bindings normally drain on return from JNI. Standalone calls
        // (including teardown) must also leave the native stack first.
        if (!deferred && deferredActions.isNotEmpty()) host.mainHandler.post { drainActions() }
    }

    override fun createView(view: Long, kind: HostNodeKind, customType: Int) {
        require(view != 0L && view != 1L && views[view] == null) { "Invalid or duplicate Android view $view" }
        val target = when (kind) {
            HostNodeKind.Root, HostNodeKind.View -> host.createView(VIEW_KIND_VIEW)
            HostNodeKind.Text -> host.createView(VIEW_KIND_TEXT)
            HostNodeKind.Image -> host.createView(VIEW_KIND_IMAGE)
            HostNodeKind.ScrollView -> host.createView(VIEW_KIND_SCROLL)
            HostNodeKind.List -> host.createView(VIEW_KIND_LIST)
            HostNodeKind.TextInput -> host.createView(VIEW_KIND_INPUT)
            HostNodeKind.Switch -> host.createControlView(when (customType) {
                CUSTOM_TYPE_CHECKBOX -> BakeControlView.KIND_CHECKBOX
                CUSTOM_TYPE_RADIO -> BakeControlView.KIND_RADIO
                else -> BakeControlView.KIND_TOGGLE
            })
            HostNodeKind.Slider -> host.createControlView(BakeControlView.KIND_SLIDER)
            HostNodeKind.ActivityIndicator -> host.createControlView(BakeControlView.KIND_SPINNER)
            HostNodeKind.Modal -> host.createView(VIEW_KIND_MODAL)
            HostNodeKind.Svg -> host.createView(VIEW_KIND_SVG)
            HostNodeKind.WebView -> host.createCustomView(VIEW_KIND_CUSTOM, BakeWebView.CUSTOM_TYPE_ID)
            HostNodeKind.Custom -> when (customType) {
                CUSTOM_TYPE_HEADER -> host.createView(VIEW_KIND_HEADER)
                CUSTOM_TYPE_TABBAR -> host.createView(VIEW_KIND_TABBAR)
                CUSTOM_TYPE_SELECT -> host.createControlView(BakeControlView.KIND_SELECT)
                CUSTOM_TYPE_PROGRESS -> host.createControlView(BakeControlView.KIND_PROGRESS)
                CUSTOM_TYPE_METER -> host.createControlView(BakeControlView.KIND_METER)
                CUSTOM_TYPE_DATE -> host.createControlView(BakeControlView.KIND_DATE)
                CUSTOM_TYPE_TIME -> host.createControlView(BakeControlView.KIND_TIME)
                CUSTOM_TYPE_DATETIME -> host.createControlView(BakeControlView.KIND_DATETIME)
                CUSTOM_TYPE_COLOR -> host.createControlView(BakeControlView.KIND_COLOR)
                CUSTOM_TYPE_VIDEO -> host.createView(VIEW_KIND_VIDEO)
                CUSTOM_TYPE_CONTROL, CUSTOM_TYPE_AUTHOR_CONTROL -> host.createView(VIEW_KIND_CONTROL)
                else -> host.createCustomView(VIEW_KIND_CUSTOM, customType)
            }
        }
        views.put(view, target)
        ids[target] = view
    }

    override fun releaseView(view: Long) {
        val target = requireNotNull(views[view]) { "Cannot release Android view $view" }
        ids.remove(target)
        views.remove(view)
        host.releaseViewResources(target)
    }

    override val lists = object : BakeListAdapter {
        private fun list(id: Long) = requireNotNull(resolve(id) as? BakeRecyclerList) { "Expected List at view $id" }

        override fun setListConfig(view: Long, config: DecodedListConfig) {
            val target = list(view)
            host.setListFlags(target, config.flags)
            host.setListConfigImpl(
                target,
                config.itemCount,
                config.itemHeight,
                config.horizontal != 0,
                config.columnGap,
                config.rowGap,
            )
        }

        override fun listScrollTo(view: Long, offset: Float, animated: Boolean) {
            // The recycler picks its axis after queued config changes have taken effect.
            host.setScrollTo(list(view), offset, offset, animated)
        }
    }

    override fun insertChild(parent: Long, child: Long, index: Int) =
        host.insertChild(resolve(parent), resolve(child), index)

    override fun removeChild(parent: Long, child: Long) = host.removeChild(resolve(parent), resolve(child))

    override fun setFrame(view: Long, x: Float, y: Float, w: Float, h: Float) =
        host.setFrame(resolve(view), x, y, w, h)

    override fun setScrollTo(view: Long, x: Float, y: Float, animated: Boolean) {
        // A list queues it with its rows. After the batch, a row that is bound first would run it before the list has its place.
        val target = resolve(view)
        if (target is BakeRecyclerList) host.setScrollTo(target, x, y, animated)
        else command(view) { host.setScrollTo(it, x, y, animated) }
    }

    override fun setTransform(view: Long, transform: DecodedTransform2D, ox: Float, oy: Float) =
        setTransformDirect(view, transform, ox, oy)

    override fun setTransformDirect(view: Long, transform: DecodedTransform2D, ox: Float, oy: Float) {
        val target = resolve(view)
        if (target is BakeView && (transform.a != 1f || transform.b != 0f || transform.c != 0f ||
            transform.d != 1f || transform.tx != 0f || transform.ty != 0f)) target.flatPaint = false
        with(transform) { host.setTransformMatrix(target, a, b, c, d, tx, ty, ox, oy) }
    }

    override fun setOpacityDirect(view: Long, opacity: Float) {
        when (val target = resolve(view)) {
            is BakeControlView -> target.applyOpacity(opacity)
            is BakeText -> target.applyOpacity(opacity)
            is BakeView -> {
                target.flatPaint = false
                target.alpha = opacity
            }
            else -> target.alpha = opacity
        }
    }

    override fun applyPaint(view: Long, visual: DecodedPaint) {
        val target = resolve(view)
        if (visual.propertiesOnly) {
            setOpacityDirect(view, visual.opacity)
            if (target is BakeView) target.flatPaint = visual.flat
            return
        }
        with(visual) {
            val (tl, tr, br, bl) = radius
            // Preserve the host painter's packed clip, curve and pass-through bits.
            val style = borderStyle or ((backgroundClip and 1) shl 8) or ((borderCurve and 14) shl 8)
            host.setVisualImpl(
                target, bgArgb, tl, tr, br, bl, borderWidth, borderArgb, opacity,
                if (overflowClip) 1 else 0, shadow.elevation, 0, style,
            )
            val (top, right, bottom, left) = borderWidths
            host.applyBorderWidths(target, top, right, bottom, left)
            with(shadow) { host.applyShadow(target, colorArgb, offsetX, offsetY, radius, opacity) }
            with(gradient) {
                val (c0, c1, c2, c3) = colors
                val (s0, s1, s2, s3) = stops
                host.applyGradient(target, angleDeg, stopCount, c0, c1, c2, c3, s0, s1, s2, s3)
            }
            val box = when (target) {
                is BakeView -> {
                    target.flatPaint = flat
                    target.box
                }
                is BakeText -> {
                    target.applyInlinePaint(visual.inlineBoxes, visual.inlineFragments)
                    target.box
                }
                is BakeImageView -> target.box
                else -> (target.background as? BakeBoxDrawable)?.box
            }
            box?.applyResolved(visual, host.density)
            target.translationZ = -target.elevation
            target.invalidate()
        }
    }

    override fun setSticky(view: Long, sticky: DecodedStickyConstraint?) {
        val target = resolve(view)
        BakeStickyHelper.setSticky(target, sticky?.run {
            BakeStickyConstraint(
                edgeMask, insetTop, insetRight, insetBottom, insetLeft,
                flowX, flowY, flowW, flowH, limitX, limitY, limitW, limitH,
            )
        })
    }

    override fun setPageHeight(view: Long, height: Float) {
        (resolve(view) as? BakeScroll)?.pageHeightDp = height
    }

    override fun setText(view: Long, runs: DecodedTextRuns) = host.applyBatchText(resolve(view), runs)

    override fun setTextInsets(view: Long, top: Float, right: Float, bottom: Float, left: Float, unbroken: Boolean) =
        host.setTextInsets(resolve(view), top, right, bottom, left, unbroken)

    override fun setImage(view: Long, image: DecodedImage) {
        with(image) {
            val (top, right, bottom, left) = insets
            host.setImage(resolve(view), src, objectFit, posXPct, posXPx, posYPct, posYPx, top, right, bottom, left)
        }
    }

    override fun setControl(view: Long, patch: DecodedControlPatch) {
        val target = resolve(view)
        with(patch) {
            val control = when (kind) {
                // The wire patch only carries broad kinds. Creation owns the widget subtype.
                ControlKind.None -> {
                    if (target !is BakeControlView || target.declaredKind == BakeControlView.KIND_NONE) return
                    target.declaredKind
                }
                ControlKind.TextInput -> {
                    require(target is BakeTextInput) { "Expected TextInput at view $view" }
                    target.applyEditMode(multiline != 0, readOnly != 0)
                    target.applyPlaceholder(placeholder)
                    target.applyPlaceholderColor(placeholderArgb)
                    target.applySecureTextEntry(secure != 0)
                    return target.applyControlValue(value, disabled != 0)
                }
                ControlKind.Switch -> (target as? BakeControlView)?.declaredKind ?: BakeControlView.KIND_TOGGLE
                ControlKind.Slider -> {
                    require(target is BakeControlView) { "Expected Slider at view $view" }
                    target.setSliderRange(min, max, step)
                    BakeControlView.KIND_SLIDER
                }
                ControlKind.ActivityIndicator -> BakeControlView.KIND_SPINNER
                ControlKind.Modal -> {
                    target.visibility = if (checked != 0) View.VISIBLE else View.GONE
                    return
                }
            }
            host.setControl(target, control, value, checked != 0, disabled != 0, numericValue)
        }
    }

    private var chartPoints = FloatArray(0)

    override fun setCustom(view: Long, type: Int, accent: Int, utf8: String, values: BatchFloats) {
        val target = resolve(view)
        host.setCustomPayload(target, if (target is BakeSvgView) accent else type, utf8)
        if (target is BakeChart) {
            // applyChart consumes the complete array synchronously.
            if (chartPoints.size != values.size) chartPoints = FloatArray(values.size)
            for (i in chartPoints.indices) chartPoints[i] = values[i]
            host.setCustomFloats(target, type, chartPoints, accent)
        }
    }

    override fun setHandlers(view: Long, nodeId: Long, mask: Int) {
        val target = resolve(view)
        if (target is BakeScroll) bindScroll(target, nodeId, mask, 0f, false, false)
        else host.setHandlers(target, nodeId, mask)
    }

    override fun setScrollHandlers(view: Long, nodeId: Long, mask: Int, interval: Float, paging: Boolean, events: Boolean) {
        bindScroll(resolve(view) as BakeScroll, nodeId, mask, interval, paging, events)
    }

    private fun bindScroll(scroll: BakeScroll, nodeId: Long, mask: Int, interval: Float, paging: Boolean, events: Boolean) {
        // An option-only commit carries the same binding. Keep its listeners and native node reference.
        if (nodeId == 0L || scroll.scrollLimitNode != nodeId || scroll.boundHandlerMask != mask) {
            host.setHandlers(scroll, nodeId, mask)
        }
        scroll.setScrollOptions(interval, paging, events)
    }

    override fun setA11y(view: Long, a11y: DecodedA11y) {
        with(a11y) { host.setA11yImpl(resolve(view), role, headingLevel, flags, label, value, testId, hint) }
    }

    override fun setFocus(view: Long, focused: Boolean, keyboard: Boolean) =
        command(view) { host.setFocusImpl(it, focused, keyboard) }

    override fun showKeyboard(view: Long) = command(view) { showKeyboardSoon(it) }
}
