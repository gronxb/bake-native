package com.bakenative

import com.sun.net.httpserver.HttpServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakePrefetchStoreTest {
    @Test
    fun claimsCompletedPrefetchOnceAndDiscardsNon2xx() {
        val okHits = AtomicInteger(0)
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/api/feed") { ex ->
            okHits.incrementAndGet()
            val body = """{"items":["alpha"]}""".toByteArray(Charsets.UTF_8)
            ex.responseHeaders.add("Content-Type", "application/json")
            ex.sendResponseHeaders(200, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        server.createContext("/api/unauth") { ex ->
            val body = "denied".toByteArray(Charsets.UTF_8)
            ex.sendResponseHeaders(401, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        server.start()

        val base = "http://127.0.0.1:${server.address.port}"
        val events = CopyOnWriteArrayList<Pair<String, Map<String, Any?>>>()
        val doneLatch = CountDownLatch(1)
        val store = BakePrefetchStore(
            postMain = { r -> r.run() },
            dispatchEvent = { name, payload ->
                events.add(name to payload)
                if (name == "HttpStream.done") doneLatch.countDown()
            },
        )
        try {
            val resolvedJson = """
                [
                  {"method":"GET","url":"$base/api/feed","headers":{"accept":"application/json"},"credentials":"same-origin","ttlMs":15000},
                  {"method":"GET","url":"$base/api/unauth","headers":{},"credentials":"same-origin","ttlMs":15000}
                ]
            """.trimIndent()
            store.startFromResolvedJson(resolvedJson)
            Thread.sleep(200)
            assertEquals(2, store.startedCount)
            assertEquals(1, okHits.get())

            // 401 is discarded (never replayed to JS).
            assertFalse(store.claim(1, "GET", "$base/api/unauth", emptyMap(), "same-origin", true))

            // 200 OK is claimed once with prefetched=true.
            assertTrue(
                store.claim(
                    2,
                    "GET",
                    "$base/api/feed",
                    mapOf("Accept" to "application/json"),
                    "same-origin",
                    true,
                ),
            )
            assertTrue(doneLatch.await(2, TimeUnit.SECONDS))
            assertEquals(1, store.claimedCount)
            assertEquals("HttpStream.open", events[0].first)
            assertEquals(true, events[0].second["prefetched"])
            assertEquals("HttpStream.chunk", events[1].first)
            assertEquals("HttpStream.done", events[2].first)

            // Single-use: second claim misses so refetch hits network.
            assertFalse(
                store.claim(
                    3,
                    "GET",
                    "$base/api/feed",
                    mapOf("Accept" to "application/json"),
                    "same-origin",
                    true,
                ),
            )
        } finally {
            store.shutdown()
            server.stop(0)
        }
    }

    @Test
    fun attachesToInFlightPrefetchAndStreamsFifo() {
        val release = CountDownLatch(1)
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/api/slow") { ex ->
            release.await(3, TimeUnit.SECONDS)
            val body = "hello-inflight".toByteArray(Charsets.UTF_8)
            ex.sendResponseHeaders(200, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        server.start()

        val url = "http://127.0.0.1:${server.address.port}/api/slow"
        val events = CopyOnWriteArrayList<Pair<String, Map<String, Any?>>>()
        val doneLatch = CountDownLatch(1)
        val store = BakePrefetchStore(
            postMain = { r -> r.run() },
            dispatchEvent = { name, payload ->
                events.add(name to payload)
                if (name == "HttpStream.done") doneLatch.countDown()
            },
        )
        try {
            store.startFromResolvedJson("""[{"method":"GET","url":"$url","headers":{},"credentials":"same-origin","ttlMs":15000}]""")
            assertTrue(store.claim(7, "GET", url, emptyMap(), "same-origin", true))
            release.countDown()
            assertTrue(doneLatch.await(3, TimeUnit.SECONDS))
            assertEquals(1, store.claimedCount)
            assertEquals("HttpStream.open", events[0].first)
            assertEquals(true, events[0].second["prefetched"])
            assertEquals("HttpStream.chunk", events[1].first)
            assertEquals("hello-inflight", String(events[1].second["chunk"] as ByteArray, Charsets.UTF_8))
            assertEquals("HttpStream.done", events[2].first)
        } finally {
            store.shutdown()
            server.stop(0)
        }
    }
}
