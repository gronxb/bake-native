package com.bakenative

import android.content.ComponentCallbacks2
import android.content.Intent
import android.os.SystemClock
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * An app leaves the screen, Android tells it so, and Hermes collects the page it removed before (#547). From Android 14
 * on this is the only memory signal an app gets. Neither the test nor the app calls a trim. Needs the JNI libraries.
 */
class MemoryWarningInBackgroundDeviceTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    @Test
    fun leavingTheScreenCollectsARemovedPage() {
        val notes = MemoryPageActivity.notes(context)
        notes.delete()
        context.startActivity(Intent(context, MemoryPageActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

        fun lines() = if (notes.exists()) notes.readText().lines().filter(String::isNotEmpty) else emptyList()
        val end = SystemClock.uptimeMillis() + 25_000
        while (lines().none { it.startsWith("end ") }) {
            assertTrue("no end within 25 seconds: ${lines()}", SystemClock.uptimeMillis() < end)
            SystemClock.sleep(100)
        }

        val all = lines()
        fun numbers(what: String) = all.filter { it.startsWith("$what ") }.map { it.substringAfter(' ').toInt() }
        val before = numbers("removed").single()
        assertEquals("SETUP: an idle page collects nothing: $all", before, numbers("leaves").single())
        val told = numbers("level").firstOrNull { it >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN }
        assertTrue("the system tells the app: $all", told != null)
        // Android 14 told it 3 ms before `onStop`, so the order of these two says nothing.
        val leaves = all.indexOfFirst { it.startsWith("leaves ") }
        assertTrue("SETUP: told because it leaves: $all", leaves < all.indexOf("level $told"))
        assertEquals("SETUP: nothing is collected before the system's word: $all", before, numbers("told").single())
        assertTrue("Hermes collects: $all", numbers("end").single() > before)
    }
}
