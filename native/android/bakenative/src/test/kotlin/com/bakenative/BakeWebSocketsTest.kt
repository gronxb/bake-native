package com.bakenative

import android.os.Handler
import android.os.Looper
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.BufferedInputStream
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicReference

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeWebSocketsTest {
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
    fun parseCloseArgsHandlesNoCodeExplicitAndInvalid() {
        assertEquals(
            BakeWebSocketCloseArgs.CloseRequest(1000, "", 1000),
            BakeWebSocketCloseArgs.parse(listOf(1, null, "")),
        )
        assertEquals(
            BakeWebSocketCloseArgs.CloseRequest(1000, "", 1000),
            BakeWebSocketCloseArgs.parse(listOf(1, null)),
        )
        assertEquals(
            BakeWebSocketCloseArgs.CloseRequest(1000, "", 1000),
            BakeWebSocketCloseArgs.parse(listOf(1)),
        )
        assertEquals(
            BakeWebSocketCloseArgs.CloseRequest(1000, "", null),
            BakeWebSocketCloseArgs.parse(listOf(1, 1000, "")),
        )
        assertEquals(
            BakeWebSocketCloseArgs.CloseRequest(3000, "x", null),
            BakeWebSocketCloseArgs.parse(listOf(1, 3000, "x")),
        )
        assertNull(BakeWebSocketCloseArgs.parse(emptyList()))
        assertNull(BakeWebSocketCloseArgs.parse(listOf(1, 1005, "")))
        assertNull(BakeWebSocketCloseArgs.parse(listOf(1, 1006, "")))
    }

    @Test
    fun okHttpCloseHandlesNoCodeFallbackServerOverrideExplicitCodeAndTcpDrop() {
        val server = ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"))
        try {
            val port = server.localPort

            // 1. No-code close: OkHttp sends 1000 on wire, server echoes 1000 -> emits close(1000, wireFallbackCode=1000), no error.
            runCloseCase(
                server = server,
                port = port,
                id = 1,
                closeArgs = listOf(1, null, ""),
                expectedClientPayload = byteArrayOf(0x03, 0xE8.toByte()),
                serverReplyPayload = byteArrayOf(0x03, 0xE8.toByte()),
            ) { events ->
                assertTrue("must not emit error", events.none { it["type"] == "error" })
                val close = events.first { it["type"] == "close" }
                assertEquals(1000, (close["code"] as Number).toInt())
                assertEquals("", close["reason"])
                assertEquals(1000, (close["wireFallbackCode"] as Number).toInt())
            }

            // 2. No-code close where server replies with 4000 -> emits close(4000, wireFallbackCode=1000), core preserves 4000.
            runCloseCase(
                server = server,
                port = port,
                id = 2,
                closeArgs = listOf(2, null, ""),
                expectedClientPayload = byteArrayOf(0x03, 0xE8.toByte()),
                serverReplyPayload = byteArrayOf(0x0F, 0xA0.toByte()),
            ) { events ->
                assertTrue("must not emit error", events.none { it["type"] == "error" })
                val close = events.first { it["type"] == "close" }
                assertEquals(4000, (close["code"] as Number).toInt())
                assertEquals("", close["reason"])
                assertEquals(1000, (close["wireFallbackCode"] as Number).toInt())
            }

            // 3. Explicit close(3000, "x") -> sends 3000 + "x", no wireFallbackCode.
            runCloseCase(
                server = server,
                port = port,
                id = 3,
                closeArgs = listOf(3, 3000, "x"),
                expectedClientPayload = byteArrayOf(0x0B, 0xB8.toByte(), 0x78),
                serverReplyPayload = byteArrayOf(0x0B, 0xB8.toByte(), 0x78),
            ) { events ->
                assertTrue("must not emit error", events.none { it["type"] == "error" })
                val close = events.first { it["type"] == "close" }
                assertEquals(3000, (close["code"] as Number).toInt())
                assertEquals("x", close["reason"])
                assertNull(close["wireFallbackCode"])
            }

            // 4. Server drops TCP without answering Close frame -> emits error (core maps to 1006, wasClean=false).
            runCloseCase(
                server = server,
                port = port,
                id = 4,
                closeArgs = listOf(4, null, ""),
                expectedClientPayload = byteArrayOf(0x03, 0xE8.toByte()),
                serverReplyPayload = null,
            ) { events ->
                assertTrue("expected error event on unclean TCP drop", events.any { it["type"] == "error" })
                assertTrue("must not emit clean close", events.none { it["type"] == "close" })
            }
        } finally {
            server.close()
        }
    }

    private fun runCloseCase(
        server: ServerSocket,
        port: Int,
        id: Int,
        closeArgs: List<Any?>,
        expectedClientPayload: ByteArray,
        serverReplyPayload: ByteArray?,
        verify: (List<Map<*, *>>) -> Unit,
    ) {
        val observedPayload = AtomicReference<ByteArray?>(null)
        val serverThread = Thread {
            server.accept().use { peer ->
                val input = BufferedInputStream(peer.getInputStream())
                val output = peer.getOutputStream()
                val key = readClientHandshakeKey(input)
                val accept = computeAcceptKey(key)
                output.write(
                    (
                        "HTTP/1.1 101 Switching Protocols\r\n" +
                            "Upgrade: websocket\r\n" +
                            "Connection: Upgrade\r\n" +
                            "Sec-WebSocket-Accept: $accept\r\n\r\n"
                        ).toByteArray(Charsets.US_ASCII),
                )
                output.flush()
                val (opcode, payload) = readMaskedClientFrame(input)
                assertEquals(0x8, opcode)
                observedPayload.set(payload)
                if (serverReplyPayload != null) {
                    val reply = ByteArray(2 + serverReplyPayload.size)
                    reply[0] = 0x88.toByte()
                    reply[1] = serverReplyPayload.size.toByte()
                    System.arraycopy(serverReplyPayload, 0, reply, 2, serverReplyPayload.size)
                    output.write(reply)
                    output.flush()
                }
            }
        }
        serverThread.start()

        val events = CopyOnWriteArrayList<Map<*, *>>()
        val ws = BakeWebSockets(Handler(Looper.getMainLooper())) { _, payload ->
            events.add(payload as Map<*, *>)
        }
        ws.invoke("open", listOf(id, "ws://127.0.0.1:$port/", emptyList<String>()))
        assertTrue("open event timed out", drainMainUntil { events.any { it["type"] == "open" } })

        val closeRes = ws.invoke("close", closeArgs)
        assertEquals(true, closeRes[1])
        assertTrue(
            "terminal event timed out",
            drainMainUntil { events.any { it["type"] == "close" || it["type"] == "error" } },
        )
        serverThread.join(5_000)

        assertArrayEquals(expectedClientPayload, observedPayload.get())
        verify(events)
    }

    private fun computeAcceptKey(key: String): String {
        val digest = MessageDigest.getInstance("SHA-1")
            .digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").toByteArray(Charsets.US_ASCII))
        return Base64.getEncoder().encodeToString(digest)
    }

    private fun readClientHandshakeKey(input: InputStream): String {
        val lines = mutableListOf<String>()
        val sb = StringBuilder()
        var prev = -1
        while (true) {
            val ch = input.read()
            if (ch == -1) break
            if (prev == '\r'.code && ch == '\n'.code) {
                val line = sb.substring(0, sb.length - 1)
                sb.setLength(0)
                prev = -1
                if (line.isEmpty()) break
                lines.add(line)
            } else {
                sb.append(ch.toChar())
                prev = ch
            }
        }
        return lines.first { it.startsWith("Sec-WebSocket-Key:", ignoreCase = true) }
            .substringAfter(':')
            .trim()
    }

    private fun readMaskedClientFrame(input: InputStream): Pair<Int, ByteArray> {
        val b0 = input.read()
        val b1 = input.read()
        val opcode = b0 and 0x0F
        assertTrue((b1 and 0x80) != 0)
        val len = b1 and 0x7F
        val mask = ByteArray(4)
        for (i in 0 until 4) mask[i] = input.read().toByte()
        val payload = ByteArray(len)
        for (i in 0 until len) {
            payload[i] = (input.read() xor (mask[i and 3].toInt() and 0xFF)).toByte()
        }
        return opcode to payload
    }
}
