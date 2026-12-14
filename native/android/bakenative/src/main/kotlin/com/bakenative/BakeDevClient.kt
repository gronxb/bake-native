package com.bakenative

import org.json.JSONException
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.LinkedBlockingDeque
import java.util.concurrent.TimeUnit

/** A frame from the dev server (`bake dev`). */
internal sealed class BakeDevFrame {
    abstract val seq: Long

    /** A patch (Hermes bytecode or source) to evaluate on the live JS runtime. */
    class Js(override val seq: Long, val modules: List<String>, val bytes: ByteArray) : BakeDevFrame()

    /** The stylesheet named [key] is now [css]. */
    class Css(override val seq: Long, val key: String, val css: String) : BakeDevFrame()

    /** Load build [build] from the directory [dir] in the same root view. */
    class Reload(override val seq: Long, val build: Long, val dir: String) : BakeDevFrame()

    /** Exit, so `bake dev` can start the app again. */
    class Restart(override val seq: Long) : BakeDevFrame()
}

/**
 * The dev control protocol, version 1. Every message is one frame: a 4-byte big-endian length,
 * that many bytes of UTF-8 JSON (the header), then `header.len` payload bytes (none when `len`
 * is absent or 0).
 *
 * The host sends (no payload) `hello`, `shown`, `applied` and `error`; the server sends `js`,
 * `css`, `reload` and `restart` ([BakeDevFrame]).
 */
internal object BakeDevProtocol {
    const val VERSION = 1

    /** The thrown message that asks for a full reload of the bundle (HMR cannot apply the patch). */
    const val NEEDS_RELOAD_MARKER = "__BAKE_HMR_RELOAD__"

    // A header is a small JSON object and a payload one bundle or stylesheet: longer lengths are
    // not this protocol (a wrong port, a corrupt stream) and end the connection.
    private const val MAX_HEADER_BYTES = 1 shl 20
    private const val MAX_PAYLOAD_BYTES = 1 shl 30

    fun hello(build: Long): JSONObject = JSONObject()
        .put("type", "hello")
        .put("platform", "android")
        .put("protocol", VERSION)
        .put("build", build)

    fun shown(build: Long, ms: Double, phase: String): JSONObject = JSONObject()
        .put("type", "shown")
        .put("build", build)
        .put("ms", ms)
        .put("phase", phase)

    fun applied(seq: Long, level: Int, ms: Double): JSONObject = JSONObject()
        .put("type", "applied")
        .put("seq", seq)
        .put("level", level)
        .put("ms", ms)

    fun error(seq: Long, message: String, needsReload: Boolean): JSONObject = JSONObject()
        .put("type", "error")
        .put("seq", seq)
        .put("message", message)
        .put("needsReload", needsReload)

    /** The `error` frame for a JS patch that threw [message]. */
    fun jsError(seq: Long, message: String): JSONObject =
        error(seq, message, message.contains(NEEDS_RELOAD_MARKER))

    fun console(level: Int, text: String): JSONObject {
        val name = when {
            level >= 2 -> "error"
            level == 1 -> "warn"
            else -> "log"
        }
        return JSONObject()
            .put("type", "console")
            .put("level", name)
            .put("text", text)
    }

    /** One frame's bytes. `header.len` is set to the payload's length when there is a payload. */
    fun encode(header: JSONObject, payload: ByteArray = ByteArray(0)): ByteArray {
        if (payload.isNotEmpty()) header.put("len", payload.size)
        val text = header.toString().toByteArray(Charsets.UTF_8)
        val out = ByteArrayOutputStream(4 + text.size + payload.size)
        DataOutputStream(out).apply {
            writeInt(text.size)
            write(text)
            write(payload)
        }
        return out.toByteArray()
    }

    /** Reads one frame: its header and its payload. */
    @Throws(IOException::class)
    fun read(input: InputStream): Pair<JSONObject, ByteArray> {
        val data = input as? DataInputStream ?: DataInputStream(input)
        val headerLen = data.readInt()
        if (headerLen <= 0 || headerLen > MAX_HEADER_BYTES) {
            throw IOException("dev frame header of $headerLen bytes")
        }
        val text = ByteArray(headerLen).also { data.readFully(it) }
        val header = try {
            JSONObject(String(text, Charsets.UTF_8))
        } catch (e: JSONException) {
            throw IOException("dev frame header: ${e.message}")
        }
        val payloadLen = if (header.isNull("len")) 0L else header.optLong("len", -1L)
        if (payloadLen < 0 || payloadLen > MAX_PAYLOAD_BYTES) {
            throw IOException("dev frame payload of ${header.opt("len")} bytes")
        }
        val payload = ByteArray(payloadLen.toInt()).also { data.readFully(it) }
        return header to payload
    }

    /** The server frame a header and its payload spell. Throws when they spell none. */
    @Throws(IllegalArgumentException::class)
    fun parse(header: JSONObject, payload: ByteArray): BakeDevFrame {
        val kind = header.optString("type").ifEmpty { throw IllegalArgumentException("dev frame without a type") }
        fun number(name: String): Long {
            val n = (header.opt(name) as? Number)?.toLong()
            require(n != null && n in 0..0xFFFF_FFFFL) { "dev `$kind` frame without `$name`" }
            return n
        }
        fun string(name: String): String =
            header.opt(name) as? String ?: throw IllegalArgumentException("dev `$kind` frame without `$name`")
        return when (kind) {
            "js" -> {
                val modules = header.optJSONArray("modules")
                BakeDevFrame.Js(
                    seq = number("seq"),
                    modules = (0 until (modules?.length() ?: 0)).mapNotNull { modules?.opt(it) as? String },
                    bytes = payload,
                )
            }
            "css" -> BakeDevFrame.Css(number("seq"), string("key"), decodeUtf8(payload))
            "reload" -> BakeDevFrame.Reload(number("seq"), number("build"), string("dir"))
            "restart" -> BakeDevFrame.Restart(number("seq"))
            else -> throw IllegalArgumentException("unknown dev frame `$kind`")
        }
    }

    private fun decodeUtf8(bytes: ByteArray): String = try {
        Charsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(bytes)).toString()
    } catch (_: java.nio.charset.CharacterCodingException) {
        throw IllegalArgumentException("dev `css` frame is not UTF-8")
    }

    /** `host` and `port` of a `host:port` address; a `tcp://` prefix is accepted. */
    fun parseAddress(address: String): Pair<String, Int>? {
        val addr = address.trim().removePrefix("tcp://").trimEnd('/')
        val colon = addr.lastIndexOf(':')
        if (colon <= 0) return null
        val port = addr.substring(colon + 1).toIntOrNull()?.takeIf { it in 1..65535 } ?: return null
        val host = addr.substring(0, colon).removeSurrounding("[", "]")
        return if (host.isEmpty()) null else host to port
    }
}

/**
 * The connection to the dev server: one thread reads, one writes, and it connects again when
 * the server goes away. Each connection opens with `hello` for the build shown then ([build]).
 * [onFrame] gets every frame the server sends, on the reader thread.
 */
internal class BakeDevClient(
    private val host: String,
    private val port: Int,
    @Volatile var build: Long,
    private val onFrame: (BakeDevFrame) -> Unit,
) {
    private companion object {
        const val TAG = "bn"
        const val CONNECT_TIMEOUT_MS = 2000
        const val RECONNECT_DELAY_MS = 500L

        /** Frames kept for the next connection while there is none (the oldest go first). */
        const val MAX_BACKLOG = 256

        /** How often the writer looks at whether its connection ended while it has nothing to send. */
        const val WRITER_POLL_MS = 200L
    }

    private val outbox = LinkedBlockingDeque<ByteArray>()

    @Volatile
    private var closed = false

    @Volatile
    private var socket: Socket? = null

    private val reader = Thread(::run, "bake-dev-client").apply {
        isDaemon = true
        start()
    }

    /** Sends a host frame, now or once connected. */
    fun send(header: JSONObject) {
        if (closed) return
        val frame = BakeDevProtocol.encode(header)
        synchronized(outbox) {
            while (outbox.size >= MAX_BACKLOG) outbox.pollFirst()
            outbox.addLast(frame)
        }
    }

    /** Ends the connection and its threads. */
    fun close() {
        closed = true
        runCatching { socket?.close() }
        reader.interrupt()
    }

    private fun run() {
        while (!closed) {
            val s = Socket()
            var writer: Thread? = null
            try {
                s.connect(InetSocketAddress(host, port), CONNECT_TIMEOUT_MS)
                s.tcpNoDelay = true
                socket = s
                writer = Thread({ write(s) }, "bake-dev-client-writer").apply {
                    isDaemon = true
                    start()
                }
                val input = DataInputStream(s.getInputStream().buffered())
                while (!closed) {
                    val (header, payload) = BakeDevProtocol.read(input)
                    try {
                        onFrame(BakeDevProtocol.parse(header, payload))
                    } catch (e: IllegalArgumentException) {
                        android.util.Log.w(TAG, "dev server: ${e.message}")
                    }
                }
            } catch (_: IOException) {
                // The server went away (or is not up yet): connect again below.
            } finally {
                socket = null
                runCatching { s.close() }
                // One writer at a time: the next connection's writer starts after this one ended.
                writer?.let { w -> runCatching { w.join() } }
            }
            if (closed) break
            try {
                Thread.sleep(RECONNECT_DELAY_MS)
            } catch (_: InterruptedException) {
                break
            }
        }
    }

    private fun write(s: Socket) {
        try {
            val out = s.getOutputStream()
            out.write(BakeDevProtocol.encode(BakeDevProtocol.hello(build)))
            out.flush()
            while (!closed && !s.isClosed) {
                val frame = outbox.pollFirst(WRITER_POLL_MS, TimeUnit.MILLISECONDS) ?: continue
                try {
                    out.write(frame)
                    out.flush()
                } catch (e: IOException) {
                    outbox.offerFirst(frame)
                    throw e
                }
            }
        } catch (_: IOException) {
        } catch (_: InterruptedException) {
        } finally {
            // A connection that cannot be written to is over for the reader too.
            runCatching { s.close() }
        }
    }
}
