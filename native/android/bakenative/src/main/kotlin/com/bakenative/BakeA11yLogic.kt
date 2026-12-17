package com.bakenative

internal enum class A11yImportance {
    AUTO,
    YES,
    NO_HIDE_DESCENDANTS,
}

internal data class A11yViewConfig(
    val effectiveRole: Int,
    val isHidden: Boolean,
    val isDisabled: Boolean,
    val isCheckable: Boolean,
    val isChecked: Boolean,
    val isSelected: Boolean,
    val isClickable: Boolean,
    val isHeading: Boolean,
    val hasExpanded: Boolean,
    val isExpanded: Boolean,
    val isNonLeafTextRole: Boolean,
    val keepImportantWithoutTextRole: Boolean,
    val trackTextRoleContainerMeta: Boolean,
    val importance: A11yImportance,
    val contentDescription: String?,
    val explicitTextLabel: String?,
    val mappedClassName: String?,
    val mappedRoleDescription: String?,
)

internal data class A11yNodeInfoUpdate(
    val suppressHeadingWrapper: Boolean,
    val className: String?,
    val roleDescription: String?,
    val contentDescription: String?,
    val mirrorText: String?,
    val stateDescription: String?,
    val fallbackTextFromValue: String?,
    val viewIdResourceName: String?,
    val setCheckable: Boolean,
    val isChecked: Boolean,
    val isSelected: Boolean,
    val isEnabled: Boolean,
    val isClickable: Boolean,
    val isHeading: Boolean,
)

internal fun mapA11yClassName(effectiveRole: Int): String? = when (effectiveRole) {
    1 -> "android.widget.Button"
    2 -> "android.widget.Button"
    3, 4 -> "android.widget.TextView"
    5 -> "android.widget.ImageView"
    6, 47 -> "android.widget.EditText"
    7 -> "android.widget.CheckBox"
    8 -> "android.widget.Switch"
    9 -> "android.widget.RadioButton"
    10 -> "android.widget.SeekBar"
    11 -> "android.widget.Spinner"
    12, 46 -> "android.widget.ProgressBar"
    13 -> "android.widget.ListView"
    22 -> "android.widget.Button"
    23 -> "android.widget.TabWidget"
    25 -> "android.view.Menu"
    26, 48, 49 -> "android.view.MenuItem"
    30 -> "android.widget.ScrollView"
    36 -> "android.widget.RadioGroup"
    37 -> "android.widget.Toolbar"
    43 -> "android.widget.Button"
    45 -> "android.widget.NumberPicker"
    56 -> "android.widget.MenuBar"
    57, 58, 59, 60 -> "android.widget.Button"
    else -> null
}

internal fun mapA11yRoleDescription(effectiveRole: Int): String? = when (effectiveRole) {
    25 -> "menu"
    26, 48, 49 -> "menu item"
    33 -> "alert"
    36 -> "radio group"
    37 -> "tool bar"
    56 -> "menu bar"
    else -> null
}

internal fun shouldMirrorLabelToText(effectiveRole: Int): Boolean {
    return effectiveRole == 1 || effectiveRole == 2 || effectiveRole == 3 || effectiveRole == 4 ||
        effectiveRole == 22 || effectiveRole == 26 || effectiveRole == 43 ||
        effectiveRole == 48 || effectiveRole == 49
}

internal fun computeA11yViewConfig(
    role: Int,
    headingLevel: Int,
    flags: Int,
    label: String,
    testId: String,
    isBakeText: Boolean,
    isViewGroup: Boolean,
    childCount: Int,
    bakeTextValue: String?,
): A11yViewConfig {
    val isHidden = (flags and A11Y_HIDDEN) != 0
    val isDisabled = (flags and A11Y_DISABLED) != 0
    val isCheckable = (flags and A11Y_CHECKABLE) != 0
    val isChecked = (flags and A11Y_CHECKED) != 0
    val isSelected = (flags and A11Y_SELECTED) != 0
    val isClickable = (flags and A11Y_CLICKABLE) != 0
    val isHeading = (flags and A11Y_HEADING) != 0 || headingLevel > 0
    val hasExpanded = (flags and A11Y_HAS_EXPANDED) != 0
    val isExpanded = (flags and A11Y_EXPANDED) != 0

    val isTextLeaf = isBakeText || (isViewGroup && childCount == 0)
    val isNonLeafTextRole = (role == 3) && !isTextLeaf
    val effectiveRole = if (isNonLeafTextRole) 0 else role
    val keepImportantWithoutTextRole = testId.isNotEmpty() || isClickable || isHeading || isCheckable
    val trackTextRoleContainerMeta = (role == 3) && !isHidden && isViewGroup && childCount == 0

    val importance = when {
        isHidden -> A11yImportance.NO_HIDE_DESCENDANTS
        effectiveRole != 0 || (!isNonLeafTextRole && label.isNotEmpty()) || keepImportantWithoutTextRole || isBakeText ->
            A11yImportance.YES
        else -> A11yImportance.AUTO
    }

    val contentDescription = when {
        label.isNotEmpty() && !isNonLeafTextRole -> label
        isBakeText -> bakeTextValue
        else -> null
    }

    return A11yViewConfig(
        effectiveRole = effectiveRole,
        isHidden = isHidden,
        isDisabled = isDisabled,
        isCheckable = isCheckable,
        isChecked = isChecked,
        isSelected = isSelected,
        isClickable = isClickable,
        isHeading = isHeading,
        hasExpanded = hasExpanded,
        isExpanded = isExpanded,
        isNonLeafTextRole = isNonLeafTextRole,
        keepImportantWithoutTextRole = keepImportantWithoutTextRole,
        trackTextRoleContainerMeta = trackTextRoleContainerMeta,
        importance = importance,
        contentDescription = contentDescription,
        explicitTextLabel = label.ifEmpty { null },
        mappedClassName = mapA11yClassName(effectiveRole),
        mappedRoleDescription = mapA11yRoleDescription(effectiveRole),
    )
}

internal fun computeA11yNodeInfoUpdate(
    config: A11yViewConfig,
    role: Int,
    label: String,
    value: String,
    testId: String,
    isBakeText: Boolean,
    isViewGroup: Boolean,
    childCountNow: Int,
    isEditText: Boolean,
    headingHoldsControlNow: Boolean,
    existingTextEmpty: Boolean,
    existingStateDescriptionEmpty: Boolean,
    sdkInt: Int,
): A11yNodeInfoUpdate {
    if (config.isHeading && headingHoldsControlNow) {
        return A11yNodeInfoUpdate(
            suppressHeadingWrapper = true,
            className = null,
            roleDescription = null,
            contentDescription = null,
            mirrorText = null,
            stateDescription = null,
            fallbackTextFromValue = null,
            viewIdResourceName = null,
            setCheckable = false,
            isChecked = false,
            isSelected = false,
            isEnabled = !config.isDisabled,
            isClickable = false,
            isHeading = sdkInt >= 28,
        )
    }

    val nonLeafTextNow = (role == 3) && !isBakeText && (!isViewGroup || childCountNow > 0)
    val className = if (!nonLeafTextNow) config.mappedClassName else null
    val roleDescription = if (!nonLeafTextNow) config.mappedRoleDescription else null
    val contentDescription = if (label.isNotEmpty() && !nonLeafTextNow) label else null
    val mirrorText = if (
        label.isNotEmpty() && !nonLeafTextNow && !isEditText && existingTextEmpty &&
        shouldMirrorLabelToText(config.effectiveRole)
    ) {
        label
    } else {
        null
    }

    val textEmptyAfterMirror = existingTextEmpty && mirrorText == null
    var stateDescription: String? = null
    var fallbackTextFromValue: String? = null
    if (value.isNotEmpty()) {
        if (sdkInt >= 30) {
            stateDescription = value
        } else if (textEmptyAfterMirror) {
            fallbackTextFromValue = value
        }
    } else if (config.hasExpanded && sdkInt >= 30 && existingStateDescriptionEmpty) {
        stateDescription = if (config.isExpanded) "expanded" else "collapsed"
    }

    return A11yNodeInfoUpdate(
        suppressHeadingWrapper = false,
        className = className,
        roleDescription = roleDescription,
        contentDescription = contentDescription,
        mirrorText = mirrorText,
        stateDescription = stateDescription,
        fallbackTextFromValue = fallbackTextFromValue,
        viewIdResourceName = testId.ifEmpty { null },
        setCheckable = config.isCheckable,
        isChecked = config.isChecked,
        isSelected = config.isSelected,
        isEnabled = !config.isDisabled,
        isClickable = config.isClickable,
        isHeading = sdkInt >= 28 && config.isHeading,
    )
}
