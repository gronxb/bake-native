package com.bakenative

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * Modular Frame-0 HTTP prefetch store for Android.
 *
 * Fires validated `bake-core::prefetch` requests on background threads before Hermes boots,
 * buffers up to [BakePrefetchState.MAX_BUFFER_BYTES] per entry under a single lock, and hands off `COMPLETED` or
 * `IN_FLIGHT` responses to `HttpStream.open` over the host's FIFO main-thread event dispatcher
 * without synchronous JSI reentrancy or chunk reordering.
 */
internal class BakePrefetchStore(
    private val postMain: (Runnable) -> Unit,
    private val dispatchEvent: (name: String, payload: Map<String, Any?>) -> Unit,
    private val onClaimed: ((Int) -> Unit)? = null,
    private val nowNanos: () -> Long = System::nanoTime,
) {
    companion object {
        private const val MAX_REDIRECTS = 5

        private val CROSS_ORIGIN_STRIP_HEADERS = setOf(
            "authorization",
            "cookie",
            "proxy-authorization",
            "host",
        )

        private val BODY_STRIP_HEADERS = setOf(
            "content-encoding",
            "content-language",
            "content-location",
            "content-type",
            "content-length",
            "transfer-encoding",
        )

        internal fun canonicalizeUrl(raw: String, allowHttp: Boolean = true) =
            canonicalPrefetchUrl(raw, allowHttp)
    }

    private class Entry(
        val plan: PrefetchPlan,
        val generation: Long,
        val onPersistStorage: ((String, String) -> Unit)?,
    ) {
        val cancelled = AtomicBoolean(false)
        val connRef = AtomicReference<HttpURLConnection?>()
        val state = BakePrefetchState(plan.ttlNanos)
        val refreshedHeaders = LinkedHashMap<String, String>()
    }

    private val netPool = Executors.newCachedThreadPool { r ->
        Thread(r, "BakePrefetch-net").apply { isDaemon = true }
    }
    private val cleanupExec: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { r ->
        Thread(r, "BakePrefetch-cleanup").apply { isDaemon = true }
    }
    private val listLock = Any()
    private val unclaimed = ArrayList<Entry>()
    private val claimedEntries = ConcurrentHashMap<Int, Entry>()
    private val abortedStreamIds = ConcurrentHashMap.newKeySet<Int>()
    private val generation = AtomicLong(0L)
    private val graceFutureRef = AtomicReference<ScheduledFuture<*>?>(null)
    private val startedCounter = AtomicInteger(0)
    private val claimedCounter = AtomicInteger(0)
    private val isShutdown = AtomicBoolean(false)

    val startedCount: Int get() = startedCounter.get()
    val claimedCount: Int get() = claimedCounter.get()

    fun startFromResolvedJson(
        resolvedJson: String,
        onPrepare: ((BakePrefetchRequest) -> Boolean)? = null,
        allowHttp: Boolean = false,
        onPersistStorage: ((String, String) -> Unit)? = null,
    ) {
        if (isShutdown.get()) return
        val arr = runCatching { JSONArray(resolvedJson) }.getOrNull() ?: return
        val currentGen = generation.get()
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val plan = preparePrefetch(obj, allowHttp, onPrepare) ?: continue
            val entry = Entry(plan, currentGen, onPersistStorage)
            synchronized(listLock) { unclaimed.add(entry) }
            startedCounter.incrementAndGet()
            launchEntry(entry)
        }
    }

    private class Response(val conn: HttpURLConnection, val method: String, val head: PrefetchHead)

    /** Both the prefetch and the optional refresh must enforce the same redirect policy. */
    private fun openResponse(entry: Entry, headers: Map<String, String>, refresh: TokenRefreshSpec? = null): Response {
        val plan = entry.plan
        var url = refresh?.url ?: plan.canonicalUrl
        var method = refresh?.method ?: plan.method
        val body = (if (refresh == null) plan.body else refresh.body)?.toByteArray(Charsets.UTF_8)
        val outgoing = LinkedHashMap(headers)
        val timeout = if (refresh == null) 15_000 else 10_000
        var hop = 0
        while (true) {
            check(!entry.cancelled.get()) { "Prefetch cancelled" }
            val parsed = checkNotNull(parsePrefetchUrl(url, plan.allowHttp)) { "Prefetch URL rejected by security policy" }
            val wire = URL(parsed.canonical.substringBefore('#'))
            val conn = wire.openConnection() as HttpURLConnection
            entry.connRef.set(conn)
            var handedOff = false
            try {
                conn.requestMethod = method
                conn.instanceFollowRedirects = false
                conn.connectTimeout = timeout
                conn.readTimeout = timeout
                conn.useCaches = refresh == null
                for ((key, value) in outgoing) conn.setRequestProperty(key, value)
                if (refresh == null && "cookie" !in outgoing &&
                    (plan.credentials == "omit" || (hop > 0 && plan.credentials == "same-origin"))
                ) {
                    conn.setRequestProperty("Cookie", "")
                }
                if (method == "POST" && body != null && body.isNotEmpty()) {
                    conn.doOutput = true
                    conn.setFixedLengthStreamingMode(body.size)
                    conn.outputStream.use { it.write(body) }
                }
                check(!entry.cancelled.get()) { "Prefetch cancelled" }
                val status = conn.responseCode
                val location = if (status in setOf(301, 302, 303, 307, 308)) conn.getHeaderField("Location")?.trim() else null
                if (location.isNullOrEmpty()) {
                    val responseHeaders = LinkedHashMap<String, String>()
                    conn.headerFields?.forEach { (key, values) ->
                        if (key != null && !values.isNullOrEmpty()) responseHeaders[key.lowercase(Locale.ROOT)] = values.joinToString(", ")
                    }
                    val response = Response(conn, method, PrefetchHead(status, responseHeaders, url, hop > 0))
                    handedOff = true
                    return response
                }
                check(hop < MAX_REDIRECTS) { "Too many redirects" }
                val next = checkNotNull(parsePrefetchUrl(URL(wire, location).toString(), plan.allowHttp)) {
                    "Redirect blocked by prefetch security policy"
                }
                if (next.scheme != parsed.scheme || next.host != parsed.host || next.port != parsed.port) {
                    outgoing.keys.removeAll { it in CROSS_ORIGIN_STRIP_HEADERS || it in plan.sensitiveHeaders }
                }
                if (method == "POST" && status in 301..303) {
                    method = "GET"
                    outgoing.keys.removeAll(BODY_STRIP_HEADERS)
                }
                url = next.canonical
                hop++
            } finally {
                if (!handedOff) runCatching { conn.disconnect() }
            }
        }
    }

    private fun executeTokenRefresh(entry: Entry, spec: TokenRefreshSpec): Map<String, String>? {
        var conn: HttpURLConnection? = null
        try {
            val response = openResponse(entry, spec.headers, spec)
            conn = response.conn
            if (response.head.status !in 200..299) return null
            val rawBytes = conn.inputStream?.use { input ->
                val out = java.io.ByteArrayOutputStream()
                val buf = ByteArray(8 * 1024)
                var total = 0
                while (!entry.cancelled.get()) {
                    val n = input.read(buf)
                    if (n <= 0) break
                    total += n
                    if (total > 256 * 1024) return null
                    out.write(buf, 0, n)
                }
                out.toByteArray()
            } ?: return null
            val jsonObj = runCatching { JSONObject(String(rawBytes, Charsets.UTF_8)) }.getOrNull() ?: return null
            val result = spec.mapResponse(jsonObj) ?: return null
            val persist = entry.onPersistStorage
            if (persist != null && result.persist.isNotEmpty()) {
                postMain(Runnable {
                    for ((key, value) in result.persist) runCatching { persist(key, value) }
                })
            }
            return result.values
        } catch (_: Throwable) {
            return null
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    private fun launchEntry(entry: Entry) {
        netPool.execute {
            var status = 200
            var conn: HttpURLConnection? = null
            try {
                val headers = LinkedHashMap(entry.plan.headers)
                val spec = entry.plan.tokenRefresh
                fun refresh(spec: TokenRefreshSpec): Boolean {
                    val values = executeTokenRefresh(entry, spec) ?: return false
                    headers.putAll(values)
                    synchronized(entry.state) { entry.refreshedHeaders.putAll(values) }
                    return true
                }
                if (spec?.whenMode == "always" && !refresh(spec) && spec.onFailure == "skip") {
                    finishEntry(entry, 0, "Token refresh failed")
                    return@execute
                }
                var response = openResponse(entry, headers)
                conn = response.conn
                if (response.head.status == 401 && spec?.whenMode == "on401" && !entry.cancelled.get()) {
                    if (refresh(spec)) {
                        conn.disconnect()
                        response = openResponse(entry, headers)
                        conn = response.conn
                    } else {
                        entry.connRef.set(conn)
                    }
                }
                val head = response.head
                status = head.status
                val accepted = synchronized(entry.state) {
                    if (!entry.state.receive(head)) false else {
                        entry.state.streamId?.let { enqueueOpen(entry.generation, it, head) }
                        true
                    }
                }
                if (!accepted) {
                    synchronized(listLock) { unclaimed.remove(entry) }
                    return@execute
                }

                val rawStream = if (status in 200..399) conn.inputStream else conn.errorStream
                if (rawStream != null && response.method != "HEAD" && status !in setOf(204, 205, 304)) {
                    rawStream.use { input ->
                        val buf = ByteArray(16 * 1024)
                        while (!entry.cancelled.get()) {
                            val n = input.read(buf)
                            if (n <= 0) break
                            val slice = buf.copyOf(n)
                            val acceptedChunk = synchronized(entry.state) {
                                val sid = entry.state.streamId
                                when {
                                    entry.state.discarded -> false
                                    sid == null -> entry.state.buffer(slice)
                                    else -> {
                                        enqueueChunk(entry.generation, sid, slice, entry.state.binary)
                                        true
                                    }
                                }
                            }
                            if (!acceptedChunk) {
                                synchronized(listLock) { unclaimed.remove(entry) }
                                break
                            }
                        }
                    }
                }
                finishEntry(entry, status, null)
            } catch (t: Throwable) {
                finishEntry(entry, status, t.message ?: t.javaClass.simpleName)
            } finally {
                runCatching { conn?.disconnect() }
            }
        }
    }

    private fun finishEntry(entry: Entry, status: Int, error: String?) {
        val aborted = entry.cancelled.get()
        val attachedSid = synchronized(entry.state) {
            if (entry.state.discarded) return
            entry.state.finish(nowNanos(), error == null && !aborted && status in 200..299)
            if (!entry.state.discarded) return
            entry.state.streamId
        }
        val sid = attachedSid ?: run {
            synchronized(listLock) { unclaimed.remove(entry) }
            return
        }
        claimedEntries.remove(sid)
        val gen = entry.generation
        if (aborted) {
            val payload = linkedMapOf<String, Any?>(
                "id" to sid.toDouble(),
                "error" to (error ?: "The operation was aborted."),
                "aborted" to true,
            )
            postEvent(gen, sid, "HttpStream.error", payload)
        } else if (error != null) {
            val payload = linkedMapOf<String, Any?>(
                "id" to sid.toDouble(),
                "error" to error,
                "aborted" to false,
            )
            postEvent(gen, sid, "HttpStream.error", payload)
        } else {
            val payload = linkedMapOf<String, Any?>(
                "id" to sid.toDouble(),
                "status" to status.toDouble(),
                "aborted" to false,
            )
            postEvent(gen, sid, "HttpStream.done", payload)
        }
    }

    private fun postEvent(expectedGen: Long, streamId: Int, name: String, payload: Map<String, Any?>) {
        postMain(Runnable {
            if (generation.get() != expectedGen) return@Runnable
            if (streamId in abortedStreamIds) return@Runnable
            dispatchEvent(name, payload)
        })
    }

    private fun enqueueOpen(expectedGen: Long, streamId: Int, head: PrefetchHead) {
        val payload = linkedMapOf<String, Any?>(
            "id" to streamId.toDouble(),
            "status" to head.status.toDouble(),
            "headers" to head.headers,
            "url" to head.finalUrl,
            "redirected" to head.redirected,
            "prefetched" to true,
        )
        postEvent(expectedGen, streamId, "HttpStream.open", payload)
    }

    private fun enqueueChunk(expectedGen: Long, streamId: Int, bytes: ByteArray, binary: Boolean) {
        val payload: Map<String, Any?> = if (binary) {
            mapOf("id" to streamId.toDouble(), "chunk" to bytes)
        } else {
            mapOf("id" to streamId.toDouble(), "chunk" to String(bytes, Charsets.UTF_8))
        }
        postEvent(expectedGen, streamId, "HttpStream.chunk", payload)
    }

    fun claim(
        streamId: Int,
        method: String,
        url: String,
        headers: Map<String, String>,
        credentials: String,
        binary: Boolean,
        body: String? = null,
    ): Boolean {
        val upper = method.trim().uppercase(Locale.ROOT)
        if (upper != "GET" && upper != "HEAD" && upper != "POST") return false
        val canon = canonicalizeUrl(url, allowHttp = true) ?: return false
        val normCreds = when (credentials) {
            "include", "omit" -> credentials
            else -> "same-origin"
        }
        val normBody = body?.takeIf { it.isNotEmpty() }

        val normalized = normalizePrefetchHeaders(headers)
        val entry = synchronized(listLock) {
            val idx = unclaimed.indexOfFirst { e ->
                synchronized(e.state) {
                    !e.state.discarded && e.plan.matches(upper, canon, normCreds, normBody, normalized, e.refreshedHeaders)
                }
            }
            if (idx < 0) return false
            unclaimed.removeAt(idx)
        }
        synchronized(entry.state) {
            val replay = entry.state.claim(streamId, binary, nowNanos()) ?: return false
            if (!replay.complete) claimedEntries[streamId] = entry
            val count = claimedCounter.incrementAndGet()
            onClaimed?.invoke(count)
            replay.head?.let { enqueueOpen(entry.generation, streamId, it) }
            for (chunk in replay.chunks) {
                if (chunk.isNotEmpty()) enqueueChunk(entry.generation, streamId, chunk, binary)
            }
            if (replay.complete) {
                val done = mapOf(
                    "id" to streamId.toDouble(),
                    "status" to checkNotNull(replay.head).status.toDouble(),
                    "aborted" to false,
                )
                postEvent(entry.generation, streamId, "HttpStream.done", done)
            }
            return true
        }
    }

    private fun disconnectAsync(conn: HttpURLConnection?) {
        if (conn == null) return
        runCatching { netPool.execute { runCatching { conn.disconnect() } } }
    }

    fun abort(streamId: Int): Boolean {
        val entry = claimedEntries.remove(streamId) ?: return false
        abortedStreamIds.add(streamId)
        entry.cancelled.set(true)
        disconnectAsync(entry.connRef.getAndSet(null))
        return true
    }

    fun cancelAll() {
        generation.incrementAndGet()
        graceFutureRef.getAndSet(null)?.cancel(false)
        abortedStreamIds.clear()
        startedCounter.set(0)
        claimedCounter.set(0)
        val toCancel = ArrayList<Entry>()
        synchronized(listLock) {
            toCancel.addAll(unclaimed)
            unclaimed.clear()
        }
        toCancel.addAll(claimedEntries.values)
        claimedEntries.clear()
        for (e in toCancel) {
            e.cancelled.set(true)
            synchronized(e.state) { e.state.discard() }
            disconnectAsync(e.connRef.getAndSet(null))
        }
    }

    fun scheduleGraceCleanup(graceMs: Long = 3_000L) {
        if (isShutdown.get()) return
        graceFutureRef.getAndSet(null)?.cancel(false)
        val expectedGen = generation.get()
        val future = runCatching {
            cleanupExec.schedule({
                if (generation.get() != expectedGen) return@schedule
                val stale = ArrayList<Entry>()
                synchronized(listLock) {
                    if (generation.get() != expectedGen) return@synchronized
                    stale.addAll(unclaimed)
                    unclaimed.clear()
                }
                for (e in stale) {
                    e.cancelled.set(true)
                    synchronized(e.state) { e.state.discard() }
                    disconnectAsync(e.connRef.getAndSet(null))
                }
            }, graceMs, TimeUnit.MILLISECONDS)
        }.getOrNull()
        graceFutureRef.set(future)
    }

    fun shutdown() {
        isShutdown.set(true)
        cancelAll()
        cleanupExec.shutdownNow()
        netPool.shutdownNow()
    }
}
