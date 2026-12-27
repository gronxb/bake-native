package com.bakenative.demo

import android.app.Activity
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import kotlin.math.roundToInt

/**
 * Android System WebView reference host for `PARITY5_ANDROID_REFERENCE=webview`.
 */
class Parity5WebActivity : Activity() {
    private lateinit var out: File

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val webRel = intent.getStringExtra("web") ?: return fail("--es web <dir> is required")
        val outRel = intent.getStringExtra("out") ?: return fail("--es out <dir> is required")
        val web = File(filesDir, webRel)
        out = File(filesDir, outRel)
        out.mkdirs()
        out.listFiles()?.forEach { it.delete() }
        val size = intent.getStringExtra("size")?.split('x')?.mapNotNull { it.toIntOrNull() }?.takeIf { it.size == 2 }
            ?: return fail("--es size WxH is required")
        val dark = (intent.getStringExtra("scheme") ?: "light") == "dark"
        WebView.setWebContentsDebuggingEnabled(true)
        val ctx = ContextThemeWrapper(this, android.R.style.Theme_Material_Light_NoActionBar).apply {
            applyOverrideConfiguration(Configuration().apply {
                uiMode = Configuration.UI_MODE_TYPE_NORMAL or if (dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
            })
        }
        window.decorView.setBackgroundColor(if (dark) 0xff000000.toInt() else 0xffffffff.toInt())
        val frame = FrameLayout(this)
        frame.setOnApplyWindowInsetsListener { v, insets ->
            val (left, top, right, bottom) = barInsets(insets)
            v.setPadding(left, top, right, bottom)
            allConsumed(insets)
        }
        val view = WebView(ctx)
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            textZoom = 100
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            useWideViewPort = false
            loadWithOverviewMode = false
            if (Build.VERSION.SDK_INT >= 33) isAlgorithmicDarkeningAllowed = false
        }
        view.isVerticalScrollBarEnabled = false
        view.isHorizontalScrollBarEnabled = false
        val root = web.canonicalFile
        view.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(v: WebView, req: WebResourceRequest): WebResourceResponse? {
                val u = req.url
                if (u.host != HOST) return null
                val path = (u.path ?: "/").removePrefix("/").ifEmpty { "index.html" }
                val f = File(root, path).canonicalFile
                if (!f.path.startsWith(root.path) || !f.isFile) return WebResourceResponse("text/plain", null, 404, "Not Found", emptyMap(), null)
                return WebResourceResponse(mime(f.name), null, FileInputStream(f))
            }

            override fun onPageFinished(v: WebView, url: String) {
                if (url.startsWith("https://$HOST/")) v.post { ready(v, size, frame) }
            }
        }
        val d = resources.displayMetrics.density
        val lp = FrameLayout.LayoutParams((size[0] * d).roundToInt(), (size[1] * d).roundToInt())
        lp.gravity = Gravity.TOP or Gravity.START
        frame.addView(view, lp)
        setContentView(frame)
        view.loadUrl("https://$HOST/index.html")
    }

    private fun ready(view: WebView, size: List<Int>, frame: FrameLayout) {
        val d = resources.displayMetrics.density
        val fitW = frame.width - frame.paddingLeft - frame.paddingRight
        val fitH = frame.height - frame.paddingTop - frame.paddingBottom
        if (view.width != (size[0] * d).roundToInt() || view.height != (size[1] * d).roundToInt() || view.width > fitW || view.height > fitH) {
            return fail("web view is ${view.width}x${view.height} px, the cell asked for ${size[0]}x${size[1]} dp; ${fitW}x$fitH px fit inside the system bars")
        }
        val at = IntArray(2)
        view.getLocationOnScreen(at)
        val pkg = WebView.getCurrentWebViewPackage()
        write("web.json", JSONObject()
            .put("screen", JSONArray(listOf(at[0], at[1], view.width, view.height)))
            .put("scale", d.toDouble())
            .put("webview", JSONObject().put("package", pkg?.packageName ?: "").put("version", pkg?.versionName ?: ""))
            .put("os", "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}) ${Build.MODEL}"))
    }

    private fun fail(message: String) {
        Log.e(TAG, message)
        if (::out.isInitialized) write("error.json", JSONObject().put("error", message))
    }

    private fun write(name: String, o: JSONObject) {
        val tmp = File(out, "$name.tmp")
        tmp.writeText(o.toString(1))
        tmp.renameTo(File(out, name))
    }

    private companion object {
        const val TAG = "Parity5Web"
        const val HOST = "parity5.test"
        val TYPES = mapOf(
            "html" to "text/html", "js" to "text/javascript", "mjs" to "text/javascript", "css" to "text/css",
            "json" to "application/json", "svg" to "image/svg+xml", "png" to "image/png", "jpg" to "image/jpeg",
            "jpeg" to "image/jpeg", "gif" to "image/gif", "webp" to "image/webp", "avif" to "image/avif",
            "ttf" to "font/ttf", "otf" to "font/otf", "woff" to "font/woff", "woff2" to "font/woff2",
        )

        fun mime(name: String) = TYPES[name.substringAfterLast('.').lowercase()] ?: "application/octet-stream"
    }
}
