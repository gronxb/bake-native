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
import java.io.ByteArrayInputStream
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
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
    fun parseCloseArgsAndEncodeClosePayload() {
        assertEquals(BakeWebSocketCodec.CloseRequest(null, ""), BakeWebSocketCodec.parseCloseArgs(listOf(1, null, "")))
        assertEquals(BakeWebSocketCodec.CloseRequest(null, ""), BakeWebSocketCodec.parseCloseArgs(listOf(1, null)))
        assertEquals(BakeWebSocketCodec.CloseRequest(null, ""), BakeWebSocketCodec.parseCloseArgs(listOf(1)))
        assertEquals(BakeWebSocketCodec.CloseRequest(1000, ""), BakeWebSocketCodec.parseCloseArgs(listOf(1, 1000, "")))
        assertEquals(BakeWebSocketCodec.CloseRequest(3000, "x"), BakeWebSocketCodec.parseCloseArgs(listOf(1, 3000, "x")))
        assertNull(BakeWebSocketCodec.parseCloseArgs(listOf(1, 1005, "")))
        assertNull(BakeWebSocketCodec.parseCloseArgs(listOf(1, 1006, "")))

        assertArrayEquals(ByteArray(0), BakeWebSocketCodec.encodeClosePayload(null, ""))
        assertArrayEquals(byteArrayOf(0x03, 0xE8.toByte()), BakeWebSocketCodec.encodeClosePayload(1000, ""))
        assertArrayEquals(byteArrayOf(0x0B, 0xB8.toByte(), 0x78), BakeWebSocketCodec.encodeClosePayload(3000, "x"))

        assertEquals(1005 to "", BakeWebSocketCodec.decodeClosePayload(ByteArray(0)))
        assertNull(BakeWebSocketCodec.decodeClosePayload(byteArrayOf(0x03)))
        assertEquals(1000 to "", BakeWebSocketCodec.decodeClosePayload(byteArrayOf(0x03, 0xE8.toByte())))
        assertEquals(3000 to "x", BakeWebSocketCodec.decodeClosePayload(byteArrayOf(0x0B, 0xB8.toByte(), 0x78)))
    }

    @Test
    fun readServerFrameDecodesEmptyCloseFrame() {
        val raw = byteArrayOf(0x88.toByte(), 0x00)
        val frame = BakeWebSocketCodec.readServerFrame(ByteArrayInputStream(raw))
        assertTrue(frame.fin)
        assertEquals(BakeWebSocketCodec.OPCODE_CLOSE, frame.opcode)
        assertEquals(0, frame.payload.size)
    }

    @Test
    fun clientCloseSendsEmptyBodyAndExplicitCodePayloadsWithoutError() {
        data class Case(
            val closeArgs: List<Any?>,
            val expectedRawPayload: ByteArray,
            val expectedCode: Int,
            val expectedReason: String,
        )

        val cases = listOf(
            Case(listOf(1, null, ""), ByteArray(0), 1005, ""),
            Case(listOf(2, 1000, ""), byteArrayOf(0x03, 0xE8.toByte()), 1000, ""),
            Case(listOf(3, 3000, "x"), byteArrayOf(0x0B, 0xB8.toByte(), 0x78), 3000, "x"),
        )

        val server = ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"))
        try {
            val port = server.localPort
            for (c in cases) {
                val id = (c.closeArgs[0] as Number).toInt()
                val observedPayload = AtomicReference<ByteArray?>(null)
                val serverThread = Thread {
                    server.accept().use { peer ->
                        val input = BufferedInputStream(peer.getInputStream())
                        val output = peer.getOutputStream()
                        val key = readClientHandshakeKey(input)
                        val accept = BakeWebSocketCodec.computeAcceptKey(key)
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
                        assertEquals(BakeWebSocketCodec.OPCODE_CLOSE, opcode)
                        observedPayload.set(payload)
                        // Echo exact Close payload back unmasked.
                        val reply = ByteArray(2 + payload.size)
                        reply[0] = 0x88.toByte()
                        reply[1] = payload.size.toByte()
                        System.arraycopy(payload, 0, reply, 2, payload.size)
                        output.write(reply)
                        output.flush()
                    }
                }
                serverThread.start()

                val events = CopyOnWriteArrayList<Map<*, *>>()
                val ws = BakeWebSockets(Handler(Looper.getMainLooper())) { _, payload ->
                    events.add(payload as Map<*, *>)
                }
                ws.invoke("open", listOf(id, "ws://127.0.0.1:$port/", emptyList<String>()))
                assertTrue("open event timed out", drainMainUntil { events.any { it["type"] == "open" } })

                val closeRes = ws.invoke("close", c.closeArgs)
                assertEquals(true, closeRes[1])
                assertTrue("close event timed out", drainMainUntil { events.any { it["type"] == "close" } })
                serverThread.join(5_000)

                assertArrayEquals(c.expectedRawPayload, observedPayload.get())
                assertTrue("must not emit error", events.none { it["type"] == "error" })
                val closeEvent = events.first { it["type"] == "close" }
                assertEquals(c.expectedCode, (closeEvent["code"] as Number).toInt())
                assertEquals(c.expectedReason, closeEvent["reason"])
            }
        } finally {
            server.close()
        }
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
