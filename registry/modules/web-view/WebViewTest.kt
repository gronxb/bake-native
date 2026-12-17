package bakenative.app.webview

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class WebViewTest {
    private fun createView() = WebViewView(RuntimeEnvironment.getApplication())

    @Test fun urlAllowlistAndFailClosedDisallowedSchemes() {
        assertTrue(WebViewView.isAllowedUrl("https://bake-native.com/docs"))
        assertTrue(WebViewView.isAllowedUrl("http://localhost:3000/page"))
        assertTrue(WebViewView.isAllowedUrl("HTTPS://EXAMPLE.COM"))
        assertTrue(WebViewView.isAllowedUrl("about:blank"))
        assertTrue(WebViewView.isAllowedUrl("/local/path"))

        for (bad in listOf(
            "",
            "   ",
            "javascript:alert(1)",
            "JAVASCRIPT:alert(1)",
            "java\tscript:alert(1)",
            "vbscript:msgbox(1)",
            "data:text/html,<script>alert(1)</script>",
            "file:///etc/passwd",
            "blob:https://example.com/123",
            "//evil.example/phish",
            "https://example.com/\nInjected",
        )) {
            assertFalse("must reject $bad", WebViewView.isAllowedUrl(bad))
        }
    }

    @Test fun parsesPropsAndAppliesDefaults() {
        val view = createView()
        view.applyCustomPayload(
            JSONObject()
                .put("uri", "https://bake-native.com")
                .put("backgroundColor", "#000000")
                .put("javaScriptEnabled", false)
                .put("evalJs", "1+1")
                .put("evalId", 3)
                .toString(),
        )
        assertEquals("https://bake-native.com", view.uri)
        assertNull(view.html)
        assertEquals("#000000", view.backgroundColorHex)
        assertFalse(view.javaScriptEnabled)
        assertEquals("1+1", view.evalJs)
        assertEquals(3, view.evalId)

        // Missing optional properties fall back to spec defaults.
        view.applyCustomPayload("""{"html":"<p>hi</p>"}""")
        assertEquals("<p>hi</p>", view.html)
        assertNull(view.uri)
        assertEquals("#191919", view.backgroundColorHex)
        assertTrue(view.javaScriptEnabled)
    }

    @Test fun disallowedUriBlocksLoadAndEmitsErrorEvent() {
        val view = createView()
        val events = mutableListOf<Pair<String, String?>>()
        view.setCustomEventEmitter { event, payload -> events.add(event to payload) }

        view.applyCustomPayload("""{"uri":"javascript:alert(1)"}""")
        assertNull(view.uri)
        assertEquals(1, events.size)
        assertEquals("error", events[0].first)
        assertTrue(JSONObject(events[0].second!!).getString("message").contains("disallowed"))
    }

    @Test fun malformedPayloadFailsClosedWithoutCrashing() {
        val view = createView()
        view.applyCustomPayload("""{"uri":"https://bake-native.com"}""")
        view.applyCustomPayload("not-valid-json{{{")
        view.applyCustomPayload("")
        assertEquals("https://bake-native.com", view.uri)
    }

    @Test fun forwardsLoadMessageAndErrorEvents() {
        val view = createView()
        val events = mutableListOf<Pair<String, String?>>()
        view.setCustomEventEmitter { event, payload -> events.add(event to payload) }

        view.emitLoad()
        view.emitMessage("""{"type":"ping"}""")
        view.emitError("net::ERR_FAILED")

        assertEquals(3, events.size)
        assertEquals("load", events[0].first)
        assertNull(events[0].second)
        assertEquals("message", events[1].first)
        assertEquals("""{"type":"ping"}""", JSONObject(events[1].second!!).getString("data"))
        assertEquals("error", events[2].first)
        assertEquals("net::ERR_FAILED", JSONObject(events[2].second!!).getString("message"))
    }
}
