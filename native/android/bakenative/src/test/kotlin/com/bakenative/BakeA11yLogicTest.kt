package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeA11yLogicTest {
    @Test
    fun mapA11yClassNameCoversKnownAndUnknownRoles() {
        assertEquals("android.widget.Button", mapA11yClassName(1))
        assertEquals("android.widget.Button", mapA11yClassName(2))
        assertEquals("android.widget.TextView", mapA11yClassName(3))
        assertEquals("android.widget.TextView", mapA11yClassName(4))
        assertEquals("android.widget.ImageView", mapA11yClassName(5))
        assertEquals("android.widget.EditText", mapA11yClassName(6))
        assertEquals("android.widget.EditText", mapA11yClassName(47))
        assertEquals("android.widget.CheckBox", mapA11yClassName(7))
        assertEquals("android.widget.Switch", mapA11yClassName(8))
        assertEquals("android.widget.RadioButton", mapA11yClassName(9))
        assertEquals("android.widget.SeekBar", mapA11yClassName(10))
        assertEquals("android.widget.Spinner", mapA11yClassName(11))
        assertEquals("android.widget.ProgressBar", mapA11yClassName(12))
        assertEquals("android.widget.ProgressBar", mapA11yClassName(46))
        assertEquals("android.widget.ListView", mapA11yClassName(13))
        assertEquals("android.widget.Button", mapA11yClassName(22))
        assertEquals("android.widget.TabWidget", mapA11yClassName(23))
        assertEquals("android.view.Menu", mapA11yClassName(25))
        assertEquals("android.view.MenuItem", mapA11yClassName(26))
        assertEquals("android.view.MenuItem", mapA11yClassName(48))
        assertEquals("android.view.MenuItem", mapA11yClassName(49))
        assertEquals("android.widget.ScrollView", mapA11yClassName(30))
        assertEquals("android.widget.RadioGroup", mapA11yClassName(36))
        assertEquals("android.widget.Toolbar", mapA11yClassName(37))
        assertEquals("android.widget.Button", mapA11yClassName(43))
        assertEquals("android.widget.NumberPicker", mapA11yClassName(45))
        assertEquals("android.widget.MenuBar", mapA11yClassName(56))
        assertEquals("android.widget.Button", mapA11yClassName(57))
        assertEquals("android.widget.Button", mapA11yClassName(60))
        assertNull(mapA11yClassName(0))
        assertNull(mapA11yClassName(999))
    }

    @Test
    fun mapA11yRoleDescriptionCoversMenuAlertRadioToolbarAndUnknown() {
        assertEquals("menu", mapA11yRoleDescription(25))
        assertEquals("menu item", mapA11yRoleDescription(26))
        assertEquals("menu item", mapA11yRoleDescription(48))
        assertEquals("menu item", mapA11yRoleDescription(49))
        assertEquals("alert", mapA11yRoleDescription(33))
        assertEquals("radio group", mapA11yRoleDescription(36))
        assertEquals("tool bar", mapA11yRoleDescription(37))
        assertEquals("menu bar", mapA11yRoleDescription(56))
        assertNull(mapA11yRoleDescription(1))
        assertNull(mapA11yRoleDescription(0))
    }

    @Test
    fun shouldMirrorLabelToTextMatchesInteractiveAndTextRolesOnly() {
        for (role in listOf(1, 2, 3, 4, 22, 26, 43, 48, 49)) {
            assertTrue("expected mirror for role $role", shouldMirrorLabelToText(role))
        }
        for (role in listOf(0, 5, 6, 7, 8, 10, 13, 25, 30, 33)) {
            assertFalse("did not expect mirror for role $role", shouldMirrorLabelToText(role))
        }
    }

    @Test
    fun computeA11yViewConfigHandlesNonLeafTextContainerAndHiddenState() {
        val nonLeaf = computeA11yViewConfig(
            role = 3,
            headingLevel = 0,
            flags = 0,
            label = "Combined text",
            testId = "",
            isBakeText = false,
            isViewGroup = true,
            childCount = 2,
            bakeTextValue = null,
        )
        assertTrue(nonLeaf.isNonLeafTextRole)
        assertEquals(0, nonLeaf.effectiveRole)
        assertEquals(A11yImportance.AUTO, nonLeaf.importance)
        assertNull(nonLeaf.contentDescription)
        assertNull(nonLeaf.mappedClassName)
        assertFalse(nonLeaf.trackTextRoleContainerMeta)

        val emptyContainer = computeA11yViewConfig(
            role = 3,
            headingLevel = 0,
            flags = A11Y_CLICKABLE,
            label = "Leaf text",
            testId = "",
            isBakeText = false,
            isViewGroup = true,
            childCount = 0,
            bakeTextValue = null,
        )
        assertFalse(emptyContainer.isNonLeafTextRole)
        assertEquals(3, emptyContainer.effectiveRole)
        assertTrue(emptyContainer.trackTextRoleContainerMeta)
        assertTrue(emptyContainer.keepImportantWithoutTextRole)
        assertEquals(A11yImportance.YES, emptyContainer.importance)
        assertEquals("Leaf text", emptyContainer.contentDescription)

        val hidden = computeA11yViewConfig(
            role = 1,
            headingLevel = 0,
            flags = A11Y_HIDDEN,
            label = "Secret",
            testId = "btn",
            isBakeText = false,
            isViewGroup = false,
            childCount = 0,
            bakeTextValue = null,
        )
        assertEquals(A11yImportance.NO_HIDE_DESCENDANTS, hidden.importance)
        assertFalse(hidden.trackTextRoleContainerMeta)
    }

    @Test
    fun computeA11yViewConfigFallsBackToBakeTextValueWhenLabelEmpty() {
        val config = computeA11yViewConfig(
            role = 0,
            headingLevel = 0,
            flags = 0,
            label = "",
            testId = "",
            isBakeText = true,
            isViewGroup = false,
            childCount = 0,
            bakeTextValue = "Hello world",
        )
        assertEquals(A11yImportance.YES, config.importance)
        assertNull(config.explicitTextLabel)
        assertEquals("Hello world", config.contentDescription)
    }

    @Test
    fun computeA11yNodeInfoUpdateSuppressesHeadingHoldingControl() {
        val config = computeA11yViewConfig(
            role = 4,
            headingLevel = 3,
            flags = A11Y_DISABLED,
            label = "Accordion title",
            testId = "hdr",
            isBakeText = false,
            isViewGroup = true,
            childCount = 1,
            bakeTextValue = null,
        )
        val update = computeA11yNodeInfoUpdate(
            config = config,
            role = 4,
            label = "Accordion title",
            value = "",
            testId = "hdr",
            isBakeText = false,
            isViewGroup = true,
            childCountNow = 1,
            isEditText = false,
            headingHoldsControlNow = true,
            existingTextEmpty = true,
            existingStateDescriptionEmpty = true,
            sdkInt = 34,
        )
        assertTrue(update.suppressHeadingWrapper)
        assertTrue(update.isHeading)
        assertFalse(update.isEnabled)
        assertNull(update.contentDescription)
        assertNull(update.mirrorText)
    }

    @Test
    fun computeA11yNodeInfoUpdateHandlesStateDescriptionExpandedAndPreApi30Fallback() {
        val buttonConfig = computeA11yViewConfig(
            role = 1,
            headingLevel = 0,
            flags = A11Y_CLICKABLE or A11Y_HAS_EXPANDED or A11Y_EXPANDED or A11Y_CHECKABLE or A11Y_CHECKED or A11Y_SELECTED,
            label = "Details",
            testId = "details-btn",
            isBakeText = false,
            isViewGroup = false,
            childCount = 0,
            bakeTextValue = null,
        )
        val api30 = computeA11yNodeInfoUpdate(
            config = buttonConfig,
            role = 1,
            label = "Details",
            value = "",
            testId = "details-btn",
            isBakeText = false,
            isViewGroup = false,
            childCountNow = 0,
            isEditText = false,
            headingHoldsControlNow = false,
            existingTextEmpty = true,
            existingStateDescriptionEmpty = true,
            sdkInt = 30,
        )
        assertFalse(api30.suppressHeadingWrapper)
        assertEquals("android.widget.Button", api30.className)
        assertEquals("Details", api30.contentDescription)
        assertEquals("Details", api30.mirrorText)
        assertEquals("expanded", api30.stateDescription)
        assertNull(api30.fallbackTextFromValue)
        assertEquals("details-btn", api30.viewIdResourceName)
        assertTrue(api30.setCheckable)
        assertTrue(api30.isChecked)
        assertTrue(api30.isSelected)
        assertTrue(api30.isClickable)
        assertTrue(api30.isEnabled)

        // Pre-API 30 falls back to info.text when text is still empty and value is non-empty.
        val sliderConfig = computeA11yViewConfig(
            role = 10,
            headingLevel = 0,
            flags = 0,
            label = "Volume",
            testId = "",
            isBakeText = false,
            isViewGroup = false,
            childCount = 0,
            bakeTextValue = null,
        )
        val api29 = computeA11yNodeInfoUpdate(
            config = sliderConfig,
            role = 10,
            label = "Volume",
            value = "50%",
            testId = "",
            isBakeText = false,
            isViewGroup = false,
            childCountNow = 0,
            isEditText = false,
            headingHoldsControlNow = false,
            existingTextEmpty = true,
            existingStateDescriptionEmpty = true,
            sdkInt = 29,
        )
        assertNull(api29.mirrorText)
        assertNull(api29.stateDescription)
        assertEquals("50%", api29.fallbackTextFromValue)

        // When mirrorText already filled info.text on API 29, value does NOT overwrite it.
        val mirroredApi29 = computeA11yNodeInfoUpdate(
            config = buttonConfig,
            role = 1,
            label = "Details",
            value = "extra",
            testId = "",
            isBakeText = false,
            isViewGroup = false,
            childCountNow = 0,
            isEditText = false,
            headingHoldsControlNow = false,
            existingTextEmpty = true,
            existingStateDescriptionEmpty = true,
            sdkInt = 29,
        )
        assertEquals("Details", mirroredApi29.mirrorText)
        assertNull(mirroredApi29.fallbackTextFromValue)

        // EditText never mirrors label to info.text.
        val editConfig = computeA11yViewConfig(
            role = 1,
            headingLevel = 0,
            flags = 0,
            label = "Search",
            testId = "",
            isBakeText = false,
            isViewGroup = false,
            childCount = 0,
            bakeTextValue = null,
        )
        val editUpdate = computeA11yNodeInfoUpdate(
            config = editConfig,
            role = 1,
            label = "Search",
            value = "",
            testId = "",
            isBakeText = false,
            isViewGroup = false,
            childCountNow = 0,
            isEditText = true,
            headingHoldsControlNow = false,
            existingTextEmpty = true,
            existingStateDescriptionEmpty = true,
            sdkInt = 34,
        )
        assertNull(editUpdate.mirrorText)
        assertEquals("Search", editUpdate.contentDescription)
    }
}
