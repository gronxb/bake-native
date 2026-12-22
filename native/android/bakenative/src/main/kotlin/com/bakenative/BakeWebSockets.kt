package com.bakenative

import android.os.Handler
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URI
import java.security.SecureRandom
import java.util.Base64
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

internal class BakeWebSockets(
    private val main: Handler,
    private val dispatch: (String, Any?) -> Unit,
) {
    private companion object {
        const val CONNECT_TIMEOUT_MS = 30_000
        const val CLOSE_REPLY_TIMEOUT_MS = 10_000
        val random = SecureRandom()
    }

    // Only the root's main thread touches this map, including after a reload.
    private val sockets = mutableMapOf<Int, Connection>()

    fun invoke(method: String, args: List<Any?>): Array<Any?> {
        val id = (args.firstOrNull() as? Number)?.toInt() ?: return arrayOf(-1, "Missing socket id")
        val conn = sockets[id]
        val result = when (method) {
            "open" -> {
                val url = args.getOrNull(1) as? String ?: return arrayOf(-1, "Invalid WebSocket URL")
                val protocols = (args.getOrNull(2) as? List<*>)?.mapNotNull { it as? String } ?: emptyList()
                val next = Connection(id, url, protocols)
                sockets[id] = next
                next.start()
                true
            }
            "send" -> {
                val data = args.getOrNull(1)
                when (data) {
                    is ByteArray -> conn?.enqueueData(BakeWebSocketCodec.OPCODE_BINARY, data.copyOf(), data.size) == true
                    is String -> {
                        val bytes = data.toByteArray(Charsets.UTF_8)
                        conn?.enqueueData(BakeWebSocketCodec.OPCODE_TEXT, bytes, bytes.size) == true
                    }
                    else -> false
                }
            }
            "close" -> {
                val request = BakeWebSocketCodec.parseCloseArgs(args) ?: return arrayOf(1, false)
                conn?.enqueueClose(request.code, request.reason) == true
            }
            "cancel" -> {
                sockets.remove(id)?.cancel()
                true
            }
            else -> return arrayOf(-1, "Unknown WebSocket method")
        }
        return arrayOf(1, result)
    }

    fun cancelAll() {
        sockets.values.forEach { it.cancel() }
        sockets.clear()
    }

    private fun emit(id: Int, type: String, data: Any? = null, code: Int? = null, reason: String? = null) {
        dispatch("WebSocket", mapOf("id" to id, "type" to type, "data" to data, "code" to code, "reason" to reason))
    }

    private sealed class Outgoing {
        class Data(val opcode: Int, val payload: ByteArray, val size: Int) : Outgoing()
        class Pong(val payload: ByteArray) : Outgoing()
        class Close(val code: Int?, val reason: String) : Outgoing()
        object Stop : Outgoing()
    }

    private inner class Connection(
        private val id: Int,
        private val url: String,
        private val protocols: List<String>,
    ) {
        private val queue = LinkedBlockingQueue<Outgoing>()
        private val socketRef = AtomicReference<Socket?>(null)
        private val writeLock = Any()
        private val cancelled = AtomicBoolean(false)
        private val closeRequested = AtomicBoolean(false)
        private val closeSent = AtomicBoolean(false)
        private val terminalSent = AtomicBoolean(false)
        @Volatile
        private var writerThread: Thread? = null

        fun start() {
            val thread = Thread({ runConnection() }, "bake-ws-read-$id")
            thread.isDaemon = true
            thread.start()
        }

        fun enqueueData(opcode: Int, payload: ByteArray, size: Int): Boolean {
            if (cancelled.get() || closeRequested.get()) return false
            return queue.offer(Outgoing.Data(opcode, payload, size))
        }

        fun enqueueClose(code: Int?, reason: String): Boolean {
            if (cancelled.get() || !closeRequested.compareAndSet(false, true)) return false
            return queue.offer(Outgoing.Close(code, reason))
        }

        fun cancel() {
            if (!cancelled.compareAndSet(false, true)) return
            queue.offer(Outgoing.Stop)
            writerThread?.interrupt()
            closeQuietly(socketRef.getAndSet(null))
        }

        private fun post(type: String, data: Any? = null, code: Int? = null, reason: String? = null) {
            if (cancelled.get()) return
            if ((type == "close" || type == "error") && !terminalSent.compareAndSet(false, true)) return
            main.post {
                if (sockets[id] !== this) return@post
                if (type == "close" || type == "error") sockets.remove(id)
                emit(id, type, data, code, reason)
            }
        }

        private fun writeFrame(output: OutputStream, opcode: Int, payload: ByteArray) {
            val mask = ByteArray(4)
            random.nextBytes(mask)
            val frame = BakeWebSocketCodec.encodeClientFrame(opcode, payload, mask)
            synchronized(writeLock) {
                output.write(frame)
                output.flush()
            }
        }

        private fun runConnection() {
            var socket: Socket? = null
            try {
                socket = openSocket()
                socketRef.set(socket)
                if (cancelled.get()) return

                val input = BufferedInputStream(socket.getInputStream())
                val output = socket.getOutputStream()

                val keyBytes = ByteArray(16)
                random.nextBytes(keyBytes)
                val key = Base64.getEncoder().encodeToString(keyBytes)
                val expectedAccept = BakeWebSocketCodec.computeAcceptKey(key)

                val uri = URI(url)
                output.write(BakeWebSocketCodec.buildUpgradeRequest(uri, key, protocols))
                output.flush()

                val response = BakeWebSocketCodec.readHandshakeResponse(input)
                val negotiated = BakeWebSocketCodec.validateHandshakeResponse(response, expectedAccept, protocols)
                    ?: throw IOException("WebSocket handshake rejected")
                // Clear handshake read timeout so idle connections stay open until a close or drop.
                socket.soTimeout = 0

                val writer = Thread({ runWriter(socket, output) }, "bake-ws-write-$id")
                writer.isDaemon = true
                writerThread = writer
                writer.start()

                post("open", negotiated)
                readLoop(socket, input, output)
            } catch (_: Throwable) {
                if (!cancelled.get()) post("error")
            } finally {
                queue.offer(Outgoing.Stop)
                writerThread?.interrupt()
                closeQuietly(socketRef.getAndSet(null) ?: socket)
            }
        }

        private fun openSocket(): Socket {
            val uri = URI(url)
            val scheme = uri.scheme?.lowercase()
            val isWss = when (scheme) {
                "ws" -> false
                "wss" -> true
                else -> throw IOException("Unsupported WebSocket scheme")
            }
            val rawHost = uri.host ?: throw IOException("Missing WebSocket host")
            val connectHost = rawHost.removePrefix("[").removeSuffix("]")
            val port = if (uri.port != -1) uri.port else if (isWss) 443 else 80

            val raw = Socket()
            raw.tcpNoDelay = true
            raw.soTimeout = CONNECT_TIMEOUT_MS
            raw.connect(InetSocketAddress(connectHost, port), CONNECT_TIMEOUT_MS)
            if (!isWss) return raw

            val ssl = (SSLSocketFactory.getDefault() as SSLSocketFactory)
                .createSocket(raw, connectHost, port, true) as SSLSocket
            val params = ssl.sslParameters
            params.endpointIdentificationAlgorithm = "HTTPS"
            ssl.sslParameters = params
            ssl.soTimeout = CONNECT_TIMEOUT_MS
            ssl.startHandshake()
            if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(connectHost, ssl.session)) {
                closeQuietly(ssl)
                throw IOException("WebSocket TLS hostname verification failed")
            }
            return ssl
        }

        private fun runWriter(socket: Socket, output: OutputStream) {
            try {
                while (!cancelled.get()) {
                    when (val item = queue.take()) {
                        is Outgoing.Data -> {
                            if (closeSent.get()) continue
                            writeFrame(output, item.opcode, item.payload)
                            post("sent", item.size)
                        }
                        is Outgoing.Pong -> {
                            if (closeSent.get()) continue
                            writeFrame(output, BakeWebSocketCodec.OPCODE_PONG, item.payload)
                        }
                        is Outgoing.Close -> {
                            if (closeSent.compareAndSet(false, true)) {
                                val payload = BakeWebSocketCodec.encodeClosePayload(item.code, item.reason)
                                writeFrame(output, BakeWebSocketCodec.OPCODE_CLOSE, payload)
                                try {
                                    socket.soTimeout = CLOSE_REPLY_TIMEOUT_MS
                                } catch (_: Throwable) {
                                }
                            }
                            return
                        }
                        Outgoing.Stop -> return
                    }
                }
            } catch (_: InterruptedException) {
                // Socket cancelled or closed.
            } catch (_: Throwable) {
                if (!cancelled.get()) {
                    post("error")
                    closeQuietly(socket)
                }
            }
        }

        private fun readLoop(socket: Socket, input: BufferedInputStream, output: OutputStream) {
            var fragmentOpcode = -1
            val fragmentBuf = ByteArrayOutputStream()
            while (!cancelled.get()) {
                val frame = BakeWebSocketCodec.readServerFrame(input, BakeWebSocketCodec.MAX_MESSAGE_SIZE)
                when (frame.opcode) {
                    BakeWebSocketCodec.OPCODE_PING -> {
                        queue.offer(Outgoing.Pong(frame.payload))
                    }
                    BakeWebSocketCodec.OPCODE_PONG -> {
                        // RFC 6455 §5.5.3: unsolicited or solicited Pong frames are ignored.
                    }
                    BakeWebSocketCodec.OPCODE_CLOSE -> {
                        val decoded = BakeWebSocketCodec.decodeClosePayload(frame.payload)
                            ?: throw IOException("Invalid Close frame payload")
                        val (code, reason) = decoded
                        if (closeSent.compareAndSet(false, true)) {
                            val replyPayload = if (code == BakeWebSocketCodec.CLOSE_NO_STATUS) {
                                ByteArray(0)
                            } else {
                                BakeWebSocketCodec.encodeClosePayload(code, reason)
                            }
                            try {
                                writeFrame(output, BakeWebSocketCodec.OPCODE_CLOSE, replyPayload)
                            } catch (_: Throwable) {
                            }
                        }
                        post("close", code = code, reason = reason)
                        closeQuietly(socket)
                        return
                    }
                    BakeWebSocketCodec.OPCODE_TEXT, BakeWebSocketCodec.OPCODE_BINARY -> {
                        if (fragmentOpcode != -1) throw IOException("Unexpected new data frame mid-fragment")
                        if (frame.fin) {
                            deliverData(frame.opcode, frame.payload)
                        } else {
                            fragmentOpcode = frame.opcode
                            fragmentBuf.reset()
                            fragmentBuf.write(frame.payload)
                        }
                    }
                    BakeWebSocketCodec.OPCODE_CONTINUATION -> {
                        if (fragmentOpcode == -1) throw IOException("Unexpected continuation frame")
                        if (fragmentBuf.size() + frame.payload.size > BakeWebSocketCodec.MAX_MESSAGE_SIZE) {
                            throw IOException("Fragmented WebSocket message exceeds max size")
                        }
                        fragmentBuf.write(frame.payload)
                        if (frame.fin) {
                            val opcode = fragmentOpcode
                            val combined = fragmentBuf.toByteArray()
                            fragmentOpcode = -1
                            fragmentBuf.reset()
                            deliverData(opcode, combined)
                        }
                    }
                    else -> throw IOException("Unsupported WebSocket opcode: ${frame.opcode}")
                }
            }
        }

        private fun deliverData(opcode: Int, payload: ByteArray) {
            if (opcode == BakeWebSocketCodec.OPCODE_TEXT) {
                val text = BakeWebSocketCodec.decodeStrictUtf8(payload)
                    ?: throw IOException("Invalid UTF-8 in WebSocket text frame")
                post("message", text)
            } else {
                post("message", payload)
            }
        }

        private fun closeQuietly(socket: Socket?) {
            try {
                socket?.close()
            } catch (_: Throwable) {
            }
        }
    }
}
