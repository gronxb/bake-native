package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * A text that tells TalkBack its own words costs no more bytes per change than one with a given name,
 * which leaves the description alone. Robolectric allocates in Android's own methods, so the one Android
 * call that is more is measured in the same way, as in [KeyedMoveAllocationTest].
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class TextNameAllocationTest {
    private enum class Name { GIVEN, GIVEN_AND_ANDROID_CALL, SHOWN, SHOWN_AND_ONE_OBJECT }

    @Volatile private var kept: Any? = null

    private val bean = allocationCounter()

    private fun bytesPerChange(name: Name): Double {
        val view = BakeText(RuntimeEnvironment.getApplication())
        val given = name == Name.GIVEN || name == Name.GIVEN_AND_ANDROID_CALL
        view.explicitA11yLabel = if (given) "Price" else null
        view.contentDescription = view.explicitA11yLabel
        val texts = arrayOf("held 0: none", "held 1: 354 ms")
        fun change(count: Int) {
            var i = 0
            while (i < count) {
                val text = texts[i and 1]
                view.applyText(text, -1, 14f, 400, 0, 0)
                if (name == Name.GIVEN_AND_ANDROID_CALL) view.contentDescription = text
                if (name == Name.SHOWN_AND_ONE_OBJECT) kept = Any()
                i++
            }
        }
        repeat(10) { change(10_000) }
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val start = bean.currentThreadAllocatedBytes
            change(1_000)
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - start)
        }
        if (name != Name.GIVEN) assertEquals(texts[1], view.contentDescription)
        return lowest / 1000.0
    }

    @Test
    fun aNewTextAddsNoAllocationForItsName() {
        val given = bytesPerChange(Name.GIVEN)
        val android = bytesPerChange(Name.GIVEN_AND_ANDROID_CALL)
        val shown = bytesPerChange(Name.SHOWN)
        val more = bytesPerChange(Name.SHOWN_AND_ONE_OBJECT)
        val measured = "given name $given B, with Android's call $android B, shown text $shown B, and one object $more B"
        println("text change, $measured")
        assertTrue("The name adds ${shown - android} B to one change, $measured", shown <= android)
        assertTrue("One object of 16 B in each change must be seen, $measured", more >= shown + 16)
    }
}
