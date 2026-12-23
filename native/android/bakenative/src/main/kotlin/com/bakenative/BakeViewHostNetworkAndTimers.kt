package com.bakenative

import android.view.Choreographer
import java.io.File
import java.io.InputStreamReader
import java.lang.ref.WeakReference
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

internal class ActiveHttpStream(
    val cancelled: AtomicBoolean = AtomicBoolean(false),
    val connRef: AtomicReference<HttpURLConnection?> = AtomicReference(null),
)

internal fun BakeViewHost.openHttpStreamTyped(args: List<Any?>): Array<Any?> {
    val parsed = parseHttpStreamOptions(args) ?: return arrayOf(-1, "HttpStream.open requires a URL")
    val streamId = nextHttpStreamId.getAndIncrement()
    if (!parsed.isBinaryBody) {
        if (prefetchStore.claim(
                streamId,
                parsed.method,
                parsed.url,
                parsed.headers,
                parsed.credentials,
                parsed.binary,
                parsed.stringBody,
            )
        ) {
            return arrayOf(1, streamId)
        }
    }
    var effectiveUrl = parsed.url
    val prepareHook = onPrepareRequest
    if (prepareHook != null) {
        val prepReq = BakePrefetchRequest(parsed.method, effectiveUrl, parsed.headers, parsed.credentials, 0L)
        if (!prepareHook(prepReq)) {
            return arrayOf(-1, "Request cancelled by host")
        }
        effectiveUrl = prepReq.url
    }
    val handle = ActiveHttpStream()
    activeHttpStreams[streamId] = handle

    netPool.execute {
        var status = 200
        var conn: HttpURLConnection? = null
        try {
            conn = (URL(effectiveUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = parsed.method
                connectTimeout = 15_000
                readTimeout = if (parsed.streaming) 0 else 15_000
                useCaches = !parsed.streaming
            }
            handle.connRef.set(conn)
            for ((k, v) in parsed.headers) {
                conn.setRequestProperty(k, v)
            }
            // Avoid transparent OkHttp gzip buffering on streaming/SSE responses.
            if (parsed.streaming && !hasAcceptEncodingHeader(parsed.headers)) {
                conn.setRequestProperty("Accept-Encoding", "identity")
            }
            if (!handle.cancelled.get() && shouldSendRequestBody(parsed.method, parsed.bodyBytes)) {
                conn.doOutput = true
                conn.outputStream.use { it.write(parsed.bodyBytes!!) }
            }
            if (handle.cancelled.get()) {
                val payload = linkedMapOf<String, Any?>(
                    "id" to streamId.toDouble(),
                    "status" to status.toDouble(),
                    "aborted" to true,
                )
                mainHandler.post { onDispatchHostEvent("HttpStream.done", payload) }
                return@execute
            }
            status = conn.responseCode
            val respHeaders = normalizeResponseHeaders(conn.headerFields)
            val finalUrl = runCatching { conn.url?.toString() }.getOrNull() ?: parsed.url
            val openPayload = linkedMapOf<String, Any?>(
                "id" to streamId.toDouble(),
                "status" to status.toDouble(),
                "headers" to respHeaders,
                "url" to finalUrl,
                "redirected" to (finalUrl != parsed.url),
            )
            mainHandler.post { onDispatchHostEvent("HttpStream.open", openPayload) }

            val rawStream = if (status in 200..399) conn.inputStream else conn.errorStream
            if (rawStream != null && parsed.binary) {
                rawStream.use { input ->
                    val buffer = ByteArray(16 * 1024)
                    while (!handle.cancelled.get()) {
                        val n = input.read(buffer)
                        if (n <= 0) break
                        val chunk = mapOf("id" to streamId.toDouble(), "chunk" to buffer.copyOf(n))
                        mainHandler.post { onDispatchHostEvent("HttpStream.chunk", chunk) }
                    }
                }
            } else if (rawStream != null) {
                InputStreamReader(rawStream, Charsets.UTF_8).use { reader ->
                    val buf = CharArray(4096)
                    var pendingHighSurrogate: Char? = null
                    while (!handle.cancelled.get()) {
                        val n = reader.read(buf)
                        if (n <= 0) break
                        val split = splitSafeUtf16Chunk(buf, n, pendingHighSurrogate)
                        pendingHighSurrogate = split.pendingHighSurrogate
                        if (split.chunk.isNotEmpty()) {
                            val chunkPayload = linkedMapOf<String, Any?>(
                                "id" to streamId.toDouble(),
                                "chunk" to split.chunk,
                            )
                            mainHandler.post { onDispatchHostEvent("HttpStream.chunk", chunkPayload) }
                        }
                    }
                    if (pendingHighSurrogate != null && !handle.cancelled.get()) {
                        val chunkPayload = linkedMapOf<String, Any?>(
                            "id" to streamId.toDouble(),
                            "chunk" to pendingHighSurrogate.toString(),
                        )
                        mainHandler.post { onDispatchHostEvent("HttpStream.chunk", chunkPayload) }
                    }
                }
            }
            val donePayload = linkedMapOf<String, Any?>(
                "id" to streamId.toDouble(),
                "status" to status.toDouble(),
                "aborted" to handle.cancelled.get(),
            )
            mainHandler.post { onDispatchHostEvent("HttpStream.done", donePayload) }
        } catch (t: Throwable) {
            val aborted = handle.cancelled.get()
            val errPayload = linkedMapOf<String, Any?>(
                "id" to streamId.toDouble(),
                "error" to (t.message ?: t.javaClass.simpleName),
                "aborted" to aborted,
            )
            mainHandler.post { onDispatchHostEvent("HttpStream.error", errPayload) }
        } finally {
            activeHttpStreams.remove(streamId)
            runCatching { conn?.disconnect() }
        }
    }
    return arrayOf(1, streamId)
}

internal fun BakeViewHost.abortHttpStreamTyped(args: List<Any?>): Array<Any?> {
    val sid = (args.firstOrNull() as? Number)?.toInt() ?: 0
    if (prefetchStore.abort(sid)) return arrayOf(1, true)
    val handle = activeHttpStreams.remove(sid) ?: return arrayOf(1, false)
    handle.cancelled.set(true)
    runCatching { handle.connRef.get()?.disconnect() }
    return arrayOf(1, true)
}

internal fun BakeViewHost.fetchStartJsiImpl(
    reqId: Int,
    url: String,
    method: String,
    headersObj: Any?,
    body: String,
) {
    fetchStart(reqId, url, method, normalizeStringHeaders(headersObj), body)
}

internal fun BakeViewHost.fetchStartImpl(
    reqId: Int,
    url: String,
    method: String,
    headers: Map<String, String>,
    body: String,
) = fetchBytes(reqId, url, method, headers, body.toByteArray(Charsets.UTF_8), 15_000)

internal fun BakeViewHost.startHttpImpl(
    id: Int, url: String, method: String, headers: String, body: ByteArray, timeout: Int, allowHttp: Boolean,
) {
    if (!allowHttp && url.startsWith("http:", ignoreCase = true)) {
        mainHandler.post { onResolveFetch(id, 0, emptyMap(), ByteArray(0), "Cleartext HTTP disabled") }
        return
    }
    val parsed = fromStorageJson(org.json.JSONObject(headers.ifBlank { "{}" }))
    fetchBytes(id, url, method, normalizeStringHeaders(parsed), body, timeout.takeIf { it > 0 } ?: 15_000)
}

private fun BakeViewHost.fetchBytes(
    reqId: Int, url: String, method: String, headers: Map<String, String>, body: ByteArray, timeout: Int,
) {
    netPool.execute {
        try {
            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = if (method.isBlank()) "GET" else method
                connectTimeout = timeout
                readTimeout = timeout
            }
            for ((k, v) in headers) {
                conn.setRequestProperty(k, v)
            }
            if (body.isNotEmpty() && method != "GET" && method != "HEAD") {
                conn.doOutput = true
                conn.outputStream.use { it.write(body) }
            }
            val status = conn.responseCode
            val respHeaders = normalizeResponseHeaders(conn.headerFields)
            val stream = if (status in 200..399) conn.inputStream else conn.errorStream
            val bytes = stream?.use { it.readBytes() } ?: ByteArray(0)
            conn.disconnect()
            mainHandler.post { onResolveFetch(reqId, status, respHeaders, bytes, null) }
        } catch (t: Throwable) {
            mainHandler.post { onResolveFetch(reqId, 0, emptyMap(), ByteArray(0), t.message ?: "network error") }
        }
    }
}

internal fun BakeViewHost.loadChunkImpl(chunkId: String): ByteArray? {
    if (!isValidChunkId(chunkId)) return null
    val fallbackJsId = chunkFallbackJsId(chunkId)
    val dir = bundleDir
    if (dir != null) {
        val primary = File(dir, chunkId)
        if (primary.isFile) {
            return runCatching { primary.readBytes() }.getOrNull()
        }
        if (fallbackJsId != null) {
            val jsFallback = File(dir, fallbackJsId)
            if (jsFallback.isFile) {
                return runCatching { jsFallback.readBytes() }.getOrNull()
            }
        }
    }
    val prefix = bundleAssetPrefix
    if (prefix != null) {
        val primary = runCatching { context.assets.open("$prefix/$chunkId").use { it.readBytes() } }.getOrNull()
        if (primary != null && primary.isNotEmpty()) return primary
        if (fallbackJsId != null) {
            val jsPath = "$prefix/$fallbackJsId"
            val fallback = runCatching { context.assets.open(jsPath).use { it.readBytes() } }.getOrNull()
            if (fallback != null && fallback.isNotEmpty()) return fallback
        }
    }
    return null
}

/** Waits in the main looper, so it must not hold the host: a running interval would keep a root for ever. */
private class HostTimer(
    host: BakeViewHost, private val id: Int, private val delayMs: Long, private val repeat: Boolean,
) : Runnable {
    private val host = WeakReference(host)

    override fun run() {
        val host = host.get() ?: return
        if (repeat) {
            host.mainHandler.postDelayed(this, delayMs.coerceAtLeast(1L))
        } else {
            host.timerRunnables.remove(id)
        }
        host.onFireTimer(id)
    }
}

internal fun BakeViewHost.scheduleTimeoutImpl(id: Int, delayMs: Double, repeat: Boolean) {
    val delayLong = delayMs.toLong().coerceAtLeast(0L)
    val r = HostTimer(this, id, delayLong, repeat)
    timerRunnables[id] = r
    if (delayLong == 0L) mainHandler.post(r) else mainHandler.postDelayed(r, delayLong)
}

internal fun BakeViewHost.requestRafImpl(id: Int) {
    val cb = Choreographer.FrameCallback { frameTimeNanos ->
        rafCallbacks.remove(id)
        onFireRaf(id, frameTimeNanos.toDouble() / 1_000_000.0)
    }
    rafCallbacks[id] = cb
    if (!framesHeld) Choreographer.getInstance().postFrameCallback(cb)
}

internal fun BakeViewHost.holdFrames() {
    framesHeld = true
    for (cb in rafCallbacks.values) Choreographer.getInstance().removeFrameCallback(cb)
}

internal fun BakeViewHost.releaseFrames() {
    if (!framesHeld) return
    framesHeld = false
    for (cb in rafCallbacks.values) Choreographer.getInstance().postFrameCallback(cb)
}

internal fun BakeViewHost.cancelAllTimersImpl() {
    for (r in timerRunnables.values) mainHandler.removeCallbacks(r)
    timerRunnables.clear()
    for (cb in rafCallbacks.values) Choreographer.getInstance().removeFrameCallback(cb)
    rafCallbacks.clear()
    for (handle in activeHttpStreams.values) {
        handle.cancelled.set(true)
        runCatching { handle.connRef.get()?.disconnect() }
    }
    activeHttpStreams.clear()
    prefetchStore.cancelAll()
    webSockets.cancelAll()
}
