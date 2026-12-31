package com.bakenative

import androidx.activity.addCallback
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The Back callback of the Activity example in `docs/content/docs/guides/android.mdx`, together with a screen stack
 * (#761). The guide asks to remove the callback when a stack is installed. This is a host that kept it.
 */
class GuideBackCallbackTest : StackTestBase() {
    @Test
    fun backPopsAnOpenPageAndDoesNotCloseTheActivity() {
        val screen = Screen().show()
        val root = screen.root
        with(stage.activity) {
            onBackPressedDispatcher.addCallback(this) {
                if (!root.handleBackPress()) finishAfterTransition()
            }
        }
        screen.pushed("a")
        back()
        assertTrue("Back closed the activity while a page was open", !stage.activity.isFinishing)
        assertEquals("popped", listOf("a"), screen.popped.toList())
    }
}
