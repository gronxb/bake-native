package com.bakenative

import android.content.Context
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeCameraAndWebViewTest {
    private fun appContext(): Context = RuntimeEnvironment.getApplication()

    @Test
    fun hostCreatesCameraAndWebViewForBuiltinCustomTypeIdsAndForwardsEvents() {
        val events = mutableListOf<Triple<Long, String, String?>>()
        val host = BakeViewHost(
            context = appContext(),
            onDispatchEvent = { ptr, type, _, extra -> events.add(Triple(ptr, type, extra?.toString())) },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        )

        val camView = host.createCustomView(9, BakeCameraView.CUSTOM_TYPE_ID)
        assertTrue(camView is BakeCameraView)
        val cam = camView as BakeCameraView
        host.setHandlers(cam, 1001L, 0)

        cam.applyCustomPayload("""{"active":true,"facing":"front","barcodeTypes":["qr"]}""")
        assertTrue(cam.isActive())
        assertEquals("front", cam.currentFacing())

        cam.emitBarcode("codex-relay://pair?serverUrl=https://relay.test", "qr")
        val barcodeEv = events.lastOrNull { it.second == "barcodeScanned" }
        assertNotNull(barcodeEv)
        assertEquals(1001L, barcodeEv!!.first)
        val parsed = JSONObject(barcodeEv.third!!)
        assertEquals("qr", parsed.getString("type"))
        assertEquals("codex-relay://pair?serverUrl=https://relay.test", parsed.getString("data"))

        cam.applyCustomPayload("""{"active":false}""")
        assertFalse(cam.isActive())

        val webView = host.createCustomView(9, BakeWebView.CUSTOM_TYPE_ID)
        assertTrue(webView is BakeWebView)
        val wv = webView as BakeWebView
        host.setHandlers(wv, 2002L, 0)

        wv.applyCustomPayload("""{"html":"<h1>Hello</h1>","baseUrl":"https://codex.local/","backgroundColor":"#191919"}""")
        assertEquals("<h1>Hello</h1>", wv.loadedHtml())

        wv.simulatePostMessage("""{"type":"ready"}""")
        val msgEv = events.lastOrNull { it.second == "message" }
        assertNotNull(msgEv)
        assertEquals(2002L, msgEv!!.first)
        assertEquals("""{"type":"ready"}""", JSONObject(msgEv.third!!).getString("data"))
    }

    @Test
    fun bakeWebViewBlocksDisallowedUrlSchemesAndAllowsHttpHttpsAndAboutBlank() {
        val events = mutableListOf<Pair<String, String?>>()
        val wv = BakeWebView(appContext())
        wv.setCustomEventEmitter { event, payload -> events.add(event to payload) }

        for (blocked in listOf(
            "javascript:alert(1)",
            "JAVASCRIPT:void(0)",
            "file:///etc/passwd",
            "data:text/html,<script>alert(1)</script>",
            "blob:https://example.com/abc",
            "https://example.com/a b",
            " https://example.com",
            "https://example.com ",
            "https://example.com/\nfoo",
        )) {
            events.clear()
            wv.applyCustomPayload(JSONObject().put("uri", blocked).toString())
            assertEquals("must not load disallowed uri: $blocked", null, wv.loadedUri())
            assertTrue("must emit error for $blocked", events.any { it.first == "error" })
        }

        events.clear()
        wv.applyCustomPayload("""{"uri":"https://bake-native.com/docs"}""")
        assertEquals("https://bake-native.com/docs", wv.loadedUri())
        assertTrue(events.none { it.first == "error" })

        wv.applyCustomPayload("""{"uri":"about:blank"}""")
        assertEquals("about:blank", wv.loadedUri())
    }

    @Test
    fun decodeQrLuminanceDecodesNormalAndInvertedPairingQrFromGrayscaleYPlane() {
        val payload = "codex-relay://pair?serverUrl=http%3A%2F%2F192.168.1.42%3A8787&serverPublicKey=abc123"
        val matrix = QRCodeWriter().encode(payload, BarcodeFormat.QR_CODE, 480, 480)
        val w = matrix.width
        val h = matrix.height
        val normalY = ByteArray(w * h)
        val invertedY = ByteArray(w * h)
        for (y in 0 until h) {
            for (x in 0 until w) {
                val dark = matrix.get(x, y)
                normalY[y * w + x] = if (dark) 0x10.toByte() else 0xF0.toByte()
                invertedY[y * w + x] = if (dark) 0xF0.toByte() else 0x10.toByte()
            }
        }
        assertEquals(payload, BakeCameraView.decodeQrLuminance(normalY, w, h))
        assertEquals(payload, BakeCameraView.decodeQrLuminance(invertedY, w, h))
    }

    @Test
    fun hostCryptoAesGcmAndSyncStorageRoundTripFastAndReliably() {
        val host = BakeViewHost(
            context = appContext(),
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        )

        // Sync Storage round-trip (used for session persistence across re-entry / restart).
        host.invokeModule("Storage", "setItemSync", listOf("codex-test-token", "tok-12345"))
        assertEquals("tok-12345", host.invokeModule("Storage", "getItemSync", listOf("codex-test-token")))
        host.invokeModule("Storage", "removeItemSync", listOf("codex-test-token"))
        assertEquals(null, host.invokeModule("Storage", "getItemSync", listOf("codex-test-token")))

        // Hardware AES-256-GCM round-trip on a 512 KB payload (real multi-turn thread scale).
        val keyB64 = android.util.Base64.encodeToString(ByteArray(32) { (it + 1).toByte() }, android.util.Base64.NO_WRAP)
        val nonceB64 = android.util.Base64.encodeToString(ByteArray(12) { (it + 7).toByte() }, android.util.Base64.NO_WRAP)
        val bigPayload = "codex-relay-thread-turn-".repeat(22_000) // ~528 KB
        val ctB64 = host.invokeModule("Crypto", "aesGcmEncrypt", listOf(keyB64, nonceB64, bigPayload)) as? String
        assertNotNull(ctB64)

        val plain = host.invokeModule("Crypto", "aesGcmDecrypt", listOf(keyB64, nonceB64, ctB64)) as? String
        assertEquals(bigPayload, plain)
    }
}
