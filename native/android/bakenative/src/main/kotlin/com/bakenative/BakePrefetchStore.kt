package com.bakenative

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

/** Mutable Frame-0 prefetch request handed to optional Brownfield `onPreparePrefetch` hooks. */
class BakePrefetchRequest(
    val method: String,
    var url: String,
    val headers: MutableMap<String, String>,
    val credentials: String,
    val ttlMs: Long,
)

/**
 * Modular Frame-0 HTTP prefetch store for Android.
 *
 * Fires validated `bake-core::prefetch` requests on background threads before Hermes boots,
 * buffers up to [MAX_BUFFER_BYTES] per entry under a single lock, and hands off `COMPLETED` or
 * `IN_FLIGHT` responses to `HttpStream.open` over the host's FIFO main-thread event dispatcher
 * without synchronous JSI reentrancy or chunk reordering.
 */
internal class BakePrefetchStore(
    private val postMain: (Runnable) -> Unit,
    private val dispatchEvent: (name: String, payload: Map<String, Any?>) -> Unit,
) {
    companion object {
        const val MAX_BUFFER_BYTES = 2 * 1024 * 1024

        private val TRANSPORT_HEADERS = setOf(
            "user-agent",
            "host",
            "accept-encoding",
            "connection",
            "content-length",
        )

        internal fun canonicalizeUrl(raw: String): String? {
            val trimmed = raw.trim()
            if (trimmed.isEmpty()) return null
            val uri = runCatching { URI(trimmed) }.getOrNull() ?: return null
            val scheme = uri.scheme?.lowercase() ?: return null
            if (scheme != "http" && scheme != "https") return null
            val host = uri.host?.lowercase() ?: return null
            if (host.isEmpty()) return null
            val defaultPort = if (scheme == "https") 443 else 80
            val portPart = if (uri.port != -1 && uri.port != defaultPort) ":${uri.port}" else ""
            val rawPath = uri.rawPath.orEmpty().ifEmpty { "/" }
            val queryPart = uri.rawQuery?.let { "?$it" }.orEmpty()
            val fragPart = uri.rawFragment?.let { "#$it" }.orEmpty()
            return "$scheme://$host$portPart$rawPath$queryPart$fragPart"
        }

        internal fun normalizeHeaders(
            headers: Map<String, String>,
            ignoredKeys: Set<String> = emptySet(),
        ): Map<String, String> {
            val out = LinkedHashMap<String, String>()
            for ((k, v) in headers) {
                val lk = k.trim().lowercase()
                if (lk.isEmpty() || lk in TRANSPORT_HEADERS || lk in ignoredKeys) continue
                out[lk] = v.trim()
            }
            return out
        }
    }

    private data class HeadInfo(
        val status: Int,
        val headers: Map<String, String>,
        val finalUrl: String,
        val redirected: Boolean,
    )

    private enum class Phase { IN_FLIGHT, COMPLETED, DISCARDED }

    private class Entry(
        val method: String,
        val canonicalUrl: String,
        val credentials: String,
        val declaredHeaders: Map<String, String>,
        val hostInjectedHeaderKeys: Set<String>,
        val ttlMs: Long,
        val cancelled: AtomicBoolean = AtomicBoolean(false),
        val connRef: AtomicReference<HttpURLConnection?> = AtomicReference(null),
    ) {
        val lock = Any()
        var phase: Phase = Phase.IN_FLIGHT
        var head: HeadInfo? = null
        val chunks = ArrayList<ByteArray>()
        var bufferedBytes: Int = 0
        var completedAtMs: Long = 0L
        var attachedStreamId: Int? = null
        var attachedBinary: Boolean = true
    }

    private val netPool = Executors.newCachedThreadPool()
    private val cleanupExec: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor()
    private val listLock = Any()
    private val unclaimed = ArrayList<Entry>()
    private val claimedEntries = ConcurrentHashMap<Int, Entry>()
    private val startedCounter = AtomicInteger(0)
    private val claimedCounter = AtomicInteger(0)

    val startedCount: Int get() = startedCounter.get()
    val claimedCount: Int get() = claimedCounter.get()

    fun startFromResolvedJson(
        resolvedJson: String,
        onPrepare: ((BakePrefetchRequest) -> Boolean)? = null,
    ) {
        val arr = runCatching { JSONArray(resolvedJson) }.getOrNull() ?: return
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val method = obj.optString("method", "GET").uppercase()
            if (method != "GET" && method != "HEAD") continue
            val url = obj.optString("url", "")
            if (url.isEmpty()) continue
            val headers = LinkedHashMap<String, String>()
            val hdrObj = obj.optJSONObject("headers")
            if (hdrObj != null) {
                val keys = hdrObj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    headers[k.lowercase()] = hdrObj.optString(k, "")
                }
            }
            val credentials = obj.optString("credentials", "same-origin")
            val ttlMs = obj.optLong("ttlMs", 15_000L).coerceIn(1_000L, 60_000L)

            val declaredKeys = headers.keys.map { it.lowercase() }.toSet()
            val req = BakePrefetchRequest(method, url, headers, credentials, ttlMs)
            if (onPrepare != null && !onPrepare(req)) {
                continue
            }
            val hostAddedKeys = req.headers.keys.map { it.lowercase() }.filter { it !in declaredKeys }.toSet()
            val canon = canonicalizeUrl(req.url) ?: continue

            val entry = Entry(
                method = method,
                canonicalUrl = canon,
                credentials = credentials,
                declaredHeaders = normalizeHeaders(req.headers, hostAddedKeys),
                hostInjectedHeaderKeys = hostAddedKeys,
                ttlMs = ttlMs,
            )
            synchronized(listLock) {
                unclaimed.add(entry)
            }
            startedCounter.incrementAndGet()
            launchEntry(entry, req.url, req.headers)
        }
    }

    private fun launchEntry(entry: Entry, urlStr: String, headers: Map<String, String>) {
        netPool.execute {
            var status = 200
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    requestMethod = entry.method
                    connectTimeout = 15_000
                    readTimeout = 15_000
                    useCaches = true
                }
                entry.connRef.set(conn)
                for ((k, v) in headers) {
                    conn.setRequestProperty(k, v)
                }
                if (entry.cancelled.get()) {
                    finishEntry(entry, status, null)
                    return@execute
                }
                status = conn.responseCode
                val respHeaders = LinkedHashMap<String, String>()
                conn.headerFields?.forEach { (k, vals) ->
                    if (k != null && !vals.isNullOrEmpty()) {
                        respHeaders[k.lowercase()] = vals.joinToString(", ")
                    }
                }
                val finalUrl = runCatching { conn.url?.toString() }.getOrNull() ?: urlStr
                val head = HeadInfo(
                    status = status,
                    headers = respHeaders,
                    finalUrl = finalUrl,
                    redirected = finalUrl != urlStr,
                )

                synchronized(entry.lock) {
                    if (entry.phase != Phase.IN_FLIGHT) return@execute
                    entry.head = head
                    val sid = entry.attachedStreamId
                    if (sid != null) {
                        enqueueOpen(sid, head)
                    }
                }

                val rawStream = if (status in 200..399) conn.inputStream else conn.errorStream
                if (rawStream != null && entry.method != "HEAD" && status !in setOf(204, 205, 304)) {
                    rawStream.use { input ->
                        val buf = ByteArray(16 * 1024)
                        while (!entry.cancelled.get()) {
                            val n = input.read(buf)
                            if (n <= 0) break
                            val slice = buf.copyOf(n)
                            var overflow = false
                            synchronized(entry.lock) {
                                if (entry.phase != Phase.IN_FLIGHT) {
                                    overflow = true
                                } else {
                                    val sid = entry.attachedStreamId
                                    if (sid != null) {
                                        enqueueChunk(sid, slice, entry.attachedBinary)
                                    } else if (entry.bufferedBytes + n > MAX_BUFFER_BYTES) {
                                        entry.cancelled.set(true)
                                        entry.chunks.clear()
                                        entry.phase = Phase.DISCARDED
                                        overflow = true
                                    } else {
                                        entry.bufferedBytes += n
                                        entry.chunks.add(slice)
                                    }
                                }
                            }
                            if (overflow) break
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
        var attachedSid: Int? = null
        synchronized(entry.lock) {
            if (entry.phase != Phase.IN_FLIGHT) return
            attachedSid = entry.attachedStreamId
            if (attachedSid != null) {
                entry.phase = Phase.DISCARDED
                entry.chunks.clear()
            } else if (error == null && !aborted && entry.head != null && status in 200..299) {
                entry.completedAtMs = System.currentTimeMillis()
                entry.phase = Phase.COMPLETED
            } else {
                entry.chunks.clear()
                entry.phase = Phase.DISCARDED
            }
        }
        val sid = attachedSid ?: return
        claimedEntries.remove(sid)
        if (error != null) {
            val payload = linkedMapOf<String, Any?>(
                "id" to sid.toDouble(),
                "error" to error,
                "aborted" to aborted,
            )
            postMain(Runnable { dispatchEvent("HttpStream.error", payload) })
        } else {
            val payload = linkedMapOf<String, Any?>(
                "id" to sid.toDouble(),
                "status" to status.toDouble(),
                "aborted" to aborted,
            )
            postMain(Runnable { dispatchEvent("HttpStream.done", payload) })
        }
    }

    private fun enqueueOpen(streamId: Int, head: HeadInfo) {
        val payload = linkedMapOf<String, Any?>(
            "id" to streamId.toDouble(),
            "status" to head.status.toDouble(),
            "headers" to head.headers,
            "url" to head.finalUrl,
            "redirected" to head.redirected,
            "prefetched" to true,
        )
        postMain(Runnable { dispatchEvent("HttpStream.open", payload) })
    }

    private fun enqueueChunk(streamId: Int, bytes: ByteArray, binary: Boolean) {
        val payload: Map<String, Any?> = if (binary) {
            mapOf("id" to streamId.toDouble(), "chunk" to bytes)
        } else {
            mapOf("id" to streamId.toDouble(), "chunk" to String(bytes, Charsets.UTF_8))
        }
        postMain(Runnable { dispatchEvent("HttpStream.chunk", payload) })
    }

    fun claim(
        streamId: Int,
        method: String,
        url: String,
        headers: Map<String, String>,
        credentials: String,
        binary: Boolean,
    ): Boolean {
        val upper = method.trim().uppercase()
        if (upper != "GET" && upper != "HEAD") return false
        val canon = canonicalizeUrl(url) ?: return false
        val normCreds = when (credentials) {
            "include", "omit" -> credentials
            else -> "same-origin"
        }

        val entry: Entry = synchronized(listLock) {
            val idx = unclaimed.indexOfFirst { e ->
                e.method == upper &&
                    e.canonicalUrl == canon &&
                    e.credentials == normCreds &&
                    e.declaredHeaders == normalizeHeaders(headers, e.hostInjectedHeaderKeys)
            }
            if (idx < 0) return false
            unclaimed.removeAt(idx)
        }

        synchronized(entry.lock) {
            when (entry.phase) {
                Phase.COMPLETED -> {
                    val now = System.currentTimeMillis()
                    if (now - entry.completedAtMs > entry.ttlMs) {
                        entry.phase = Phase.DISCARDED
                        entry.chunks.clear()
                        return false
                    }
                    val head = entry.head ?: run {
                        entry.phase = Phase.DISCARDED
                        return false
                    }
                    val drained = ArrayList(entry.chunks)
                    entry.chunks.clear()
                    entry.phase = Phase.DISCARDED
                    claimedCounter.incrementAndGet()
                    enqueueOpen(streamId, head)
                    for (chunk in drained) {
                        if (chunk.isNotEmpty()) enqueueChunk(streamId, chunk, binary)
                    }
                    val donePayload = linkedMapOf<String, Any?>(
                        "id" to streamId.toDouble(),
                        "status" to head.status.toDouble(),
                        "aborted" to false,
                    )
                    postMain(Runnable { dispatchEvent("HttpStream.done", donePayload) })
                    return true
                }
                Phase.IN_FLIGHT -> {
                    entry.attachedStreamId = streamId
                    entry.attachedBinary = binary
                    claimedEntries[streamId] = entry
                    claimedCounter.incrementAndGet()
                    entry.head?.let { enqueueOpen(streamId, it) }
                    for (chunk in entry.chunks) {
                        if (chunk.isNotEmpty()) enqueueChunk(streamId, chunk, binary)
                    }
                    entry.chunks.clear()
                    return true
                }
                Phase.DISCARDED -> return false
            }
        }
    }

    fun abort(streamId: Int): Boolean {
        val entry = claimedEntries.remove(streamId) ?: return false
        entry.cancelled.set(true)
        runCatching { entry.connRef.get()?.disconnect() }
        return true
    }

    fun cancelAll() {
        val toCancel = ArrayList<Entry>()
        synchronized(listLock) {
            toCancel.addAll(unclaimed)
            unclaimed.clear()
        }
        toCancel.addAll(claimedEntries.values)
        claimedEntries.clear()
        for (e in toCancel) {
            e.cancelled.set(true)
            synchronized(e.lock) {
                e.phase = Phase.DISCARDED
                e.chunks.clear()
            }
            runCatching { e.connRef.get()?.disconnect() }
        }
    }

    fun scheduleGraceCleanup(graceMs: Long = 3_000L) {
        cleanupExec.schedule({
            val stale = ArrayList<Entry>()
            synchronized(listLock) {
                stale.addAll(unclaimed)
                unclaimed.clear()
            }
            for (e in stale) {
                e.cancelled.set(true)
                synchronized(e.lock) {
                    e.phase = Phase.DISCARDED
                    e.chunks.clear()
                }
                runCatching { e.connRef.get()?.disconnect() }
            }
        }, graceMs, TimeUnit.MILLISECONDS)
    }

    fun shutdown() {
        cancelAll()
        cleanupExec.shutdownNow()
    }
}
