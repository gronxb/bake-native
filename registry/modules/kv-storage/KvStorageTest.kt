@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.kvstorage

import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invoke
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

/**
 * KvStorage.kt's members as JS calls them (`invoke`), over in-memory preference files standing in
 * for SharedPreferences (which does not run in a JVM test).
 */
class KvStorageTest {
    class MemoryFiles : KvStorageModule.Files {
        val files = mutableMapOf<String, MutableMap<String, String>>()
        override fun get(file: String, key: String) = files[file]?.get(key)
        override fun keys(file: String) = files[file]?.keys?.toList() ?: emptyList()
        override fun put(file: String, key: String, value: String) {
            files.getOrPut(file) { mutableMapOf() }[key] = value
        }
        override fun remove(file: String, key: String) {
            files[file]?.remove(key)
        }
        override fun clear(file: String) {
            files.remove(file)
        }
    }

    private val files = MemoryFiles()
    private val m = KvStorageModule(null, files)
    private val cache = mapOf("id" to "cache")

    private fun code(block: () -> Unit) = assertThrows(BakeNativeModuleError::class.java) { block() }.code

    @Test fun setGetDeleteContains() {
        assertNull(m.invoke("getString", "theme"))
        assertEquals(false, m.invoke("contains", "theme"))
        m.invoke("set", "theme", "dark ✓")
        assertEquals("dark ✓", m.invoke("getString", "theme"))
        assertEquals(true, m.invoke("contains", "theme"))
        assertEquals("dark ✓", files.files["bakenative.kv.default"]!!["theme"])
        m.invoke("set", "theme", "")
        assertEquals("", m.invoke("getString", "theme"))
        m.invoke("delete", "theme")
        assertNull(m.invoke("getString", "theme"))
        m.invoke("delete", "theme") // absent: not an error
    }

    @Test fun keysAndClearAllPerStore() {
        m.invoke("set", "b", "2")
        m.invoke("set", "a", "1")
        m.invoke("set", "a", "c1", cache)
        assertEquals(listOf("a", "b"), m.invoke("getAllKeys"))
        assertEquals(listOf("a"), m.invoke("getAllKeys", cache))
        m.invoke("clearAll")
        assertEquals(emptyList<String>(), m.invoke("getAllKeys"))
        assertEquals("c1", m.invoke("getString", "a", cache))
    }

    @Test fun valuesOutliveTheModule() {
        m.invoke("set", "token", "v1", cache)
        assertEquals("v1", KvStorageModule(null, files).invoke("getString", "token", cache))
    }

    @Test fun badArgumentsFailClosed() {
        assertEquals("E_ARGUMENT", code { m.invoke("getString", "") })
        assertEquals("E_ARGUMENT", code { m.invoke("set", "", "v") })
        assertEquals("E_ARGUMENT", code { m.invoke("delete", "") })
        assertEquals("E_ARGUMENT", code { m.invoke("contains", "") })
        assertEquals("E_ARGUMENT", code { m.invoke("getString") })
        assertEquals("E_ARGUMENT", code { m.invoke("set", "k") })
        assertEquals("E_ARGUMENT", code { m.invoke("getAllKeys", cache, "extra") })
        assertEquals("E_ARGUMENT", code { m.invoke("getString", 1) })
        assertEquals("E_ARGUMENT", code { m.invoke("set", "k", 1) })
        assertEquals("E_ARGUMENT", code { m.invoke("set", "k", null) })
        assertEquals("E_ARGUMENT", code { m.invoke("getAllKeys", mapOf("id" to "")) })
        assertEquals("E_ARGUMENT", code { m.invoke("getAllKeys", mapOf("id" to "a/b")) })
        assertEquals("E_ARGUMENT", code { m.invoke("set", "k", "v", mapOf("id" to "a/b")) })
        assertEquals("E_ARGUMENT", code { m.invoke("delete", "k", mapOf("id" to "a/b")) })
        assertEquals("E_ARGUMENT", code { m.invoke("contains", "k", mapOf("id" to "a/b")) })
        assertEquals("E_ARGUMENT", code { m.invoke("clearAll", mapOf("id" to "a/b")) })
        assertEquals("E_ARGUMENT", code { m.invoke("getAllKeys", mapOf("id" to "x".repeat(65))) })
        assertEquals("E_ARGUMENT", code { m.invoke("getAllKeys", mapOf("id" to 3)) })
        assertEquals(emptyList<String>(), m.invoke("getAllKeys", mapOf("id" to "x".repeat(64))))
        m.invoke("set", "k", "v", mapOf("id" to "a.b_c-1"))
        assertEquals("v", m.invoke("getString", "k", mapOf("id" to "a.b_c-1")))
        assertEquals("E_UNKNOWN_FUNCTION", code { m.invoke("noSuchMember") })
    }

    @Test fun requiresContextOrFiles() {
        assertThrows(IllegalArgumentException::class.java) { KvStorageModule(null, null) }
    }
}
