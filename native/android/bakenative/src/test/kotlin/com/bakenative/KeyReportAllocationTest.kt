package com.bakenative

import android.app.Activity
import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowViewGroup

/** Counts the keys the core hears of and makes no object itself. */
@Implements(BakeNativeRootView::class, isInAndroidSdk = false)
class ShadowRootThatCountsKeys : ShadowViewGroup() {
    @Implementation
    fun nativeNoteKeyDown(handle: Long, shortcut: Boolean) {
        if (shortcut) shortcuts++ else keys++
    }

    companion object {
        @JvmField var keys = 0
        @JvmField var shortcuts = 0
    }
}

/**
 * Every hardware key is reported to the core before the page hears of it (#444). The report makes no object of ours.
 * Robolectric can allocate in Android's own getters and in a shadowed call, so the same getters and the same native
 * call without our code between them are measured in the same way.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], shadows = [ShadowRootThatCountsKeys::class], instrumentedPackages = ["com.bakenative"])
class KeyReportAllocationTest {
    @Volatile private var kept: Any? = null
    private val bean = allocationCounter()
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try {
            BakeNativeRootView(Robolectric.buildActivity(Activity::class.java).setup().get())
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
    }

    /** The bytes of one [work]; the lowest of five rounds counts. It runs [work] 10,000 times. */
    private inline fun bytes(work: () -> Unit): Double {
        repeat(5_000) { work() }
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val before = bean.currentThreadAllocatedBytes
            repeat(1_000) { work() }
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - before)
        }
        return lowest / 1_000.0
    }

    /** What the report cannot do without: Android's getters and the native call. */
    private fun bare(event: KeyEvent) {
        if (event.action != KeyEvent.ACTION_DOWN || event.isSystem) return
        root.nativeNoteKeyDown(root.nativeHandle, event.isCtrlPressed || event.isAltPressed || event.isMetaPressed)
    }

    private fun check(name: String, event: KeyEvent, heard: () -> Int) {
        val start = heard()
        val without = bytes { bare(event) }
        assertEquals("SETUP: $name, each bare call is heard", 10_000, heard() - start)
        val each = bytes { root.noteKeyDown(event) }
        assertEquals("SETUP: $name, each key is heard", 20_000, heard() - start)
        val planted = bytes {
            root.noteKeyDown(event)
            kept = Any()
        }
        assertEquals("SETUP: $name, one object of 16 B is seen", 16.0, planted - each, 0.5)
        println("KEY REPORT $name: $each B for a key, $without B without our code")
        assertTrue("$name: bytes for a key: $each, without our code $without", each <= without + 0.5)
    }

    @Test
    fun reportingAKeyMakesNoObject() {
        check("a key", KeyEvent(0L, 0L, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_A, 0)) { ShadowRootThatCountsKeys.keys }
    }

    @Test
    fun reportingAShortcutMakesNoObject() {
        val event = KeyEvent(0L, 0L, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_A, 0, KeyEvent.META_META_ON)
        check("a shortcut", event) { ShadowRootThatCountsKeys.shortcuts }
    }
}
