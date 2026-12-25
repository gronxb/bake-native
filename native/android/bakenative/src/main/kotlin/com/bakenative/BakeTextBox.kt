package com.bakenative

import android.content.Context
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo

/**
 * The view of a text with images in its lines (`CUSTOM_TYPE_TEXT_WITH_IMAGES`): Android's text view holds no children.
 * The box has the frame, the background, the opacity and the clip, as any box. [label] fills it, is always its first
 * child and draws the words. The views of the images follow it in the order of the core. For everybody else, a screen
 * reader too, the box is the text. A text without an image is a [BakeText] alone.
 */
internal class BakeTextBox(context: Context) : BakeView(context) {
    val label = BakeText(context).apply { importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO }

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        // The box takes the touches on the words. A label that took them would stop those that `pointer-events: none`
        // on the text lets through to the views behind it.
        BakePointerPassThrough.set(label, true)
        addView(label)
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        super.applyFrame(l, t, r, b)
        label.applyFrame(0, 0, r - l, b - t)
    }

    // The label keeps the name, for it follows the words where the app gives none.
    override fun getContentDescription(): CharSequence? = label.contentDescription

    override fun setContentDescription(contentDescription: CharSequence?) {
        label.contentDescription = contentDescription
    }

    override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        label.tellWords(info)
    }

    /** The name of the text has those of its images. [InlineTextProvider] tells the ones to press. */
    override fun addChildrenForAccessibility(outChildren: ArrayList<View>) = Unit
}

/** The view that draws the words, when this is the view of a text. */
internal val View.bakeText: BakeText?
    get() = this as? BakeText ?: (this as? BakeTextBox)?.label
