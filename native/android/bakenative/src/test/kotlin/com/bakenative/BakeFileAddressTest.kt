package com.bakenative

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class BakeFileAddressTest {
    @Test
    fun everyCaseOfThisSystem() {
        val mine = cases("read")
        assertTrue("${mine.size} cases", mine.size > 60)
        val wrong = mine.mapNotNull { case ->
            val got = runCatching { BakeFileAddress.path(addressOf(case)) }
            val message = (got.exceptionOrNull() as? BakeFileAddress.Refused)?.message
            val right = if (case.has("path")) got.getOrNull() == case.getString("path") else message?.contains(case.getString("error")) == true
            if (right) null else "$case gave $got"
        }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test
    fun everyPathGetsItsAddressAndTheAddressIsThePathAgain() {
        val mine = cases("write")
        assertTrue("${mine.size} cases", mine.size > 30)
        val wrong = mine.mapNotNull { case ->
            val path = case.getString("path")
            val got = runCatching { BakeFileAddress.address(path) }
            val message = (got.exceptionOrNull() as? IllegalArgumentException)?.message
            val right = if (case.has("address")) {
                got.getOrNull() == case.getString("address") && BakeFileAddress.path(got.getOrThrow()) == path
            } else {
                message?.contains(case.getString("error")) == true
            }
            if (right) null else "$case gave $got"
        }
        assertEquals(emptyList<String>(), wrong)
    }

    /** Half of a letter: `toByteArray` would write `?`, which is another name. */
    @Test
    fun aNameThatIsNoTextHasNoAddress() {
        for (half in listOf("/r/a\uD83D", "/r/\uDE00b")) {
            val got = runCatching { BakeFileAddress.address(half) }.exceptionOrNull()
            assertEquals("the path is not UTF-8 text: $half", (got as? IllegalArgumentException)?.message)
            assertTrue(runCatching { BakeFileAddress.addressOrPath(half) }.exceptionOrNull() is IllegalArgumentException)
        }
    }

    @Test
    fun aPathWithoutAnAddressIsGivenAsItIs() {
        assertEquals("/r/../a#b", BakeFileAddress.addressOrPath("/r/../a#b"))
        assertEquals("file:///r/a%23b", BakeFileAddress.addressOrPath("/r/a#b"))
    }

    private fun addressOf(case: JSONObject): String {
        val address = case.getString("address")
        val insert = case.optJSONArray("insert") ?: return address
        return StringBuilder(address).insert(insert.getInt(0), insert.getInt(1).toChar()).toString()
    }

    private fun cases(part: String): List<JSONObject> {
        val all = JSONObject(repositoryFile("tests/conformance/file-address/cases.json").readText()).getJSONArray(part)
        return (0 until all.length()).map(all::getJSONObject).filter { it.getString("os") == "posix" }
    }

    @Test
    fun otherSourcesAreNoFileAddresses() {
        for (source in listOf("", "file", "/r/a#b", "asset://a.png", "é한:a", "files:/a")) {
            assertFalse(source, BakeFileAddress.isAddress(source))
        }
        assertTrue(BakeFileAddress.isAddress("FILE:/r/a"))
    }
}
