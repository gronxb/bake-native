package com.bakenative

import android.app.Activity
import android.graphics.Rect
import android.view.accessibility.AccessibilityNodeProvider
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "xhdpi")
class InlineTextProviderTest {
    @Test
    fun virtualRunsTrackParagraphLocationAndSurviveHostMetadataChanges() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val host = BakeViewHost(activity, { _, _, _, _ -> }, {}, { _, _ -> }, { _, _, _, _, _ -> })
        val paragraph = BakeText(activity)
        activity.setContentView(paragraph)
        paragraph.applyFrame(10, 20, 310, 120)
        host.setCustomPayload(paragraph, 0, """{"children":[
            {"role":"text","name":"Old","testId":"price","rect":[3,4,20,12]},
            {"role":"text","name":"New","testId":"sale","rect":[23,4,24,12]}
        ]}""")
        host.setA11y(paragraph, 0, 0, 0, "Prices", "", "prices")
        val provider = checkNotNull(paragraph.accessibilityNodeProvider)
        val parent = checkNotNull(provider.createAccessibilityNodeInfo(AccessibilityNodeProvider.HOST_VIEW_ID))
        assertEquals(2, parent.childCount)
        assertEquals("prices", parent.viewIdResourceName)
        for (top in listOf(20, 50)) {
            paragraph.applyFrame(10, top, 310, top + 100)
            val run = checkNotNull(provider.createAccessibilityNodeInfo(1))
            assertEquals("sale", run.viewIdResourceName)
            assertEquals("New", run.text)
            val origin = IntArray(2)
            paragraph.getLocationOnScreen(origin)
            val bounds = Rect()
            run.getBoundsInScreen(bounds)
            assertEquals(Rect(46, 8, 94, 32).apply { offset(origin[0], origin[1]) }, bounds)
        }
        host.setCustomPayload(paragraph, 0, "")
        assertNull(paragraph.accessibilityNodeProvider)
    }
}
