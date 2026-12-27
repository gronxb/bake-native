package bakenative.app.enrichedmarkdown

import android.graphics.Color
import android.graphics.Typeface
import android.text.Spanned
import android.text.style.AbsoluteSizeSpan
import android.text.style.ClickableSpan
import android.text.style.ForegroundColorSpan
import android.text.style.QuoteSpan
import android.text.style.StrikethroughSpan
import android.text.style.StyleSpan
import android.text.style.TypefaceSpan
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import kotlin.math.ceil
import kotlin.math.roundToInt

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class EnrichedMarkdownTest {
    private fun createView() = EnrichedMarkdownView(RuntimeEnvironment.getApplication())

    @Test fun rendersGfmBlocksAndInlineSpans() {
        val view = createView()
        val md = listOf(
            "# Title",
            "",
            "Plain **bold** *italic* ***both*** ~~gone~~ `inline()` [Docs](https://bake-native.com/docs)",
            "",
            "> Quoted line",
            "",
            "- [x] Done",
            "- [ ] Todo",
            "  - Nested",
            "",
            "1. First",
            "2. Second",
            "",
            "| Col A | Col B |",
            "| --- | --- |",
            "| 1 | 2 |",
            "",
            "-----",
            "",
            "```kotlin",
            "val x = 42",
            "```",
        ).joinToString("\n")

        view.applyCustomPayload(JSONObject().put("markdown", md).toString())

        val spanned = view.textView.text as Spanned
        val text = spanned.toString()
        assertTrue(text.contains("Title"))
        assertTrue(text.contains("bold"))
        assertTrue(text.contains("italic"))
        assertTrue(text.contains("both"))
        assertTrue(text.contains("gone"))
        assertTrue(text.contains("inline()"))
        assertTrue(text.contains("Docs"))
        assertTrue(text.contains("Quoted line"))
        assertTrue(text.contains("☑ Done"))
        assertTrue(text.contains("☐ Todo"))
        assertTrue(text.contains("• Nested"))
        assertTrue(text.contains("1. First"))
        assertTrue(text.contains("Col A  │  Col B"))
        assertTrue(text.contains("────────────────────────"))
        assertTrue(text.contains("val x = 42"))

        val styles = spanned.getSpans(0, spanned.length, StyleSpan::class.java)
        assertTrue(styles.any { it.style == Typeface.BOLD })
        assertTrue(styles.any { it.style == Typeface.ITALIC })
        assertTrue(styles.any { it.style == Typeface.BOLD_ITALIC })
        assertTrue(spanned.getSpans(0, spanned.length, StrikethroughSpan::class.java).isNotEmpty())
        assertTrue(spanned.getSpans(0, spanned.length, TypefaceSpan::class.java).any { it.family == "monospace" })
        assertTrue(spanned.getSpans(0, spanned.length, QuoteSpan::class.java).isNotEmpty())
        assertTrue(spanned.getSpans(0, spanned.length, AbsoluteSizeSpan::class.java).isNotEmpty())
    }

    @Test fun safeLinkClickEmitsLinkPressAndUnsafeSchemesAreBlocked() {
        val view = createView()
        val events = mutableListOf<Pair<String, String?>>()
        view.setCustomEventEmitter { ev, payload -> events.add(ev to payload) }

        val md = "[Safe](https://bake-native.com) " +
            "[Mail](mailto:hi@bake-native.com) " +
            "[XSS](javascript:alert(1)) " +
            "[Data](data:text/html,<script>) " +
            "[Control](https://bake-native.com/\u0007bad)"
        view.applyCustomPayload(JSONObject().put("markdown", md).toString())

        val spanned = view.textView.text as Spanned
        val clicks = spanned.getSpans(0, spanned.length, ClickableSpan::class.java)
        assertEquals("only https and mailto links should be clickable", 2, clicks.size)

        clicks[0].onClick(view.textView)
        clicks[1].onClick(view.textView)

        val linkEvents = events.filter { it.first == "linkPress" }
        assertEquals(2, linkEvents.size)
        assertEquals("https://bake-native.com", JSONObject(linkEvents[0].second!!).getString("url"))
        assertEquals("mailto:hi@bake-native.com", JSONObject(linkEvents[1].second!!).getString("url"))

        assertFalse(view.isSafeUrl("javascript:alert(1)"))
        assertFalse(view.isSafeUrl("JAVASCRIPT:alert(1)"))
        assertFalse(view.isSafeUrl("java\tscript:alert(1)"))
        assertFalse(view.isSafeUrl("vbscript:msgbox(1)"))
        assertFalse(view.isSafeUrl("data:text/html,hi"))
        assertFalse(view.isSafeUrl("file:///etc/passwd"))
        assertFalse(view.isSafeUrl(""))
        assertTrue(view.isSafeUrl("https://example.com"))
        assertTrue(view.isSafeUrl("http://example.com"))
        assertTrue(view.isSafeUrl("tel:+15550199"))
    }

    @Test fun streamingUnclosedFencesAndEmphasisDoNotCrash() {
        val view = createView()
        val md = "Streaming **unclosed bold and `unclosed code\n\n```ts\nconst x = 1;"
        view.applyCustomPayload(JSONObject().put("markdown", md).put("streaming", true).toString())
        val text = view.textView.text.toString()
        assertTrue(text.contains("Streaming **unclosed bold"))
        assertTrue(text.contains("const x = 1;"))
    }

    @Test fun appliesMarkdownStyleObjectAndJsonFallbackAndRejectsInvalidHex() {
        val view = createView()
        val sizes = mutableListOf<Pair<Float, Float>>()
        view.setIntrinsicSizeReporter { w, h -> sizes.add(w to h) }

        val styleJson = JSONObject()
            .put("paragraph", JSONObject().put("color", "#FF00AA").put("fontSize", 18))
            .put("strong", JSONObject().put("color", "#-12345")) // invalid hex -> falls back to paragraph color
            .toString()
        view.applyCustomPayload(
            JSONObject()
                .put("markdown", "Hello **world**")
                .put("markdownStyleJson", styleJson)
                .put("selectable", false)
                .put("allowFontScaling", false)
                .toString(),
        )

        assertEquals(Color.rgb(0xFF, 0x00, 0xAA), view.textView.currentTextColor)
        assertFalse(view.textView.isTextSelectable)
        val spanned = view.textView.text as Spanned
        val fgSpans = spanned.getSpans(0, spanned.length, ForegroundColorSpan::class.java)
        assertTrue(fgSpans.isNotEmpty())
        assertTrue(fgSpans.all { it.foregroundColor == Color.rgb(0xFF, 0x00, 0xAA) })
        assertTrue("intrinsic size reporter should report positive dp", sizes.any { it.first > 0f && it.second > 0f })

        // Malformed JSON payload fails closed without corrupting rendered text.
        view.applyCustomPayload("{not-valid-json")
        assertEquals("Hello world", view.textView.text.toString())
    }

    /** The height that the view reports, in dp. [margins]: the `marginBottom` of a block, by its key. */
    private fun height(markdown: String, vararg margins: Pair<String, Double>): Float {
        val view = createView()
        var reported = 0f
        view.setIntrinsicSizeReporter { _, h -> reported = h }
        // The tall lines keep the height above the least one, 18.
        val style = JSONObject().put("paragraph", JSONObject().put("fontSize", 14).put("lineHeight", 80))
        for ((block, margin) in margins) {
            val own = style.optJSONObject(block) ?: JSONObject().also { style.put(block, it) }
            own.put("marginBottom", margin)
        }
        view.applyCustomPayload(JSONObject().put("markdown", markdown).put("markdownStyle", style).toString())
        return reported
    }

    /** As the <article> of the web view, whose height has the margin of its last block in it. */
    @Test fun theSpaceBelowTheLastParagraphIsPartOfTheHeight() {
        val text = height("One\n\nTwo", "paragraph" to 0.0)
        assertTrue("more than the least height: $text", text > 18f)
        assertEquals(text + 8f, height("One\n\nTwo", "paragraph" to 8.0), 0f)
        assertEquals("8 is the default", text + 8f, height("One\n\nTwo"), 0f)
    }

    /** The defaults of markdown.web.tsx, and a `marginBottom` of the block's own. */
    @Test fun eachKindOfLastBlockHasTheSpaceOfTheWebBelowIt() {
        val blocks = listOf(
            Triple("## Title", "h2", 6f),
            Triple("```\ncode\n```", "codeBlock", 10f),
            Triple("> Quote", "blockquote", 10f),
            Triple("| A | B |\n| --- | --- |\n| 1 | 2 |", "table", 10f),
            Triple("---", "thematicBreak", 12f),
        )
        for ((markdown, key, space) in blocks) {
            val page = "Before\n\n$markdown"
            val without = height(page, key to 0.0)
            assertTrue("$key, more than the least height: $without", without > 18f)
            assertEquals(key, without + space, height(page), 0f)
            assertEquals(key, without + 20f, height(page, key to 20.0), 0f)
            assertEquals("$key is not last", height("$page\n\nAfter"), height("$page\n\nAfter", key to 20.0), 0f)
        }
    }

    /** The margin of a list collapses with the 4 of its last item. The same words without a list have no such space. */
    @Test fun theSpaceBelowAListIsAtLeastTheOneOfItsLastItem() {
        for ((list, words) in listOf("- One\n- Two" to "\u2022 One\n\u2022 Two", "1. One\n2. Two" to "1 One\n2 Two")) {
            val text = height(words, "paragraph" to 0.0)
            assertEquals(list, text + 8f, height(list), 0f)
            assertEquals(list, text + 20f, height(list, "list" to 20.0), 0f)
            assertEquals(list, text + 4f, height(list, "list" to 0.0), 0f)
            assertEquals(list, text + 8f, height(list, "paragraph" to 40.0), 0f)
        }
    }

    @Test fun anEmptyTextHasNoSpaceBelowIt() {
        assertEquals(height("", "paragraph" to 0.0), height("", "paragraph" to 40.0), 0f)
    }

    /** 9 dp at a density of 2.625 are 23.6 px, so 24. Cut to 23, some of these heights are 1 dp too low. */
    @Test
    @Config(qualifiers = "420dpi")
    fun theSpaceIsRoundedToWholePixels() {
        val density = 2.625f
        assertEquals(density, RuntimeEnvironment.getApplication().resources.displayMetrics.density, 0f)
        val view = createView()
        var reported = 0f
        view.setIntrinsicSizeReporter { _, h -> reported = h }
        var told = 0
        // Several line heights: a text of some heights hides the lost pixel in whole dp.
        for (lineHeight in 60..80) for (margin in 1..8) {
            val style = JSONObject().put("paragraph", JSONObject().put("lineHeight", lineHeight).put("marginBottom", margin))
            view.applyCustomPayload(JSONObject().put("markdown", "One\n\nTwo").put("markdownStyle", style).toString())
            val text = view.textView.measuredHeight
            assertEquals("$margin dp", ceil((text + (margin * density).roundToInt()) / density), reported, 0f)
            if (ceil((text + (margin * density).toInt()) / density) != reported) told++
        }
        assertTrue("no margin tells a rounded space from a cut one", told > 0)
    }
}
