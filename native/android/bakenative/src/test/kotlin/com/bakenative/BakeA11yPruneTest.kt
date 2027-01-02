package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Generic views that expose nothing stay out of the accessibility tree, as in Chromium. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeA11yPruneTest {
    private val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()

    private fun host() = BakeViewHost(
        context = activity,
        onDispatchEvent = { _, _, _, _ -> },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )

    private fun plain(vararg children: View) = BakeView(activity).also { v -> children.forEach { v.addView(it) } }

    private fun text(label: String) = BakeText(activity).also { it.contentDescription = label }

    @Test
    fun plainEmptyViewsAreInertAndAnythingAccessibleIsKept() {
        assertTrue(BakeA11yPrune.isInert(plain()))
        assertTrue(BakeA11yPrune.isInert(plain(plain(), plain(plain()))))
        assertFalse(BakeA11yPrune.isInert(text("Hello")))
        assertFalse(BakeA11yPrune.isInert(plain(plain(text("Inside")))))
        assertFalse(BakeA11yPrune.isInert(BakeScroll(activity)))
        assertFalse(BakeA11yPrune.isInert(BakeImageView(activity)))
        assertFalse(BakeA11yPrune.isInert(FrameLayout(activity)))
        assertFalse(BakeA11yPrune.isInert(plain().also { it.tag = "stage" }))
        assertFalse(BakeA11yPrune.isInert(plain().also { it.contentDescription = "Avatar" }))
        assertFalse(BakeA11yPrune.isInert(plain().also { it.isClickable = true }))
        assertFalse(BakeA11yPrune.isInert(plain().also { it.isLongClickable = true }))
        assertFalse(BakeA11yPrune.isInert(plain().also { it.isFocusable = true }))
        assertFalse(BakeA11yPrune.isInert(plain().also { it.setOnTouchListener { _, _ -> false } }))
        assertFalse(BakeA11yPrune.isInert(plain().also { it.accessibilityDelegate = View.AccessibilityDelegate() }))
        assertFalse(BakeA11yPrune.isInert(plain().also { it.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE }))
        assertFalse(BakeA11yPrune.isInert(plain().also { it.accessibilityPaneTitle = "Dialog" }))
        assertFalse(BakeA11yPrune.isInert(plain().also { it.stateDescription = "expanded" }))
        // A view the page gave a role or name through the host.
        assertFalse(BakeA11yPrune.isInert(plain().also { host().setA11y(it, 5, 0, 0, "", "", "") }))
        assertFalse(BakeA11yPrune.isInert(plain().also { host().setA11y(it, 0, 0, 0, "Logo", "", "") }))
        // A child that is not visible is never listed, so it does not keep its parent.
        assertTrue(BakeA11yPrune.isInert(plain(text("Gone").also { it.visibility = View.GONE })))
    }

    /** The core clears a name with an empty record: the box is then as one that never had a name. */
    @Test
    fun aBoxThatLosesItsNameLeavesTheTreeAgain() {
        val host = host()
        val box = plain()
        val never = plain()
        for (round in 1..2) {
            host.setA11y(box, 0, 0, 0, "Logo", "", "")
            assertFalse("round $round", BakeA11yPrune.isInert(box))
            assertEquals("Logo", box.createAccessibilityNodeInfo().contentDescription)
            host.setA11y(box, 0, 0, 0, "", "", "")
            assertTrue("round $round", BakeA11yPrune.isInert(box))
            val (info, plainInfo) = box.createAccessibilityNodeInfo() to never.createAccessibilityNodeInfo()
            assertEquals(plainInfo.contentDescription, info.contentDescription)
            assertEquals(plainInfo.isEnabled, info.isEnabled)
            assertEquals(plainInfo.isClickable, info.isClickable)
        }
        // One thing to tell is enough to stay: here only a value, a state or a role.
        host.setA11y(box, 0, 0, 0, "", "3 of 5", "")
        assertFalse(BakeA11yPrune.isInert(box))
        host.setA11y(box, 0, 0, A11Y_DISABLED, "", "", "")
        assertFalse(BakeA11yPrune.isInert(box))
        assertFalse(box.createAccessibilityNodeInfo().isEnabled)
        host.setA11y(box, 5, 0, 0, "", "", "")
        assertFalse(BakeA11yPrune.isInert(box))
    }

    @Test
    fun dropInertKeepsOrderAndOnlyTouchesTheAddedRange() {
        val before = plain()
        val tile = plain()
        val label = text("Label")
        val button = plain().also { it.isClickable = true }
        val list = arrayListOf<View>(before, tile, label, plain(), button)
        BakeA11yPrune.dropInert(list, 1)
        assertEquals(listOf<View>(before, label, button), list)
    }

    @Test
    fun aServiceThatAsksForEveryViewGetsNoInertTiles() {
        val stage = plain().also { it.tag = "stage" }
        val tiles = List(50) { plain() }
        tiles.forEach { stage.addView(it) }
        val hint = text("Drag to part the tiles")
        val wrapped = plain(text("Wrapped"))
        stage.addView(hint)
        stage.addView(wrapped)
        val root = FrameLayout(activity).also { it.addView(stage) }
        activity.setContentView(root)
        shadowOf(Looper.getMainLooper()).idle()
        root.layout(0, 0, 400, 800)

        // Calibration: a framework container lists every child when not-important views are asked for.
        val control = FrameLayout(activity).also { c -> repeat(3) { c.addView(View(activity)) } }
        root.addView(control)
        includeNotImportantViews(stage, true)
        assertEquals(3, childrenForAccessibility(control).size)

        assertEquals(setOf<View>(hint, wrapped), childrenForAccessibility(stage).toSet())

        // Without that request Android itself leaves the plain views out and keeps the text.
        includeNotImportantViews(stage, false)
        assertEquals(setOf(hint, wrapped.getChildAt(0)), childrenForAccessibility(stage).toSet())
    }

    // Android orders these by position; every view here sits at 0,0, so compare sets.
    private fun childrenForAccessibility(view: ViewGroup) = ArrayList<View>().also { view.addChildrenForAccessibility(it) }

    /** Sets the flag a service such as UI Automator sets on a window when it asks for every view. */
    private fun includeNotImportantViews(view: View, on: Boolean) {
        val flag = listOf("FLAG_SERVICE_REQUESTS_INCLUDE_NOT_IMPORTANT_VIEWS", "FLAG_INCLUDE_NOT_IMPORTANT_VIEWS")
            .firstNotNullOf { name ->
                runCatching { AccessibilityNodeInfo::class.java.getDeclaredField(name).getInt(null) }.getOrNull()
            }
        val attachInfo = View::class.java.getDeclaredField("mAttachInfo").apply { isAccessible = true }.get(view)!!
        val field = attachInfo.javaClass.getDeclaredField("mAccessibilityFetchFlags").apply { isAccessible = true }
        val flags = field.getInt(attachInfo)
        field.setInt(attachInfo, if (on) flags or flag else flags and flag.inv())
    }
}
