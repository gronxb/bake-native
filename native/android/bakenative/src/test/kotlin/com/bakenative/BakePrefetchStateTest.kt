package com.bakenative

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class BakePrefetchStateTest {
    private val head = PrefetchHead(200, emptyMap(), "https://example.com/", false)

    @Test
    fun completedTtlStartsAtFinishAndIncludesExactDeadline() {
        fun completed() = BakePrefetchState(10).apply {
            assertTrue(receive(head))
            assertTrue(buffer(byteArrayOf(1)))
            assertTrue(buffer(byteArrayOf(2)))
            finish(100, true)
        }
        val state = completed()
        val replay = checkNotNull(state.claim(7, false, 110))
        assertTrue(replay.complete)
        assertSame(head, replay.head)
        assertEquals(listOf(1, 2), replay.chunks.map { it.single().toInt() })
        assertNull(state.claim(8, true, 110))
        val expired = completed()
        assertNull(expired.claim(7, true, 111))
        assertTrue(expired.discarded)
    }

    @Test
    fun exactLimitCanBeClaimedWhileOverflowAndFailedResponsesAreDiscarded() {
        val bytes = ByteArray(BakePrefetchState.MAX_BUFFER_BYTES)
        val state = BakePrefetchState(1)
        assertTrue(state.receive(head))
        assertTrue(state.buffer(bytes))
        val replay = checkNotNull(state.claim(42, false, Long.MAX_VALUE))
        assertFalse(replay.complete)
        assertSame(bytes, replay.chunks.single())
        assertEquals(42, state.streamId)
        assertFalse(state.binary)
        assertFalse(state.buffer(byteArrayOf(1)))
        assertNull(state.claim(43, true, 1))
        state.finish(1, true)
        assertTrue(state.discarded)

        val overflow = BakePrefetchState(1)
        assertTrue(overflow.buffer(bytes))
        assertFalse(overflow.buffer(byteArrayOf(0)))
        assertNull(overflow.claim(1, true, 0))
        val error = PrefetchHead(404, emptyMap(), head.finalUrl, false)
        assertFalse(BakePrefetchState(1).receive(error))
        val attached = BakePrefetchState(1)
        assertNotNull(attached.claim(1, true, 0))
        assertTrue(attached.receive(error))
    }

    @Test
    fun matchChecksBodyAndInjectedHeadersAndIgnoresTransportHeaders() {
        val json = JSONObject("""{"url":"https://EXAMPLE.com:443","method":"POST","body":"a","headers":{"X-Key":"one"}}""")
        val plan = checkNotNull(preparePrefetch(json, false) {
            it.headers["X-Injected"] = "two"
            true
        })
        fun matches(body: String?, extra: Map<String, String>, refreshed: Map<String, String> = emptyMap()) =
            plan.matches("POST", head.finalUrl, "same-origin", body,
                normalizePrefetchHeaders(mapOf("X-Key" to "one", "Host" to "ignored") + extra), refreshed)
        assertTrue(matches("a", emptyMap()))
        assertFalse(matches(null, emptyMap()))
        assertFalse(matches("a", mapOf("X-Key" to "mismatch")))
        assertFalse(matches("a", mapOf("X-Injected" to "new")))
        assertTrue(matches("a", mapOf("X-Injected" to "new"), mapOf("x-injected" to "new")))
        assertTrue("x-injected" in plan.sensitiveHeaders)
    }

    @Test
    fun refreshMappingRejectsPartialResultsAndKeepsOriginalStorageValues() {
        val request = JSONObject("""{
            "url":"https://example.com", "ttlMs":0,
            "tokenRefresh":{"url":"https://example.com/token","mappings":[
                {"header":"X-Token","jsonPath":"data.token","valueTemplate":"prefix {{value}}","storageKey":"cached"},
                {"header":"X-Version","jsonPath":"data.version"}
            ]}
        }""")
        val plan = checkNotNull(preparePrefetch(request, false, null))
        assertEquals(1_000_000_000L, plan.ttlNanos)
        val spec = checkNotNull(plan.tokenRefresh)
        assertNull(spec.mapResponse(JSONObject("""{"data":{"token":"abc"}}""")))
        val result = checkNotNull(spec.mapResponse(JSONObject("""{"data":{"token":"abc","version":2}}""")))
        assertEquals(mapOf("x-token" to "prefix abc", "x-version" to "2"), result.values)
        assertEquals(listOf("cached" to "abc"), result.persist)
    }
}
