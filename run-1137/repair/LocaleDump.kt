package com.bakenative

import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Not for the repository: what BakeNativeIntl.locales() of each Android answers, for table.cpp. BAKE_LOCALE_DUMP names the folder. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 30, 33, 34, 35])
class LocaleDump {
    private fun strings(answer: ByteArray?): List<String> {
        val b = ByteBuffer.wrap(checkNotNull(answer)).order(ByteOrder.LITTLE_ENDIAN)
        return buildList { while (b.hasRemaining()) add(ByteArray(b.int).also { b.get(it) }.toString(Charsets.UTF_8)) }
    }

    @Test
    fun dump() {
        val names = strings(BakeNativeIntl.locales(ByteArray(0)))[1].lines()
        val script = Regex("^([a-z]{2,3})-[A-Z][a-z]{3}-")
        val short = names.filter { script.containsMatchIn(it) }.map { it.replace(script, "$1-") }.distinct() - names.toSet()
        assertTrue("${names.size} names, ${short.size} short", names.size > 600 && short.size > 15)
        val likely = short.map {
            val tag = it.toByteArray()
            val request = ByteBuffer.allocate(tag.size + 4).order(ByteOrder.LITTLE_ENDIAN).putInt(tag.size).put(tag).array()
            "LIKELY $it ${strings(BakeNativeIntl.locales(request)).single()}"
        }
        File(checkNotNull(System.getenv("BAKE_LOCALE_DUMP")), "android-${RuntimeEnvironment.getApiLevel()}.txt")
            .writeText((names.map { "LIST $it" } + likely).joinToString("\n", postfix = "\n"))
    }
}
