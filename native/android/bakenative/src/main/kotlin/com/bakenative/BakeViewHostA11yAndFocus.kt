package com.bakenative

import android.content.Context
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.accessibility.AccessibilityNodeInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText

internal fun BakeViewHost.setA11yImpl(
    view: View,
    role: Int,
    headingLevel: Int,
    flags: Int,
    label: String,
    value: String,
    testId: String,
    hint: String = "",
) {
    val config = computeA11yViewConfig(
        role = role,
        headingLevel = headingLevel,
        flags = flags,
        label = label,
        testId = testId,
        isBakeText = view is BakeText,
        isViewGroup = view is ViewGroup,
        childCount = if (view is ViewGroup) view.childCount else 0,
        bakeTextValue = if (view is BakeText) view.textValue else null,
    )

    if (config.trackTextRoleContainerMeta) {
        textRoleContainerMeta[view] = config.keepImportantWithoutTextRole
    } else {
        textRoleContainerMeta.remove(view)
    }

    view.importantForAccessibility = when (config.importance) {
        A11yImportance.NO_HIDE_DESCENDANTS -> View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        A11yImportance.YES -> View.IMPORTANT_FOR_ACCESSIBILITY_YES
        A11yImportance.AUTO -> View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
    }

    if (testId.isNotEmpty()) {
        view.tag = testId
    }
    if (view is BakeText) {
        view.explicitA11yLabel = config.explicitTextLabel
    }
    // A modal window announces its title on entry. Repeating it as a group
    // description competes with the visible title and the listbox it labels.
    val pane = view is BakeModalView && Build.VERSION.SDK_INT >= 28
    if (pane) view.accessibilityPaneTitle = config.contentDescription
    view.contentDescription = if (pane) null else config.contentDescription

    view.accessibilityDelegate = object : View.AccessibilityDelegate() {
        override fun getAccessibilityNodeProvider(host: View) =
            (host as? BakeText)?.inlineProvider ?: super.getAccessibilityNodeProvider(host)

        override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfo) {
            super.onInitializeAccessibilityNodeInfo(host, info)
            if (pane) info.paneTitle = host.accessibilityPaneTitle
            if (hint.isNotEmpty()) info.hintText = hint
            if (host !is BakeView) restoreOverflowBounds(host, info)
            val update = computeA11yNodeInfoUpdate(
                config = config,
                role = role,
                label = label,
                value = value,
                testId = testId,
                isBakeText = host is BakeText,
                isViewGroup = host is ViewGroup,
                childCountNow = if (host is ViewGroup) host.childCount else 0,
                isEditText = host is EditText,
                headingHoldsControlNow = config.isHeading && headingHoldsControl(host),
                existingTextEmpty = info.text.isNullOrEmpty(),
                existingStateDescriptionEmpty = if (Build.VERSION.SDK_INT >= 30) {
                    info.stateDescription.isNullOrEmpty()
                } else {
                    true
                },
                sdkInt = Build.VERSION.SDK_INT,
            )
            // A heading that holds a control (an accordion's trigger: <h3><button>) is a heading
            // around that control, as in Chromium, not one text element whose name swallows it:
            // it keeps the heading flag and leaves the name to the control.
            if (update.suppressHeadingWrapper) {
                info.contentDescription = null
                info.text = null
                if (Build.VERSION.SDK_INT >= 28) info.isHeading = true
                info.isEnabled = update.isEnabled
                return
            }
            if (update.className != null) {
                info.className = update.className
            }
            if (update.roleDescription != null) {
                info.extras.putCharSequence("AccessibilityNodeInfo.roleDescription", update.roleDescription)
            }
            val title = if (config.effectiveRole == 44 && label.isNotEmpty()) precedingTitle(host, label) else null
            if (title != null) {
                // Let TalkBack follow the visible label instead of reading it twice.
                info.contentDescription = null
                @Suppress("DEPRECATION")
                info.setLabeledBy(title)
            } else if (!pane && update.contentDescription != null) {
                info.contentDescription = update.contentDescription
            }
            if (update.mirrorText != null) {
                info.text = update.mirrorText
            }
            if (update.stateDescription != null && Build.VERSION.SDK_INT >= 30) {
                info.stateDescription = update.stateDescription
            } else if (update.fallbackTextFromValue != null) {
                info.text = update.fallbackTextFromValue
            }
            if (update.viewIdResourceName != null) {
                info.viewIdResourceName = update.viewIdResourceName
            }
            if (update.setCheckable) {
                info.isCheckable = true
                @Suppress("DEPRECATION")
                info.isChecked = (host as? BakeControlView)?.isControlChecked ?: update.isChecked
            }
            if (update.isSelected) {
                info.isSelected = true
            }
            info.isEnabled = update.isEnabled
            if (update.isClickable) {
                info.isClickable = true
            }
            if (Build.VERSION.SDK_INT >= 28 && update.isHeading) {
                info.isHeading = true
            }
        }
    }
}

/** A listbox can share its name with an adjacent title, including a wrapped text node. */
private fun precedingTitle(host: View, label: String): BakeText? {
    val group = host.parent as? ViewGroup ?: return null
    for (i in group.indexOfChild(host) - 1 downTo 0) {
        var child = group.getChildAt(i)
        while (child is BakeView && child.childCount == 1 && !child.isClickable) child = child.getChildAt(0)
        if (child is BakeText && child.isShown && child.textValue == label) return child
    }
    return null
}

/** Whether a heading's subtree holds a control assistive technology presses (a button, a link). */
internal fun headingHoldsControl(host: View): Boolean {
    if (host !is ViewGroup) return false
    for (i in 0 until host.childCount) {
        val child = host.getChildAt(i)
        if (child.visibility != View.VISIBLE) continue
        if (child.isClickable || headingHoldsControl(child)) return true
    }
    return false
}

/**
 * A button or other non-text element the page focused (`element.focus()`) takes focus in touch
 * mode only while it holds it. Android spends a tap on a view that is focusable in touch mode
 * but not focused on giving it focus, with no click (`View.onTouchEvent`); on the web a press
 * always clicks. A view loses focus without the page asking (moved into a dialog's window,
 * another view took it), so it stops being focusable in touch mode then, or at once when it
 * could not take focus.
 */
internal class TouchFocusCleanupListener(
    private val previous: View.OnFocusChangeListener?,
) : View.OnFocusChangeListener {
    override fun onFocusChange(v: View, hasFocus: Boolean) {
        if (!hasFocus) {
            if (v.onFocusChangeListener === this) {
                v.onFocusChangeListener = previous
            }
            v.isFocusableInTouchMode = false
        }
        previous?.onFocusChange(v, hasFocus)
    }
}

internal fun keepTapsAfterFocus(view: View, took: Boolean) {
    if (!took) {
        view.isFocusableInTouchMode = false
        return
    }
    if (view.onFocusChangeListener is TouchFocusCleanupListener) return
    view.onFocusChangeListener = TouchFocusCleanupListener(view.onFocusChangeListener)
}

internal fun takeFocus(view: View): Boolean {
    view.isFocusable = true
    view.isFocusableInTouchMode = true
    val took = view.requestFocus()
    if (view !is EditText) keepTapsAfterFocus(view, took)
    return took
}

/**
 * Runs [action] once [field], focused in [askedIn], can have the keyboard. A field that moved into
 * a dialog since then waits: Android ignores a request from a window without the window focus.
 */
private fun postWhenKeyboardCanOpen(field: View, askedIn: View, action: () -> Unit) {
    fun openNow() {
        if (field.isFocused && field.isShown) action()
    }
    field.post {
        if (field.rootView === askedIn || field.hasWindowFocus()) {
            openNow()
            return@post
        }
        val observer = field.viewTreeObserver
        observer.addOnWindowFocusChangeListener(object : ViewTreeObserver.OnWindowFocusChangeListener {
            override fun onWindowFocusChanged(hasFocus: Boolean) {
                if (!hasFocus) return
                if (observer.isAlive) observer.removeOnWindowFocusChangeListener(this)
                // The input method learns of the new window right after this call.
                field.post { openNow() }
            }
        })
    }
}

internal fun BakeViewHost.setFocusImpl(view: View, focused: Boolean) {
    // Before Android's focus changes: a field reports that at once, and the app may answer with a modal.
    BakeCoreFocus.set(this, view, focused)
    val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
    if (focused) {
        // A tapped EditText already started its IME request. The focus echo
        // from the document must not start another show during that animation.
        if (view is EditText && view.isFocused) return
        val askedIn = view.rootView
        val took = takeFocus(view)
        if (view is EditText && took) {
            postWhenKeyboardCanOpen(view, askedIn) {
                @Suppress("DEPRECATION")
                imm?.showSoftInput(view, InputMethodManager.SHOW_IMPLICIT)
            }
        }
    } else {
        val root = view.rootView
        val token = view.windowToken
        view.clearFocus()
        // Focus transfers send blur and focus in the same turn. Keep the IME
        // attached if the next field has taken focus by the end of that turn.
        if (token == null) return
        mainHandler.post {
            if (root.findFocus() !is EditText) {
                imm?.hideSoftInputFromWindow(token, 0)
            }
        }
    }
}
