package com.bakenative

import android.graphics.Rect
import android.view.View
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeProvider
import org.json.JSONObject
import kotlin.math.roundToInt

internal fun BakeText.setInlineAccessibility(payload: String) {
    inlineProvider = if (payload.isEmpty()) null else InlineTextProvider(this, JSONObject(payload))
    // Paragraphs without their own accessible metadata may have no host delegate.
    if (inlineProvider != null && accessibilityDelegate == null) {
        accessibilityDelegate = object : View.AccessibilityDelegate() {
            override fun getAccessibilityNodeProvider(host: View) = inlineProvider
        }
    }
    sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED)
}

/** Runs have no Android views. Keep their CSS frames local until a service asks for screen bounds. */
internal class InlineTextProvider(private val paragraph: BakeText, tree: JSONObject) : AccessibilityNodeProvider() {
    private val runs = mutableListOf<JSONObject>()

    init {
        fun collect(node: JSONObject) {
            val children = node.optJSONArray("children") ?: return
            for (i in 0 until children.length()) {
                val child = children.getJSONObject(i)
                if (child.has("testId") || child.getString("role") !in listOf("generic", "text")) runs.add(child)
                collect(child)
            }
        }
        collect(tree)
    }

    @Suppress("DEPRECATION")
    override fun createAccessibilityNodeInfo(virtualViewId: Int): AccessibilityNodeInfo? {
        if (virtualViewId == HOST_VIEW_ID) {
            return AccessibilityNodeInfo.obtain(paragraph).apply {
                paragraph.onInitializeAccessibilityNodeInfo(this)
                for (i in runs.indices) addChild(paragraph, i)
            }
        }
        val run = runs.getOrNull(virtualViewId) ?: return null
        val rect = run.getJSONArray("rect")
        val x = rect.getDouble(0)
        val y = rect.getDouble(1)
        fun px(dp: Double) = (dp * paragraph.density).roundToInt()
        val bounds = Rect(px(x), px(y), px(x + rect.getDouble(2)), px(y + rect.getDouble(3)))
        return AccessibilityNodeInfo.obtain().apply {
            setSource(paragraph, virtualViewId)
            setParent(paragraph)
            packageName = paragraph.context.packageName
            className = if (run.getString("role") == "button") "android.widget.Button" else "android.widget.TextView"
            text = run.optString("name")
            viewIdResourceName = run.optString("testId").ifEmpty { null }
            isEnabled = paragraph.isEnabled && run.optJSONObject("states")?.optBoolean("disabled") != true
            val visible = Rect()
            isVisibleToUser = paragraph.isShown && paragraph.getLocalVisibleRect(visible) && Rect.intersects(bounds, visible)
            setBoundsInParent(bounds)
            val location = IntArray(2)
            paragraph.getLocationOnScreen(location)
            bounds.offset(location[0], location[1])
            setBoundsInScreen(bounds)
        }
    }
}
