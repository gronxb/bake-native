package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class BakeFontFileCacheTest {
    private val a = File("a.ttf").absoluteFile
    private val b = File("b.ttf").absoluteFile
    private val stamps = hashMapOf<File, Any?>(a to 1, b to 1)
    private val cache = BakeFontFileCache<String> { stamps[it] }

    private fun fill() {
        for (file in listOf(a, b)) {
            assertTrue(cache.check(file))
            cache[file.path, "400"] = "${file.name} 400"
            cache[file.path, "700"] = "${file.name} 700"
        }
    }

    @Test
    fun aFileThatStaysTheSameKeepsWhatWasMadeFromIt() {
        fill()
        assertFalse(cache.check(a))
        cache.checkAll(listOf(a))
        assertEquals("a.ttf 400", cache[a.path, "400"])
        assertEquals("a.ttf 700", cache[a.path, "700"])
        assertEquals("a bundle that is not open now", "b.ttf 400", cache[b.path, "400"])
    }

    @Test
    fun aChangedFileLosesAllItsVariantsAndNoOther() {
        fill()
        stamps[a] = 2
        cache.checkAll(emptyList())
        assertNull(cache[a.path, "400"])
        assertNull(cache[a.path, "700"])
        assertEquals("b.ttf 400", cache[b.path, "400"])
        assertFalse("it is known now", cache.check(a))
    }

    @Test
    fun aFileThatIsGoneIsForgotten() {
        fill()
        stamps[a] = null
        cache.checkAll(emptyList())
        assertNull(cache[a.path, "400"])
        stamps[a] = 1
        assertTrue("it came back", cache.check(a))
    }

    @Test
    fun clearDropsAllButStillKnowsTheFiles() {
        fill()
        cache.clear()
        assertNull(cache[a.path, "400"])
        assertFalse(cache.check(a))
    }
}
