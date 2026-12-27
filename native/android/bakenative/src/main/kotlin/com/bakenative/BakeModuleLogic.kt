package com.bakenative

import com.bakenative.modules.BakeNativeModuleError
import org.json.JSONObject
import java.util.Base64
import java.util.Locale
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

internal fun argString(args: List<Any?>, index: Int): String =
    args.getOrNull(index)?.toString() ?: ""

internal fun unwrapTypedResult(result: Array<Any?>, fallbackError: String): Any? {
    val mode = (result[0] as? Number)?.toInt() ?: -1
    if (mode < 0) throw IllegalStateException(result[1]?.toString() ?: fallbackError)
    return result[1]
}

internal fun formatModuleThrowable(error: Throwable): Array<Any?> = when (error) {
    is BakeNativeModuleError -> arrayOf(-1, "${error.code}: ${error.message}")
    else -> arrayOf(-1, error.message ?: error.javaClass.simpleName)
}

private val URL_SCHEME = Regex("^[A-Za-z][A-Za-z0-9+.-]*:")

/** Without a scheme no app can be asked for `url`. */
internal fun hasUrlScheme(url: String): Boolean = URL_SCHEME.containsMatchIn(url)

internal enum class CanOpenUrlDecision {
    ALLOW,
    DENY,
    RESOLVE_INTENT,
}

internal fun isForbiddenUrlScheme(url: String): Boolean {
    val lower = url.trim().lowercase(Locale.US)
    return lower.startsWith("javascript:") ||
        lower.startsWith("data:") ||
        lower.startsWith("blob:") ||
        lower.startsWith("about:") ||
        lower.startsWith("file:")
}

internal fun classifyCanOpenUrl(rawUrl: String): CanOpenUrlDecision {
    val url = rawUrl.trim()
    if (url.isEmpty() || isForbiddenUrlScheme(url)) return CanOpenUrlDecision.DENY
    val lower = url.lowercase(Locale.US)
    return if (
        lower.startsWith("http://") ||
        lower.startsWith("https://") ||
        lower.startsWith("mailto:") ||
        lower.startsWith("tel:")
    ) {
        CanOpenUrlDecision.ALLOW
    } else {
        CanOpenUrlDecision.RESOLVE_INTENT
    }
}

internal fun validateOpenUrl(rawUrl: String): String? {
    val trimmed = rawUrl.trim()
    if (trimmed.isEmpty() || isForbiddenUrlScheme(trimmed)) return null
    return trimmed
}

internal data class SharePayload(
    val title: String,
    val text: String,
    val chooserTitle: String,
)

internal fun parseSharePayload(firstArg: Any?): SharePayload {
    val (title, text) = when (firstArg) {
        is Map<*, *> -> {
            val t = firstArg["title"]?.toString() ?: ""
            val msg = (firstArg["message"] ?: firstArg["text"])?.toString() ?: ""
            val u = firstArg["url"]?.toString() ?: ""
            val body = listOf(msg, u).filter { it.isNotEmpty() }.joinToString("\n")
            t to body
        }
        else -> "" to (firstArg?.toString() ?: "")
    }
    return SharePayload(title = title, text = text, chooserTitle = title.ifEmpty { "Share" })
}

internal data class AlertButtonSpec(
    val text: String,
    val style: String,
)

internal data class AlertDialogSpec(
    val title: String,
    val message: String,
    val cancelable: Boolean,
    val buttons: List<AlertButtonSpec>,
)

internal data class AlertButtonSlot(
    val text: String?,
    val index: Int,
)

internal data class AlertButtonSlots(
    val positive: AlertButtonSlot?,
    val negative: AlertButtonSlot?,
    val neutral: AlertButtonSlot?,
)

internal fun parseAlertDialogSpec(rawJson: String): AlertDialogSpec {
    val parsed = if (rawJson.isNotEmpty()) JSONObject(rawJson) else JSONObject()
    val title = parsed.optString("title", "")
    val message = parsed.optString("message", "")
    val cancelable = parsed.optBoolean("cancelable", false)
    val buttonsArr = parsed.optJSONArray("buttons")
    val buttons = mutableListOf<AlertButtonSpec>()
    if (buttonsArr != null) {
        for (i in 0 until buttonsArr.length()) {
            val obj = buttonsArr.optJSONObject(i)
            val label = obj?.optString("text", "")?.ifEmpty { "OK" } ?: "OK"
            val style = obj?.optString("style", "default") ?: "default"
            buttons.add(AlertButtonSpec(label, style))
        }
    }
    return AlertDialogSpec(title = title, message = message, cancelable = cancelable, buttons = buttons)
}

/**
 * React Native's Android slot order, respecting `style: 'cancel'` for 2-button dialogs:
 * 0 buttons -> default OK; 1 -> positive; 2 -> cancel in negative, other in positive;
 * 3+ -> neutral, negative, positive (up to 3 buttons in AlertDialog).
 */
internal fun assignAlertButtonSlots(buttons: List<AlertButtonSpec>): AlertButtonSlots = when (buttons.size) {
    0 -> AlertButtonSlots(
        positive = AlertButtonSlot(text = null, index = 0),
        negative = null,
        neutral = null,
    )
    1 -> AlertButtonSlots(
        positive = AlertButtonSlot(text = buttons[0].text, index = 0),
        negative = null,
        neutral = null,
    )
    2 -> {
        val negIdx = if (buttons[1].style == "cancel" && buttons[0].style != "cancel") 1 else 0
        val posIdx = 1 - negIdx
        AlertButtonSlots(
            positive = AlertButtonSlot(text = buttons[posIdx].text, index = posIdx),
            negative = AlertButtonSlot(text = buttons[negIdx].text, index = negIdx),
            neutral = null,
        )
    }
    else -> AlertButtonSlots(
        positive = AlertButtonSlot(text = buttons[2].text, index = 2),
        negative = AlertButtonSlot(text = buttons[1].text, index = 1),
        neutral = AlertButtonSlot(text = buttons[0].text, index = 0),
    )
}

private fun decodeBase64Flexible(input: String): ByteArray {
    val cleaned = buildString(input.length) {
        for (ch in input) {
            if (ch != ' ' && ch != '\n' && ch != '\r' && ch != '\t') append(ch)
        }
    }
    return Base64.getDecoder().decode(cleaned)
}

internal fun aesGcmEncryptTyped(args: List<Any?>): Array<Any?> {
    return try {
        if (args.size < 3) return arrayOf(-1, "Crypto.aesGcmEncrypt requires (keyB64, nonceB64, plaintext)")
        val key = decodeBase64Flexible(argString(args, 0))
        val nonce = decodeBase64Flexible(argString(args, 1))
        val plaintext = argString(args, 2).toByteArray(Charsets.UTF_8)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        val sealed = cipher.doFinal(plaintext)
        arrayOf(1, Base64.getEncoder().encodeToString(sealed))
    } catch (t: Throwable) {
        arrayOf(-1, "Crypto.aesGcmEncrypt failed: ${t.message ?: t.javaClass.simpleName}")
    }
}

internal fun aesGcmDecryptTyped(args: List<Any?>): Array<Any?> {
    return try {
        if (args.size < 3) return arrayOf(-1, "Crypto.aesGcmDecrypt requires (keyB64, nonceB64, ciphertextB64)")
        val key = decodeBase64Flexible(argString(args, 0))
        val nonce = decodeBase64Flexible(argString(args, 1))
        val ciphertext = decodeBase64Flexible(argString(args, 2))
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        val plain = cipher.doFinal(ciphertext)
        arrayOf(1, String(plain, Charsets.UTF_8))
    } catch (t: Throwable) {
        arrayOf(-1, "Crypto.aesGcmDecrypt failed: ${t.message ?: t.javaClass.simpleName}")
    }
}

internal fun normalizeResponseHeaders(headerFields: Map<String?, List<String>?>?): LinkedHashMap<String, String> {
    val out = LinkedHashMap<String, String>()
    if (headerFields == null) return out
    for ((k, values) in headerFields) {
        if (k == null || values.isNullOrEmpty()) continue
        out[k.lowercase(Locale.US)] = values.joinToString(", ")
    }
    return out
}

internal fun normalizeStringHeaders(headersObj: Any?): LinkedHashMap<String, String> {
    val out = LinkedHashMap<String, String>()
    if (headersObj is Map<*, *>) {
        for ((k, v) in headersObj) {
            if (k != null && v != null) out[k.toString()] = v.toString()
        }
    }
    return out
}

internal data class ParsedHttpStreamOptions(
    val url: String,
    val method: String,
    val headers: LinkedHashMap<String, String>,
    val bodyBytes: ByteArray?,
    val stringBody: String?,
    val isBinaryBody: Boolean,
    val binary: Boolean,
    val streaming: Boolean,
    val credentials: String,
    val followRedirects: Boolean,
)

internal fun parseHttpStreamOptions(args: List<Any?>): ParsedHttpStreamOptions? {
    val urlStr = argString(args, 0).trim()
    if (urlStr.isEmpty()) return null
    val opts = args.getOrNull(1) as? Map<*, *>
    val httpMethod = opts?.get("method")?.toString()?.takeIf { it.isNotBlank() } ?: "GET"
    val headers = normalizeStringHeaders(opts?.get("headers"))
    val body = opts?.get("body")
    val binary = opts?.get("binary") == true
    val streaming = opts?.get("stream") != false
    val credentials = opts?.get("credentials")?.toString() ?: "same-origin"
    val isBinaryBody = body is ByteArray && body.isNotEmpty()
    val stringBody = (body as? String)?.takeIf { it.isNotEmpty() }
    val bodyBytes = body as? ByteArray ?: (body as? String)?.toByteArray(Charsets.UTF_8)
    return ParsedHttpStreamOptions(
        url = urlStr,
        method = httpMethod,
        headers = headers,
        bodyBytes = bodyBytes,
        stringBody = stringBody,
        isBinaryBody = isBinaryBody,
        binary = binary,
        streaming = streaming,
        credentials = credentials,
        followRedirects = (opts?.get("redirect") ?: "follow") == "follow",
    )
}

internal fun shouldSendRequestBody(method: String, bodyBytes: ByteArray?): Boolean {
    return bodyBytes != null && bodyBytes.isNotEmpty() && method != "GET" && method != "HEAD"
}

internal fun hasAcceptEncodingHeader(headers: Map<String, String>): Boolean {
    return headers.keys.any { it.equals("accept-encoding", ignoreCase = true) }
}

internal data class Utf16ChunkSplit(
    val chunk: String,
    val pendingHighSurrogate: Char?,
)

internal fun splitSafeUtf16Chunk(
    buf: CharArray,
    count: Int,
    pendingHighSurrogate: Char?,
): Utf16ChunkSplit {
    val sb = StringBuilder(count + 1)
    if (pendingHighSurrogate != null) {
        sb.append(pendingHighSurrogate)
    }
    var nextPending: Char? = null
    var emitLen = count
    if (emitLen > 0 && Character.isHighSurrogate(buf[emitLen - 1])) {
        nextPending = buf[emitLen - 1]
        emitLen -= 1
    }
    if (emitLen > 0) sb.append(buf, 0, emitLen)
    return Utf16ChunkSplit(sb.toString(), nextPending)
}
