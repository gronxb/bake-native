package com.bakenative

import java.io.ByteArrayOutputStream
import java.util.Locale
import kotlin.math.min
import kotlin.math.roundToInt

internal enum class BakeSvgCap { BUTT, ROUND, SQUARE }

internal enum class BakeSvgJoin { MITER, ROUND, BEVEL }

internal data class BakeSvgRasterSize(
    val widthPx: Int,
    val heightPx: Int,
    val cssW: Float,
    val cssH: Float,
    val naturalWidthDp: Float,
    val naturalHeightDp: Float,
)

internal data class BakeViewBoxFitTransform(
    val scale: Float,
    val tx: Float,
    val ty: Float,
)

internal data class BakeParsedSvgPolyline(
    val vbX: Float,
    val vbY: Float,
    val vbW: Float,
    val vbH: Float,
    val points: FloatArray,
    val closed: Boolean,
    val hasFill: Boolean,
    val fillArgb: Int,
    val hasStroke: Boolean,
    val strokeArgb: Int,
    val strokeWidth: Float,
    val cap: BakeSvgCap,
    val join: BakeSvgJoin,
)

/**
 * Pure SVG detection, XML attribute/dimension parsing, `currentColor` injection, UTF-8 percent
 * decoding, simple `<polyline>`/`<polygon>` vector fast-path parsing, and viewBox fit math.
 */
internal object BakeSvgParser {
    const val COLOR_NONE = 0L
    const val COLOR_UNSUPPORTED = -1L

    private const val OPAQUE_BLACK = 0xFF000000.toInt()
    private val currentColorRegex = Regex("currentColor", RegexOption.IGNORE_CASE)
    private val svgTagRegex = Regex("<svg\\b([^>]*)>", RegexOption.IGNORE_CASE)
    private val rootColorAttrRegex = Regex("(^|\\s)color\\s*=", RegexOption.IGNORE_CASE)
    private val widthAttrRegex = Regex("\\bwidth\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
    private val heightAttrRegex = Regex("\\bheight\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
    private val viewBoxAttrRegex = Regex("\\bviewBox\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)

    fun isSvgUri(src: String): Boolean {
        if (src.startsWith("data:image/svg+xml", ignoreCase = true)) return true
        val stripped = src.substringBefore('?').substringBefore('#')
        return stripped.endsWith(".svg", ignoreCase = true)
    }

    fun isSvgBytes(bytes: ByteArray): Boolean {
        var i = 0
        while (i < bytes.size && i < 64) {
            val b = bytes[i].toInt() and 0xFF
            if (b != ' '.code && b != '\t'.code && b != '\n'.code && b != '\r'.code && b != 0xEF && b != 0xBB && b != 0xBF) {
                break
            }
            i++
        }
        if (i >= bytes.size) return false
        val head = String(bytes, i, min(bytes.size - i, 128), Charsets.UTF_8).trimStart()
        return head.startsWith("<svg", ignoreCase = true) || head.startsWith("<?xml", ignoreCase = true)
    }

    fun substituteCurrentColor(xml: String, colorArgb: Int): String {
        val a = (colorArgb ushr 24) and 0xFF
        val r = (colorArgb ushr 16) and 0xFF
        val g = (colorArgb ushr 8) and 0xFF
        val b = colorArgb and 0xFF
        val css = if (a >= 255) {
            String.format(Locale.US, "#%02X%02X%02X", r, g, b)
        } else {
            String.format(Locale.US, "rgba(%d,%d,%d,%.3f)", r, g, b, a / 255.0)
        }
        // Inject the inherited root `color` on `<svg>` instead of globally replacing `currentColor`,
        // so descendant elements with their own CSS/inline `color="..."` (e.g. `styled_svg` from
        // `bake-core` on `<g>`/`<path>`/`<rect>`/`<circle>`) keep per-element `currentColor`
        // resolution inside `bake-svg`.
        val match = svgTagRegex.find(xml) ?: return currentColorRegex.replace(xml, css)
        val attrs = match.groupValues[1]
        if (rootColorAttrRegex.containsMatchIn(attrs)) return xml
        val selfClosing = attrs.trimEnd().endsWith("/")
        val insertPos = if (selfClosing) match.range.last - 1 else match.range.last
        return xml.substring(0, insertPos) + " color=\"$css\"" + xml.substring(insertPos)
    }

    fun parseSvgNaturalSize(xml: String): Pair<Float, Float>? {
        val tagAttrs = svgTagRegex.find(xml)?.groupValues?.getOrNull(1) ?: return null
        val wStr = widthAttrRegex.find(tagAttrs)?.groupValues?.getOrNull(1)?.trim()
        val hStr = heightAttrRegex.find(tagAttrs)?.groupValues?.getOrNull(1)?.trim()
        val wVal = parseSvgDim(wStr)
        val hVal = parseSvgDim(hStr)
        if (wVal != null && hVal != null && wVal > 0f && hVal > 0f) {
            return wVal to hVal
        }
        val vb = viewBoxAttrRegex.find(tagAttrs)?.groupValues?.getOrNull(1)?.trim()
        if (!vb.isNullOrEmpty()) {
            val parts = vb.split(Regex("[\\s,]+")).filter { it.isNotEmpty() }
            if (parts.size >= 4) {
                val vw = parts[2].toFloatOrNull()
                val vh = parts[3].toFloatOrNull()
                if (vw != null && vh != null && vw > 0f && vh > 0f) {
                    return vw to vh
                }
            }
        }
        return null
    }

    fun parseSvgDim(raw: String?): Float? {
        if (raw.isNullOrBlank() || raw.endsWith("%")) return null
        val dimension = raw.trim().lowercase(Locale.US)
        val pixels = if (dimension.endsWith("pt")) {
            val points = dimension.removeSuffix("pt").toDoubleOrNull() ?: return null
            (points * 4.0 / 3.0).toFloat()
        } else {
            dimension.removeSuffix("px").toFloatOrNull() ?: return null
        }
        return pixels.takeIf { it.isFinite() && it > 0f }
    }

    fun percentDecodeUtf8(input: String): String {
        val out = ByteArrayOutputStream(input.length)
        var i = 0
        while (i < input.length) {
            val ch = input[i]
            if (ch == '%' && i + 2 < input.length) {
                val hi = Character.digit(input[i + 1], 16)
                val lo = Character.digit(input[i + 2], 16)
                if (hi >= 0 && lo >= 0) {
                    out.write((hi shl 4) or lo)
                    i += 3
                    continue
                }
            }
            if (ch.code < 0x80) {
                out.write(ch.code)
            } else {
                out.write(ch.toString().toByteArray(Charsets.UTF_8))
            }
            i++
        }
        return out.toString(Charsets.UTF_8.name())
    }

    fun computeSvgRasterDimensions(
        xml: String,
        targetWPx: Int,
        targetHPx: Int,
        density: Float,
    ): BakeSvgRasterSize {
        val nat = parseSvgNaturalSize(xml)
        val natW = nat?.first ?: 0f
        val natH = nat?.second ?: 0f
        val rw = when {
            targetWPx > 0 -> targetWPx.coerceIn(1, 2048)
            natW > 0f -> (natW * density).roundToInt().coerceIn(1, 1024)
            else -> (256 * density).roundToInt().coerceIn(1, 512)
        }
        val rh = when {
            targetHPx > 0 -> targetHPx.coerceIn(1, 2048)
            natH > 0f -> (natH * density).roundToInt().coerceIn(1, 1024)
            else -> (256 * density).roundToInt().coerceIn(1, 512)
        }
        val dpr = density.coerceAtLeast(1f)
        val cssW = rw.toFloat() / dpr
        val cssH = rh.toFloat() / dpr
        val outNatW = if (natW > 0f) natW else (rw.toFloat() / density)
        val outNatH = if (natH > 0f) natH else (rh.toFloat() / density)
        return BakeSvgRasterSize(rw, rh, cssW, cssH, outNatW, outNatH)
    }

    fun extractXmlAttr(attrs: String, name: String): String? {
        val nLen = name.length
        val len = attrs.length
        var i = 0
        while (i + nLen < len) {
            val idx = attrs.indexOf(name, i, ignoreCase = true)
            if (idx < 0) return null
            val beforeOk = idx == 0 || attrs[idx - 1].isWhitespace()
            var p = idx + nLen
            if (beforeOk) {
                while (p < len && attrs[p].isWhitespace()) p++
                if (p < len && attrs[p] == '=') {
                    p++
                    while (p < len && attrs[p].isWhitespace()) p++
                    if (p < len && (attrs[p] == '"' || attrs[p] == '\'')) {
                        val quote = attrs[p]
                        val valStart = p + 1
                        val valEnd = attrs.indexOf(quote, valStart)
                        if (valEnd >= valStart) {
                            return attrs.substring(valStart, valEnd)
                        }
                        return null
                    }
                }
            }
            i = idx + nLen
        }
        return null
    }

    fun parseHexDigit(ch: Char): Int = when (ch) {
        in '0'..'9' -> ch - '0'
        in 'a'..'f' -> ch - 'a' + 10
        in 'A'..'F' -> ch - 'A' + 10
        else -> -1
    }

    fun parseSvgNumber(raw: String?): Float? {
        if (raw.isNullOrBlank()) return null
        var s = raw.trim()
        if (s.endsWith("px", ignoreCase = true)) {
            s = s.substring(0, s.length - 2).trim()
        }
        return s.toFloatOrNull()?.takeIf { it.isFinite() }
    }

    fun applyOpacityToArgb(colorArgb: Long, opacity: Float): Int {
        val c = colorArgb.toInt()
        if (opacity >= 0.999f) return c
        val baseA = (c ushr 24) and 0xFF
        val outA = (baseA * opacity.coerceIn(0f, 1f)).roundToInt().coerceIn(0, 255)
        return (outA shl 24) or (c and 0x00FFFFFF)
    }

    fun parseVectorColor(
        raw: String,
        currentColorArgb: Int,
        hasCurrentColor: Boolean,
        namedColorParser: ((String) -> Int?)? = null,
    ): Long {
        val s = raw.trim()
        if (s.isEmpty() || s.equals("none", ignoreCase = true) || s.equals("transparent", ignoreCase = true)) {
            return COLOR_NONE
        }
        if (s.equals("currentColor", ignoreCase = true)) {
            val c = if (hasCurrentColor) currentColorArgb else OPAQUE_BLACK
            return c.toLong() and 0xFFFFFFFFL
        }
        if (s[0] == '#') {
            if (s.length == 7) {
                var rgb = 0
                for (i in 1..6) {
                    val d = parseHexDigit(s[i])
                    if (d < 0) return COLOR_UNSUPPORTED
                    rgb = (rgb shl 4) or d
                }
                return 0xFF000000L or rgb.toLong()
            }
            if (s.length == 4) {
                val r = parseHexDigit(s[1])
                val g = parseHexDigit(s[2])
                val b = parseHexDigit(s[3])
                if (r < 0 || g < 0 || b < 0) return COLOR_UNSUPPORTED
                val rgb = (((r shl 4) or r) shl 16) or (((g shl 4) or g) shl 8) or ((b shl 4) or b)
                return 0xFF000000L or rgb.toLong()
            }
            return COLOR_UNSUPPORTED
        }
        var allAlpha = true
        for (i in 0 until s.length) {
            val ch = s[i]
            if (ch !in 'a'..'z' && ch !in 'A'..'Z') {
                allAlpha = false
                break
            }
        }
        if (allAlpha && namedColorParser != null) {
            val parsed = namedColorParser(s) ?: return COLOR_UNSUPPORTED
            return parsed.toLong() and 0xFFFFFFFFL
        }
        return COLOR_UNSUPPORTED
    }

    fun parseSimpleSvgPolyline(
        xml: String,
        currentColorArgb: Int,
        hasCurrentColor: Boolean,
        namedColorParser: ((String) -> Int?)? = null,
    ): BakeParsedSvgPolyline? {
        val s = xml.trim()
        if (s.length < 20) return null
        if (!s.startsWith("<svg", ignoreCase = true)) return null
        if (s.length > 4 && !s[4].isWhitespace() && s[4] != '>') return null
        if (!s.endsWith("</svg>", ignoreCase = true)) return null
        val svgOpenEnd = s.indexOf('>')
        if (svgOpenEnd < 4 || s[svgOpenEnd - 1] == '/') return null
        val svgAttrs = s.substring(4, svgOpenEnd)
        val inner = s.substring(svgOpenEnd + 1, s.length - 6).trim()
        if (inner.isEmpty()) return null

        val isPolyline = inner.startsWith("<polyline", ignoreCase = true) &&
            inner.length > 9 && inner[9].isWhitespace()
        val isPolygon = !isPolyline && inner.startsWith("<polygon", ignoreCase = true) &&
            inner.length > 8 && inner[8].isWhitespace()
        if (!isPolyline && !isPolygon) return null

        val tagLen = if (isPolyline) 9 else 8
        val shapeOpenEnd = inner.indexOf('>')
        if (shapeOpenEnd <= tagLen) return null
        val selfClosing = inner[shapeOpenEnd - 1] == '/'
        if (selfClosing) {
            if (shapeOpenEnd != inner.length - 1) return null
        } else {
            val tail = inner.substring(shapeOpenEnd + 1).trim()
            val expectedClose = if (isPolyline) "</polyline>" else "</polygon>"
            if (!tail.equals(expectedClose, ignoreCase = true)) return null
        }

        val attrEnd = if (selfClosing) shapeOpenEnd - 1 else shapeOpenEnd
        val shapeAttrs = inner.substring(tagLen, attrEnd)
        if (shapeAttrs.indexOf('<') >= 0) return null
        if (svgAttrs.contains("transform", ignoreCase = true) ||
            svgAttrs.contains("style", ignoreCase = true) ||
            svgAttrs.contains("url(", ignoreCase = true) ||
            shapeAttrs.contains("transform", ignoreCase = true) ||
            shapeAttrs.contains("style", ignoreCase = true) ||
            shapeAttrs.contains("stroke-dasharray", ignoreCase = true) ||
            shapeAttrs.contains("clip-path", ignoreCase = true) ||
            shapeAttrs.contains("filter", ignoreCase = true) ||
            shapeAttrs.contains("mask", ignoreCase = true) ||
            shapeAttrs.contains("url(", ignoreCase = true)
        ) {
            return null
        }

        // Parse viewBox (or fallback to width/height on <svg>)
        var vbX = 0f
        var vbY = 0f
        var vbW = 0f
        var vbH = 0f
        val vbStr = extractXmlAttr(svgAttrs, "viewBox")
        if (vbStr != null) {
            val vbVals = FloatArray(4)
            var count = 0
            var idx = 0
            val vLen = vbStr.length
            while (idx < vLen && count < 4) {
                while (idx < vLen && (vbStr[idx].isWhitespace() || vbStr[idx] == ',')) idx++
                if (idx >= vLen) break
                val start = idx
                while (idx < vLen && !vbStr[idx].isWhitespace() && vbStr[idx] != ',') idx++
                val v = vbStr.substring(start, idx).toFloatOrNull() ?: return null
                if (!v.isFinite()) return null
                vbVals[count++] = v
            }
            if (count != 4) return null
            vbX = vbVals[0]; vbY = vbVals[1]; vbW = vbVals[2]; vbH = vbVals[3]
        } else {
            vbW = parseSvgNumber(extractXmlAttr(svgAttrs, "width")) ?: return null
            vbH = parseSvgNumber(extractXmlAttr(svgAttrs, "height")) ?: return null
        }
        if (vbW <= 0f || vbH <= 0f) return null

        val ptsStr = extractXmlAttr(shapeAttrs, "points") ?: return null
        val fillStr = extractXmlAttr(shapeAttrs, "fill") ?: extractXmlAttr(svgAttrs, "fill")
        val strokeStr = extractXmlAttr(shapeAttrs, "stroke") ?: extractXmlAttr(svgAttrs, "stroke")
        val fillColor = if (fillStr == null) 0xFF000000L else parseVectorColor(fillStr, currentColorArgb, hasCurrentColor, namedColorParser)
        if (fillColor == COLOR_UNSUPPORTED) return null
        val strokeColor = if (strokeStr == null) COLOR_NONE else parseVectorColor(strokeStr, currentColorArgb, hasCurrentColor, namedColorParser)
        if (strokeColor == COLOR_UNSUPPORTED) return null

        val baseOpacity = parseSvgNumber(extractXmlAttr(shapeAttrs, "opacity")) ?: 1f
        val fillOpacity = (parseSvgNumber(extractXmlAttr(shapeAttrs, "fill-opacity")) ?: 1f) * baseOpacity
        val strokeOpacity = (parseSvgNumber(extractXmlAttr(shapeAttrs, "stroke-opacity")) ?: 1f) * baseOpacity
        val strokeWidth = parseSvgNumber(
            extractXmlAttr(shapeAttrs, "stroke-width") ?: extractXmlAttr(svgAttrs, "stroke-width")
        ) ?: 1f
        if (strokeWidth < 0f) return null

        val cap = when (extractXmlAttr(shapeAttrs, "stroke-linecap")?.trim()?.lowercase(Locale.US)) {
            null, "", "butt" -> BakeSvgCap.BUTT
            "round" -> BakeSvgCap.ROUND
            "square" -> BakeSvgCap.SQUARE
            else -> return null
        }
        val join = when (extractXmlAttr(shapeAttrs, "stroke-linejoin")?.trim()?.lowercase(Locale.US)) {
            null, "", "miter" -> BakeSvgJoin.MITER
            "round" -> BakeSvgJoin.ROUND
            "bevel" -> BakeSvgJoin.BEVEL
            else -> return null
        }

        val coords = ArrayList<Float>(16)
        var i = 0
        val pLen = ptsStr.length
        while (i < pLen) {
            while (i < pLen && (ptsStr[i].isWhitespace() || ptsStr[i] == ',')) i++
            if (i >= pLen) break
            val start = i
            while (i < pLen && !ptsStr[i].isWhitespace() && ptsStr[i] != ',') i++
            val num = ptsStr.substring(start, i).toFloatOrNull() ?: return null
            if (!num.isFinite()) return null
            coords.add(num)
        }
        if ((coords.size and 1) != 0 || coords.size < 4) return null

        val points = FloatArray(coords.size) { coords[it] }
        val hasFill = fillColor != COLOR_NONE && fillOpacity > 0f
        val fillArgb = if (hasFill) applyOpacityToArgb(fillColor, fillOpacity) else 0
        val hasStroke = strokeColor != COLOR_NONE && strokeWidth > 0f && strokeOpacity > 0f
        val strokeArgb = if (hasStroke) applyOpacityToArgb(strokeColor, strokeOpacity) else 0

        return BakeParsedSvgPolyline(
            vbX = vbX,
            vbY = vbY,
            vbW = vbW,
            vbH = vbH,
            points = points,
            closed = isPolygon,
            hasFill = hasFill,
            fillArgb = fillArgb,
            hasStroke = hasStroke,
            strokeArgb = strokeArgb,
            strokeWidth = strokeWidth,
            cap = cap,
            join = join,
        )
    }

    fun computeViewBoxFitTransform(
        viewportW: Float,
        viewportH: Float,
        vbX: Float,
        vbY: Float,
        vbW: Float,
        vbH: Float,
    ): BakeViewBoxFitTransform {
        val s = min(viewportW / vbW, viewportH / vbH)
        val tx = (viewportW - vbW * s) * 0.5f - vbX * s
        val ty = (viewportH - vbH * s) * 0.5f - vbY * s
        return BakeViewBoxFitTransform(s, tx, ty)
    }
}
