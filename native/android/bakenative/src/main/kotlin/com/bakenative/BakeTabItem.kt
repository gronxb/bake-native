package com.bakenative

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import org.json.JSONObject

/** A Material navigation item. Reuse its views so badge and selection changes keep focus. */
internal class BakeTabItem(context: Context) : FrameLayout(context) {
    private val density get() = resources.displayMetrics.density
    private fun dp(value: Int) = (value * density).toInt()
    private val icon = ImageView(context).apply { scaleType = ImageView.ScaleType.CENTER }
    private val label = TextView(context).apply {
        textSize = 12f
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        gravity = Gravity.CENTER
        maxLines = 1
    }
    private val badge = TextView(context).apply {
        textSize = 11f
        setTextColor(Color.WHITE)
        gravity = Gravity.CENTER
        minWidth = dp(16)
        setPadding(dp(4), 0, dp(4), 0)
        background = GradientDrawable().apply {
            cornerRadius = dp(8).toFloat()
            setColor(0xffb3261e.toInt())
        }
    }
    private val pill = GradientDrawable().apply { cornerRadius = dp(16).toFloat() }
    private var lastPath = ""

    init {
        isFocusable = true
        val ripple = TypedValue()
        if (context.theme.resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, ripple, true)) {
            foreground = context.getDrawable(ripple.resourceId)
        }
        val center = Gravity.CENTER_HORIZONTAL or Gravity.TOP
        icon.background = pill
        addView(icon, LayoutParams(dp(64), dp(32), center))
        addView(label, LayoutParams(MATCH_PARENT, WRAP_CONTENT, center).apply { topMargin = dp(48) })
        addView(badge, LayoutParams(WRAP_CONTENT, dp(16), center).apply {
            topMargin = dp(10)
            leftMargin = dp(24)
        })
    }

    fun bind(item: JSONObject, id: String, active: Boolean, labeled: Boolean, iconColor: Int, labelColor: Int, indicator: Int) {
        val path = if (active) item.optString("selectedIconPath").ifEmpty { item.optString("iconPath") }
            else item.optString("iconPath")
        if (path != lastPath) {
            icon.setImageDrawable(if (path.isEmpty()) null else BakePathIcon(path, Color.WHITE, density))
            lastPath = path
        }
        icon.setColorFilter(iconColor)
        pill.setColor(if (active) indicator else Color.TRANSPARENT)
        (icon.layoutParams as LayoutParams).topMargin = dp(if (labeled) 12 else 24)
        label.text = item.optString("title").ifEmpty { id }
        label.setTextColor(labelColor)
        label.visibility = if (labeled) VISIBLE else GONE
        badge.text = if (item.isNull("badge")) "" else item.optString("badge")
        badge.visibility = if (badge.text.isEmpty()) GONE else VISIBLE
        isEnabled = !item.optBoolean("disabled", false)
        alpha = if (isEnabled) 1f else 0.38f
        isSelected = active
        contentDescription = if (badge.text.isEmpty()) label.text else "${label.text}, ${badge.text}"
        tag = "tab-$id"
    }
}
