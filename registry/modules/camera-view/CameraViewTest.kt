package bakenative.app.cameraview

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CameraViewTest {
    private fun createView() = CameraViewView(RuntimeEnvironment.getApplication())

    @Test fun parsesPropsAndAppliesSpecDefaults() {
        val view = createView()
        assertTrue(view.active)
        assertEquals("back", view.facing)
        assertEquals(listOf("qr"), view.barcodeTypes)
        assertFalse(view.requestPermission)

        view.applyCustomPayload(
            JSONObject()
                .put("active", false)
                .put("facing", "front")
                .put("barcodeTypes", JSONArray(listOf("qr", "ean13", "qr", "")))
                .put("requestPermission", true)
                .toString(),
        )
        assertFalse(view.active)
        assertEquals("front", view.facing)
        assertEquals(listOf("qr", "ean13"), view.barcodeTypes)
        assertTrue(view.requestPermission)
    }

    @Test fun invalidFacingAndMalformedPayloadFailClosed() {
        val view = createView()
        view.applyCustomPayload("""{"facing":"sideways","barcodeTypes":[]}""")
        assertEquals("back", view.facing)
        assertEquals(listOf("qr"), view.barcodeTypes)

        view.applyCustomPayload("""{"facing":"front","active":true}""")
        assertEquals("front", view.facing)

        // Malformed JSON is ignored without throwing or corrupting state.
        view.applyCustomPayload("not-json{")
        view.applyCustomPayload("")
        assertEquals("front", view.facing)
        assertTrue(view.active)
    }

    @Test fun emitsNormalizedPermissionBarcodeReadyAndErrorEvents() {
        val view = createView()
        val events = mutableListOf<Pair<String, String?>>()
        view.setCustomEventEmitter { event, payload -> events.add(event to payload) }
        view.applyCustomPayload("""{"facing":"front"}""")

        view.emitPermission(granted = false, status = "bogus", canAskAgain = false)
        view.emitPermission(granted = true, status = "granted", canAskAgain = true)
        view.emitReady()
        view.emitBarcodeScanned("qr", "https://bake-native.com/pair")
        view.emitError("Camera hardware unavailable")

        assertEquals(5, events.size)

        val p0 = JSONObject(events[0].second!!)
        assertEquals("permission", events[0].first)
        assertFalse(p0.getBoolean("granted"))
        assertEquals("denied", p0.getString("status"))
        assertFalse(p0.getBoolean("canAskAgain"))

        val p1 = JSONObject(events[1].second!!)
        assertTrue(p1.getBoolean("granted"))
        assertEquals("granted", p1.getString("status"))

        val ready = JSONObject(events[2].second!!)
        assertEquals("ready", events[2].first)
        assertEquals("front", ready.getString("facing"))

        val scan = JSONObject(events[3].second!!)
        assertEquals("barcodeScanned", events[3].first)
        assertEquals("qr", scan.getString("type"))
        assertEquals("https://bake-native.com/pair", scan.getString("data"))

        val err = JSONObject(events[4].second!!)
        assertEquals("error", events[4].first)
        assertEquals("Camera hardware unavailable", err.getString("message"))
    }
}
