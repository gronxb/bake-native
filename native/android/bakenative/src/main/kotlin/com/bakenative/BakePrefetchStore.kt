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
    private val onClaimed: ((Int) -> Unit)? = null,
) {
    companion object {
        const val MAX_BUFFER_BYTES = 2 * 1024 * 1024
        const val MAX_BODY_BYTES = 64 * 1024
        private const val MAX_REDIRECTS = 5

        private val TRANSPORT_HEADERS = setOf(
            "user-agent",
            "host",
            "accept-encoding",
            "connection",
            "content-length",
        )

        private val LOOPBACK_HOSTS = setOf(
            "localhost",
            "127.0.0.1",
            "[::1]",
            "::1",
            "10.0.2.2",
        )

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

        internal fun isLoopbackHost(host: String): Boolean {
            return host.lowercase(Locale.ROOT) in LOOPBACK_HOSTS
        }

        private data class ParsedUrl(
            val scheme: String,
            val host: String,
            val port: Int,
            val pathAndQuery: String,
            val canonical: String,
        )

        private fun parseUrl(raw: String, allowHttp: Boolean): ParsedUrl? {
            val trimmed = raw.trim()
            if (trimmed.isEmpty()) return null
            for (ch in trimmed) {
                if (ch.code <= 0x20 || ch.code == 0x7F) return null
            }
            val sep = trimmed.indexOf("://")
            if (sep <= 0) return null
            val scheme = trimmed.substring(0, sep).lowercase(Locale.ROOT)
            if (scheme != "http" && scheme != "https") return null
            val afterScheme = trimmed.substring(sep + 3)
            var authEnd = afterScheme.length
            for (i in afterScheme.indices) {
                val c = afterScheme[i]
                if (c == '/' || c == '?' || c == '#') {
                    authEnd = i
                    break
                }
            }
            val authority = afterScheme.substring(0, authEnd)
            val rest = afterScheme.substring(authEnd)
            if (authority.isEmpty() || '@' in authority) return null

            val hostRaw: String
            val portRaw: String?
            if (authority.startsWith('[')) {
                val close = authority.indexOf(']')
                if (close <= 1) return null
                hostRaw = authority.substring(0, close + 1)
                val rem = authority.substring(close + 1)
                portRaw = when {
                    rem.isEmpty() -> null
                    rem.startsWith(':') -> rem.substring(1)
                    else -> return null
                }
            } else {
                val colon = authority.lastIndexOf(':')
                if (colon >= 0) {
                    hostRaw = authority.substring(0, colon)
                    portRaw = authority.substring(colon + 1)
                } else {
                    hostRaw = authority
                    portRaw = null
                }
            }
            if (hostRaw.isEmpty()) return null
            val hostLower = hostRaw.lowercase(Locale.ROOT)
            if (scheme == "http" && !allowHttp && !isLoopbackHost(hostLower)) return null

            val defaultPort = if (scheme == "https") 443 else 80
            val port = if (portRaw.isNullOrEmpty()) {
                defaultPort
            } else {
                if (!portRaw.all { it in '0'..'9' }) return null
                val p = portRaw.toIntOrNull() ?: return null
                if (p !in 1..65535) return null
                p
            }
            val portPart = if (port != defaultPort) ":$port" else ""
            val normalizedRest = when {
                rest.isEmpty() -> "/"
                rest.startsWith('?') || rest.startsWith('#') -> "/$rest"
                else -> rest
            }
            val fragIdx = normalizedRest.indexOf('#')
            val pathAndQuery = if (fragIdx >= 0) normalizedRest.substring(0, fragIdx) else normalizedRest
            val canonical = "$scheme://$hostLower$portPart$normalizedRest"
            return ParsedUrl(scheme, hostLower, port, pathAndQuery, canonical)
        }

        internal fun canonicalizeUrl(raw: String, allowHttp: Boolean = true): String? {
            return parseUrl(raw, allowHttp)?.canonical
        }

        internal fun normalizeHeaders(
            headers: Map<String, String>,
            ignoredKeys: Set<String> = emptySet(),
        ): Map<String, String> {
            val out = LinkedHashMap<String, String>()
            for ((k, v) in headers) {
                val lk = k.trim().lowercase(Locale.ROOT)
                if (lk.isEmpty() || lk in TRANSPORT_HEADERS || lk in ignoredKeys) continue
                out[lk] = v.trim()
            }
            return out
        }
        private fun extractJsonDotPath(root: JSONObject, dotPath: String): String? {
            var cur: Any? = root
            for (seg in dotPath.split('.')) {
                if (seg.isEmpty()) return null
                cur = when (cur) {
                    is JSONObject -> if (cur.has(seg) && !cur.isNull(seg)) cur.get(seg) else return null
                    else -> return null
                }
            }
            return when (cur) {
                is String -> cur
                is Boolean -> cur.toString()
                is Number -> {
                    val d = cur.toDouble()
                    if (!d.isFinite()) return null
                    if (d % 1.0 == 0.0 && d >= Long.MIN_VALUE && d <= Long.MAX_VALUE) d.toLong().toString() else d.toString()
                }
                else -> null
            }
        }

        private fun applyValueTemplate(template: String, value: String): String {
            return if (template.isEmpty()) value else template.replace("{{value}}", value)
        }
    }

    private data class TokenRefreshMapping(
        val header: String,
        val jsonPath: String,
        val template: String,
        val storageKey: String?,
    )

    private data class TokenRefreshSpec(
        val method: String,
        val url: String,
        val headers: Map<String, String>,
        val body: String?,
        val whenMode: String,
        val onFailure: String,
        val responseMap: List<TokenRefreshMapping>,
    )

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
        val hostInjectedHeaders: Map<String, String>,
        val sensitiveHeaders: Set<String>,
        val tokenRefresh: TokenRefreshSpec?,
        val body: String?,
        val ttlNanos: Long,
        val allowHttp: Boolean,
        val generation: Long,
        val onPersistStorage: ((String, String) -> Unit)?,
        val cancelled: AtomicBoolean = AtomicBoolean(false),
        val connRef: AtomicReference<HttpURLConnection?> = AtomicReference(null),
    ) {
        val lock = Any()
        var phase: Phase = Phase.IN_FLIGHT
        var head: HeadInfo? = null
        val chunks = ArrayList<ByteArray>()
        var bufferedBytes: Int = 0
        var completedAtNanos: Long = 0L
        var attachedStreamId: Int? = null
        var attachedBinary: Boolean = true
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
            val method = obj.optString("method", "GET").trim().uppercase(Locale.ROOT)
            if (method != "GET" && method != "HEAD" && method != "POST") continue
            val url = obj.optString("url", "")
            if (url.isEmpty()) continue
            val rawBody = if (obj.isNull("body")) null else obj.optString("body", "").takeIf { it.isNotEmpty() }
            if (method != "POST" && rawBody != null) continue
            if (rawBody != null && rawBody.toByteArray(Charsets.UTF_8).size > MAX_BODY_BYTES) continue

            val headers = LinkedHashMap<String, String>()
            val hdrObj = obj.optJSONObject("headers")
            if (hdrObj != null) {
                val keys = hdrObj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    val lk = k.trim().lowercase(Locale.ROOT)
                    if (lk.isNotEmpty()) headers[lk] = hdrObj.optString(k, "").trim()
                }
            }
            val sensitiveHeaders = LinkedHashSet<String>()
            val sensArr = obj.optJSONArray("sensitiveHeaders")
            if (sensArr != null) {
                for (si in 0 until sensArr.length()) {
                    val s = sensArr.optString(si, "").trim().lowercase(Locale.ROOT)
                    if (s.isNotEmpty()) sensitiveHeaders.add(s)
                }
            }
            val tokenRefresh = parseTokenRefresh(obj.optJSONObject("tokenRefresh"))
            val credentials = when (obj.optString("credentials", "same-origin")) {
                "include" -> "include"
                "omit" -> "omit"
                else -> "same-origin"
            }
            val ttlMs = obj.optLong("ttlMs", 15_000L).coerceIn(1_000L, 60_000L)

            val declaredKeys = headers.keys.map { it.trim().lowercase(Locale.ROOT) }.toSet()
            val req = BakePrefetchRequest(method, url, headers, credentials, ttlMs)
            if (onPrepare != null && !onPrepare(req)) {
                continue
            }
            val canon = canonicalizeUrl(req.url, allowHttp) ?: continue
            val hostInjectedHeaders = LinkedHashMap<String, String>()
            val finalHeaders = LinkedHashMap<String, String>()
            for ((k, v) in req.headers) {
                val lk = k.trim().lowercase(Locale.ROOT)
                if (lk.isEmpty()) continue
                val tv = v.trim()
                finalHeaders[lk] = tv
                if (lk !in declaredKeys) {
                    hostInjectedHeaders[lk] = tv
                    sensitiveHeaders.add(lk)
                }
            }

            val entry = Entry(
                method = method,
                canonicalUrl = canon,
                credentials = credentials,
                declaredHeaders = normalizeHeaders(finalHeaders, hostInjectedHeaders.keys),
                hostInjectedHeaders = hostInjectedHeaders,
                sensitiveHeaders = sensitiveHeaders,
                tokenRefresh = tokenRefresh,
                body = rawBody,
                ttlNanos = TimeUnit.MILLISECONDS.toNanos(ttlMs),
                allowHttp = allowHttp,
                generation = currentGen,
                onPersistStorage = onPersistStorage,
            )
            synchronized(listLock) {
                unclaimed.add(entry)
            }
            startedCounter.incrementAndGet()
            launchEntry(entry, canon, finalHeaders)
        }
    }

    private fun parseTokenRefresh(obj: JSONObject?): TokenRefreshSpec? {
        if (obj == null) return null
        val url = obj.optString("url", "").trim()
        if (url.isEmpty()) return null
        val method = obj.optString("method", "POST").trim().uppercase(Locale.ROOT)
        if (method != "GET" && method != "POST") return null
        val whenMode = when (obj.optString("when", "on401")) {
            "always" -> "always"
            else -> "on401"
        }
        val onFailure = when (obj.optString("onFailure", "useStoredHeaders")) {
            "skip" -> "skip"
            else -> "useStoredHeaders"
        }
        val headers = LinkedHashMap<String, String>()
        val hdrObj = obj.optJSONObject("headers")
        if (hdrObj != null) {
            val keys = hdrObj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val lk = k.trim().lowercase(Locale.ROOT)
                if (lk.isNotEmpty()) headers[lk] = hdrObj.optString(k, "").trim()
            }
        }
        val body = if (obj.isNull("body")) null else obj.optString("body", "").takeIf { it.isNotEmpty() }
        val mapArr = obj.optJSONArray("mappings") ?: return null
        val mappings = ArrayList<TokenRefreshMapping>()
        for (i in 0 until mapArr.length()) {
            val m = mapArr.optJSONObject(i) ?: continue
            val header = m.optString("header", "").trim().lowercase(Locale.ROOT)
            val jsonPath = m.optString("jsonPath", "").trim()
            if (header.isEmpty() || jsonPath.isEmpty()) continue
            val template = m.optString("valueTemplate", "{{value}}").ifEmpty { "{{value}}" }
            val storageKey = if (m.isNull("storageKey")) null else m.optString("storageKey", "").trim().takeIf { it.isNotEmpty() }
            mappings.add(TokenRefreshMapping(header, jsonPath, template, storageKey))
        }
        if (mappings.isEmpty()) return null
        return TokenRefreshSpec(method, url, headers, body, whenMode, onFailure, mappings)
    }

    private fun executeTokenRefresh(entry: Entry, spec: TokenRefreshSpec): Map<String, String>? {
        var conn: HttpURLConnection? = null
        try {
            var curUrl = spec.url
            var curMethod = spec.method
            var curBodyBytes = spec.body?.toByteArray(Charsets.UTF_8)
            val curHeaders = LinkedHashMap(spec.headers)
            var hop = 0
            while (true) {
                if (entry.cancelled.get()) return null
                val parsed = parseUrl(curUrl, entry.allowHttp) ?: return null
                val wireUrl = "${parsed.scheme}://${parsed.host}" +
                    (if ((parsed.scheme == "https" && parsed.port == 443) || (parsed.scheme == "http" && parsed.port == 80)) "" else ":${parsed.port}") +
                    parsed.pathAndQuery
                conn?.let { old -> runCatching { old.disconnect() } }
                conn = (URL(wireUrl).openConnection() as HttpURLConnection).apply {
                    requestMethod = curMethod
                    instanceFollowRedirects = false
                    connectTimeout = 10_000
                    readTimeout = 10_000
                    useCaches = false
                }
                for ((k, v) in curHeaders) {
                    conn.setRequestProperty(k, v)
                }
                val upload = curBodyBytes
                if (upload != null && upload.isNotEmpty() && curMethod == "POST") {
                    conn.doOutput = true
                    conn.setFixedLengthStreamingMode(upload.size)
                    conn.outputStream.use { os ->
                        os.write(upload)
                        os.flush()
                    }
                }
                val status = conn.responseCode
                if (status in setOf(301, 302, 303, 307, 308)) {
                    val location = conn.getHeaderField("Location")?.trim()
                    if (!location.isNullOrEmpty()) {
                        if (hop >= MAX_REDIRECTS) return null
                        val nextUrl = URL(URL(wireUrl), location).toString()
                        val nextParsed = parseUrl(nextUrl, entry.allowHttp) ?: return null
                        val crossOrigin = nextParsed.scheme != parsed.scheme ||
                            nextParsed.host != parsed.host ||
                            nextParsed.port != parsed.port
                        if (crossOrigin) {
                            val iter = curHeaders.keys.iterator()
                            while (iter.hasNext()) {
                                val lk = iter.next().lowercase(Locale.ROOT)
                                if (lk in CROSS_ORIGIN_STRIP_HEADERS || lk in entry.sensitiveHeaders) {
                                    iter.remove()
                                }
                            }
                        }
                        if (((status == 301 || status == 302) && curMethod == "POST") ||
                            (status == 303 && curMethod != "GET" && curMethod != "HEAD")
                        ) {
                            curMethod = "GET"
                            curBodyBytes = null
                            val iter = curHeaders.keys.iterator()
                            while (iter.hasNext()) {
                                if (iter.next().lowercase(Locale.ROOT) in BODY_STRIP_HEADERS) iter.remove()
                            }
                        }
                        curUrl = nextParsed.canonical
                        hop += 1
                        continue
                    }
                }
                if (status !in 200..299) return null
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
                val mapped = LinkedHashMap<String, String>()
                val persistPairs = ArrayList<Pair<String, String>>()
                for (m in spec.responseMap) {
                    val extracted = extractJsonDotPath(jsonObj, m.jsonPath) ?: return null
                    if (extracted.isEmpty()) return null
                    val formatted = applyValueTemplate(m.template, extracted).trim()
                    if (formatted.isEmpty()) return null
                    mapped[m.header] = formatted
                    if (m.storageKey != null) {
                        persistPairs.add(m.storageKey to extracted)
                    }
                }
                if (mapped.isEmpty()) return null
                val persist = entry.onPersistStorage
                if (persist != null && persistPairs.isNotEmpty()) {
                    postMain(Runnable {
                        for ((sk, sv) in persistPairs) {
                            runCatching { persist(sk, sv) }
                        }
                    })
                }
                return mapped
            }
        } catch (_: Throwable) {
            return null
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    private fun launchEntry(entry: Entry, initialUrl: String, initialHeaders: Map<String, String>) {
        netPool.execute {
            var status = 200
            var conn: HttpURLConnection? = null
            try {
                val baseHeaders = LinkedHashMap(initialHeaders)
                val trSpec = entry.tokenRefresh
                if (trSpec != null && trSpec.whenMode == "always") {
                    val refreshed = executeTokenRefresh(entry, trSpec)
                    if (refreshed != null) {
                        baseHeaders.putAll(refreshed)
                        synchronized(entry.lock) {
                            entry.refreshedHeaders.putAll(refreshed)
                        }
                    } else if (trSpec.onFailure == "skip") {
                        finishEntry(entry, 0, "Token refresh failed")
                        return@execute
                    }
                }

                var attempt = 0
                var finalUrl = initialUrl
                var finalRedirected = false
                var finalMethod = entry.method

                while (true) {
                    var curUrl = initialUrl
                    var curMethod = entry.method
                    var curBodyBytes = entry.body?.toByteArray(Charsets.UTF_8)
                    val curHeaders = LinkedHashMap(baseHeaders)
                    var redirected = false
                    var hop = 0

                    while (true) {
                        if (entry.cancelled.get()) {
                            finishEntry(entry, status, null)
                            return@execute
                        }
                        val parsed = parseUrl(curUrl, entry.allowHttp)
                            ?: throw IllegalStateException("Prefetch URL rejected by security policy")
                        val wireUrl = "${parsed.scheme}://${parsed.host}" +
                            (if ((parsed.scheme == "https" && parsed.port == 443) || (parsed.scheme == "http" && parsed.port == 80)) "" else ":${parsed.port}") +
                            parsed.pathAndQuery

                        conn?.let { old -> runCatching { old.disconnect() } }
                        conn = (URL(wireUrl).openConnection() as HttpURLConnection).apply {
                            requestMethod = curMethod
                            instanceFollowRedirects = false
                            connectTimeout = 15_000
                            readTimeout = 15_000
                            useCaches = true
                        }
                        entry.connRef.set(conn)
                        for ((k, v) in curHeaders) {
                            conn.setRequestProperty(k, v)
                        }
                        if (entry.credentials == "omit" || (redirected && entry.credentials == "same-origin")) {
                            // Prevent a host-installed default CookieHandler from attaching cookies.
                            if (!curHeaders.containsKey("cookie")) {
                                conn.setRequestProperty("Cookie", "")
                            }
                        }
                        val upload = curBodyBytes
                        if (upload != null && upload.isNotEmpty() && curMethod == "POST") {
                            conn.doOutput = true
                            conn.setFixedLengthStreamingMode(upload.size)
                            conn.outputStream.use { os ->
                                os.write(upload)
                                os.flush()
                            }
                        }
                        if (entry.cancelled.get()) {
                            finishEntry(entry, status, null)
                            return@execute
                        }

                        status = conn.responseCode
                        if (status in setOf(301, 302, 303, 307, 308)) {
                            val location = conn.getHeaderField("Location")?.trim()
                            if (!location.isNullOrEmpty()) {
                                if (hop >= MAX_REDIRECTS) {
                                    throw IllegalStateException("Too many redirects")
                                }
                                val nextUrl = URL(URL(wireUrl), location).toString()
                                val nextParsed = parseUrl(nextUrl, entry.allowHttp)
                                    ?: throw IllegalStateException("Redirect blocked by prefetch security policy")
                                val crossOrigin = nextParsed.scheme != parsed.scheme ||
                                    nextParsed.host != parsed.host ||
                                    nextParsed.port != parsed.port
                                if (crossOrigin) {
                                    val iter = curHeaders.keys.iterator()
                                    while (iter.hasNext()) {
                                        val lk = iter.next().lowercase(Locale.ROOT)
                                        if (lk in CROSS_ORIGIN_STRIP_HEADERS || lk in entry.sensitiveHeaders) {
                                            iter.remove()
                                        }
                                    }
                                }
                                if (((status == 301 || status == 302) && curMethod == "POST") ||
                                    (status == 303 && curMethod != "GET" && curMethod != "HEAD")
                                ) {
                                    curMethod = "GET"
                                    curBodyBytes = null
                                    val iter = curHeaders.keys.iterator()
                                    while (iter.hasNext()) {
                                        if (iter.next().lowercase(Locale.ROOT) in BODY_STRIP_HEADERS) {
                                            iter.remove()
                                        }
                                    }
                                }
                                curUrl = nextParsed.canonical
                                redirected = true
                                hop += 1
                                continue
                            }
                        }
                        break
                    }

                    val canRetry401 = attempt == 0 && status == 401 && trSpec != null && trSpec.whenMode == "on401"
                    if (canRetry401 && !entry.cancelled.get()) {
                        runCatching { conn?.disconnect() }
                        conn = null
                        val refreshed = executeTokenRefresh(entry, trSpec!!)
                        if (refreshed != null) {
                            baseHeaders.putAll(refreshed)
                            synchronized(entry.lock) {
                                entry.refreshedHeaders.putAll(refreshed)
                            }
                            attempt += 1
                            continue
                        }
                    }

                    finalUrl = curUrl
                    finalRedirected = redirected
                    finalMethod = curMethod
                    break
                }

                val respHeaders = LinkedHashMap<String, String>()
                conn?.headerFields?.forEach { (k, vals) ->
                    if (k != null && !vals.isNullOrEmpty()) {
                        respHeaders[k.lowercase(Locale.ROOT)] = vals.joinToString(", ")
                    }
                }
                val head = HeadInfo(
                    status = status,
                    headers = respHeaders,
                    finalUrl = finalUrl,
                    redirected = finalRedirected,
                )

                var discardNon2xx = false
                synchronized(entry.lock) {
                    if (entry.phase != Phase.IN_FLIGHT) return@execute
                    val sid = entry.attachedStreamId
                    if (sid == null && status !in 200..299) {
                        entry.cancelled.set(true)
                        entry.chunks.clear()
                        entry.phase = Phase.DISCARDED
                        discardNon2xx = true
                    } else {
                        entry.head = head
                        if (sid != null) {
                            enqueueOpen(entry.generation, sid, head)
                        }
                    }
                }
                if (discardNon2xx) {
                    synchronized(listLock) { unclaimed.remove(entry) }
                    return@execute
                }

                val rawStream = if (status in 200..399) conn?.inputStream else conn?.errorStream
                if (rawStream != null && finalMethod != "HEAD" && status !in setOf(204, 205, 304)) {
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
                                        enqueueChunk(entry.generation, sid, slice, entry.attachedBinary)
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
                            if (overflow) {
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
        var attachedSid: Int? = null
        var discardedUnclaimed = false
        synchronized(entry.lock) {
            if (entry.phase != Phase.IN_FLIGHT) return
            attachedSid = entry.attachedStreamId
            if (attachedSid != null) {
                entry.phase = Phase.DISCARDED
                entry.chunks.clear()
            } else if (error == null && !aborted && entry.head != null && status in 200..299) {
                entry.completedAtNanos = System.nanoTime()
                entry.phase = Phase.COMPLETED
            } else {
                entry.chunks.clear()
                entry.phase = Phase.DISCARDED
                discardedUnclaimed = true
            }
        }
        if (discardedUnclaimed) {
            synchronized(listLock) { unclaimed.remove(entry) }
        }
        val sid = attachedSid ?: return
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

    private fun enqueueOpen(expectedGen: Long, streamId: Int, head: HeadInfo) {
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

    private fun headersMatch(entry: Entry, requestedHeaders: Map<String, String>): Boolean {
        val normReqAll = normalizeHeaders(requestedHeaders)
        val refreshedCopy = synchronized(entry.lock) { HashMap(entry.refreshedHeaders) }
        for ((k, injectedVal) in entry.hostInjectedHeaders) {
            val jsVal = normReqAll[k]
            if (jsVal != null && jsVal != injectedVal && jsVal != refreshedCopy[k]) return false
        }
        val ignored = HashSet<String>(entry.hostInjectedHeaders.keys)
        ignored.addAll(refreshedCopy.keys)
        val normReqFiltered = normReqAll.filterKeys { it !in ignored }
        val declaredFiltered = entry.declaredHeaders.filterKeys { it !in refreshedCopy.keys }
        return declaredFiltered == normReqFiltered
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

        val entry: Entry = synchronized(listLock) {
            unclaimed.removeAll { e -> synchronized(e.lock) { e.phase == Phase.DISCARDED } }
            val idx = unclaimed.indexOfFirst { e ->
                e.method == upper &&
                    e.canonicalUrl == canon &&
                    e.credentials == normCreds &&
                    e.body == normBody &&
                    headersMatch(e, headers)
            }
            if (idx < 0) return false
            unclaimed.removeAt(idx)
        }

        synchronized(entry.lock) {
            when (entry.phase) {
                Phase.COMPLETED -> {
                    val elapsed = System.nanoTime() - entry.completedAtNanos
                    if (elapsed > entry.ttlNanos) {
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
                    val newClaimed = claimedCounter.incrementAndGet()
                    onClaimed?.invoke(newClaimed)
                    enqueueOpen(entry.generation, streamId, head)
                    for (chunk in drained) {
                        if (chunk.isNotEmpty()) enqueueChunk(entry.generation, streamId, chunk, binary)
                    }
                    val donePayload = linkedMapOf<String, Any?>(
                        "id" to streamId.toDouble(),
                        "status" to head.status.toDouble(),
                        "aborted" to false,
                    )
                    postEvent(entry.generation, streamId, "HttpStream.done", donePayload)
                    return true
                }
                Phase.IN_FLIGHT -> {
                    entry.attachedStreamId = streamId
                    entry.attachedBinary = binary
                    claimedEntries[streamId] = entry
                    val newClaimed = claimedCounter.incrementAndGet()
                    onClaimed?.invoke(newClaimed)
                    entry.head?.let { enqueueOpen(entry.generation, streamId, it) }
                    for (chunk in entry.chunks) {
                        if (chunk.isNotEmpty()) enqueueChunk(entry.generation, streamId, chunk, binary)
                    }
                    entry.chunks.clear()
                    return true
                }
                Phase.DISCARDED -> return false
            }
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
            synchronized(e.lock) {
                e.phase = Phase.DISCARDED
                e.chunks.clear()
            }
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
                    synchronized(e.lock) {
                        e.phase = Phase.DISCARDED
                        e.chunks.clear()
                    }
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
