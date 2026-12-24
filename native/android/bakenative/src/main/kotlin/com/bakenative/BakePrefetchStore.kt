package com.bakenative

import org.json.JSONArray
import org.json.JSONObject
import java.lang.ref.WeakReference
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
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
    private val openConnection: (URL) -> HttpURLConnection = { it.openConnection() as HttpURLConnection },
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
            parsePrefetchUrl(raw, allowHttp)?.canonical
    }

    private class Entry(
        val plan: PrefetchPlan,
        val generation: Long,
        val onPersistStorage: ((String, String) -> Unit)?,
    ) {
        val cancelled = AtomicBoolean(false)
        val connRef = AtomicReference<HttpURLConnection?>()
        val state = BakePrefetchState(plan.ttlNanos)
        val pending = ArrayDeque<Runnable>()
        var posting = false
        val refreshedHeaders = LinkedHashMap<String, String>()
    }

    private val netPool = Executors.newCachedThreadPool { r ->
        Thread(r, "BakePrefetch-net").apply { isDaemon = true }
    }
    /** Its thread ends after the clean-up, also when nobody calls [shutdown]. */
    private val cleanupExec = ScheduledThreadPoolExecutor(1) { r ->
        Thread(r, "BakePrefetch-cleanup").apply { isDaemon = true }
    }.apply {
        setKeepAliveTime(1, TimeUnit.SECONDS)
        allowCoreThreadTimeOut(true)
        removeOnCancelPolicy = true
    }
    private val lock = Any()
    private val unclaimed = ArrayList<Entry>()
    private val claimedEntries = HashMap<Int, Entry>()
    private var generation = 0L
    private var graceFuture: ScheduledFuture<*>? = null
    private var isShutdown = false

    @Volatile var startedCount = 0
        private set
    @Volatile var claimedCount = 0
        private set
    val executorsShutdown: Boolean get() = cleanupExec.isShutdown && netPool.isShutdown

    fun startFromResolvedJson(
        resolvedJson: String,
        onPrepare: ((BakePrefetchRequest) -> Boolean)? = null,
        allowHttp: Boolean = false,
        onPersistStorage: ((String, String) -> Unit)? = null,
    ) {
        val currentGen = synchronized(lock) {
            if (isShutdown) return
            generation
        }
        val arr = runCatching { JSONArray(resolvedJson) }.getOrNull() ?: return
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val plan = preparePrefetch(obj, allowHttp, onPrepare)
            synchronized(lock) {
                if (isShutdown || generation != currentGen) return
                if (plan != null) {
                    val entry = Entry(plan, currentGen, onPersistStorage)
                    unclaimed.add(entry)
                    startedCount++
                    launchEntry(entry)
                }
            }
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
            val conn = openConnection(wire)
            entry.connRef.set(conn)
            var handedOff = false
            try {
                check(!entry.cancelled.get()) { "Prefetch cancelled" }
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
                    val responseHeaders = normalizeResponseHeaders(conn.headerFields)
                    val response = Response(conn, method, PrefetchHead(status, responseHeaders, url, hop > 0))
                    handedOff = true
                    return response
                }
                check(hop < MAX_REDIRECTS) { "Too many redirects" }
                val next = checkNotNull(parsePrefetchUrl(URL(wire, location).toString(), plan.allowHttp)) {
                    "Redirect blocked by prefetch security policy"
                }
                if (next.origin != parsed.origin) {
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
                val expectedGen = entry.generation
                postMain(Runnable {
                    for ((key, value) in result.persist) {
                        synchronized(lock) {
                            if (generation != expectedGen || isShutdown || entry.cancelled.get()) return@Runnable
                        }
                        runCatching { persist(key, value) }
                    }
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
                    synchronized(lock) { entry.refreshedHeaders.putAll(values) }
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
                val accepted = synchronized(lock) {
                    if (!entry.state.receive(head)) {
                        unclaimed.remove(entry)
                        false
                    } else {
                        entry.state.streamId?.let { enqueueOpen(entry, it, head) }
                        true
                    }
                }
                if (!accepted) return@execute
                postPending(entry)

                val rawStream = if (status in 200..399) conn.inputStream else conn.errorStream
                if (rawStream != null && response.method != "HEAD" && status !in setOf(204, 205, 304)) {
                    rawStream.use { input ->
                        val buf = ByteArray(16 * 1024)
                        while (!entry.cancelled.get()) {
                            val n = input.read(buf)
                            if (n <= 0) break
                            if (!receiveChunk(entry, buf.copyOf(n))) break
                        }
                    }
                }
                finishEntry(entry, status, null)
            } catch (t: Throwable) {
                finishEntry(entry, status, t.message ?: t.javaClass.simpleName)
            } finally {
                entry.connRef.set(null)
                runCatching { conn?.disconnect() }
            }
        }
    }

    private fun receiveChunk(entry: Entry, bytes: ByteArray): Boolean {
        synchronized(lock) {
            if (entry.state.discarded) return false
            val id = entry.state.streamId
            if (id == null) {
                val accepted = entry.state.buffer(bytes)
                if (!accepted) unclaimed.remove(entry)
                return accepted
            }
            enqueueChunk(entry, id, bytes)
        }
        postPending(entry)
        return true
    }

    private fun finishEntry(entry: Entry, status: Int, error: String?) {
        val now = nowNanos()
        synchronized(lock) {
            if (entry.state.discarded) return
            entry.state.finish(now, error == null && status in 200..299)
            val sid = entry.state.streamId
            if (sid == null) {
                if (entry.state.discarded) unclaimed.remove(entry)
                return
            }
            enqueueEnd(entry, sid, status, error)
        }
        postPending(entry)
    }

    // Stage replay and live events under the same lock. Only one producer posts a
    // given entry's FIFO at a time, even if postMain executes inline or reenters.
    private fun postPending(entry: Entry) {
        synchronized(lock) {
            if (entry.posting || entry.pending.isEmpty()) return
            entry.posting = true
        }
        drainPosts(entry)
    }

    private fun drainPosts(entry: Entry) {
        while (true) {
            val next = synchronized(lock) {
                entry.pending.removeFirstOrNull() ?: run {
                    entry.posting = false
                    return
                }
            }
            postMain(next)
        }
    }

    private fun enqueue(
        entry: Entry, id: Int, name: String, payload: Map<String, Any?>, terminal: Boolean = false,
    ) {
        entry.pending.addLast(Runnable {
            synchronized(lock) {
                // Entry identity also protects a new claim reusing an aborted ID.
                if (claimedEntries[id] !== entry) return@Runnable
                if (terminal) claimedEntries.remove(id)
            }
            dispatchEvent(name, payload)
        })
    }

    private fun enqueueOpen(entry: Entry, id: Int, head: PrefetchHead) {
        enqueue(entry, id, "HttpStream.open", mapOf(
            "id" to id.toDouble(),
            "status" to head.status.toDouble(),
            "headers" to head.headers,
            "url" to head.finalUrl,
            "redirected" to head.redirected,
            "prefetched" to true,
        ))
    }

    private fun enqueueChunk(entry: Entry, id: Int, bytes: ByteArray, end: Boolean = false) {
        val chunk = entry.state.decoder?.decode(bytes, end) ?: bytes
        if (chunk == "") return
        enqueue(entry, id, "HttpStream.chunk", mapOf("id" to id.toDouble(), "chunk" to chunk))
    }

    private fun enqueueEnd(entry: Entry, id: Int, status: Int, error: String?) {
        if (error == null && !entry.state.binary) enqueueChunk(entry, id, ByteArray(0), end = true)
        val payload = mutableMapOf<String, Any?>("id" to id.toDouble(), "aborted" to false)
        if (error == null) payload["status"] = status.toDouble() else payload["error"] = error
        enqueue(entry, id, if (error == null) "HttpStream.done" else "HttpStream.error", payload, terminal = true)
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
        val normCreds = prefetchCredentials(credentials)
        val normBody = body?.takeIf { it.isNotEmpty() }

        val normalized = normalizePrefetchHeaders(headers)
        val now = nowNanos()
        val count: Int
        val entry = synchronized(lock) {
            if (isShutdown || streamId in claimedEntries) return false
            val idx = unclaimed.indexOfFirst { e ->
                e.plan.matches(upper, canon, normCreds, normBody, normalized, e.refreshedHeaders)
            }
            if (idx < 0) return false
            val e = unclaimed.removeAt(idx)
            val replay = e.state.claim(streamId, binary, now) ?: return false
            claimedEntries[streamId] = e
            // Reserve the FIFO until onClaimed returns. The worker can append live
            // chunks while the callback runs, but cannot post ahead of it.
            e.posting = true
            count = ++claimedCount
            replay.head?.let { enqueueOpen(e, streamId, it) }
            for (chunk in replay.chunks) enqueueChunk(e, streamId, chunk)
            if (replay.complete) enqueueEnd(e, streamId, checkNotNull(replay.head).status, null)
            e
        }
        try {
            onClaimed?.invoke(count)
        } finally {
            drainPosts(entry)
        }
        return true
    }

    private fun cancelLocked(entry: Entry) {
        entry.cancelled.set(true)
        entry.state.discard()
        entry.pending.clear()
        val conn = entry.connRef.getAndSet(null) ?: return
        netPool.execute { runCatching { conn.disconnect() } }
    }

    fun abort(streamId: Int): Boolean = synchronized(lock) {
        val entry = claimedEntries.remove(streamId) ?: return false
        cancelLocked(entry)
        true
    }

    fun cancelAll() = synchronized(lock) {
        generation++
        graceFuture?.cancel(false)
        graceFuture = null
        startedCount = 0
        claimedCount = 0
        unclaimed.forEach(::cancelLocked)
        unclaimed.clear()
        claimedEntries.values.forEach(::cancelLocked)
        claimedEntries.clear()
    }

    /**
     * Ends the requests that nobody claims within [graceMs]. The waiting task does not hold this store,
     * and with it the root. A request that still runs holds the store itself, so it is always ended.
     * Call it after [startFromResolvedJson], on the same thread: without an unclaimed request it schedules
     * nothing, and would miss one that starts later.
     */
    fun scheduleGraceCleanup(graceMs: Long = 3_000L) {
        synchronized(lock) {
            if (isShutdown) return
            graceFuture?.cancel(false)
            graceFuture = null
            if (unclaimed.isEmpty()) return
            val expectedGen = generation
            val store = WeakReference(this)
            graceFuture = cleanupExec.schedule(
                { store.get()?.dropUnclaimed(expectedGen) }, graceMs, TimeUnit.MILLISECONDS,
            )
        }
    }

    private fun dropUnclaimed(expectedGen: Long) = synchronized(lock) {
        if (generation == expectedGen) {
            unclaimed.forEach(::cancelLocked)
            unclaimed.clear()
        }
    }

    fun shutdown() {
        synchronized(lock) {
            if (isShutdown) return
            isShutdown = true
            cancelAll()
        }
        cleanupExec.shutdownNow()
        // Allow queued disconnects to complete.
        netPool.shutdown()
    }
}
