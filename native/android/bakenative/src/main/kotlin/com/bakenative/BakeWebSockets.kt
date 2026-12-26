package com.bakenative

import android.os.Handler
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString

internal object BakeWebSocketCloseArgs {
    // OkHttp 4.12.0's RealWebSocket.close() calls WebSocketProtocol.validateCloseCode(code), which
    // rejects 0 and 1005 and exposes no zero-arg close(). Synthesize RFC 6455 normal closure (1000)
    // on the wire and tag the close event with wireFallbackCode so JS core maps an echoed 1000 back
    // to 1005 while preserving any different server-chosen code.
    internal const val OKHTTP_NO_CODE_FALLBACK = 1000

    data class CloseRequest(
        val wireCode: Int,
        val reason: String,
        val wireFallbackCode: Int?,
    )

    fun parse(args: List<Any?>): CloseRequest? {
        if (args.isEmpty()) return null
        if (args.size == 1) {
            return CloseRequest(OKHTTP_NO_CODE_FALLBACK, "", OKHTTP_NO_CODE_FALLBACK)
        }
        val rawCode = args[1]
        if (rawCode == null) {
            if (args.size == 2) {
                return CloseRequest(OKHTTP_NO_CODE_FALLBACK, "", OKHTTP_NO_CODE_FALLBACK)
            }
            if (args.size != 3 || (args[2] != null && args[2] !is String)) return null
            return CloseRequest(OKHTTP_NO_CODE_FALLBACK, "", OKHTTP_NO_CODE_FALLBACK)
        }
        if (args.size != 3 || rawCode !is Number || args[2] !is String) return null
        val code = rawCode.toInt()
        if (code != 1000 && code !in 3000..4999) return null
        return CloseRequest(code, args[2] as String, null)
    }
}

internal class BakeWebSockets(
    private val main: Handler,
    private val dispatch: (String, Any?) -> Unit,
) {
    private companion object {
        val client by lazy { OkHttpClient.Builder().followRedirects(false).build() }
    }

    private data class Entry(
        val socket: WebSocket,
        var wireFallbackCode: Int? = null,
    )

    // Only the root's main thread touches this map, including after a reload.
    private val sockets = mutableMapOf<Int, Entry>()

    fun invoke(method: String, args: List<Any?>): Array<Any?> {
        val id = (args.firstOrNull() as? Number)?.toInt() ?: return arrayOf(-1, "Missing socket id")
        val entry = sockets[id]
        val socket = entry?.socket
        val result = when (method) {
            "open" -> {
                val protocols = args[2] as List<*>
                val request = Request.Builder().url(args[1] as String)
                if (protocols.isNotEmpty()) request.header("Sec-WebSocket-Protocol", protocols.joinToString(", "))
                sockets[id] = Entry(client.newWebSocket(request.build(), Listener(id, protocols)))
                true
            }
            "send" -> {
                val data = args[1]
                val ok = if (data is ByteArray) socket?.send(data.toByteString()) else socket?.send(data as String)
                if (ok == true) {
                    val size = if (data is ByteArray) data.size else (data as String).toByteArray().size
                    main.post { if (sockets[id]?.socket === socket) emit(id, "sent", size) }
                }
                ok == true
            }
            "close" -> {
                val req = BakeWebSocketCloseArgs.parse(args) ?: return arrayOf(1, false)
                if (entry == null) return arrayOf(1, false)
                val ok = entry.socket.close(req.wireCode, req.reason)
                if (ok) entry.wireFallbackCode = req.wireFallbackCode
                ok
            }
            "cancel" -> {
                sockets.remove(id)?.socket?.cancel()
                true
            }
            else -> return arrayOf(-1, "Unknown WebSocket method")
        }
        return arrayOf(1, result)
    }

    fun cancelAll() {
        sockets.values.forEach { it.socket.cancel() }
        sockets.clear()
    }

    private fun emit(
        id: Int,
        type: String,
        data: Any? = null,
        code: Int? = null,
        reason: String? = null,
        wireFallbackCode: Int? = null,
    ) {
        val payload = linkedMapOf<String, Any?>(
            "id" to id,
            "type" to type,
            "data" to data,
            "code" to code,
            "reason" to reason,
        )
        if (wireFallbackCode != null) payload["wireFallbackCode"] = wireFallbackCode
        dispatch("WebSocket", payload)
    }

    private inner class Listener(val id: Int, val protocols: List<*>) : WebSocketListener() {
        private fun post(socket: WebSocket, type: String, data: Any? = null, code: Int? = null, reason: String? = null) {
            main.post {
                val entry = sockets[id] ?: return@post
                if (entry.socket !== socket) return@post
                val fallback = if (type == "close") entry.wireFallbackCode else null
                if (type == "close" || type == "error") sockets.remove(id)
                emit(id, type, data, code, reason, fallback)
            }
        }

        override fun onOpen(webSocket: WebSocket, response: Response) {
            val selected = response.headers("Sec-WebSocket-Protocol")
            val valid = if (protocols.isEmpty()) selected.isEmpty() else selected.size == 1 && selected.first() in protocols
            if (!valid) {
                webSocket.cancel()
                post(webSocket, "error")
            } else post(webSocket, "open", selected.firstOrNull().orEmpty())
        }

        override fun onMessage(webSocket: WebSocket, text: String) = post(webSocket, "message", text)
        override fun onMessage(webSocket: WebSocket, bytes: ByteString) = post(webSocket, "message", bytes.toByteArray())
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(if (code == 1005) 1000 else code, reason)
        }
        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = post(webSocket, "close", code = code, reason = reason)
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = post(webSocket, "error")
    }
}
