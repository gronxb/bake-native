package com.bakenative

import com.sun.net.httpserver.HttpServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.URL
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Future
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.Semaphore
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakePrefetchStoreTest {
    /** Runs each prefetch as one task, as the store's own pool does, and tells when tasks have ended. */
    private class RequestPool : ThreadPoolExecutor(0, Int.MAX_VALUE, 60, TimeUnit.SECONDS, SynchronousQueue()) {
        private val ended = Semaphore(0)

        override fun afterExecute(r: Runnable?, t: Throwable?) {
            ended.release()
        }

        /** Waits until `count` more requests have ended: answered, discarded or failed. */
        fun awaitEnded(count: Int) {
            assertTrue("a prefetch is still running", ended.tryAcquire(count, LIMIT_SECONDS, TimeUnit.SECONDS))
        }
    }

    /** Opens connections to this machine only, and keeps every URL the store wanted to open. */
    private class Connections : (URL) -> HttpURLConnection {
        val opened = CopyOnWriteArrayList<String>()

        override fun invoke(url: URL): HttpURLConnection {
            opened.add(url.toString())
            check(url.host == "127.0.0.1") { "A test must not leave this machine: $url" }
            return url.openConnection() as HttpURLConnection
        }
    }

    private companion object {
        /** Ends a test that hangs. No test waits this long when it passes. */
        const val LIMIT_SECONDS = 30L
    }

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
        val requests = RequestPool()
        val store = BakePrefetchStore(
            postMain = { r -> r.run() },
            netPool = requests,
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
            requests.awaitEnded(2)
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
            assertTrue(doneLatch.await(LIMIT_SECONDS, TimeUnit.SECONDS))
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
            release.await(LIMIT_SECONDS, TimeUnit.SECONDS)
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
            assertTrue(doneLatch.await(LIMIT_SECONDS, TimeUnit.SECONDS))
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

    @Test
    fun claimsPostWithMatchingBodyAndHandlesReloadGraceAndTurkishLocale() {
        val postHits = AtomicInteger(0)
        val lastBody = java.util.concurrent.atomic.AtomicReference<String>("")
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/api/query") { ex ->
            postHits.incrementAndGet()
            lastBody.set(ex.requestBody.bufferedReader(Charsets.UTF_8).use { it.readText() })
            val body = """{"ok":true}""".toByteArray(Charsets.UTF_8)
            ex.responseHeaders.add("Content-Type", "application/json")
            ex.sendResponseHeaders(200, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        server.start()

        val prevLocale = java.util.Locale.getDefault()
        java.util.Locale.setDefault(java.util.Locale("tr", "TR"))
        val url = "http://127.0.0.1:${server.address.port}/api/query"
        val claimedCallbacks = CopyOnWriteArrayList<Int>()
        val cleanup = ScheduledThreadPoolExecutor(1)
        val doneLatch = CountDownLatch(1)
        val requests = RequestPool()
        val store = BakePrefetchStore(
            postMain = { r -> r.run() },
            netPool = requests,
            dispatchEvent = { name, _ -> if (name == "HttpStream.done") doneLatch.countDown() },
            onClaimed = { c -> claimedCallbacks.add(c) },
            cleanupExec = cleanup,
        )
        try {
            // Canonicalization handles brackets in query and rejects userinfo even under tr-TR locale.
            assertEquals(
                "https://api.example.com/items?filter[status]=open",
                BakePrefetchStore.canonicalizeUrl("https://API.Example.com:443/items?filter[status]=open"),
            )
            assertEquals(null, BakePrefetchStore.canonicalizeUrl("https://user:pass@api.example.com/feed"))

            // Simulate dev reload: schedule grace cleanup, then cancelAll() and start fresh POST prefetch.
            // The old cleanup is cancelled, so it cannot take the fresh prefetch away.
            store.scheduleGraceCleanup(60_000L)
            val oldCleanup = cleanup.queue.single() as Future<*>
            store.cancelAll()
            assertTrue(oldCleanup.isCancelled)
            val reqBody = """{"topic":"bake"}"""
            val json = """[{"method":"POST","url":"$url","headers":{"Content-Type":"application/json","X-API-Key":"k1"},"body":"{\"topic\":\"bake\"}","credentials":"same-origin","ttlMs":15000}]"""
            store.startFromResolvedJson(json)
            requests.awaitEnded(1)

            assertEquals(1, postHits.get())
            assertEquals(reqBody, lastBody.get())

            // Mismatched body misses without consuming.
            assertFalse(
                store.claim(
                    1,
                    "POST",
                    url,
                    mapOf("Content-Type" to "application/json", "X-API-Key" to "k1"),
                    "same-origin",
                    true,
                    body = """{"topic":"other"}""",
                ),
            )
            // Exact body claims once and triggers onClaimed callback.
            assertTrue(
                store.claim(
                    2,
                    "POST",
                    url,
                    mapOf("Content-Type" to "application/json", "X-API-Key" to "k1"),
                    "same-origin",
                    true,
                    body = reqBody,
                ),
            )
            assertTrue(doneLatch.await(LIMIT_SECONDS, TimeUnit.SECONDS))
            assertEquals(listOf(1), claimedCallbacks)
            // Calling scheduleGraceCleanup after cancelAll() never throws RejectedExecutionException.
            store.scheduleGraceCleanup(100L)
        } finally {
            java.util.Locale.setDefault(prevLocale)
            store.shutdown()
            server.stop(0)
        }
    }

    @Test
    fun blocksCleartextNonLoopbackRedirectWhenAllowHttpIsFalse() {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/api/redirect") { ex ->
            ex.responseHeaders.add("Location", "http://192.0.2.1/secret")
            ex.sendResponseHeaders(302, -1)
            ex.close()
        }
        server.start()

        val url = "http://127.0.0.1:${server.address.port}/api/redirect"
        val requests = RequestPool()
        val connections = Connections()
        val store = BakePrefetchStore(
            postMain = { r -> r.run() },
            netPool = requests,
            dispatchEvent = { _, _ -> },
            openConnection = connections,
        )
        try {
            store.startFromResolvedJson(
                """[{"method":"GET","url":"$url","headers":{},"credentials":"same-origin","ttlMs":15000}]""",
                allowHttp = false,
            )
            requests.awaitEnded(1)
            assertFalse(store.claim(1, "GET", url, emptyMap(), "same-origin", true))
            assertEquals(listOf(url), connections.opened)
        } finally {
            store.shutdown()
            server.stop(0)
        }
    }

    @Test
    fun claimOfARunningRequestEndsWithAnErrorWhenItsRedirectIsBlocked() {
        val release = CountDownLatch(1)
        val secretHits = AtomicInteger(0)
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val address = "127.0.0.1:${server.address.port}"
        // The policy blocks both. The second one would answer, so a request to it would be seen.
        val blocked = mapOf(
            "/to-cleartext" to "http://192.0.2.1/secret",
            "/to-userinfo" to "http://user:pass@$address/secret",
        )
        for ((path, target) in blocked) {
            server.createContext(path) { ex ->
                release.await(LIMIT_SECONDS, TimeUnit.SECONDS)
                ex.responseHeaders.add("Location", target)
                ex.sendResponseHeaders(302, -1)
                ex.close()
            }
        }
        server.createContext("/secret") { ex ->
            secretHits.incrementAndGet()
            ex.sendResponseHeaders(200, -1)
            ex.close()
        }
        server.start()

        val urls = blocked.keys.map { "http://$address$it" }
        val events = CopyOnWriteArrayList<Pair<String, Map<String, Any?>>>()
        val requests = RequestPool()
        val connections = Connections()
        val store = BakePrefetchStore(
            postMain = { r -> r.run() },
            netPool = requests,
            dispatchEvent = { name, payload -> events.add(name to payload) },
            openConnection = connections,
        )
        try {
            store.startFromResolvedJson(
                urls.joinToString(",", "[", "]") {
                    """{"method":"GET","url":"$it","headers":{},"credentials":"same-origin","ttlMs":15000}"""
                },
                allowHttp = false,
            )
            // No answer was sent yet, so both requests are still running.
            urls.forEachIndexed { i, url ->
                assertTrue(store.claim(i + 1, "GET", url, emptyMap(), "same-origin", true))
            }
            assertTrue(events.isEmpty())
            release.countDown()
            requests.awaitEnded(2)

            assertEquals(listOf("HttpStream.error", "HttpStream.error"), events.map { it.first })
            assertEquals(setOf(1.0, 2.0), events.map { it.second["id"] }.toSet())
            for ((_, payload) in events) {
                assertEquals("Redirect blocked by prefetch security policy", payload["error"])
            }
            assertEquals(urls.toSet(), connections.opened.toSet())
            assertEquals(2, connections.opened.size)
            assertEquals(0, secretHits.get())
        } finally {
            release.countDown()
            store.shutdown()
            server.stop(0)
        }
    }

    @Test
    fun injectsAuthViaOnPrepareAndClaimsPlainFetch() {
        val seenAuth = java.util.concurrent.atomic.AtomicReference<String>("")
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/api/me") { ex ->
            seenAuth.set(ex.requestHeaders.getFirst("Authorization") ?: "")
            val body = """{"user":"alice"}""".toByteArray(Charsets.UTF_8)
            ex.responseHeaders.add("Content-Type", "application/json")
            ex.sendResponseHeaders(200, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        server.start()

        val url = "http://127.0.0.1:${server.address.port}/api/me"
        val doneLatch = CountDownLatch(1)
        val requests = RequestPool()
        val store = BakePrefetchStore(
            postMain = { r -> r.run() },
            netPool = requests,
            dispatchEvent = { name, _ -> if (name == "HttpStream.done") doneLatch.countDown() },
        )
        try {
            val json = """[{"method":"GET","url":"$url","headers":{"accept":"application/json"},"credentials":"same-origin","ttlMs":15000}]"""
            store.startFromResolvedJson(
                json,
                onPrepare = { req ->
                    req.headers["Authorization"] = "Bearer host-secret"
                    true
                },
            )
            requests.awaitEnded(1)
            assertEquals("Bearer host-secret", seenAuth.get())
            assertTrue(
                store.claim(
                    1,
                    "GET",
                    url,
                    mapOf("Accept" to "application/json"),
                    "same-origin",
                    true,
                ),
            )
            assertTrue(doneLatch.await(LIMIT_SECONDS, TimeUnit.SECONDS))
        } finally {
            store.shutdown()
            server.stop(0)
        }
    }

    @Test
    fun refreshesTokenOn401PersistsStorageAndClaims() {
        val dataHits = AtomicInteger(0)
        val refreshHits = AtomicInteger(0)
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/refresh") { ex ->
            refreshHits.incrementAndGet()
            val body = """{"data":{"access_token":"fresh-tok-2"}}""".toByteArray(Charsets.UTF_8)
            ex.responseHeaders.add("Content-Type", "application/json")
            ex.sendResponseHeaders(200, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        server.createContext("/me") { ex ->
            dataHits.incrementAndGet()
            val auth = ex.requestHeaders.getFirst("Authorization") ?: ""
            if (auth == "Bearer fresh-tok-2") {
                val body = """{"ok":true}""".toByteArray(Charsets.UTF_8)
                ex.responseHeaders.add("Content-Type", "application/json")
                ex.sendResponseHeaders(200, body.size.toLong())
                ex.responseBody.use { it.write(body) }
            } else {
                ex.sendResponseHeaders(401, -1)
                ex.close()
            }
        }
        server.start()

        val url = "http://127.0.0.1:${server.address.port}/me"
        val refreshUrl = "http://127.0.0.1:${server.address.port}/refresh"
        val persisted = CopyOnWriteArrayList<Pair<String, String>>()
        val doneLatch = CountDownLatch(1)
        val requests = RequestPool()
        val store = BakePrefetchStore(
            postMain = { r -> r.run() },
            netPool = requests,
            dispatchEvent = { name, _ -> if (name == "HttpStream.done") doneLatch.countDown() },
        )
        try {
            val json = """[{"method":"GET","url":"$url","headers":{"authorization":"Bearer old-tok-1"},"credentials":"same-origin","ttlMs":15000,"sensitiveHeaders":["authorization"],"tokenRefresh":{"method":"POST","url":"$refreshUrl","headers":{"content-type":"application/json"},"body":"{\"refresh\":\"rt1\"}","when":"on401","onFailure":"useStoredHeaders","mappings":[{"header":"authorization","jsonPath":"data.access_token","valueTemplate":"Bearer {{value}}","storageKey":"kv:auth/access"}]}}]"""
            store.startFromResolvedJson(
                json,
                onPersistStorage = { k, v -> persisted.add(k to v) },
            )
            requests.awaitEnded(1)
            assertEquals(1, refreshHits.get())
            assertEquals(2, dataHits.get())
            assertEquals(listOf("kv:auth/access" to "fresh-tok-2"), persisted)
            assertTrue(
                store.claim(
                    1,
                    "GET",
                    url,
                    mapOf("Authorization" to "Bearer old-tok-1"),
                    "same-origin",
                    true,
                ),
            )
            assertTrue(doneLatch.await(LIMIT_SECONDS, TimeUnit.SECONDS))
        } finally {
            store.shutdown()
            server.stop(0)
        }
    }

    @Test
    fun stripsCustomSensitiveHeadersOnCrossOriginRedirect() {
        val seenAuth = java.util.concurrent.atomic.AtomicReference<String?>("UNSET")
        val seenPublic = java.util.concurrent.atomic.AtomicReference<String?>("UNSET")
        val target = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        target.createContext("/dest") { ex ->
            seenAuth.set(ex.requestHeaders.getFirst("Auth"))
            seenPublic.set(ex.requestHeaders.getFirst("X-Public"))
            val body = "ok".toByteArray(Charsets.UTF_8)
            ex.sendResponseHeaders(200, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        target.start()

        val src = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val targetUrl = "http://127.0.0.1:${target.address.port}/dest"
        src.createContext("/start") { ex ->
            ex.responseHeaders.add("Location", targetUrl)
            ex.sendResponseHeaders(302, -1)
            ex.close()
        }
        src.start()

        val srcUrl = "http://127.0.0.1:${src.address.port}/start"
        val requests = RequestPool()
        val store = BakePrefetchStore(
            postMain = { r -> r.run() },
            netPool = requests,
            dispatchEvent = { _, _ -> },
        )
        try {
            val json = """[{"method":"GET","url":"$srcUrl","headers":{"auth":"secret-val","x-public":"keep"},"credentials":"same-origin","ttlMs":15000,"sensitiveHeaders":["auth"]}]"""
            store.startFromResolvedJson(json)
            requests.awaitEnded(1)
            assertEquals(null, seenAuth.get())
            assertEquals("keep", seenPublic.get())
        } finally {
            store.shutdown()
            src.stop(0)
            target.stop(0)
        }
    }
}
