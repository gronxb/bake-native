package com.bakenative

import android.os.Looper
import com.sun.net.httpserver.HttpServer
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.LooperMode
import java.io.ByteArrayInputStream
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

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
        // As in bake-services, a refresh cannot override the host's injected value for matching.
        assertFalse(matches("a", mapOf("X-Injected" to "new"), mapOf("x-injected" to "new")))
        assertTrue(matches("a", mapOf("X-Injected" to "two"), mapOf("x-injected" to "new")))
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

    @Test
    fun refreshRequiresOneCompleteHeaderSet() {
        val json = JSONObject("""{"url":"https://example.com","headers":{"a":"old","b":"old","c":"fixed"}}""")
        val plan = checkNotNull(preparePrefetch(json, false, null))
        val refreshed = mapOf("a" to "new", "b" to "new")
        fun matches(headers: Map<String, String>) =
            plan.matches("GET", head.finalUrl, "same-origin", null, headers, refreshed)
        assertTrue(matches(plan.headers))
        assertTrue(matches(plan.headers + refreshed))
        assertFalse(matches(plan.headers + ("a" to "other")))
        assertFalse(matches(plan.headers - "a"))
        assertFalse(matches(plan.headers + ("a" to "new")))
        assertFalse(matches(refreshed))
    }

    @Test
    fun transportUsesCanonicalOriginAndPreservesRawPathAndQuery() {
        fun url(raw: String) = parsePrefetchUrl(raw, false)?.canonical
        assertEquals("https://example.com/a%2Fb?q[x]=1#part", url("HTTPS://EXAMPLE.COM:443/a%2Fb?q[x]=1#part"))
        assertEquals("http://[::1]/?q", url("http://[::1]:80?q"))
        assertEquals("http://10.0.2.2:3000/", url("http://10.0.2.2:3000"))
        for (bad in listOf("http://example.com", "https://x:0", "https://x:65536", "https://x:a",
            "https://a@b", "https://x/a b", "https:///x", "http://localhost.evil")) assertNull(url(bad))
    }

    @Test
    fun refreshRejectsUnsafeScalarsAndTemplatesBeforePersistence() {
        val spec = TokenRefreshSpec("POST", "https://example.com", emptyMap(), null, "always", "skip",
            listOf(TokenRefreshMapping("x", "token", "{{value}}", "key")))
        for (value in listOf("a\rb", "a\nb", "a\u0000b", "", JSONObject.NULL, JSONObject())) {
            assertNull(spec.mapResponse(JSONObject().put("token", value)))
        }
        val invalid = spec.copy(responseMap = listOf(spec.responseMap.single().copy(template = "bad\n{{value}}")))
        assertNull(invalid.mapResponse(JSONObject().put("token", "value")))
    }

    private class Fixture(
        val body: ByteArray = "ok".toByteArray(),
        val pauseAfterFirstChunk: Boolean = false,
    ) : AutoCloseable {
        val url = "https://example.com/"
        val tasks = LinkedBlockingQueue<Runnable>()
        val events = mutableListOf<Pair<String, Any?>>()
        val buffered = CountDownLatch(1)
        val finished = CountDownLatch(1)
        var onClaimed: () -> Unit = {}
        val release = CountDownLatch(1)
        val store = BakePrefetchStore(
            onClaimed = { onClaimed() },
            postMain = { tasks.add(it) },
            dispatchEvent = { name, data -> events.add(name to data["chunk"]) },
            openConnection = { target ->
                object : HttpURLConnection(target) {
                    override fun connect() {}
                    override fun usingProxy() = false
                    override fun disconnect() {
                        if (target.path == "/") finished.countDown()
                    }
                    override fun getResponseCode() = 200
                    override fun getInputStream(): ByteArrayInputStream {
                        if (target.path == "/refresh") {
                            return ByteArrayInputStream("""{"token":"fresh"}""".toByteArray())
                        }
                        return object : ByteArrayInputStream(body) {
                            override fun read(bytes: ByteArray, offset: Int, length: Int): Int {
                                if (!pauseAfterFirstChunk || pos > 0) {
                                    buffered.countDown()
                                    check(release.await(5, TimeUnit.SECONDS))
                                }
                                return super.read(bytes, offset, length)
                            }
                        }
                    }
                }
            },
        )

        fun start() = store.startFromResolvedJson("""[{"url":"$url"}]""")
        fun finish() {
            release.countDown()
            assertTrue(finished.await(5, TimeUnit.SECONDS))
        }
        fun claim() = store.claim(7, "GET", url, emptyMap(), "same-origin", false)
        fun drain() {
            while (true) (tasks.poll() ?: return).run()
        }
        override fun close() {
            release.countDown()
            store.shutdown()
        }
    }

    @Test
    fun cancellingInsidePrepareCannotRegisterAnOrphan() = Fixture().use { f ->
        f.store.startFromResolvedJson("""[{"url":"${f.url}"}]""", onPrepare = {
            f.store.cancelAll()
            true
        })
        assertFalse(f.claim())
        assertEquals(0, f.store.startedCount)
    }

    @Test
    fun cancelledRefreshCannotWriteBeforeDeliveryOrBetweenWrites() {
        for (cancelFirst in listOf(true, false)) Fixture().use { f ->
            val writes = mutableListOf<String>()
            val json = """[{"url":"${f.url}","tokenRefresh":{
                "url":"${f.url}refresh","when":"always","mappings":[
                    {"header":"a","jsonPath":"token","storageKey":"one"},
                    {"header":"b","jsonPath":"token","storageKey":"two"}
                ]}}]"""
            f.store.startFromResolvedJson(json, onPersistStorage = { key, _ ->
                writes.add(key)
                f.store.cancelAll()
            })
            val delivery = checkNotNull(f.tasks.poll(5, TimeUnit.SECONDS))
            if (cancelFirst) f.store.cancelAll()
            delivery.run()
            assertEquals(if (cancelFirst) emptyList() else listOf("one"), writes)
        }
    }

    @Test
    fun abortSuppressesCompletedReplayUntilDrainAndAllowsIdReuse() = Fixture().use { f ->
        f.start()
        f.finish()
        assertTrue(f.claim())
        assertTrue(f.tasks.isNotEmpty())
        assertTrue(f.store.abort(7))
        f.drain()
        assertTrue(f.events.isEmpty())
        assertFalse(f.store.abort(7))
        f.start()
        assertTrue(f.claim())
        val expected = listOf("HttpStream.open", "HttpStream.chunk", "HttpStream.done")
        while (f.events.size < expected.size) checkNotNull(f.tasks.poll(5, TimeUnit.SECONDS)).run()
        assertEquals(expected, f.events.map { it.first })
        assertFalse(f.store.abort(7))
    }

    @Test
    fun textSpans16KiBBoundaryDuringReplayAndStreaming() {
        val text = "a".repeat(16_383) + "\uD83D\uDE00"
        for (completed in listOf(true, false)) Fixture(text.toByteArray()).use { f ->
            f.start()
            if (completed) f.finish()
            assertTrue(f.claim())
            if (!completed) f.finish()
            f.drain()
            assertEquals("HttpStream.open", f.events.first().first)
            assertEquals("HttpStream.done", f.events.last().first)
            assertEquals(text, f.events.mapNotNull { it.second }.joinToString(""))
        }
    }

    @Test
    fun claimCallbackCanWaitForLiveCompletionWithoutOvertakingReplay() {
        val text = "a".repeat(16_383) + "\uD83D\uDE00"
        Fixture(text.toByteArray(), pauseAfterFirstChunk = true).use { f ->
            f.start()
            assertTrue(f.buffered.await(5, TimeUnit.SECONDS))
            f.onClaimed = {
                // The worker needs the lifecycle lock to finish the split character.
                f.finish()
                assertTrue(f.tasks.isEmpty())
            }
            assertTrue(f.claim())
            f.drain()
            assertEquals(
                listOf("HttpStream.open", "HttpStream.chunk", "HttpStream.chunk", "HttpStream.done"),
                f.events.map { it.first },
            )
            assertEquals(text, f.events.mapNotNull { it.second }.joinToString(""))
        }
    }

    @Test
    fun decoderCarriesAcrossReplayHandoffAndReplacesTruncatedTailOnlyAtEof() {
        val decoder = PrefetchTextDecoder()
        val emoji = "\uD83D\uDE00"
        val bytes = emoji.toByteArray()
        assertEquals("", decoder.decode(bytes.copyOf(2)))
        assertEquals(emoji, decoder.decode(bytes.copyOfRange(2, 4) + bytes.copyOf(3)))
        assertEquals("\uFFFD", decoder.decode(ByteArray(0), endOfInput = true))
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PrefetchTeardownTest {
    private fun testRoot(): BakeNativeRootView {
        BakeNativeRootView.skipNativeInitForTest = true
        return try {
            BakeNativeRootView(RuntimeEnvironment.getApplication())
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
    }

    @Test
    @LooperMode(LooperMode.Mode.PAUSED)
    fun queuedClaimDoesNotUpdateMetricsAfterReload() {
        val root = testRoot()
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/feed") { exchange ->
            exchange.sendResponseHeaders(200, -1)
            exchange.close()
        }
        server.start()
        try {
            val url = "http://127.0.0.1:${server.address.port}/feed"
            val plan = """[{"url":"$url"}]"""
            val updates = mutableListOf<Int>()
            root.onMetricsUpdated = { updates.add(it.prefetchesClaimed) }
            val store = root.host.prefetchStore
            fun claim() = store.claim(1, "GET", url, emptyMap(), "same-origin", true)

            root.startResolvedPrefetches(plan)
            assertTrue(claim())
            assertEquals(1, store.claimedCount)
            assertTrue(updates.isEmpty())

            // Exercise the reload boundary without JNI, before the queued claim can run.
            root.releaseDocument {}
            root.startResolvedPrefetches(plan)
            assertEquals(0, root.metrics.prefetchesClaimed)
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(0, root.metrics.prefetchesClaimed)
            assertTrue(updates.isEmpty())

            assertTrue(claim())
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(1, root.metrics.prefetchesClaimed)
            assertEquals(listOf(1), updates)
        } finally {
            root.destroy()
            server.stop(0)
        }
    }

    @Test
    fun reloadKeepsExecutorsReusableAndDestroyShutsBothDown() {
        val root = testRoot()
        val store = root.host.prefetchStore
        store.scheduleGraceCleanup()
        root.releaseDocument { }
        assertFalse(store.executorsShutdown)
        store.scheduleGraceCleanup()
        root.destroy()
        assertTrue(store.executorsShutdown)
        root.destroy()
    }
}
