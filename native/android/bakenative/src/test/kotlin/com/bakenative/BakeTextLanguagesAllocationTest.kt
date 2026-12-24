package com.bakenative

import android.content.res.Configuration
import android.os.LocaleList
import android.text.TextPaint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Each text looks at the languages when it enters the window. While they stay the same, that makes no object. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeTextLanguagesAllocationTest {
    // Written for each planted object, so that the compiler cannot leave it out.
    @Volatile private var kept: Any? = null
    private val bean = allocationCounter()

    /** The lowest of five rounds, because the JVM itself can take a few bytes once. */
    private fun bytesPer1000(call: () -> Unit): Long {
        fun run(count: Int) {
            var i = 0
            while (i < count) {
                call()
                i++
            }
        }
        repeat(10) { run(10_000) }
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val before = bean.currentThreadAllocatedBytes
            run(1_000)
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - before)
        }
        return lowest
    }

    @Test
    fun unchangedLanguagesMakeNoObject() {
        val context = RuntimeEnvironment.getApplication().createConfigurationContext(
            Configuration().apply { setLocales(LocaleList.forLanguageTags("en-US,ko-KR")) },
        )
        val paint = TextPaint()
        assertTrue("SETUP: the first call sets them", paint.useLanguagesOf(context))
        assertEquals("bytes for 1000 looks", 0L, bytesPer1000 { paint.useLanguagesOf(context) })
        val planted = bytesPer1000 { kept = Any(); paint.useLanguagesOf(context) }
        assertTrue("one object of 16 B for each look is seen: $planted B", planted >= 16_000)
    }
}
