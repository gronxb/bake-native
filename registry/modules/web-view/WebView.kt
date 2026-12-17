package bakenative.app.webview

import android.content.Context
import android.widget.FrameLayout
import com.bakenative.BakeNativeCustomView
import org.json.JSONObject

/**
 * Registry view entry for `WebView`.
 * `BakeViewHost` provides the built-in Android WebView host view for
 * `BakeNativeCustomViewRegistry.typeIdFor("WebView")`; apps can customize and register this view.
 */
class WebViewView(context: Context) : FrameLayout(context), BakeNativeCustomView {
    private var eventEmitter: ((event: String, payloadJson: String?) -> Unit)? = null
    private var lastPayload: String = ""

    internal var html: String? = null
        private set
    internal var uri: String? = null
        private set
    internal var baseUrl: String? = null
        private set
    internal var backgroundColorHex: String = "#191919"
        private set
    internal var javaScriptEnabled: Boolean = true
        private set
    internal var injectedJavaScript: String? = null
        private set
    internal var injectedJavaScriptBeforeContentLoaded: String? = null
        private set
    internal var evalJs: String? = null
        private set
    internal var evalId: Int? = null
        private set

    override fun applyCustomPayload(payload: String) {
        if (payload == lastPayload) return
        val obj = runCatching { JSONObject(payload) }.getOrNull() ?: return
        lastPayload = payload

        html = optNullableString(obj, "html")
        baseUrl = optNullableString(obj, "baseUrl")
        backgroundColorHex = optNullableString(obj, "backgroundColor")?.takeIf { it.isNotEmpty() } ?: "#191919"
        javaScriptEnabled = obj.optBoolean("javaScriptEnabled", true)
        injectedJavaScript = optNullableString(obj, "injectedJavaScript")
        injectedJavaScriptBeforeContentLoaded = optNullableString(obj, "injectedJavaScriptBeforeContentLoaded")
        evalJs = optNullableString(obj, "evalJs")
        evalId = if (obj.has("evalId") && !obj.isNull("evalId")) {
            val raw = obj.optDouble("evalId", Double.NaN)
            if (raw.isFinite()) raw.toInt() else null
        } else {
            null
        }

        val rawUri = optNullableString(obj, "uri")?.trim()?.takeIf { it.isNotEmpty() }
        if (html == null && rawUri != null) {
            if (isAllowedUrl(rawUri)) {
                uri = rawUri
            } else {
                uri = null
                emitError("Blocked disallowed WebView URI scheme")
            }
        } else {
            uri = rawUri?.takeIf { isAllowedUrl(it) }
        }
    }

    override fun setCustomEventEmitter(emitter: ((event: String, payloadJson: String?) -> Unit)?) {
        eventEmitter = emitter
    }

    internal fun emitLoad() {
        eventEmitter?.invoke("load", null)
    }

    internal fun emitMessage(data: String) {
        eventEmitter?.invoke("message", JSONObject().put("data", data).toString())
    }

    internal fun emitError(message: String) {
        eventEmitter?.invoke("error", JSONObject().put("message", message).toString())
    }

    private fun optNullableString(obj: JSONObject, key: String): String? =
        if (!obj.has(key) || obj.isNull(key)) null else obj.optString(key)

    companion object {
        fun isAllowedUrl(url: String): Boolean {
            val trimmed = url.trim()
            if (trimmed.isEmpty()) return false
            if (trimmed.any { it.code < 0x20 || it.code == 0x7F }) return false
            val lower = trimmed.lowercase()
            if (lower == "about:blank") return true
            if (lower.startsWith("https://") || lower.startsWith("http://")) return true
            if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true
            return false
        }
    }
}
