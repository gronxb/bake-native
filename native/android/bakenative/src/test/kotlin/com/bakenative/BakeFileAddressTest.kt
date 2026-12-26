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
@Config(sdk = [34])
class BakeFileAddressTest {
    @Test
    fun everyCaseOfThisSystem() {
        val cases = JSONObject(repositoryFile("tests/conformance/file-address/cases.json").readText()).getJSONArray("read")
        val mine = (0 until cases.length()).map(cases::getJSONObject).filter { it.getString("os") == "posix" }
        assertTrue("${mine.size} cases", mine.size > 60)
        val wrong = mine.mapNotNull { case ->
            val got = runCatching { BakeFileAddress.path(case.getString("address")) }
            val message = (got.exceptionOrNull() as? BakeFileAddress.Refused)?.message
            val right = if (case.has("path")) got.getOrNull() == case.getString("path") else message?.contains(case.getString("error")) == true
            if (right) null else "$case gave $got"
        }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test
    fun otherSourcesAreNoFileAddresses() {
        for (source in listOf("", "file", "/r/a#b", "asset://a.png", "é한:a", "files:/a")) {
            assertFalse(source, BakeFileAddress.isOne(source))
        }
        assertTrue(BakeFileAddress.isOne("FILE:/r/a"))
    }
}
