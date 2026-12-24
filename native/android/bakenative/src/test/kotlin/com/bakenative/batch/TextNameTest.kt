package com.bakenative.batch

import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import com.bakenative.BakeText
import com.bakenative.BakeView
import com.bakenative.BakeViewHost
import com.bakenative.measureAllocatedBytes
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * What TalkBack is told follows the text on the screen, whatever the size of its box (#879).
 * Rust's text_names_match_the_android_fixture builds the page and checks the wire data.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class TextNameTest {
    private val root = BakeView(RuntimeEnvironment.getApplication())
    private val host = BakeViewHost(
        context = root.context,
        onDispatchEvent = { _, _, _, _ -> },
        onSetScrollOffset = { _, _, _ -> },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
        onNativeCommit = {},
    ).also { it.rootViewProvider = { root } }

    private fun told(view: View): String {
        assertTrue(view.isImportantForAccessibility)
        val info = AccessibilityNodeInfo.obtain()
        view.onInitializeAccessibilityNodeInfo(info)
        return (info.contentDescription ?: "").toString()
    }

    @Test
    fun namesFollowTheTextOnTheScreen() {
        for ((step, text) in listOf("old", "new", "", "back").withIndex()) {
            host.replayFixture("android-text-names.json", step)
            val told = (0 until root.childCount).map { told(root.getChildAt(it)) }
            assertEquals("free, fixed, own name, heading, button at step $step", listOf(text, text, "Price", text, text), told)
        }
    }
}
