package com.bakenative

import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.nio.charset.CodingErrorAction

internal class PrefetchHead(
    val status: Int,
    val headers: Map<String, String>,
    val finalUrl: String,
    val redirected: Boolean,
)

internal class PrefetchReplay(val head: PrefetchHead?, val chunks: List<ByteArray>, val complete: Boolean)

/** Single-use response state. The store serializes transitions and FIFO delivery under its lifecycle lock. */
internal class BakePrefetchState(private val ttlNanos: Long) {
    companion object {
        const val MAX_BUFFER_BYTES = 2 * 1024 * 1024
    }

    private var head: PrefetchHead? = null
    private var chunks = ArrayList<ByteArray>()
    private var bufferedBytes = 0
    private var completedAt: Long? = null
    var discarded = false
        private set
    var streamId: Int? = null
        private set
    var decoder: PrefetchTextDecoder? = null
        private set
    val binary get() = decoder == null

    fun receive(response: PrefetchHead): Boolean {
        if (discarded || completedAt != null) return false
        if (streamId == null && response.status !in 200..299) {
            discard()
            return false
        }
        head = response
        return true
    }

    fun buffer(chunk: ByteArray): Boolean {
        if (discarded || completedAt != null || streamId != null) return false
        if (chunk.size > MAX_BUFFER_BYTES - bufferedBytes) {
            discard()
            return false
        }
        bufferedBytes += chunk.size
        chunks.add(chunk)
        return true
    }

    fun finish(now: Long, success: Boolean) {
        if (discarded || completedAt != null) return
        if (streamId == null && success && head != null) completedAt = now else discard()
    }

    fun claim(id: Int, binary: Boolean, now: Long): PrefetchReplay? {
        if (discarded || streamId != null) return null
        val completed = completedAt
        if (completed != null && now - completed > ttlNanos) {
            discard()
            return null
        }
        val replay = PrefetchReplay(head, chunks, completed != null)
        chunks = ArrayList()
        bufferedBytes = 0
        if (!binary) decoder = PrefetchTextDecoder()
        if (completed == null) streamId = id else discard()
        return replay
    }

    fun discard() {
        discarded = true
        head = null
        chunks.clear()
        bufferedBytes = 0
    }
}

/** A text claim keeps the same decoder when buffered replay catches up to the network. */
internal class PrefetchTextDecoder {
    private val decoder = Charsets.UTF_8.newDecoder()
        .onMalformedInput(CodingErrorAction.REPLACE)
        .onUnmappableCharacter(CodingErrorAction.REPLACE)
    private var tail = ByteArray(0)

    fun decode(chunk: ByteArray, endOfInput: Boolean = false): String {
        val bytes = ByteBuffer.wrap(if (tail.isEmpty()) chunk else tail + chunk)
        // UTF-8 yields at most one UTF-16 code unit per input byte, including replacements.
        val chars = CharBuffer.allocate(bytes.remaining())
        check(decoder.decode(bytes, chars, endOfInput).isUnderflow)
        if (endOfInput) check(decoder.flush(chars).isUnderflow)
        if (bytes.hasRemaining() || tail.isNotEmpty()) {
            tail = ByteArray(bytes.remaining()).also { bytes.get(it) }
        }
        chars.flip()
        return chars.toString()
    }
}
