package com.bakenative

import android.content.Context
import android.os.Looper
import com.sun.net.httpserver.HttpServer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeHttpStreamTest {
    private fun appContext(): Context = RuntimeEnvironment.getApplication()

    private fun drainMainUntil(timeoutMs: Long = 5_000, predicate: () -> Boolean): Boolean {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            shadowOf(Looper.getMainLooper()).idle()
            if (predicate()) return true
            Thread.sleep(10)
        }
        shadowOf(Looper.getMainLooper()).idle()
        return predicate()
    }

    @Test
    fun binaryUploadPreservesBytesAcrossChunksAndHttpErrors() {
        val bytes = ByteArray(40000) { it.toByte() }
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/echo") { ex ->
            val body = ex.requestBody.readBytes()
            ex.sendResponseHeaders(422, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        server.start()
        try {
            val received = java.io.ByteArrayOutputStream()
            var done = false
            val host = BakeViewHost(
                context = appContext(),
                onDispatchEvent = { _, _, _, _ -> },
                onFireTimer = {},
                onFireRaf = { _, _ -> },
                onResolveFetch = { _, _, _, _, _ -> },
                onDispatchHostEvent = { name, payload ->
                    val event = payload as Map<*, *>
                    when (name) {
                        "HttpStream.open" -> assertEquals(422, (event["status"] as Number).toInt())
                        "HttpStream.chunk" -> received.write(event["chunk"] as ByteArray)
                        "HttpStream.done" -> done = true
                        "HttpStream.error" -> error(event.toString())
                    }
                },
            )
            val options = mapOf("method" to "POST", "binary" to true, "stream" to false, "body" to bytes)
            host.invokeModule("HttpStream", "open", listOf("http://127.0.0.1:${server.address.port}/echo", options))
            assertTrue(drainMainUntil { done })
            assertArrayEquals(bytes, received.toByteArray())
        } finally {
            server.stop(0)
        }
    }

    @Test
    fun aRequestThatMayNotFollowNeverReachesTheSecondAddress() {
        val seen = CopyOnWriteArrayList<String>()
        val second = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        second.createContext("/") { ex ->
            seen.add(ex.requestMethod)
            ex.sendResponseHeaders(204, -1)
            ex.close()
        }
        val first = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        first.createContext("/") { ex ->
            ex.requestBody.readBytes()
            ex.responseHeaders.add("Location", "http://127.0.0.1:${second.address.port}/")
            ex.sendResponseHeaders(ex.requestURI.path.drop(1).toInt(), -1)
            ex.close()
        }
        first.start()
        second.start()
        try {
            val opened = CopyOnWriteArrayList<Int>()
            var ended = 0
            val host = BakeViewHost(
                context = appContext(),
                onDispatchEvent = { _, _, _, _ -> },
                onFireTimer = {},
                onFireRaf = { _, _ -> },
                onResolveFetch = { _, _, _, _, _ -> },
                onDispatchHostEvent = { name, payload ->
                    if (name == "HttpStream.open") opened.add(((payload as Map<*, *>)["status"] as Number).toInt())
                    if (name == "HttpStream.done" || name == "HttpStream.error") ended++
                },
            )
            fun open(status: Int, method: String, extra: Map<String, Any?>) {
                val before = ended
                val options = mapOf("method" to method, "binary" to true, "stream" to false, "body" to "NOTE") + extra
                host.invokeModule("HttpStream", "open", listOf("http://127.0.0.1:${first.address.port}/$status", options))
                assertTrue("$method $status timed out", drainMainUntil { ended > before })
            }
            // 307 and 308: only the platform's own rule decides whether it follows them, so they have no control.
            for (status in listOf(301, 302, 303)) {
                open(status, "GET", emptyMap())
                assertEquals(204, opened.last())
            }
            assertEquals(3, seen.size)
            for (status in listOf(301, 302, 303, 307, 308)) {
                for (method in listOf("GET", "POST")) {
                    open(status, method, mapOf("redirect" to "error"))
                    assertEquals(status, opened.last())
                }
            }
            assertEquals(3, seen.size)
        } finally {
            first.stop(0)
            second.stop(0)
        }
    }

    @Test
    fun fetchStartForwardsRequestAndResponseHeadersAndHttpStreamDeliversIncrementalSseChunks() {
        val releaseSecondChunk = CountDownLatch(1)
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/echo") { ex ->
            val token = ex.requestHeaders.getFirst("X-Client-Token") ?: ""
            val body = ex.requestBody.readBytes().toString(Charsets.UTF_8)
            val resp = """{"token":"$token","echo":$body}""".toByteArray(Charsets.UTF_8)
            ex.responseHeaders.add("Content-Type", "application/json")
            ex.responseHeaders.add("X-Server-Tag", "relay-v1")
            ex.sendResponseHeaders(201, resp.size.toLong())
            ex.responseBody.use { it.write(resp) }
        }
        server.createContext("/sse") { ex ->
            ex.responseHeaders.add("Content-Type", "text/event-stream")
            ex.responseHeaders.add("X-Stream-Mode", "live")
            ex.sendResponseHeaders(200, 0) // chunked transfer encoding
            val out = ex.responseBody
            out.write("event: delta\ndata: {\"t\":\"one\"}\n\n".toByteArray(Charsets.UTF_8))
            out.flush()
            releaseSecondChunk.await(3, TimeUnit.SECONDS)
            out.write("event: delta\ndata: {\"t\":\"two\"}\n\n".toByteArray(Charsets.UTF_8))
            out.flush()
            out.close()
        }
        server.start()
        val baseUrl = "http://127.0.0.1:${server.address.port}"

        try {
            val fetchResult = AtomicReference<Triple<Int, Map<String, String>, String>?>(null)
            val fetchErr = AtomicReference<String?>(null)
            val streamEvents = CopyOnWriteArrayList<Pair<String, Map<*, *>>>()

            val host = BakeViewHost(
                context = appContext(),
                onDispatchEvent = { _, _, _, _ -> },
                onFireTimer = {},
                onFireRaf = { _, _ -> },
                onResolveFetch = { _, status, headers, body, err ->
                    fetchErr.set(err)
                    fetchResult.set(Triple(status, headers, body.toString(Charsets.UTF_8)))
                },
                onDispatchHostEvent = { name, payload ->
                    @Suppress("UNCHECKED_CAST")
                    streamEvents.add(name to (payload as Map<*, *>))
                },
            )

            // 1. Standard fetchStart preserves request & response headers
            host.fetchStart(
                reqId = 42,
                url = "$baseUrl/echo",
                method = "POST",
                headers = mapOf("X-Client-Token" to "secret-99", "Content-Type" to "application/json"),
                body = """{"hello":"world"}""",
            )
            assertTrue("fetchStart timed out", drainMainUntil { fetchResult.get() != null })
            assertNull(fetchErr.get())
            val (status, respHeaders, respBody) = fetchResult.get()!!
            assertEquals(201, status)
            assertEquals("application/json", respHeaders["content-type"])
            assertEquals("relay-v1", respHeaders["x-server-tag"])
            val parsedBody = JSONObject(respBody)
            assertEquals("secret-99", parsedBody.getString("token"))
            assertEquals("world", parsedBody.getJSONObject("echo").getString("hello"))

            // 2. HttpStream delivers first SSE chunk BEFORE server sends second chunk
            val args = listOf(
                "$baseUrl/sse",
                mapOf(
                    "method" to "GET",
                    "headers" to mapOf("Accept" to "text/event-stream"),
                ),
            )
            val sid = (host.invokeModule("HttpStream", "open", args) as Number).toInt()
            assertTrue(sid > 0)

            assertTrue(
                "first SSE chunk should arrive before server finishes",
                drainMainUntil {
                    streamEvents.any { (k, v) ->
                        k == "HttpStream.chunk" && (v["id"] as? Number)?.toInt() == sid && (v["chunk"]?.toString() ?: "").contains("one")
                    }
                },
            )
            // Verify stream is NOT done yet while server is paused on latch
            assertTrue(streamEvents.none { (k, _) -> k == "HttpStream.done" })
            val openEv = streamEvents.first { (k, _) -> k == "HttpStream.open" }.second
            assertEquals(200, (openEv["status"] as Number).toInt())
            val openHeaders = openEv["headers"] as Map<*, *>
            assertEquals("text/event-stream", openHeaders["content-type"])
            assertEquals("live", openHeaders["x-stream-mode"])

            // Release second chunk & verify completion
            releaseSecondChunk.countDown()
            assertTrue(
                "stream done event timed out",
                drainMainUntil { streamEvents.any { (k, v) -> k == "HttpStream.done" && (v["id"] as? Number)?.toInt() == sid } },
            )
            val allChunks = streamEvents
                .filter { (k, v) -> k == "HttpStream.chunk" && (v["id"] as? Number)?.toInt() == sid }
                .joinToString("") { it.second["chunk"]?.toString() ?: "" }
            assertTrue(allChunks.contains("one"))
            assertTrue(allChunks.contains("two"))
        } finally {
            releaseSecondChunk.countDown()
            server.stop(0)
        }
    }
}
