package com.bakenative

import com.bakenative.modules.BakeNativeModuleError
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

class BakeModuleLogicTest {
    @Test
    fun argStringUnwrapTypedResultAndFormatModuleThrowable() {
        assertEquals("hello", argString(listOf("hello", 42), 0))
        assertEquals("42", argString(listOf("hello", 42), 1))
        assertEquals("", argString(listOf("hello", null), 1))
        assertEquals("", argString(emptyList(), 3))

        assertEquals("ok", unwrapTypedResult(arrayOf(1, "ok"), "fallback"))
        assertNull(unwrapTypedResult(arrayOf(1, null), "fallback"))

        val err1 = runCatching { unwrapTypedResult(arrayOf(-1, "boom"), "fallback") }.exceptionOrNull()
        assertTrue(err1 is IllegalStateException)
        assertEquals("boom", err1?.message)

        val err2 = runCatching { unwrapTypedResult(arrayOf(-1, null), "fallback") }.exceptionOrNull()
        assertEquals("fallback", err2?.message)

        val formattedMod = formatModuleThrowable(BakeNativeModuleError("E_DENIED", "no permission"))
        assertEquals(-1, formattedMod[0])
        assertEquals("E_DENIED: no permission", formattedMod[1])

        val formattedGeneric = formatModuleThrowable(IllegalArgumentException("bad arg"))
        assertEquals(-1, formattedGeneric[0])
        assertEquals("bad arg", formattedGeneric[1])

        val formattedNoMsg = formatModuleThrowable(RuntimeException())
        assertEquals("RuntimeException", formattedNoMsg[1])
    }

    @Test
    fun urlSchemeValidationAndClassification() {
        assertTrue(isForbiddenUrlScheme("javascript:alert(1)"))
        assertTrue(isForbiddenUrlScheme("  DATA:text/html,hi"))
        assertTrue(isForbiddenUrlScheme("BLOB:https://example.com/1"))
        assertTrue(isForbiddenUrlScheme("about:blank"))
        assertFalse(isForbiddenUrlScheme("https://example.com"))
        assertFalse(isForbiddenUrlScheme("myapp://open"))

        assertEquals(CanOpenUrlDecision.ALLOW, classifyCanOpenUrl("https://example.com"))
        assertEquals(CanOpenUrlDecision.ALLOW, classifyCanOpenUrl("HTTP://example.com"))
        assertEquals(CanOpenUrlDecision.ALLOW, classifyCanOpenUrl("mailto:test@example.com"))
        assertEquals(CanOpenUrlDecision.ALLOW, classifyCanOpenUrl("tel:+1234567"))
        assertEquals(CanOpenUrlDecision.DENY, classifyCanOpenUrl(""))
        assertEquals(CanOpenUrlDecision.DENY, classifyCanOpenUrl("   "))
        assertEquals(CanOpenUrlDecision.DENY, classifyCanOpenUrl("javascript:void(0)"))
        assertEquals(CanOpenUrlDecision.RESOLVE_INTENT, classifyCanOpenUrl("myapp://screen/1"))

        assertEquals("https://example.com", validateOpenUrl("  https://example.com  "))
        assertNull(validateOpenUrl(""))
        assertNull(validateOpenUrl("javascript:alert(1)"))
        assertNull(validateOpenUrl("data:text/plain,abc"))
    }

    @Test
    fun parseSharePayloadHandlesMapAndScalarArguments() {
        val fromMap = parseSharePayload(
            mapOf("title" to "Invite", "message" to "Join us", "url" to "https://bake.dev"),
        )
        assertEquals(SharePayload("Invite", "Join us\nhttps://bake.dev", "Invite"), fromMap)

        val fromTextFallback = parseSharePayload(mapOf("text" to "Only text"))
        assertEquals(SharePayload("", "Only text", "Share"), fromTextFallback)

        val fromString = parseSharePayload("Plain string")
        assertEquals(SharePayload("", "Plain string", "Share"), fromString)

        val fromNull = parseSharePayload(null)
        assertEquals(SharePayload("", "", "Share"), fromNull)
    }

    @Test
    fun parseAlertDialogSpecAndAssignAlertButtonSlots() {
        val spec = parseAlertDialogSpec(
            """{"title":"Delete?","message":"Cannot undo","cancelable":true,"buttons":[{"text":"Delete","style":"destructive"},{"text":"Cancel","style":"cancel"}]}""",
        )
        assertEquals("Delete?", spec.title)
        assertEquals("Cannot undo", spec.message)
        assertTrue(spec.cancelable)
        assertEquals(
            listOf(AlertButtonSpec("Delete", "destructive"), AlertButtonSpec("Cancel", "cancel")),
            spec.buttons,
        )

        // 0 buttons -> default OK in positive slot (text = null, index = 0).
        val slots0 = assignAlertButtonSlots(emptyList())
        assertEquals(AlertButtonSlot(null, 0), slots0.positive)
        assertNull(slots0.negative)
        assertNull(slots0.neutral)

        // 1 button -> positive slot.
        val slots1 = assignAlertButtonSlots(listOf(AlertButtonSpec("Got it", "default")))
        assertEquals(AlertButtonSlot("Got it", 0), slots1.positive)
        assertNull(slots1.negative)

        // 2 buttons with second cancel -> cancel in negative (idx 1), other in positive (idx 0).
        val slots2Swap = assignAlertButtonSlots(spec.buttons)
        assertEquals(AlertButtonSlot("Cancel", 1), slots2Swap.negative)
        assertEquals(AlertButtonSlot("Delete", 0), slots2Swap.positive)

        // 2 buttons with first cancel -> first in negative (idx 0), second in positive (idx 1).
        val slots2Keep = assignAlertButtonSlots(
            listOf(AlertButtonSpec("Cancel", "cancel"), AlertButtonSpec("OK", "default")),
        )
        assertEquals(AlertButtonSlot("Cancel", 0), slots2Keep.negative)
        assertEquals(AlertButtonSlot("OK", 1), slots2Keep.positive)

        // 3+ buttons -> neutral(0), negative(1), positive(2).
        val slots3 = assignAlertButtonSlots(
            listOf(
                AlertButtonSpec("Later", "default"),
                AlertButtonSpec("Cancel", "cancel"),
                AlertButtonSpec("Confirm", "default"),
            ),
        )
        assertEquals(AlertButtonSlot("Later", 0), slots3.neutral)
        assertEquals(AlertButtonSlot("Cancel", 1), slots3.negative)
        assertEquals(AlertButtonSlot("Confirm", 2), slots3.positive)
    }

    @Test
    fun aesGcmEncryptAndDecryptRoundTripAndErrorHandling() {
        val keyB64 = Base64.getEncoder().encodeToString(ByteArray(32) { (it + 1).toByte() })
        val nonceB64 = Base64.getEncoder().encodeToString(ByteArray(12) { (it + 10).toByte() })
        val plaintext = "BakeNative pure JVM AES-GCM test — 안녕하세요 🔐"

        val enc = aesGcmEncryptTyped(listOf(keyB64, nonceB64, plaintext))
        assertEquals(1, enc[0])
        val cipherB64 = enc[1] as String
        assertTrue(cipherB64.isNotEmpty())
        assertFalse(cipherB64.contains("\n"))

        val dec = aesGcmDecryptTyped(listOf(keyB64, nonceB64, cipherB64))
        assertEquals(1, dec[0])
        assertEquals(plaintext, dec[1])

        // Whitespace-wrapped and unpadded Base64 inputs match Android Base64.DEFAULT flexibility.
        val wrappedKey = " ${keyB64.take(12)}\r\n${keyB64.drop(12).trimEnd('=')} \t"
        val unpaddedNonce = nonceB64.trimEnd('=')
        val wrappedCipher = "${cipherB64.take(10)}\n${cipherB64.drop(10).trimEnd('=')}"
        val flexDec = aesGcmDecryptTyped(listOf(wrappedKey, unpaddedNonce, wrappedCipher))
        assertEquals(1, flexDec[0])
        assertEquals(plaintext, flexDec[1])

        // Missing args return structured error.
        val shortErr = aesGcmEncryptTyped(listOf(keyB64))
        assertEquals(-1, shortErr[0])

        val shortDecErr = aesGcmDecryptTyped(listOf(keyB64, nonceB64))
        assertEquals(-1, shortDecErr[0])

        // Tampered ciphertext fails GCM tag verification.
        val tamperedBytes = Base64.getDecoder().decode(cipherB64).also { it[0] = (it[0].toInt() xor 0xff).toByte() }
        val tamperedB64 = Base64.getEncoder().encodeToString(tamperedBytes)
        val badDec = aesGcmDecryptTyped(listOf(keyB64, nonceB64, tamperedB64))
        assertEquals(-1, badDec[0])
        assertTrue((badDec[1] as String).startsWith("Crypto.aesGcmDecrypt failed:"))
    }

    @Test
    fun httpHeaderNormalizationAndStreamOptionParsing() {
        val normalized = normalizeResponseHeaders(
            mapOf(
                null to listOf("HTTP/1.1 200 OK"),
                "Content-Type" to listOf("application/json"),
                "Set-Cookie" to listOf("a=1", "b=2"),
                "Empty" to emptyList(),
            ),
        )
        assertEquals(mapOf("content-type" to "application/json", "set-cookie" to "a=1, b=2"), normalized)
        assertTrue(normalizeResponseHeaders(null).isEmpty())

        assertNull(parseHttpStreamOptions(listOf("   ")))
        val parsed = parseHttpStreamOptions(
            listOf(
                " https://api.example.com/v1 ",
                mapOf(
                    "method" to "POST",
                    "headers" to mapOf("X-Token" to "abc", "Accept-Encoding" to "gzip"),
                    "body" to "hello",
                    "binary" to false,
                    "stream" to false,
                    "credentials" to "include",
                ),
            ),
        )
        assertNotNull(parsed)
        assertEquals("https://api.example.com/v1", parsed!!.url)
        assertEquals("POST", parsed.method)
        assertEquals(mapOf("X-Token" to "abc", "Accept-Encoding" to "gzip"), parsed.headers)
        assertEquals("hello", parsed.stringBody)
        assertArrayEquals("hello".toByteArray(Charsets.UTF_8), parsed.bodyBytes)
        assertFalse(parsed.isBinaryBody)
        assertFalse(parsed.binary)
        assertFalse(parsed.streaming)
        assertEquals("include", parsed.credentials)
        assertTrue(hasAcceptEncodingHeader(parsed.headers))
        assertTrue(shouldSendRequestBody("POST", parsed.bodyBytes))
        assertFalse(shouldSendRequestBody("GET", parsed.bodyBytes))
        assertFalse(shouldSendRequestBody("HEAD", parsed.bodyBytes))

        val defaults = parseHttpStreamOptions(listOf("https://api.example.com/sse"))!!
        assertEquals("GET", defaults.method)
        assertTrue(defaults.streaming)
        assertFalse(defaults.binary)
        assertEquals("same-origin", defaults.credentials)
        assertFalse(hasAcceptEncodingHeader(defaults.headers))
    }

    @Test
    fun splitSafeUtf16ChunkPreservesSurrogatePairsAcrossBufferBoundaries() {
        val rocket = "\uD83D\uDE80" // 🚀 (high + low surrogate)
        val firstBuf = charArrayOf('A', 'B', rocket[0])
        val split1 = splitSafeUtf16Chunk(firstBuf, 3, null)
        assertEquals("AB", split1.chunk)
        assertEquals(rocket[0], split1.pendingHighSurrogate)

        val secondBuf = charArrayOf(rocket[1], 'C')
        val split2 = splitSafeUtf16Chunk(secondBuf, 2, split1.pendingHighSurrogate)
        assertEquals("${rocket}C", split2.chunk)
        assertNull(split2.pendingHighSurrogate)

        // Single high surrogate alone produces empty chunk and carries pending.
        val onlyHigh = splitSafeUtf16Chunk(charArrayOf(rocket[0]), 1, null)
        assertEquals("", onlyHigh.chunk)
        assertEquals(rocket[0], onlyHigh.pendingHighSurrogate)
    }
}
