package com.bakenative

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import org.json.JSONObject

/**
 * Built-in native WebView custom view (`customTypeId = 202`) with bidirectional
 * `window.ReactNativeWebView.postMessage(data)` <-> `onCustomEvent("message", ...)` bridge.
 *
 * Payload JSON:
 * `{ "html": "...", "baseUrl": "...", "uri": "...", "backgroundColor": "#191919",
 *    "javaScriptEnabled": true, "injectedJavaScript": "...", "evalJs": "...", "evalId": 1 }`
 *
 * The page lives as long as the node: [end] is called when that is released or the root is destroyed. Its view leaves
 * the window more often, for a screen that covers it or for the dialog of a modal, and the page only pauses then.
 */
internal class BakeWebView(context: Context) : FrameLayout(context), BakeNativeCustomView {
    companion object {
        internal const val CUSTOM_TYPE_ID = 202

        internal fun isAllowedUrl(raw: String): Boolean {
            if (raw.isEmpty()) return false
            if (raw.any { it.code <= 0x1F || it.code == 0x7F || it.isWhitespace() }) return false
            if (raw.equals("about:blank", ignoreCase = true)) return true
            val scheme = Regex("^([A-Za-z][A-Za-z0-9+.-]*):").find(raw)?.groupValues?.get(1)?.lowercase()
                ?: return false
            return scheme == "http" || scheme == "https"
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var eventEmitter: ((event: String, payloadJson: String?) -> Unit)? = null

    private var webView: WebView? = null
    private var lastHtml: String? = null
    private var lastBaseUrl: String? = null
    private var lastUri: String? = null
    private var lastEvalId: Int = -1
    private var injectedJavaScript: String? = null
    private var injectedJavaScriptBeforeContentLoaded: String? = null
    private var jsEnabled: Boolean = true
    private var destroyed: Boolean = false

    private inner class Bridge {
        @JavascriptInterface
        fun postMessage(data: String?) {
            val json = JSONObject().put("data", data ?: "").toString()
            mainHandler.post { eventEmitter?.invoke("message", json) }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun ensureWebView(): WebView {
        webView?.let { return it }
        val wv = WebView(context).apply {
            layoutParams = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setBackgroundColor(Color.TRANSPARENT)
            settings.javaScriptEnabled = jsEnabled
            settings.domStorageEnabled = true
            addJavascriptInterface(Bridge(), "ReactNativeWebView")
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    val script = injectedJavaScript
                    if (jsEnabled && !script.isNullOrEmpty() && view != null) {
                        view.evaluateJavascript(script, null)
                    }
                    val json = JSONObject().put("url", url ?: "").toString()
                    eventEmitter?.invoke("load", json)
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: WebResourceError?,
                ) {
                    if (request?.isForMainFrame == false) return
                    val json = JSONObject()
                        .put("code", error?.errorCode ?: -1)
                        .put("description", error?.description?.toString() ?: "WebView load error")
                        .toString()
                    eventEmitter?.invoke("error", json)
                }
            }
        }
        webView = wv
        addView(wv)
        // The box can have its size already, and then no new layout follows.
        if (width > 0 && height > 0) layoutPage(wv)
        return wv
    }

    // The core places this view with `layout` alone, so no measure pass of Android reaches the page.
    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        webView?.let(::layoutPage)
    }

    private fun layoutPage(page: WebView) {
        page.measure(
            MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
        )
        page.layout(0, 0, width, height)
    }

    override fun setCustomEventEmitter(emitter: ((event: String, payloadJson: String?) -> Unit)?) {
        eventEmitter = emitter
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun applyCustomPayload(payload: String) {
        if (destroyed || payload.isEmpty()) return
        val json = try {
            JSONObject(payload)
        } catch (_: Throwable) {
            return
        }

        val wv = ensureWebView()

        if (json.has("javaScriptEnabled")) {
            jsEnabled = json.optBoolean("javaScriptEnabled", true)
            wv.settings.javaScriptEnabled = jsEnabled
        }

        val bg = json.optString("backgroundColor", "")
        if (bg.isNotEmpty()) {
            try {
                val parsed = Color.parseColor(bg)
                setBackgroundColor(parsed)
                wv.setBackgroundColor(parsed)
            } catch (_: Throwable) {}
        }

        injectedJavaScript = if (json.has("injectedJavaScript") && !json.isNull("injectedJavaScript")) {
            json.optString("injectedJavaScript", "")
        } else {
            null
        }
        val beforeLoad = if (json.has("injectedJavaScriptBeforeContentLoaded") && !json.isNull("injectedJavaScriptBeforeContentLoaded")) {
            json.optString("injectedJavaScriptBeforeContentLoaded", "")
        } else {
            null
        }
        val beforeLoadChanged = beforeLoad != injectedJavaScriptBeforeContentLoaded
        injectedJavaScriptBeforeContentLoaded = beforeLoad

        val html = if (json.has("html") && !json.isNull("html")) json.optString("html", "") else null
        val baseUrl = if (json.has("baseUrl") && !json.isNull("baseUrl")) json.optString("baseUrl", "") else null
        val uri = if (json.has("uri") && !json.isNull("uri")) json.optString("uri", "") else null

        if (html != null) {
            if (html != lastHtml || baseUrl != lastBaseUrl || beforeLoadChanged) {
                lastHtml = html
                lastBaseUrl = baseUrl
                lastUri = null
                val finalHtml = if (jsEnabled && !beforeLoad.isNullOrEmpty()) {
                    val snippet = "<script>$beforeLoad</script>"
                    val headMatch = Regex("<head\\b[^>]*>", RegexOption.IGNORE_CASE).find(html)
                    if (headMatch != null) {
                        val insertAt = headMatch.range.last + 1
                        html.substring(0, insertAt) + snippet + html.substring(insertAt)
                    } else {
                        snippet + html
                    }
                } else {
                    html
                }
                wv.loadDataWithBaseURL(baseUrl ?: "https://localhost/", finalHtml, "text/html", "utf-8", null)
            }
        } else if (!uri.isNullOrEmpty() && uri != lastUri) {
            if (!isAllowedUrl(uri)) {
                val err = JSONObject()
                    .put("code", -1)
                    .put("description", "Blocked disallowed WebView URL scheme")
                    .toString()
                eventEmitter?.invoke("error", err)
            } else {
                lastUri = uri
                lastHtml = null
                lastBaseUrl = null
                wv.loadUrl(uri)
            }
        }

        val evalJs = if (json.has("evalJs") && !json.isNull("evalJs")) json.optString("evalJs", "") else null
        val evalId = json.optInt("evalId", -1)
        if (jsEnabled && !evalJs.isNullOrEmpty() && evalId != lastEvalId) {
            lastEvalId = evalId
            wv.evaluateJavascript(evalJs, null)
        }
    }

    internal fun simulatePostMessage(data: String) {
        val json = JSONObject().put("data", data).toString()
        eventEmitter?.invoke("message", json)
    }

    internal fun loadedHtml(): String? = lastHtml
    internal fun loadedUri(): String? = lastUri

    // Not `pauseTimers()`: that stops every web view in the process, also those of the host app.
    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        webView?.onResume()
    }

    override fun onDetachedFromWindow() {
        webView?.onPause()
        super.onDetachedFromWindow()
    }

    /** The second call does nothing. */
    fun end() {
        destroyed = true
        eventEmitter = null
        val page = webView ?: return
        webView = null
        page.removeJavascriptInterface("ReactNativeWebView")
        page.stopLoading()
        removeView(page)
        page.destroy()
    }
}
