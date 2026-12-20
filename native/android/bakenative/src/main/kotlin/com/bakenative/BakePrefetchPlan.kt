package com.bakenative

import org.json.JSONObject
import java.net.URI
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

private val TRANSPORT_HEADERS = setOf("user-agent", "host", "accept-encoding", "connection", "content-length")
private val LOOPBACK_HOSTS = setOf("localhost", "127.0.0.1", "[::1]", "::1", "10.0.2.2")

internal class PrefetchUrl(val origin: String, val canonical: String)

// Parse only the origin. The transport accepts raw query brackets and must
// preserve escaped path segments and the fragment in a prefetch key.
internal fun parsePrefetchUrl(raw: String, allowHttp: Boolean): PrefetchUrl? {
    val url = raw.trim()
    if (url.any { it.code <= 0x20 || it.code == 0x7f }) return null
    val scheme = url.substringBefore("://", "").lowercase(Locale.ROOT)
    if (scheme != "https" && scheme != "http") return null
    val start = scheme.length + 3
    val end = url.indexOfAny(charArrayOf('/', '?', '#'), start).let { if (it < 0) url.length else it }
    val parsed = runCatching { URI(url.substring(0, end)) }.getOrNull() ?: return null
    val host = parsed.host?.lowercase(Locale.ROOT) ?: return null
    if (parsed.rawUserInfo != null || (scheme == "http" && !allowHttp && host !in LOOPBACK_HOSTS)) return null
    val default = if (scheme == "https") 443 else 80
    val port = parsed.port
    if (port != -1 && port !in 1..65535) return null
    val origin = "$scheme://$host" + if (port == -1 || port == default) "" else ":$port"
    val path = url.substring(end)
    return PrefetchUrl(origin, origin + if (path.startsWith('/')) path else "/$path")
}

internal fun normalizePrefetchHeaders(
    headers: Map<String, String>,
    ignoredKeys: Set<String> = emptySet(),
): Map<String, String> = cleanHeaders(headers).apply { keys.removeAll(TRANSPORT_HEADERS + ignoredKeys) }

private fun cleanHeaders(headers: Map<String, String>) = linkedMapOf<String, String>().apply {
    for ((name, value) in headers) {
        val key = name.trim().lowercase(Locale.ROOT)
        if (key.isNotEmpty()) put(key, value.trim())
    }
}

internal fun prefetchCredentials(raw: String) = when (raw) {
    "include", "omit" -> raw
    else -> "same-origin"
}

private fun JSONObject.body() = if (isNull("body")) null else optString("body").ifEmpty { null }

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
    val h = obj.optJSONObject("headers") ?: return linkedMapOf()
    return cleanHeaders(h.keys().asSequence().associateWith { h.optString(it, "") })
}

private fun parseTokenRefresh(obj: JSONObject?): TokenRefreshSpec? {
    if (obj == null) return null
    val url = obj.optString("url", "").trim()
    if (url.isEmpty()) return null
    val method = obj.optString("method", "POST").trim().uppercase(Locale.ROOT)
    if (method != "GET" && method != "POST") return null
    val whenMode = if (obj.optString("when") == "always") "always" else "on401"
    val onFailure = if (obj.optString("onFailure") == "skip") "skip" else "useStoredHeaders"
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
    return TokenRefreshSpec(method, url, readHeaders(obj), obj.body(), whenMode, onFailure, mappings)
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
    val rawBody = obj.body()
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
    val credentials = prefetchCredentials(obj.optString("credentials"))
    val ttlMs = obj.optLong("ttlMs", 15_000L).coerceIn(1_000L, 60_000L)

    val declaredKeys = headers.keys.toSet()
    val req = BakePrefetchRequest(method, url, headers, credentials, ttlMs)
    if (onPrepare?.invoke(req) == false) return null
    val canon = parsePrefetchUrl(req.url, allowHttp)?.canonical ?: return null
    val finalHeaders = cleanHeaders(req.headers)
    val hostInjectedHeaders = finalHeaders - declaredKeys
    sensitiveHeaders.addAll(hostInjectedHeaders.keys)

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

private fun String.hasInvalidHeaderChars() = any { it == '\r' || it == '\n' || it == '\u0000' }

internal fun TokenRefreshSpec.mapResponse(jsonObj: JSONObject): RefreshedHeaders? {
    val mapped = LinkedHashMap<String, String>()
    val persistPairs = ArrayList<Pair<String, String>>()
    for (m in responseMap) {
        var scalar: Any? = jsonObj
        for (key in m.jsonPath.split('.')) {
            if (key.isEmpty()) return null
            scalar = (scalar as? JSONObject)?.opt(key) ?: return null
        }
        val extracted = when (scalar) {
            is String, is Boolean -> scalar.toString()
            is Number -> if (scalar.toDouble().isFinite()) JSONObject.numberToString(scalar) else return null
            else -> return null
        }
        if (extracted.isEmpty() || extracted.hasInvalidHeaderChars()) return null
        val value = m.template.replace("{{value}}", extracted)
        if (value.isBlank() || value.hasInvalidHeaderChars()) return null
        val formatted = value.trim()
        mapped[m.header] = formatted
        if (m.storageKey != null) {
            persistPairs.add(m.storageKey to extracted)
        }
    }
    if (mapped.isEmpty()) return null
    return RefreshedHeaders(mapped, persistPairs)
}
