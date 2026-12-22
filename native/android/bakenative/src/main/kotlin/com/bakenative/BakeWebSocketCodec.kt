package com.bakenative

import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.net.URI
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction
import java.security.MessageDigest
import java.util.Base64

/**
 * Pure RFC 6455 framing, handshake validation, and close-argument logic for Android WebSockets.
 * Kept separate from Android [android.os.Handler] / socket I/O so it is unit-testable in isolation.
 */
internal object BakeWebSocketCodec {
    private const val ACCEPT_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
    internal const val MAX_MESSAGE_SIZE = 16 * 1024 * 1024
    internal const val OPCODE_CONTINUATION = 0x0
    internal const val OPCODE_TEXT = 0x1
    internal const val OPCODE_BINARY = 0x2
    internal const val OPCODE_CLOSE = 0x8
    internal const val OPCODE_PING = 0x9
    internal const val OPCODE_PONG = 0xA
    internal const val CLOSE_NO_STATUS = 1005

    data class CloseRequest(val code: Int?, val reason: String)

    data class ServerFrame(val fin: Boolean, val opcode: Int, val payload: ByteArray)

    data class HandshakeResponse(val statusLine: String, val headers: Map<String, List<String>>)

    /**
     * Parses `WebSocket.close` arguments from `packages/core/src/web-socket.js`:
     * - `[id, null, ""]` (or `[id]` / `[id, null]`): empty-body Close frame (`code == null`).
     * - `[id, code, reason]`: explicit RFC 6455 close code (`1000` or `3000..4999`) + UTF-8 reason.
     */
    fun parseCloseArgs(args: List<Any?>): CloseRequest? {
        if (args.isEmpty()) return null
        if (args.size == 1) return CloseRequest(null, "")
        val rawCode = args[1]
        if (rawCode == null) {
            if (args.size == 2) return CloseRequest(null, "")
            if (args.size != 3 || (args[2] != null && args[2] !is String)) return null
            return CloseRequest(null, "")
        }
        if (args.size != 3 || rawCode !is Number || args[2] !is String) return null
        val code = rawCode.toInt()
        if (code != 1000 && code !in 3000..4999) return null
        return CloseRequest(code, args[2] as String)
    }

    fun computeAcceptKey(secWebSocketKey: String): String {
        val digest = MessageDigest.getInstance("SHA-1")
            .digest((secWebSocketKey + ACCEPT_GUID).toByteArray(Charsets.US_ASCII))
        return Base64.getEncoder().encodeToString(digest)
    }

    fun buildUpgradeRequest(uri: URI, key: String, protocols: List<String>): ByteArray {
        val scheme = uri.scheme?.lowercase()
        val isWss = scheme == "wss"
        val host = uri.host ?: throw IOException("Missing WebSocket host")
        val port = if (uri.port != -1) uri.port else if (isWss) 443 else 80
        val defaultPort = if (isWss) 443 else 80
        val hostHeader = if (port == defaultPort) host else "$host:$port"
        val path = uri.rawPath?.takeIf { it.isNotEmpty() } ?: "/"
        val target = if (uri.rawQuery != null) "$path?${uri.rawQuery}" else path

        val sb = StringBuilder(256)
        sb.append("GET ").append(target).append(" HTTP/1.1\r\n")
        sb.append("Host: ").append(hostHeader).append("\r\n")
        sb.append("Upgrade: websocket\r\n")
        sb.append("Connection: Upgrade\r\n")
        sb.append("Sec-WebSocket-Key: ").append(key).append("\r\n")
        sb.append("Sec-WebSocket-Version: 13\r\n")
        if (protocols.isNotEmpty()) {
            sb.append("Sec-WebSocket-Protocol: ").append(protocols.joinToString(", ")).append("\r\n")
        }
        sb.append("\r\n")
        return sb.toString().toByteArray(Charsets.US_ASCII)
    }

    fun readHandshakeResponse(input: InputStream): HandshakeResponse {
        val statusLine = readHttpLine(input) ?: throw EOFException("Unexpected EOF in WebSocket handshake")
        val headers = linkedMapOf<String, MutableList<String>>()
        var headerCount = 0
        while (true) {
            val line = readHttpLine(input) ?: throw EOFException("Unexpected EOF in WebSocket headers")
            if (line.isEmpty()) break
            if (++headerCount > 128) throw IOException("Too many WebSocket response headers")
            val colon = line.indexOf(':')
            if (colon <= 0) throw IOException("Malformed HTTP header")
            val name = line.substring(0, colon).trim().lowercase()
            val value = line.substring(colon + 1).trim { it == ' ' || it == '\t' }
            headers.getOrPut(name) { mutableListOf() }.add(value)
        }
        return HandshakeResponse(statusLine, headers)
    }

    /**
     * Validates an RFC 6455 §4.1 HTTP 101 response. Returns the negotiated subprotocol (`""` if none),
     * or `null` if the response violates RFC 6455 (including redirects, missing/invalid accept key,
     * unexpected extensions, or unoffered subprotocols).
     */
    fun validateHandshakeResponse(
        response: HandshakeResponse,
        expectedAccept: String,
        offeredProtocols: List<String>,
    ): String? {
        val parts = response.statusLine.split(' ', limit = 3)
        if (parts.size < 2 || !parts[0].startsWith("HTTP/1.") || parts[1] != "101") return null

        val upgradeValues = response.headers["upgrade"] ?: return null
        if (upgradeValues.none { hasHeaderToken(it, "websocket") }) return null

        val connectionValues = response.headers["connection"] ?: return null
        if (connectionValues.none { hasHeaderToken(it, "upgrade") }) return null

        val acceptValues = response.headers["sec-websocket-accept"] ?: return null
        if (acceptValues.size != 1 || acceptValues[0] != expectedAccept) return null

        if (response.headers.containsKey("sec-websocket-extensions")) return null

        val protoValues = response.headers["sec-websocket-protocol"].orEmpty()
        if (offeredProtocols.isEmpty()) {
            return if (protoValues.isEmpty()) "" else null
        }
        if (protoValues.size != 1) return null
        val selected = protoValues[0]
        return if (selected in offeredProtocols) selected else null
    }

    /**
     * Encodes the RFC 6455 §5.5.1 Close frame payload:
     * - `code == null`: empty 0-byte payload (no status code).
     * - `code != null`: 2-byte big-endian unsigned status code followed by UTF-8 reason bytes.
     */
    fun encodeClosePayload(code: Int?, reason: String): ByteArray {
        if (code == null) return ByteArray(0)
        val reasonBytes = reason.toByteArray(Charsets.UTF_8)
        val out = ByteArray(2 + reasonBytes.size)
        out[0] = ((code ushr 8) and 0xFF).toByte()
        out[1] = (code and 0xFF).toByte()
        System.arraycopy(reasonBytes, 0, out, 2, reasonBytes.size)
        return out
    }

    /**
     * Decodes a received RFC 6455 §5.5.1 Close frame payload into `(code, reason)`, or `null` on a
     * protocol error (1-byte body, disallowed wire status code, or invalid UTF-8 reason).
     * An empty 0-byte body yields `(1005, "")` per RFC 6455 §7.1.5.
     */
    fun decodeClosePayload(payload: ByteArray): Pair<Int, String>? {
        if (payload.isEmpty()) return CLOSE_NO_STATUS to ""
        if (payload.size == 1) return null
        val code = ((payload[0].toInt() and 0xFF) shl 8) or (payload[1].toInt() and 0xFF)
        if (!isValidWireCloseCode(code)) return null
        val reason = if (payload.size == 2) {
            ""
        } else {
            decodeStrictUtf8(payload.copyOfRange(2, payload.size)) ?: return null
        }
        return code to reason
    }

    fun isValidWireCloseCode(code: Int): Boolean =
        code in 1000..1003 || code in 1007..1014 || code in 3000..4999

    fun encodeClientFrame(opcode: Int, payload: ByteArray, maskKey: ByteArray): ByteArray {
        require(maskKey.size == 4) { "WebSocket mask key must be 4 bytes" }
        val len = payload.size
        val headerSize = when {
            len <= 125 -> 2
            len <= 0xFFFF -> 4
            else -> 10
        }
        val frame = ByteArray(headerSize + 4 + len)
        frame[0] = (0x80 or (opcode and 0x0F)).toByte()
        when {
            len <= 125 -> {
                frame[1] = (0x80 or len).toByte()
            }
            len <= 0xFFFF -> {
                frame[1] = (0x80 or 126).toByte()
                frame[2] = ((len ushr 8) and 0xFF).toByte()
                frame[3] = (len and 0xFF).toByte()
            }
            else -> {
                frame[1] = (0x80 or 127).toByte()
                val longLen = len.toLong()
                for (i in 0 until 8) {
                    frame[2 + i] = ((longLen ushr (56 - i * 8)) and 0xFFL).toByte()
                }
            }
        }
        System.arraycopy(maskKey, 0, frame, headerSize, 4)
        val payloadOffset = headerSize + 4
        for (i in 0 until len) {
            frame[payloadOffset + i] = (payload[i].toInt() xor maskKey[i and 3].toInt()).toByte()
        }
        return frame
    }

    fun readServerFrame(input: InputStream, maxPayloadSize: Int = MAX_MESSAGE_SIZE): ServerFrame {
        val header = ByteArray(2)
        readFully(input, header, 0, 2)
        val b0 = header[0].toInt() and 0xFF
        val b1 = header[1].toInt() and 0xFF
        val fin = (b0 and 0x80) != 0
        if ((b0 and 0x70) != 0) throw IOException("Unsupported WebSocket RSV bits")
        val opcode = b0 and 0x0F
        if ((b1 and 0x80) != 0) throw IOException("Server WebSocket frame must not be masked")

        val len7 = b1 and 0x7F
        val payloadLen: Long = when (len7) {
            126 -> {
                val ext = ByteArray(2)
                readFully(input, ext, 0, 2)
                (((ext[0].toInt() and 0xFF) shl 8) or (ext[1].toInt() and 0xFF)).toLong()
            }
            127 -> {
                val ext = ByteArray(8)
                readFully(input, ext, 0, 8)
                if ((ext[0].toInt() and 0x80) != 0) throw IOException("Invalid 64-bit WebSocket frame length")
                var v = 0L
                for (i in 0 until 8) {
                    v = (v shl 8) or (ext[i].toLong() and 0xFFL)
                }
                v
            }
            else -> len7.toLong()
        }

        val isControl = (opcode and 0x08) != 0
        if (isControl && (!fin || payloadLen > 125L)) {
            throw IOException("Invalid WebSocket control frame")
        }
        if (payloadLen > maxPayloadSize.toLong()) {
            throw IOException("WebSocket frame exceeds max payload size")
        }
        val payload = ByteArray(payloadLen.toInt())
        if (payload.isNotEmpty()) {
            readFully(input, payload, 0, payload.size)
        }
        return ServerFrame(fin, opcode, payload)
    }

    fun decodeStrictUtf8(bytes: ByteArray): String? {
        return try {
            Charsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(bytes))
                .toString()
        } catch (_: CharacterCodingException) {
            null
        }
    }

    private fun hasHeaderToken(headerValue: String, expected: String): Boolean =
        headerValue.split(',').any { it.trim().equals(expected, ignoreCase = true) }

    private fun readHttpLine(input: InputStream): String? {
        val buf = StringBuilder()
        var prev = -1
        while (true) {
            val ch = input.read()
            if (ch == -1) return if (buf.isEmpty() && prev == -1) null else throw EOFException("Truncated HTTP line")
            if (prev == '\r'.code && ch == '\n'.code) {
                return buf.substring(0, buf.length - 1)
            }
            if (buf.length >= 16_384) throw IOException("WebSocket HTTP header line too long")
            buf.append(ch.toChar())
            prev = ch
        }
    }

    private fun readFully(input: InputStream, dst: ByteArray, offset: Int, length: Int) {
        var read = 0
        while (read < length) {
            val n = input.read(dst, offset + read, length - read)
            if (n < 0) throw EOFException("Unexpected EOF reading WebSocket frame")
            read += n
        }
    }
}
