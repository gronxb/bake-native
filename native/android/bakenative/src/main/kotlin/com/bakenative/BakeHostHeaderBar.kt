package com.bakenative

import android.app.ActionBar
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toolbar
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToInt

internal fun parseHeaderCssColorOrNull(raw: String?): Int? {
    if (raw.isNullOrBlank()) return null
    val s = raw.trim()
    parseCssHexColorOrNull(s)?.let { return it }
    return try {
        Color.parseColor(s)
    } catch (_: Throwable) {
        null
    }
}

internal fun buildHeaderActionView(
    ctx: Context,
    item: JSONObject,
    tint: Int,
    density: Float,
    onItem: (String) -> Unit,
): View {
    val spec = parseHeaderActionSpec(item, tint, ::parseHeaderCssColorOrNull)
    val dPath = HeaderIcons.paths[spec.systemImage]

    val container = FrameLayout(ctx).apply {
        val sizePx = (44 * density).roundToInt()
        minimumWidth = sizePx
        minimumHeight = sizePx
        isEnabled = !spec.disabled
    }
    val button: View = if (dPath != null) {
        ImageButton(ctx).apply {
            setImageDrawable(BakePathIcon(dPath, spec.effectiveTint, density))
            contentDescription = spec.label
            setBackgroundColor(Color.TRANSPARENT)
            setPadding((10 * density).roundToInt(), (10 * density).roundToInt(), (10 * density).roundToInt(), (10 * density).roundToInt())
            val tv = TypedValue()
            if (ctx.theme.resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, tv, true) && tv.resourceId != 0) {
                foreground = ctx.getDrawable(tv.resourceId)
            }
        }
    } else {
        android.widget.Button(ctx, null, 0).apply {
            text = spec.label
            setTextColor(spec.effectiveTint)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = BakeTypefaceCache.get(500)
            gravity = Gravity.CENTER
            maxLines = 1
            setPadding((12 * density).roundToInt(), (8 * density).roundToInt(), (12 * density).roundToInt(), (8 * density).roundToInt())
            val tv = TypedValue()
            if (ctx.theme.resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, tv, true) && tv.resourceId != 0) {
                background = ctx.getDrawable(tv.resourceId)
            }
        }
    }
    button.isEnabled = !spec.disabled
    if (!spec.disabled) {
        button.setOnClickListener { onItem(spec.id) }
    }
    container.addView(
        button,
        FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.CENTER),
    )

    val badge = spec.badge
    if (badge != null) {
        container.addView(
            TextView(ctx).apply {
                text = badge
                setTextColor(Color.WHITE)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
                typeface = BakeTypefaceCache.get(700)
                gravity = Gravity.CENTER
                minWidth = (16 * density).roundToInt()
                setPadding((4 * density).roundToInt(), 0, (4 * density).roundToInt(), 0)
                background = GradientDrawable().apply {
                    setColor(Color.parseColor("#FF3B30"))
                    cornerRadius = 999f * density
                }
            },
            FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, (16 * density).roundToInt(), Gravity.TOP or Gravity.END).apply {
                topMargin = (4 * density).roundToInt()
                marginEnd = (4 * density).roundToInt()
            },
        )
    }
    return container
}

/**
 * Mirrors `<Header>` into the host Activity's ActionBar / Toolbar
 * so brownfield pushed screens never show duplicate bars.
 */
internal class BakeHostHeaderBar private constructor(
    private val bar: Bar,
    private val onItem: (String) -> Unit,
) {
    internal interface Bar {
        val context: Context
        var title: CharSequence?
        var subtitle: CharSequence?
        fun setActions(v: View?)
        fun setShown(shown: Boolean)
    }

    private val hostTitle = bar.title
    private val hostSubtitle = bar.subtitle
    private var lastApplied = false
    var hid = false
        private set
    private var lastTitle: String? = null
    private var lastSubtitle: String? = null
    private var lastItemsKey: String? = null
    private var lastShown: Boolean = true

    fun apply(
        present: Boolean,
        hidden: Boolean,
        transparent: Boolean,
        titleText: String,
        subtitleText: String?,
        tintColorStr: String?,
        leftItems: JSONArray?,
        rightItems: JSONArray?,
    ) {
        val state = computeHeaderBarState(
            present = present,
            hidden = hidden,
            transparent = transparent,
            titleText = titleText,
            subtitleText = subtitleText,
            hostTitle = hostTitle,
            tintColorStr = tintColorStr,
            leftItems = leftItems,
            rightItems = rightItems,
        )
        if (!lastApplied || state.needHide != hid) {
            bar.setShown(!state.needHide)
            hid = state.needHide
        }
        if (!lastApplied || state.effectiveTitle != lastTitle) {
            bar.title = state.effectiveTitle
            lastTitle = state.effectiveTitle
        }
        if (!lastApplied || state.effectiveSubtitle != lastSubtitle) {
            bar.subtitle = state.effectiveSubtitle
            lastSubtitle = state.effectiveSubtitle
        }
        if (!lastApplied || state.itemsKey != lastItemsKey || state.showHostBar != lastShown) {
            lastShown = state.showHostBar
            lastItemsKey = state.itemsKey
            if (!state.showHostBar) {
                bar.setActions(null)
            } else {
                bar.setActions(buildActionsRow(tintColorStr, leftItems, rightItems))
            }
        }
        lastApplied = true
    }

    fun restore() {
        if (!lastApplied) return
        bar.title = hostTitle
        bar.subtitle = hostSubtitle
        bar.setActions(null)
        if (hid) bar.setShown(true)
        hid = false
        lastApplied = false
        lastTitle = null
        lastSubtitle = null
        lastItemsKey = null
    }

    private fun buildActionsRow(tintColorStr: String?, leftItems: JSONArray?, rightItems: JSONArray?): View? {
        val leftLen = leftItems?.length() ?: 0
        val rightLen = rightItems?.length() ?: 0
        if (leftLen == 0 && rightLen == 0) return null
        val ctx = bar.context
        val d = ctx.resources.displayMetrics.density
        val tint = parseHeaderCssColorOrNull(tintColorStr) ?: attrColor(ctx, android.R.attr.textColorPrimary)
        val row = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        for (i in 0 until leftLen) {
            val item = leftItems?.optJSONObject(i) ?: continue
            row.addView(buildHeaderActionView(ctx, item, tint, d, onItem))
        }
        for (i in 0 until rightLen) {
            val item = rightItems?.optJSONObject(i) ?: continue
            row.addView(buildHeaderActionView(ctx, item, tint, d, onItem))
        }
        return row
    }

    companion object {
        fun find(view: View, toolbar: Toolbar?, onItem: (String) -> Unit): BakeHostHeaderBar? {
            val bar = toolbar?.let { ToolbarBar(it) } ?: activity(view.context)?.let { a ->
                a.actionBar?.takeIf { it.isShowing }?.let { PlatformBar(it) } ?: AppCompatBar.of(a)
            }
            return bar?.let { BakeHostHeaderBar(it, onItem) }
        }

        private fun activity(context: Context?): Activity? {
            var c = context
            while (c is ContextWrapper) {
                if (c is Activity) return c
                c = c.baseContext
            }
            return null
        }

        private fun attrColor(ctx: Context, attr: Int): Int {
            val tv = TypedValue()
            if (!ctx.theme.resolveAttribute(attr, tv, true)) return 0xFF1D1B20.toInt()
            return if (tv.resourceId != 0) ctx.getColorStateList(tv.resourceId).defaultColor else tv.data
        }
    }

    private class PlatformBar(private val ab: ActionBar) : Bar {
        private val showedCustom = ab.displayOptions and ActionBar.DISPLAY_SHOW_CUSTOM != 0
        private val hostCustom: View? = ab.customView
        override val context: Context get() = ab.themedContext
        override var title: CharSequence?
            get() = ab.title
            set(v) { ab.title = v }
        override var subtitle: CharSequence?
            get() = ab.subtitle
            set(v) { ab.subtitle = v }

        override fun setActions(v: View?) {
            if (v == null) {
                ab.customView = hostCustom
                ab.setDisplayShowCustomEnabled(showedCustom)
                return
            }
            ab.setCustomView(
                v,
                ActionBar.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    Gravity.END or Gravity.CENTER_VERTICAL,
                ),
            )
            ab.setDisplayShowCustomEnabled(true)
        }

        override fun setShown(shown: Boolean) {
            if (shown) ab.show() else ab.hide()
        }
    }

    private class ToolbarBar(private val tb: Toolbar) : Bar {
        private var added: View? = null
        override val context: Context get() = tb.context
        override var title: CharSequence?
            get() = tb.title
            set(v) { tb.title = v }
        override var subtitle: CharSequence?
            get() = tb.subtitle
            set(v) { tb.subtitle = v }

        override fun setActions(v: View?) {
            added?.let { tb.removeView(it) }
            added = v
            if (v != null) {
                tb.addView(
                    v,
                    Toolbar.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        Gravity.END or Gravity.CENTER_VERTICAL,
                    ),
                )
            }
        }

        override fun setShown(shown: Boolean) {
            tb.visibility = if (shown) View.VISIBLE else View.GONE
        }
    }

    private class AppCompatBar(private val ab: Any) : Bar {
        private val cls = ab.javaClass
        private fun call(name: String, vararg args: Pair<Class<*>, Any?>): Any? =
            cls.getMethod(name, *args.map { it.first }.toTypedArray()).invoke(ab, *args.map { it.second }.toTypedArray())

        private val showedCustom = ((call("getDisplayOptions") as? Int) ?: 0) and ActionBar.DISPLAY_SHOW_CUSTOM != 0
        private val hostCustom = call("getCustomView") as View?
        override val context: Context get() = call("getThemedContext") as Context
        override var title: CharSequence?
            get() = call("getTitle") as CharSequence?
            set(v) { call("setTitle", CharSequence::class.java to v) }
        override var subtitle: CharSequence?
            get() = call("getSubtitle") as CharSequence?
            set(v) { call("setSubtitle", CharSequence::class.java to v) }

        override fun setActions(v: View?) {
            if (v == null) {
                call("setCustomView", View::class.java to hostCustom)
                call("setDisplayShowCustomEnabled", Boolean::class.javaPrimitiveType!! to showedCustom)
                return
            }
            val lpClass = Class.forName("androidx.appcompat.app.ActionBar\$LayoutParams")
            val lp = lpClass.getConstructor(Int::class.javaPrimitiveType, Int::class.javaPrimitiveType, Int::class.javaPrimitiveType)
                .newInstance(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.END or Gravity.CENTER_VERTICAL)
            call("setCustomView", View::class.java to v, lpClass to lp)
            call("setDisplayShowCustomEnabled", Boolean::class.javaPrimitiveType!! to true)
        }

        override fun setShown(shown: Boolean) {
            call(if (shown) "show" else "hide")
        }

        companion object {
            fun of(a: Activity): AppCompatBar? = runCatching {
                val ab = a.javaClass.getMethod("getSupportActionBar").invoke(a) ?: return null
                if (ab.javaClass.getMethod("isShowing").invoke(ab) != true) return null
                AppCompatBar(ab)
            }.getOrNull()
        }
    }
}
