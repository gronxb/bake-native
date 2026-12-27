package bakenative.app.enrichedmarkdown

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextPaint
import android.text.method.LinkMovementMethod
import android.text.style.AbsoluteSizeSpan
import android.text.style.BackgroundColorSpan
import android.text.style.ClickableSpan
import android.text.style.ForegroundColorSpan
import android.text.style.LeadingMarginSpan
import android.text.style.QuoteSpan
import android.text.style.StrikethroughSpan
import android.text.style.StyleSpan
import android.text.style.TypefaceSpan
import android.util.TypedValue
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import com.bakenative.BakeNativeCustomView
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Native rich Markdown view backed by Android `TextView` + `SpannableStringBuilder` with full GFM
 * support, true inline rich spans (zero mid-sentence line breaks), native text selection, interactive
 * `ClickableSpan` link callbacks, and width-dependent auto-height (`setIntrinsicSizeReporter`).
 */
class EnrichedMarkdownView(context: Context) : FrameLayout(context), BakeNativeCustomView {
    private val density = context.resources.displayMetrics.density.takeIf { it > 0f } ?: 1f
    internal val textView = TextView(context).apply {
        layoutParams = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        setBackgroundColor(Color.TRANSPARENT)
        includeFontPadding = false
        setTextIsSelectable(true)
        movementMethod = LinkMovementMethod.getInstance()
    }

    private var eventEmitter: ((event: String, payloadJson: String?) -> Unit)? = null
    private var intrinsicSizeReporter: ((wDp: Float, hDp: Float) -> Unit)? = null
    private var lastPayload: String = ""
    private var lastMarkdown: String = ""
    private var lastStyleKey: String = ""
    private var currentSelectable: Boolean = true
    private var currentAllowFontScaling: Boolean = true
    private var lastReportedWDp: Float = 0f
    private var lastReportedHDp: Float = 0f
    /** The key in `markdownStyle` of the last block. */
    private var lastBlock: String? = null
    /** The space below the last block. The text has none there; the web view has it in its height. */
    private var spaceBelowDp: Float = 0f

    init {
        setBackgroundColor(Color.TRANSPARENT)
        addView(textView)
    }

    override fun setCustomEventEmitter(emitter: ((event: String, payloadJson: String?) -> Unit)?) {
        eventEmitter = emitter
        if (emitter != null && lastReportedHDp > 0f) {
            val w = lastReportedWDp
            val h = lastReportedHDp
            post {
                val json = JSONObject().put("width", w.toDouble()).put("height", h.toDouble()).toString()
                eventEmitter?.invoke("contentSizeChange", json)
            }
        }
    }

    override fun setIntrinsicSizeReporter(reporter: ((wDp: Float, hDp: Float) -> Unit)?) {
        intrinsicSizeReporter = reporter
        if (lastMarkdown.isNotEmpty()) {
            measureAndReportIfNeeded(if (width > 1) width else fallbackWidthPx(), force = true)
        }
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (w > 1 && w != oldw && lastMarkdown.isNotEmpty()) {
            measureAndReportIfNeeded(w, force = false)
        }
    }

    override fun applyCustomPayload(payload: String) {
        if (payload == lastPayload) return
        lastPayload = payload
        val obj = runCatching { JSONObject(payload) }.getOrNull() ?: return
        val markdown = obj.optString("markdown", "")
        val selectable = obj.optBoolean("selectable", true)
        val allowFontScaling = obj.optBoolean("allowFontScaling", true)
        val styleObj = obj.optJSONObject("markdownStyle")
            ?: obj.optString("markdownStyleJson", "").takeIf { it.isNotEmpty() }
                ?.let { runCatching { JSONObject(it) }.getOrNull() }
            ?: JSONObject()
        val styleKey = styleObj.toString()

        if (selectable != currentSelectable) {
            currentSelectable = selectable
            textView.setTextIsSelectable(selectable)
            textView.movementMethod = LinkMovementMethod.getInstance()
        }

        val scalingChanged = allowFontScaling != currentAllowFontScaling
        if (scalingChanged) {
            currentAllowFontScaling = allowFontScaling
        }

        if (markdown != lastMarkdown || styleKey != lastStyleKey || scalingChanged) {
            lastMarkdown = markdown
            lastStyleKey = styleKey
            val theme = MarkdownTheme.fromJson(styleObj, density)
            textView.setTextColor(theme.textColor)
            val sizeUnit = if (allowFontScaling) TypedValue.COMPLEX_UNIT_SP else TypedValue.COMPLEX_UNIT_DIP
            textView.setTextSize(sizeUnit, theme.fontSizeSp)
            textView.setLineSpacing(max(0f, (theme.lineHeightSp - theme.fontSizeSp) * density * 0.65f), 1.0f)
            val spannable = buildMarkdownSpannable(markdown, theme)
            spaceBelowDp = lastBlock?.let { spaceBelow(it, styleObj) } ?: 0f
            textView.text = spannable
            textView.contentDescription = spannable.toString()
            val targetWidth = if (width > 1) width else fallbackWidthPx()
            measureAndReportIfNeeded(targetWidth, force = true)
        }
    }

    private fun fallbackWidthPx(): Int {
        val screenW = context.resources.displayMetrics.widthPixels
        return max(100, screenW - (32f * density).toInt())
    }

    private fun measureAndReportIfNeeded(widthPx: Int, force: Boolean) {
        if (widthPx <= 1) return
        val wSpec = MeasureSpec.makeMeasureSpec(widthPx, MeasureSpec.EXACTLY)
        val hSpec = MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
        textView.measure(wSpec, hSpec)
        val measuredHPx = max(
            textView.measuredHeight + (spaceBelowDp * density).roundToInt(),
            if (lastMarkdown.isEmpty()) 1 else (18f * density).toInt(),
        )
        val wDp = widthPx / density
        val hDp = ceil(measuredHPx / density)
        val changed = force || abs(wDp - lastReportedWDp) >= 0.5f || abs(hDp - lastReportedHDp) >= 0.5f
        if (!changed) return
        lastReportedWDp = wDp
        lastReportedHDp = hDp
        intrinsicSizeReporter?.invoke(wDp, hDp)
        post {
            val json = JSONObject().put("width", wDp.toDouble()).put("height", hDp.toDouble()).toString()
            eventEmitter?.invoke("contentSizeChange", json)
        }
    }

    private fun emitLinkPress(url: String) {
        val json = JSONObject().put("url", url).toString()
        eventEmitter?.invoke("linkPress", json)
    }

    /**
     * The space that markdown.web.tsx has below a last block of this kind (its key in `markdownStyle`): the block's own
     * `marginBottom`, else the default. The space of a list collapses with the 4 of its last item.
     */
    private fun spaceBelow(block: String, style: JSONObject): Float {
        val default = when (block) {
            "paragraph", "list" -> 8.0
            "codeBlock", "blockquote", "table" -> 10.0
            "thematicBreak" -> 12.0
            else -> 6.0 // h1 to h6
        }
        val own = (style.optJSONObject(block)?.optDouble("marginBottom", default) ?: default).toFloat()
        return if (block == "list") max(own, 4f) else own
    }

    private fun buildMarkdownSpannable(markdown: String, theme: MarkdownTheme): SpannableStringBuilder {
        val normalized = markdown.replace("\r\n", "\n").replace("\r", "\n")
        val lines = normalized.split("\n")
        val sb = SpannableStringBuilder()
        var i = 0
        var blockCount = 0
        lastBlock = null

        fun appendBlockBreak(block: String) {
            if (blockCount > 0) sb.append("\n\n")
            blockCount++
            lastBlock = block
        }

        while (i < lines.size) {
            val line = lines[i]
            val trimmed = line.trim()
            if (trimmed.isEmpty()) {
                i++
                continue
            }

            // Fenced code block (streaming-safe)
            if (trimmed.startsWith("```")) {
                val lang = trimmed.removePrefix("```").trim()
                val codeLines = ArrayList<String>()
                i++
                while (i < lines.size && !lines[i].trim().startsWith("```")) {
                    codeLines.add(lines[i])
                    i++
                }
                if (i < lines.size) i++
                appendBlockBreak("codeBlock")
                val start = sb.length
                if (lang.isNotEmpty()) sb.append(lang).append("\n")
                sb.append(codeLines.joinToString("\n"))
                val end = sb.length
                sb.setSpan(TypefaceSpan("monospace"), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                sb.setSpan(AbsoluteSizeSpan(theme.codeBlockFontSizePx, false), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                sb.setSpan(ForegroundColorSpan(theme.codeBlockColor), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                sb.setSpan(BackgroundColorSpan(theme.codeBlockBg), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                sb.setSpan(LeadingMarginSpan.Standard((10 * density).toInt()), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                continue
            }

            // Horizontal rule
            if (isHorizontalRule(trimmed)) {
                appendBlockBreak("thematicBreak")
                val start = sb.length
                sb.append("────────────────────────")
                sb.setSpan(ForegroundColorSpan(theme.hrColor), start, sb.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                i++
                continue
            }

            // Heading H1..H6
            val heading = parseHeading(trimmed)
            if (heading != null) {
                val (level, content) = heading
                appendBlockBreak("h$level")
                val start = sb.length
                appendInline(sb, content, theme)
                val end = sb.length
                sb.setSpan(StyleSpan(Typeface.BOLD), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                sb.setSpan(AbsoluteSizeSpan(theme.headingSizesPx[level - 1], false), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                sb.setSpan(ForegroundColorSpan(theme.headingColors[level - 1]), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                i++
                continue
            }

            // GFM Table
            if (line.contains("|") && i + 1 < lines.size && isTableSeparator(lines[i + 1])) {
                appendBlockBreak("table")
                val hStart = sb.length
                sb.append(splitTableRow(line).joinToString("  │  "))
                val hEnd = sb.length
                sb.setSpan(TypefaceSpan("monospace"), hStart, hEnd, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                sb.setSpan(StyleSpan(Typeface.BOLD), hStart, hEnd, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                sb.setSpan(ForegroundColorSpan(theme.tableColor), hStart, hEnd, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                i += 2
                while (i < lines.size) {
                    val rowLine = lines[i]
                    if (rowLine.trim().isEmpty() || !rowLine.contains("|")) break
                    sb.append("\n")
                    val rStart = sb.length
                    sb.append(splitTableRow(rowLine).joinToString("  │  "))
                    val rEnd = sb.length
                    sb.setSpan(TypefaceSpan("monospace"), rStart, rEnd, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    sb.setSpan(ForegroundColorSpan(theme.tableColor), rStart, rEnd, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    i++
                }
                continue
            }

            // Blockquote
            if (trimmed.startsWith(">")) {
                val qLines = ArrayList<String>()
                while (i < lines.size) {
                    val t = lines[i].trim()
                    if (!t.startsWith(">")) break
                    qLines.add(t.removePrefix(">").removePrefix(" "))
                    i++
                }
                appendBlockBreak("blockquote")
                val start = sb.length
                appendInline(sb, qLines.joinToString("\n"), theme)
                val end = sb.length
                sb.setSpan(QuoteSpan(theme.blockquoteBorderColor), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                sb.setSpan(LeadingMarginSpan.Standard((14 * density).toInt()), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                sb.setSpan(ForegroundColorSpan(theme.blockquoteColor), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                sb.setSpan(StyleSpan(Typeface.ITALIC), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                continue
            }

            // Unordered / task list
            if (parseBullet(line) != null) {
                appendBlockBreak("list")
                var firstItem = true
                while (i < lines.size) {
                    val item = parseBullet(lines[i]) ?: break
                    if (!firstItem) sb.append("\n")
                    firstItem = false
                    val start = sb.length
                    val marker = when (item.checked) {
                        true -> "☑ "
                        false -> "☐ "
                        null -> "• "
                    }
                    sb.append(marker)
                    sb.setSpan(ForegroundColorSpan(theme.bulletColor), start, sb.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    appendInline(sb, item.text, theme)
                    val end = sb.length
                    val lead = ((item.depth * 14) * density).toInt()
                    val rest = (((item.depth * 14) + 14) * density).toInt()
                    sb.setSpan(LeadingMarginSpan.Standard(lead, rest), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    i++
                }
                continue
            }

            // Ordered list
            if (parseOrdered(line) != null) {
                appendBlockBreak("list")
                var firstItem = true
                while (i < lines.size) {
                    val item = parseOrdered(lines[i]) ?: break
                    if (!firstItem) sb.append("\n")
                    firstItem = false
                    val start = sb.length
                    sb.append("${item.index}. ")
                    sb.setSpan(ForegroundColorSpan(theme.bulletColor), start, sb.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    appendInline(sb, item.text, theme)
                    val end = sb.length
                    val lead = ((item.depth * 14) * density).toInt()
                    val rest = (((item.depth * 14) + 18) * density).toInt()
                    sb.setSpan(LeadingMarginSpan.Standard(lead, rest), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    i++
                }
                continue
            }

            // Paragraph
            val pLines = ArrayList<String>()
            pLines.add(line)
            i++
            while (i < lines.size) {
                val nxt = lines[i]
                val nt = nxt.trim()
                if (nt.isEmpty() || nt.startsWith("```") || isHorizontalRule(nt) ||
                    parseHeading(nt) != null || nt.startsWith(">") ||
                    parseBullet(nxt) != null || parseOrdered(nxt) != null ||
                    (nxt.contains("|") && i + 1 < lines.size && isTableSeparator(lines[i + 1]))
                ) {
                    break
                }
                pLines.add(nxt)
                i++
            }
            appendBlockBreak("paragraph")
            appendInline(sb, pLines.joinToString("\n"), theme)
        }
        return sb
    }

    private fun appendInline(sb: SpannableStringBuilder, text: String, theme: MarkdownTheme) {
        val n = text.length
        var i = 0
        while (i < n) {
            val ch = text[i]

            // Inline code: `...`
            if (ch == '`') {
                val close = text.indexOf('`', i + 1)
                if (close > i + 1) {
                    val start = sb.length
                    sb.append(" ").append(text.substring(i + 1, close)).append(" ")
                    val end = sb.length
                    sb.setSpan(TypefaceSpan("monospace"), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    sb.setSpan(AbsoluteSizeSpan(theme.codeFontSizePx, false), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    sb.setSpan(ForegroundColorSpan(theme.codeColor), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    sb.setSpan(BackgroundColorSpan(theme.codeBg), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    i = close + 1
                    continue
                }
            }

            // Link: [label](url)
            if (ch == '[') {
                val closeB = text.indexOf(']', i + 1)
                if (closeB > i + 1 && closeB + 1 < n && text[closeB + 1] == '(') {
                    val closeP = text.indexOf(')', closeB + 2)
                    if (closeP > closeB + 2) {
                        val label = text.substring(i + 1, closeB)
                        val url = text.substring(closeB + 2, closeP).trim()
                        if (isSafeUrl(url)) {
                            val start = sb.length
                            appendInline(sb, label, theme)
                            val end = sb.length
                            val linkColor = theme.linkColor
                            val underline = theme.linkUnderline
                            sb.setSpan(object : ClickableSpan() {
                                override fun onClick(widget: View) {
                                    emitLinkPress(url)
                                }

                                override fun updateDrawState(ds: TextPaint) {
                                    ds.color = linkColor
                                    ds.isUnderlineText = underline
                                }
                            }, start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                            i = closeP + 1
                            continue
                        }
                    }
                }
            }

            // Bold + Italic: ***...***
            if (text.startsWith("***", i)) {
                val close = text.indexOf("***", i + 3)
                if (close > i + 3) {
                    val start = sb.length
                    appendInline(sb, text.substring(i + 3, close), theme)
                    val end = sb.length
                    sb.setSpan(StyleSpan(Typeface.BOLD_ITALIC), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    sb.setSpan(ForegroundColorSpan(theme.strongColor), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    i = close + 3
                    continue
                }
            }

            // Bold: **...** or __...__
            if (text.startsWith("**", i) || text.startsWith("__", i)) {
                val delim = text.substring(i, i + 2)
                var close = text.indexOf(delim, i + 2)
                if (close > i + 2) {
                    if (delim == "**" && close + 2 < n && text[close + 2] == '*') {
                        var stars = 0
                        for (k in (i + 2) until close) if (text[k] == '*') stars++
                        if (stars % 2 == 1) close++
                    }
                    val start = sb.length
                    appendInline(sb, text.substring(i + 2, close), theme)
                    val end = sb.length
                    sb.setSpan(StyleSpan(Typeface.BOLD), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    sb.setSpan(ForegroundColorSpan(theme.strongColor), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    i = close + 2
                    continue
                }
            }

            // Strikethrough: ~~...~~
            if (text.startsWith("~~", i)) {
                val close = text.indexOf("~~", i + 2)
                if (close > i + 2) {
                    val start = sb.length
                    appendInline(sb, text.substring(i + 2, close), theme)
                    val end = sb.length
                    sb.setSpan(StrikethroughSpan(), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    sb.setSpan(ForegroundColorSpan(theme.strikeColor), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    i = close + 2
                    continue
                }
            }

            // Italic: *...*
            if (ch == '*' && i + 1 < n && text[i + 1] != ' ' && text[i + 1] != '*') {
                val close = text.indexOf('*', i + 1)
                if (close > i + 1 && text[close - 1] != ' ') {
                    val start = sb.length
                    appendInline(sb, text.substring(i + 1, close), theme)
                    val end = sb.length
                    sb.setSpan(StyleSpan(Typeface.ITALIC), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    sb.setSpan(ForegroundColorSpan(theme.emColor), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    i = close + 1
                    continue
                }
            }

            sb.append(ch)
            i++
        }
    }

    private data class BulletItem(val depth: Int, val checked: Boolean?, val text: String)
    private data class OrderedItem(val depth: Int, val index: Int, val text: String)

    internal fun isSafeUrl(url: String): Boolean {
        val trimmed = url.trim()
        if (trimmed.isEmpty()) return false
        if (trimmed.any { it.code < 0x20 || it.code == 0x7F }) return false
        val lower = trimmed.lowercase()
        return lower.startsWith("https://") || lower.startsWith("http://") ||
            lower.startsWith("mailto:") || lower.startsWith("tel:")
    }

    private fun isHorizontalRule(trimmed: String): Boolean {
        if (trimmed.length < 3) return false
        val first = trimmed[0]
        if (first != '-' && first != '*' && first != '_') return false
        return trimmed.all { it == first }
    }

    private fun parseHeading(trimmed: String): Pair<Int, String>? {
        var level = 0
        while (level < trimmed.length && trimmed[level] == '#') level++
        if (level !in 1..6 || level >= trimmed.length || trimmed[level] != ' ') return null
        return level to trimmed.substring(level + 1).trim()
    }

    private fun parseBullet(line: String): BulletItem? {
        var spaces = 0
        while (spaces < line.length && line[spaces] == ' ') spaces++
        val rest = line.substring(spaces)
        if (rest.length < 2) return null
        if ((rest[0] != '-' && rest[0] != '*' && rest[0] != '+') || rest[1] != ' ') return null
        val body = rest.substring(2)
        return when {
            body.startsWith("[x] ") || body.startsWith("[X] ") -> BulletItem(spaces / 2, true, body.substring(4))
            body.startsWith("[ ] ") -> BulletItem(spaces / 2, false, body.substring(4))
            else -> BulletItem(spaces / 2, null, body)
        }
    }

    private fun parseOrdered(line: String): OrderedItem? {
        var spaces = 0
        while (spaces < line.length && line[spaces] == ' ') spaces++
        val rest = line.substring(spaces)
        val dot = rest.indexOf('.')
        if (dot <= 0 || dot + 1 >= rest.length || rest[dot + 1] != ' ') return null
        val num = rest.substring(0, dot).toIntOrNull() ?: return null
        return OrderedItem(spaces / 2, num, rest.substring(dot + 2))
    }

    private fun isTableSeparator(line: String): Boolean {
        val t = line.trim()
        if (!t.contains("|") || !t.contains("---")) return false
        return t.all { it == '|' || it == '-' || it == ':' || it == ' ' }
    }

    private fun splitTableRow(line: String): List<String> =
        line.trim().removePrefix("|").removeSuffix("|").split("|").map { it.trim() }

    private class MarkdownTheme(
        val textColor: Int,
        val fontSizeSp: Float,
        val lineHeightSp: Float,
        val strongColor: Int,
        val emColor: Int,
        val strikeColor: Int,
        val codeColor: Int,
        val codeBg: Int,
        val codeFontSizePx: Int,
        val codeBlockColor: Int,
        val codeBlockBg: Int,
        val codeBlockFontSizePx: Int,
        val blockquoteColor: Int,
        val blockquoteBorderColor: Int,
        val linkColor: Int,
        val linkUnderline: Boolean,
        val bulletColor: Int,
        val tableColor: Int,
        val hrColor: Int,
        val headingSizesPx: IntArray,
        val headingColors: IntArray,
    ) {
        companion object {
            fun fromJson(obj: JSONObject, density: Float): MarkdownTheme {
                val p = obj.optJSONObject("paragraph")
                val baseColor = parseColor(p?.optString("color", "")) ?: 0xFFF4F4F5.toInt()
                val baseSp = (p?.optDouble("fontSize", 15.0) ?: 15.0).toFloat()
                val lineSp = (p?.optDouble("lineHeight", 22.0) ?: 22.0).toFloat()
                val strong = obj.optJSONObject("strong")
                val em = obj.optJSONObject("em")
                val strike = obj.optJSONObject("strikethrough")
                val code = obj.optJSONObject("code")
                val cb = obj.optJSONObject("codeBlock")
                val bq = obj.optJSONObject("blockquote")
                val link = obj.optJSONObject("link")
                val list = obj.optJSONObject("list")
                val table = obj.optJSONObject("table")
                val hr = obj.optJSONObject("thematicBreak")

                val defaultHeadings = floatArrayOf(22f, 19f, 17f, 16f, 15f, 14f)
                val hSizes = IntArray(6) { idx ->
                    val hd = obj.optJSONObject("h${idx + 1}")
                    val sp = (hd?.optDouble("fontSize", defaultHeadings[idx].toDouble()) ?: defaultHeadings[idx].toDouble()).toFloat()
                    (sp * density).toInt()
                }
                val hColors = IntArray(6) { idx ->
                    val hd = obj.optJSONObject("h${idx + 1}")
                    parseColor(hd?.optString("color", "")) ?: baseColor
                }

                return MarkdownTheme(
                    textColor = baseColor,
                    fontSizeSp = baseSp,
                    lineHeightSp = lineSp,
                    strongColor = parseColor(strong?.optString("color", "")) ?: baseColor,
                    emColor = parseColor(em?.optString("color", "")) ?: baseColor,
                    strikeColor = parseColor(strike?.optString("color", "")) ?: 0xFFB8B8BF.toInt(),
                    codeColor = parseColor(code?.optString("color", "")) ?: baseColor,
                    codeBg = parseColor(code?.optString("backgroundColor", "")) ?: 0x22FFFFFF,
                    codeFontSizePx = (((code?.optDouble("fontSize", max(11.0, baseSp - 1.5)) ?: max(11.0, baseSp - 1.5))) * density).toInt(),
                    codeBlockColor = parseColor(cb?.optString("color", "")) ?: 0xFFE4E4E7.toInt(),
                    codeBlockBg = parseColor(cb?.optString("backgroundColor", "")) ?: 0x14FFFFFF,
                    codeBlockFontSizePx = ((cb?.optDouble("fontSize", 13.0) ?: 13.0) * density).toInt(),
                    blockquoteColor = parseColor(bq?.optString("color", "")) ?: 0xFFA1A1AA.toInt(),
                    blockquoteBorderColor = parseColor(bq?.optString("borderColor", "")) ?: 0x48FFFFFF,
                    linkColor = parseColor(link?.optString("color", "")) ?: 0xFF60A5FA.toInt(),
                    linkUnderline = link?.optBoolean("underline", true) ?: true,
                    bulletColor = parseColor(list?.optString("bulletColor", ""))
                        ?: parseColor(list?.optString("markerColor", "")) ?: 0xB3F4F4F5.toInt(),
                    tableColor = parseColor(table?.optString("color", "")) ?: baseColor,
                    hrColor = parseColor(hr?.optString("color", "")) ?: 0x38FFFFFF,
                    headingSizesPx = hSizes,
                    headingColors = hColors,
                )
            }

            private fun parseColor(raw: String?): Int? {
                val s = raw?.trim().orEmpty()
                if (s.isEmpty()) return null
                if (s.startsWith("#")) {
                    val hex = s.substring(1)
                    if (!hex.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) return null
                    return runCatching {
                        when (hex.length) {
                            6 -> (0xFF000000L or hex.toLong(16)).toInt()
                            8 -> {
                                val r = hex.substring(0, 2).toInt(16)
                                val g = hex.substring(2, 4).toInt(16)
                                val b = hex.substring(4, 6).toInt(16)
                                val a = hex.substring(6, 8).toInt(16)
                                Color.argb(a, r, g, b)
                            }
                            else -> null
                        }
                    }.getOrNull()
                }
                if (s.startsWith("rgba(") || s.startsWith("rgb(")) {
                    val inner = s.removePrefix("rgba(").removePrefix("rgb(").removeSuffix(")")
                    val parts = inner.split(",").mapNotNull { it.trim().toDoubleOrNull() }
                    if (parts.size >= 3) {
                        val a = if (parts.size >= 4) (parts[3].coerceIn(0.0, 1.0) * 255.0).toInt() else 255
                        return Color.argb(a, parts[0].toInt().coerceIn(0, 255), parts[1].toInt().coerceIn(0, 255), parts[2].toInt().coerceIn(0, 255))
                    }
                }
                return null
            }
        }
    }
}
