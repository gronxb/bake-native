package com.bakenative

import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.TimeUnit

/** Mutable Frame-0 prefetch request handed to optional Brownfield `onPreparePrefetch` hooks. */
class BakePrefetchRequest(
    val method: String,
    var url: String,
    val headers: MutableMap<String, String>,
    val credentials: String,
    val ttlMs: Long,
)

private const val MAX_BODY_BYTES = 64 * 1024

private val TRANSPORT_HEADERS = setOf(
    "user-agent",
    "host",
    "accept-encoding",
    "connection",
    "content-length",
)

private val LOOPBACK_HOSTS = setOf(
    "localhost",
    "127.0.0.1",
    "[::1]",
    "::1",
    "10.0.2.2",
)

private fun isLoopbackHost(host: String): Boolean {
    return host.lowercase(Locale.ROOT) in LOOPBACK_HOSTS
}

internal data class PrefetchUrl(
    val scheme: String,
    val host: String,
    val port: Int,
    val canonical: String,
)

internal fun parsePrefetchUrl(raw: String, allowHttp: Boolean): PrefetchUrl? {
    val trimmed = raw.trim()
    if (trimmed.isEmpty()) return null
    for (ch in trimmed) {
        if (ch.code <= 0x20 || ch.code == 0x7F) return null
    }
    val sep = trimmed.indexOf("://")
    if (sep <= 0) return null
    val scheme = trimmed.substring(0, sep).lowercase(Locale.ROOT)
    if (scheme != "http" && scheme != "https") return null
    val afterScheme = trimmed.substring(sep + 3)
    var authEnd = afterScheme.length
    for (i in afterScheme.indices) {
        val c = afterScheme[i]
        if (c == '/' || c == '?' || c == '#') {
            authEnd = i
            break
        }
    }
    val authority = afterScheme.substring(0, authEnd)
    val rest = afterScheme.substring(authEnd)
    if (authority.isEmpty() || '@' in authority) return null

    val hostRaw: String
    val portRaw: String?
    if (authority.startsWith('[')) {
        val close = authority.indexOf(']')
        if (close <= 1) return null
        hostRaw = authority.substring(0, close + 1)
        val rem = authority.substring(close + 1)
        portRaw = when {
            rem.isEmpty() -> null
            rem.startsWith(':') -> rem.substring(1)
            else -> return null
        }
    } else {
        val colon = authority.lastIndexOf(':')
        if (colon >= 0) {
            hostRaw = authority.substring(0, colon)
            portRaw = authority.substring(colon + 1)
        } else {
            hostRaw = authority
            portRaw = null
        }
    }
    if (hostRaw.isEmpty()) return null
    val hostLower = hostRaw.lowercase(Locale.ROOT)
    if (scheme == "http" && !allowHttp && !isLoopbackHost(hostLower)) return null

    val defaultPort = if (scheme == "https") 443 else 80
    val port = if (portRaw.isNullOrEmpty()) {
        defaultPort
    } else {
        if (!portRaw.all { it in '0'..'9' }) return null
        val p = portRaw.toIntOrNull() ?: return null
        if (p !in 1..65535) return null
        p
    }
    val portPart = if (port != defaultPort) ":$port" else ""
    val normalizedRest = when {
        rest.isEmpty() -> "/"
        rest.startsWith('?') || rest.startsWith('#') -> "/$rest"
        else -> rest
    }
    val canonical = "$scheme://$hostLower$portPart$normalizedRest"
    return PrefetchUrl(scheme, hostLower, port, canonical)
}

internal fun canonicalPrefetchUrl(raw: String, allowHttp: Boolean = true): String? {
    return parsePrefetchUrl(raw, allowHttp)?.canonical
}

internal fun normalizePrefetchHeaders(
    headers: Map<String, String>,
    ignoredKeys: Set<String> = emptySet(),
): Map<String, String> {
    val out = LinkedHashMap<String, String>()
    for ((k, v) in headers) {
        val lk = k.trim().lowercase(Locale.ROOT)
        if (lk.isEmpty() || lk in TRANSPORT_HEADERS || lk in ignoredKeys) continue
        out[lk] = v.trim()
    }
    return out
}

private fun extractJsonDotPath(root: JSONObject, dotPath: String): String? {
    var cur: Any? = root
    for (seg in dotPath.split('.')) {
        if (seg.isEmpty()) return null
        cur = when (cur) {
            is JSONObject -> if (cur.has(seg) && !cur.isNull(seg)) cur.get(seg) else return null
            else -> return null
        }
    }
    return when (cur) {
        is String -> cur
        is Boolean -> cur.toString()
        is Number -> {
            val d = cur.toDouble()
            if (!d.isFinite()) return null
            if (d % 1.0 == 0.0 && d >= Long.MIN_VALUE && d <= Long.MAX_VALUE) d.toLong().toString() else d.toString()
        }
        else -> null
    }
}

private fun applyValueTemplate(template: String, value: String): String {
    return if (template.isEmpty()) value else template.replace("{{value}}", value)
}

internal data class TokenRefreshMapping(
    val header: String,
    val jsonPath: String,
    val template: String,
    val storageKey: String?,
)

internal data class TokenRefreshSpec(
    val method: String,
    val url: String,
    val headers: Map<String, String>,
    val body: String?,
    val whenMode: String,
    val onFailure: String,
    val responseMap: List<TokenRefreshMapping>,
)

private fun readHeaders(obj: JSONObject): MutableMap<String, String> {
    val headers = LinkedHashMap<String, String>()
    val hdrObj = obj.optJSONObject("headers")
    if (hdrObj != null) {
        val keys = hdrObj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            val lk = k.trim().lowercase(Locale.ROOT)
            if (lk.isNotEmpty()) headers[lk] = hdrObj.optString(k, "").trim()
        }
    }
    return headers
}

private fun parseTokenRefresh(obj: JSONObject?): TokenRefreshSpec? {
    if (obj == null) return null
    val url = obj.optString("url", "").trim()
    if (url.isEmpty()) return null
    val method = obj.optString("method", "POST").trim().uppercase(Locale.ROOT)
    if (method != "GET" && method != "POST") return null
    val whenMode = when (obj.optString("when", "on401")) {
        "always" -> "always"
        else -> "on401"
    }
    val onFailure = when (obj.optString("onFailure", "useStoredHeaders")) {
        "skip" -> "skip"
        else -> "useStoredHeaders"
    }
    val headers = readHeaders(obj)
    val body = if (obj.isNull("body")) null else obj.optString("body", "").takeIf { it.isNotEmpty() }
    val mapArr = obj.optJSONArray("mappings") ?: return null
    val mappings = ArrayList<TokenRefreshMapping>()
    for (i in 0 until mapArr.length()) {
        val m = mapArr.optJSONObject(i) ?: continue
        val header = m.optString("header", "").trim().lowercase(Locale.ROOT)
        val jsonPath = m.optString("jsonPath", "").trim()
        if (header.isEmpty() || jsonPath.isEmpty()) continue
        val template = m.optString("valueTemplate", "{{value}}").ifEmpty { "{{value}}" }
        val storageKey = if (m.isNull("storageKey")) null else m.optString("storageKey", "").trim().takeIf { it.isNotEmpty() }
        mappings.add(TokenRefreshMapping(header, jsonPath, template, storageKey))
    }
    if (mappings.isEmpty()) return null
    return TokenRefreshSpec(method, url, headers, body, whenMode, onFailure, mappings)
}

internal class PrefetchPlan(
    val method: String,
    val canonicalUrl: String,
    val credentials: String,
    val headers: Map<String, String>,
    val injected: Map<String, String>,
    val sensitiveHeaders: Set<String>,
    val tokenRefresh: TokenRefreshSpec?,
    val body: String?,
    val ttlNanos: Long,
    val allowHttp: Boolean,
) {
    private val declared = normalizePrefetchHeaders(headers, injected.keys)

    fun matches(
        method: String, url: String, credentials: String, body: String?,
        normalizedHeaders: Map<String, String>, refreshed: Map<String, String>,
    ): Boolean {
        if (this.method != method || canonicalUrl != url || this.credentials != credentials || this.body != body) return false
        for ((key, original) in injected) {
            val value = normalizedHeaders[key] ?: continue
            if (value != original) return false
        }
        val requested = if (injected.isEmpty()) normalizedHeaders else normalizedHeaders.filterKeys { it !in injected }
        if (requested == declared) return true
        return refreshed.isNotEmpty() && requested == declared + normalizePrefetchHeaders(refreshed, injected.keys)
    }
}

internal fun preparePrefetch(
    obj: JSONObject,
    allowHttp: Boolean,
    onPrepare: ((BakePrefetchRequest) -> Boolean)?,
): PrefetchPlan? {
    val method = obj.optString("method", "GET").trim().uppercase(Locale.ROOT)
    if (method != "GET" && method != "HEAD" && method != "POST") return null
    val url = obj.optString("url", "")
    if (url.isEmpty()) return null
    val rawBody = if (obj.isNull("body")) null else obj.optString("body", "").takeIf { it.isNotEmpty() }
    if (method != "POST" && rawBody != null) return null
    if (rawBody != null && rawBody.toByteArray(Charsets.UTF_8).size > MAX_BODY_BYTES) return null

    val headers = readHeaders(obj)
    val sensitiveHeaders = LinkedHashSet<String>()
    val sensArr = obj.optJSONArray("sensitiveHeaders")
    if (sensArr != null) {
        for (si in 0 until sensArr.length()) {
            val s = sensArr.optString(si, "").trim().lowercase(Locale.ROOT)
            if (s.isNotEmpty()) sensitiveHeaders.add(s)
        }
    }
    val tokenRefresh = parseTokenRefresh(obj.optJSONObject("tokenRefresh"))
    val credentials = when (obj.optString("credentials", "same-origin")) {
        "include" -> "include"
        "omit" -> "omit"
        else -> "same-origin"
    }
    val ttlMs = obj.optLong("ttlMs", 15_000L).coerceIn(1_000L, 60_000L)

    val declaredKeys = headers.keys.toSet()
    val req = BakePrefetchRequest(method, url, headers, credentials, ttlMs)
    if (onPrepare != null && !onPrepare(req)) {
        return null
    }
    val canon = canonicalPrefetchUrl(req.url, allowHttp) ?: return null
    val hostInjectedHeaders = LinkedHashMap<String, String>()
    val finalHeaders = LinkedHashMap<String, String>()
    for ((k, v) in req.headers) {
        val lk = k.trim().lowercase(Locale.ROOT)
        if (lk.isEmpty()) continue
        val tv = v.trim()
        finalHeaders[lk] = tv
        if (lk !in declaredKeys) {
            hostInjectedHeaders[lk] = tv
            sensitiveHeaders.add(lk)
        }
    }

    return PrefetchPlan(
        method = method,
        canonicalUrl = canon,
        credentials = credentials,
        headers = finalHeaders,
        injected = hostInjectedHeaders,
        sensitiveHeaders = sensitiveHeaders,
        tokenRefresh = tokenRefresh,
        body = rawBody,
        ttlNanos = TimeUnit.MILLISECONDS.toNanos(ttlMs),
        allowHttp = allowHttp,
    )
}

internal class RefreshedHeaders(val values: Map<String, String>, val persist: List<Pair<String, String>>)

internal fun TokenRefreshSpec.mapResponse(jsonObj: JSONObject): RefreshedHeaders? {
    val mapped = LinkedHashMap<String, String>()
    val persistPairs = ArrayList<Pair<String, String>>()
    for (m in responseMap) {
        val extracted = extractJsonDotPath(jsonObj, m.jsonPath) ?: return null
        if (extracted.isEmpty()) return null
        val formatted = applyValueTemplate(m.template, extracted).trim()
        if (formatted.isEmpty()) return null
        mapped[m.header] = formatted
        if (m.storageKey != null) {
            persistPairs.add(m.storageKey to extracted)
        }
    }
    if (mapped.isEmpty()) return null
    return RefreshedHeaders(mapped, persistPairs)
}
