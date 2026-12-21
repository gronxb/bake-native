package com.bakenative

import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Clean Material top navigation header bar (`VIEW_KIND_HEADER`).
 * Renders `title` (with optional `largeTitle` & `subtitle`) and left/right action items with badges.
 */
class BakeHeaderView(context: Context) : LinearLayout(context), BakeFramedView {
    private val density = context.resources.displayMetrics.density
    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0
    internal var lastPayload = ""
        private set
    private var onItemPress: ((String) -> Unit)? = null

    internal var pinnedToRoot = false
    internal var desiredHeightPx: Int = 0
        private set
    internal var isTransparentHeader: Boolean = false
        private set
    internal var isHiddenHeader: Boolean = false
        private set
    internal var headerTitleText: String = ""
        private set
    internal var headerSubtitleText: String? = null
        private set
    internal var headerTintColorStr: String? = null
        private set
    internal var headerLeftItems: JSONArray? = null
        private set
    internal var headerRightItems: JSONArray? = null
        private set
    private var showBackButton: Boolean = false
    private var onBackPress: (() -> Unit)? = null

    init {
        orientation = VERTICAL
        setBackgroundColor(Color.TRANSPARENT)
    }

    fun setHeaderItemHandler(listener: ((String) -> Unit)?) {
        onItemPress = listener
    }

    internal fun setBackButton(visible: Boolean, listener: (() -> Unit)?) {
        val changed = showBackButton != visible
        showBackButton = visible
        onBackPress = listener
        if (changed && lastPayload.startsWith("{")) {
            renderHeaderPayload(lastPayload)
        }
    }

    internal fun applyPinnedFrame(l: Int, t: Int, r: Int, b: Int) {
        val w = max(0, r - l)
        val h = max(0, b - t)
        frameL = l; frameT = t; frameR = r; frameB = b
        measure(MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY))
        layout(l, t, r, b)
    }

    fun applyHeaderPayload(json: String) {
        if (json == lastPayload || !json.startsWith("{")) return
        lastPayload = json
        renderHeaderPayload(json)
    }

    private fun renderHeaderPayload(json: String) {
        val dark = (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        val cfg = BakeChromeLogic.parseHeaderConfig(json, dark, density, ::parseHeaderCssColorOrNull) ?: return

        isTransparentHeader = cfg.transparent
        isHiddenHeader = cfg.hidden
        headerTitleText = cfg.titleText
        headerSubtitleText = cfg.subtitleText
        headerTintColorStr = cfg.tintColorStr
        headerLeftItems = cfg.leftItems
        headerRightItems = cfg.rightItems
        desiredHeightPx = cfg.desiredHeightPx

        visibility = if (!pinnedToRoot || cfg.hidden) GONE else VISIBLE

        setBackgroundColor(cfg.bgArgb)
        removeAllViews()

        val padStart = (if (showBackButton) 4 else 8) * density
        val padEnd = 12 * density
        val topRow = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPaddingRelative(padStart.roundToInt(), 0, padEnd.roundToInt(), 0)
        }

        if (showBackButton) {
            val arrow = if (layoutDirection == LAYOUT_DIRECTION_RTL) "arrow.right" else "arrow.left"
            val backItem = JSONObject()
                .put("id", "__bake_back")
                .put("systemImage", arrow)
                .put("title", "Navigate up")
            topRow.addView(buildHeaderActionView(context, backItem, cfg.tintColorArgb, density) { onBackPress?.invoke() })
        }
        val leftItems = cfg.leftItems
        if (leftItems != null && leftItems.length() > 0) {
            for (i in 0 until leftItems.length()) {
                val item = leftItems.optJSONObject(i) ?: continue
                topRow.addView(buildHeaderActionView(context, item, cfg.tintColorArgb, density) { id -> onItemPress?.invoke(id) })
            }
        }

        val titleCol = LinearLayout(context).apply {
            orientation = VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            setPaddingRelative((if (showBackButton) 12 else 8).let { (it * density).roundToInt() }, 0, (8 * density).roundToInt(), 0)
        }
        if (cfg.titleText.isNotEmpty()) {
            titleCol.addView(TextView(context).apply {
                text = cfg.titleText
                setTextColor(cfg.titleColorArgb)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, if (cfg.largeTitle) 22f else 20f)
                typeface = BakeTypefaceCache.get(if (cfg.largeTitle) 700 else 500)
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
            })
        }
        if (cfg.subtitleText != null) {
            titleCol.addView(TextView(context).apply {
                text = cfg.subtitleText
                setTextColor(cfg.subtitleColorArgb)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
            })
        }
        topRow.addView(titleCol, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))

        val rightItems = cfg.rightItems
        if (rightItems != null && rightItems.length() > 0) {
            for (i in 0 until rightItems.length()) {
                val item = rightItems.optJSONObject(i) ?: continue
                topRow.addView(buildHeaderActionView(context, item, cfg.tintColorArgb, density) { id -> onItemPress?.invoke(id) })
            }
        }
        addView(topRow, LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f))

        if (cfg.shadowVisible && !cfg.transparent) {
            addView(View(context).apply {
                setBackgroundColor(if (dark) 0x26FFFFFF else 0x1F000000)
            }, LayoutParams(LayoutParams.MATCH_PARENT, max(1, (1 * density).roundToInt())))
        }
        if (pinnedToRoot) layoutSelfNow()
    }

    private fun layoutSelfNow() {
        val w = max(0, frameR - frameL)
        val h = max(0, frameB - frameT)
        if (w <= 0 || h <= 0) return
        measure(
            MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY),
        )
        layout(frameL, frameT, frameR, frameB)
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        if (pinnedToRoot) return
        val changed = frameL != l || frameT != t || frameR != r || frameB != b ||
            width != (r - l) || height != (b - t)
        frameL = l; frameT = t; frameR = r; frameB = b
        if (changed) layoutSelfNow()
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
        if (alpha != opacity) alpha = opacity
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
    }
}

/**
 * Clean bottom tab bar (`VIEW_KIND_TABBAR`).
 * Renders `items` (`id`, `title`, `badge`), highlights `selected` with tint color, dispatches `tabselect`.
 */
class BakeTabBarView(context: Context) : LinearLayout(context), BakeFramedView {
    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0
    private var lastPayload = ""
    private var firstTabId: String? = null
    private var onTabSelect: ((Int, String) -> Unit)? = null
    internal var pinnedToRoot: Boolean = false
    internal var interactive: Boolean = true
    internal var desiredHeightPx: Int = 0

    init {
        orientation = HORIZONTAL
        contentDescription = "Tab bar"
        setBackgroundColor(Color.TRANSPARENT)
    }

    fun setTabSelectHandler(listener: ((Int, String) -> Unit)?) {
        onTabSelect = listener
    }

    internal fun selectFirstTab(): Boolean {
        val id = firstTabId ?: return false
        val listener = onTabSelect ?: return false
        if (!interactive || visibility != VISIBLE || childCount == 0 || !getChildAt(0).isEnabled) return false
        listener.invoke(0, id)
        return true
    }

    fun applyTabBarPayload(json: String) {
        if (json == lastPayload || !json.startsWith("{")) return
        lastPayload = json
        val dark = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        val cfg = BakeChromeLogic.parseTabBarConfig(json, dark, ::parseHeaderCssColorOrNull) ?: return
        visibility = if (cfg.hidden) GONE else VISIBLE
        setBackgroundColor(cfg.bgArgb)
        while (childCount > cfg.items.size) removeViewAt(childCount - 1)
        while (childCount < cfg.items.size) addView(BakeTabItem(context), LayoutParams(0, LayoutParams.MATCH_PARENT, 1f))
        firstTabId = cfg.firstTabId
        for (item in cfg.items) {
            val tab = getChildAt(item.index) as BakeTabItem
            tab.bind(
                item.itemJson,
                item.id,
                item.active,
                cfg.labeled,
                item.iconColorArgb,
                item.labelColorArgb,
                cfg.indicatorArgb,
            )
            tab.setOnClickListener { if (interactive && it.isEnabled) onTabSelect?.invoke(item.index, item.id) }
        }
        layoutSelfNow()
    }

    private fun layoutSelfNow() {
        val w = max(0, frameR - frameL)
        val h = max(0, frameB - frameT)
        if (w <= 0 || h <= 0) return
        measure(
            MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY),
        )
        layout(frameL, frameT, frameR, frameB)
    }

    internal fun applyPinnedFrame(
        l: Int,
        t: Int,
        r: Int,
        b: Int,
        bottomInsetPx: Int,
        leftInsetPx: Int = 0,
        rightInsetPx: Int = 0,
        forceLayout: Boolean = false,
    ) {
        val padChanged = paddingLeft != leftInsetPx || paddingRight != rightInsetPx || paddingBottom != bottomInsetPx
        if (padChanged) {
            setPadding(leftInsetPx, 0, rightInsetPx, bottomInsetPx)
        }
        val changed = forceLayout || isLayoutRequested || padChanged || frameL != l || frameT != t || frameR != r || frameB != b ||
            width != (r - l) || height != (b - t) || left != l || top != t || right != r || bottom != b
        frameL = l; frameT = t; frameR = r; frameB = b
        if (changed) layoutSelfNow()
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        desiredHeightPx = max(0, b - t)
        if (pinnedToRoot) return
        val changed = frameL != l || frameT != t || frameR != r || frameB != b ||
            width != (r - l) || height != (b - t)
        frameL = l; frameT = t; frameR = r; frameB = b
        if (changed) layoutSelfNow()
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
        val bgAlpha = (bgArgb ushr 24) and 0xFF
        if (bgAlpha != 0) setBackgroundColor(bgArgb)
        if (alpha != opacity) alpha = opacity
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
    }
}

/**
 * Overlay modal/dialog container (`VIEW_KIND_MODAL`) with backdrop scrim tap dismiss.
 */
class BakeModalView(context: Context) : BakeView(context) {
    private val density = context.resources.displayMetrics.density
    private var onDismissListener: (() -> Unit)? = null
    internal var lightDismissEnabled: Boolean = false

    init {
        translationZ = 24f * density
    }

    fun setDismissHandler(listener: (() -> Unit)?) {
        onDismissListener = listener
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (lightDismissEnabled && event.actionMasked == MotionEvent.ACTION_UP) {
            val x = event.x
            val y = event.y
            var hitChild = false
            for (i in 0 until childCount) {
                val c = getChildAt(i)
                if (c.visibility == VISIBLE && x >= c.left && x <= c.right && y >= c.top && y <= c.bottom) {
                    hitChild = true
                    break
                }
            }
            if (!hitChild) {
                onDismissListener?.invoke()
                return true
            }
        }
        // A blocking background needs the terminal event even without a clickable child.
        return super.onTouchEvent(event) || !BakePointerPassThrough.isPassThrough(this)
    }
}
