package com.bakenative.examples.brownfield

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.TypedValue
import android.view.MenuItem
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import androidx.fragment.app.FragmentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.OneShotPreDrawListener
import bakenative.app.activityresult.ActivityResultModule
import com.bakenative.BakeNativeScreen
import com.bakenative.BakeNativeMetrics
import com.bakenative.BakeNativeRootView
import com.bakenative.modules.installRegistryModules
import org.json.JSONObject
import java.io.File
import java.util.Locale

/**
 * Full-screen Signal Engine host Activity (`com.bakenative.BakeNativeRootView`).
 *
 * - Hides the native action bar on `edgeToEdge == true` (and gallery) screens so full-bleed
 *   apps render edge-to-edge cleanly, while keeping the native action bar on `promo == true`
 *   screens so `<Header>` populates the native header bar on Frame 0.
 * - Never renders a debug metrics bar on `promo == true` or by default; only displays it when the
 *   Settings developer toggle (`Settings.perfMonitor`) is explicitly enabled.
 */
class ExampleActivity : FragmentActivity() {
    private var rootView: BakeNativeRootView? = null
    private var metricsBar: TextView? = null
    private var openProbe: OpenProbe? = null
    private var renderer: Renderer = Renderer.OCTANE
    private var bundleId: String = ""
    private var resumeEnter: (() -> Unit)? = null
    private var enterLaidOut = false
    private var waitForJs = false

    private fun holdScreenEnter() {
        if (resumeEnter != null) waitForJs = true
    }

    private fun requestScreenEnter() {
        if (resumeEnter == null) return
        openProbe?.mark("shared element resume requested by JS")
        waitForJs = false
        resumeEnterIfReady()
    }

    private fun resumeEnterIfReady() {
        if (!enterLaidOut || waitForJs) return
        val resume = resumeEnter ?: return
        val sharedElement = intent.getStringExtra(EXTRA_SHARED_ELEMENT) ?: return
        val targetId = intent.getStringExtra(EXTRA_SHARED_ELEMENT_TARGET) ?: sharedElement
        val target = rootView?.transitionSource(targetId) ?: return
        target.transitionName = sharedElement
        resume()
    }

    @Deprecated("ActivityResultModule uses startActivityForResult")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (!ActivityResultModule.onActivityResult(requestCode, resultCode, data)) {
            super.onActivityResult(requestCode, resultCode, data)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val sharedElement = intent.getStringExtra(EXTRA_SHARED_ELEMENT)
        val resume = sharedElement?.let { BakeNativeScreen.postponeEnterTransition(this) }

        renderer = Renderer.fromFolder(intent.getStringExtra(EXTRA_RENDERER))
        bundleId = intent.getStringExtra(EXTRA_BUNDLE)
            ?: intent.getStringExtra(EXTRA_NAME)
            ?: BrownfieldApp.examples(this, renderer).firstOrNull()?.bundle
            ?: return
        val promo = intent.getBooleanExtra(EXTRA_PROMO, false)
        val galleryRoute = intent.getStringExtra(EXTRA_GALLERY_ROUTE)
        val galleryPhoto = intent.getStringExtra(EXTRA_GALLERY_PHOTO)
        val edgeToEdge = intent.getBooleanExtra(EXTRA_EDGE, false) || galleryRoute == "photo"
        val fullBleed = edgeToEdge || galleryRoute != null
        val row = BrownfieldApp.examples(this, renderer).firstOrNull { it.bundle == bundleId }
        val perFragmentHeader = row?.perFragmentHeader == true

        title = intent.getStringExtra(EXTRA_TITLE) ?: bundleId
        if (fullBleed || perFragmentHeader) {
            actionBar?.hide()
        } else {
            actionBar?.setDisplayHomeAsUpEnabled(true)
        }
        if (galleryRoute == "photo") {
            val overPhoto = SystemBarStyle.dark(Color.TRANSPARENT)
            enableEdgeToEdge(statusBarStyle = overPhoto, navigationBarStyle = overPhoto)
        } else if (edgeToEdge) {
            enableEdgeToEdge()
        } else if (Build.VERSION.SDK_INT >= 30) {
            // The window lays out behind the system bars on every API level, as Android 15 enforces
            // for this targetSdk; the container pads the bars below. Fitting them in the decor
            // instead (the default before Android 15) consumes the keyboard's insets there, so the
            // BakeNative view would see no keyboard animation on Android 11 to 14.
            window.setDecorFitsSystemWindows(false)
        }
        if (edgeToEdge && Build.VERSION.SDK_INT >= 28) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = if (Build.VERSION.SDK_INT >= 30) {
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                } else {
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                }
            }
        }

        if (galleryRoute != null) {
            BakeNativeScreen.zoomTransitions(this)
            val targetId = intent.getStringExtra(EXTRA_SHARED_ELEMENT_TARGET)
            BakeNativeScreen.matchSharedElements(this) { name ->
                rootView?.transitionSource(if (name == sharedElement && targetId != null) targetId else name)
            }
            if (sharedElement != null) BakeNativeScreen.returnOnBack(this)
        }

        val dp = resources.displayMetrics.density
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)
        }

        val showMetrics = !promo && intent.getBooleanExtra("BakePerfMonitor", Settings.perfMonitor)
        if (showMetrics) {
            val bar = TextView(this).apply {
                setBackgroundColor(Color.parseColor("#0F172A"))
                setTextColor(Color.parseColor("#E2E8F0"))
                typeface = Typeface.MONOSPACE
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                val padH = (12 * dp).toInt()
                val padV = (6 * dp).toInt()
                setPadding(padH, padV, padH, padV)
                text = "Signal Engine · waiting for commit..."
            }
            metricsBar = bar
            container.addView(bar, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        }

        val assetPrefix = intent.getStringExtra(EXTRA_BUNDLE_ASSET) ?: "${renderer.folder}/$bundleId"
        val pushedDir = resolveExternalBundleDir(bundleId)
        val customHbc = intent.getStringExtra(EXTRA_BUNDLE_FILE)
            ?: pushedDir?.let { File(it, "app.hbc").absolutePath }
        val customBaked = intent.getStringExtra(EXTRA_BAKED_FILE)
            ?: pushedDir?.let { dir ->
                File(dir, "frame.baked").takeIf { it.isFile }?.absolutePath
                    ?: File(dir, "app.baked").takeIf { it.isFile }?.absolutePath
            }
        val customDir = customHbc?.let { File(it).parentFile }

        val bn = BakeNativeRootView(this).apply {
            bundleAssetPrefix = assetPrefix
            bundleDir = customDir
            initialProps = parsePropsMap(intent.getStringExtra(EXTRA_INITIAL_PROPS_JSON))
            holdHydration = intent.getStringExtra(EXTRA_HYDRATION)?.equals("manual", ignoreCase = true) == true
            allowHttpPrefetch = intent.getBooleanExtra(EXTRA_ALLOW_HTTP_PREFETCH, false) ||
                intent.getStringExtra(EXTRA_ALLOW_HTTP_PREFETCH)?.let { it == "1" || it.equals("true", ignoreCase = true) } == true
            intent.getStringExtra(EXTRA_FONT_SCALE)?.toFloatOrNull()?.takeIf { it.isFinite() && it > 0f }?.let {
                fontScaleOverride = it
            }
            ignoresSafeArea = edgeToEdge
            syncsHostWindowChrome = edgeToEdge
            if (perFragmentHeader) headerInHostBar = false
            onMetricsUpdated = { m ->
                runOnUiThread {
                    openProbe?.onMetrics(m)
                    if (showMetrics) renderMetrics(m)
                }
            }
        }
        if (bundleId == BrownfieldApp.nativeModulesEntry(this)?.bundle) bn.installRegistryModules()
        if (row?.haptics == true) bn.installRegistryModules(setOf("Haptics"))
        if (row?.imageAttachments == true) bn.installRegistryModules(setOf("ActivityResult", "FileSystem"))
        if (row?.pushNotifications == true && RelayMessagingService.install(this, row)) {
            bn.installRegistryModules(setOf("Notifications", "Permissions"))
            if (savedInstanceState == null) RelayMessagingService.handleTap(intent)
        }
        if (galleryRoute == null) BakeNativeScreen.installStack(this, bn)
        rootView = bn
        val tapNs = intent.getLongExtra(OpenProbe.EXTRA_TAP_NS, 0L)
            .takeIf { it > 0L } ?: SystemClock.elapsedRealtimeNanos()
        val probeName = intent.getStringExtra(EXTRA_NAME) ?: bundleId
        val probe = OpenProbe(probeName, tapNs, bn)
        openProbe = probe

        if (resume != null) {
            probe.mark("shared element postponed")
            waitForJs = intent.getBooleanExtra(EXTRA_POSTPONE_ENTER, false)
            val targetId = intent.getStringExtra(EXTRA_SHARED_ELEMENT_TARGET) ?: sharedElement
            val timeout = Runnable {
                if (resumeEnter != null) {
                    resumeEnter = null
                    resume.run()
                    probe.mark("shared element timed out")
                }
            }
            resumeEnter = {
                resumeEnter = null
                bn.removeCallbacks(timeout)
                resume.run()
                probe.mark("shared element started")
            }
            bn.postDelayed(timeout, 3000)

            var scheduledPreDraw = false
            val checkReady = object : View.OnLayoutChangeListener {
                override fun onLayoutChange(
                    v: View?, left: Int, top: Int, right: Int, bottom: Int,
                    oldLeft: Int, oldTop: Int, oldRight: Int, oldBottom: Int,
                ) {
                    if (scheduledPreDraw || resumeEnter == null) return
                    val target = bn.transitionSource(targetId)
                    if (target != null && target.isAttachedToWindow && target.width > 0 && target.height > 0) {
                        scheduledPreDraw = true
                        bn.removeOnLayoutChangeListener(this)
                        target.transitionName = sharedElement
                        OneShotPreDrawListener.add(bn) {
                            enterLaidOut = true
                            probe.mark("shared element ready")
                            resumeEnterIfReady()
                        }
                    }
                }
            }
            bn.addOnLayoutChangeListener(checkReady)
        }

        if (galleryRoute != null) {
            bn.registerModuleConstants(
                "GalleryScreen",
                mapOf("route" to galleryRoute, "photoId" to galleryPhoto),
            )
            bn.registerModule("BakeNativeScreen") { method, args ->
                handleGalleryNavigation(method, args)
            }
        }

        container.addView(bn, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        setContentView(container)

        // The part of the page a shown action bar covers (containerTopPadding): measure the
        // action_bar_container's actual window bottom (`top + height`) rather than adding
        // `statusBarTop + bar.height`, because on Android 15+ edge-to-edge `action_bar_container`
        // starts at y = 0 and already includes the status bar inside its height.
        var barInsetsTop = 0
        val windowTop = IntArray(2)
        val barLoc = IntArray(2)
        val barContainerId = resources.getIdentifier("action_bar_container", "id", "android")
        fun measureActionBarBottom(statusBarTop: Int): Int {
            val bar = actionBar ?: return 0
            if (!bar.isShowing) return 0
            val barView = if (barContainerId != 0) window.decorView.findViewById<View>(barContainerId) else null
            if (barView != null && barView.height > 0) {
                barView.getLocationInWindow(barLoc)
                return barLoc[1] + barView.height
            }
            return if (Build.VERSION.SDK_INT >= 35) bar.height else statusBarTop + bar.height
        }
        // After a whole layout pass: the bar lays out after the page.
        container.viewTreeObserver.addOnGlobalLayoutListener {
            val v = container
            v.getLocationInWindow(windowTop)
            val statusBarTop = if (Build.VERSION.SDK_INT >= 30) {
                v.rootWindowInsets?.getInsets(WindowInsets.Type.statusBars())?.top ?: 0
            } else {
                0
            }
            val bar = actionBar
            val topPad = containerTopPadding(
                showing = bar?.isShowing == true,
                barBottom = measureActionBarBottom(statusBarTop),
                viewTop = windowTop[1],
                insetsTop = barInsetsTop,
            )
            if (!edgeToEdge && topPad != v.paddingTop) {
                v.post { v.setPadding(v.paddingLeft, topPad, v.paddingRight, v.paddingBottom) }
            }
        }
        container.setOnApplyWindowInsetsListener { v, insets ->
            val top: Int
            val right: Int
            val bottom: Int
            val left: Int
            if (Build.VERSION.SDK_INT >= 30) {
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                top = bars.top
                right = bars.right
                bottom = bars.bottom
                left = bars.left
            } else {
                @Suppress("DEPRECATION")
                val cutout = insets.displayCutout
                @Suppress("DEPRECATION")
                top = maxOf(insets.systemWindowInsetTop, cutout?.safeInsetTop ?: 0)
                @Suppress("DEPRECATION")
                right = maxOf(insets.systemWindowInsetRight, cutout?.safeInsetRight ?: 0)
                @Suppress("DEPRECATION")
                bottom = maxOf(insets.systemWindowInsetBottom, cutout?.safeInsetBottom ?: 0)
                @Suppress("DEPRECATION")
                left = maxOf(insets.systemWindowInsetLeft, cutout?.safeInsetLeft ?: 0)
            }
            if (edgeToEdge) {
                v.setPadding(0, 0, 0, 0)
                bn.setSafeAreaInsets(
                    top / dp,
                    right / dp,
                    bottom / dp,
                    left / dp,
                )
                insets
            } else {
                barInsetsTop = top
                val statusBarTop = if (Build.VERSION.SDK_INT >= 30) {
                    v.rootWindowInsets?.getInsets(WindowInsets.Type.statusBars())?.top ?: top
                } else {
                    top
                }
                val bar = actionBar
                val topPad = if (v.isLaidOut) {
                    v.getLocationInWindow(windowTop)
                    containerTopPadding(
                        showing = bar?.isShowing == true,
                        barBottom = measureActionBarBottom(statusBarTop),
                        viewTop = windowTop[1],
                        insetsTop = top,
                    )
                } else {
                    expectedContainerTopPadding(
                        showing = bar?.isShowing == true,
                        statusBarTop = statusBarTop,
                        insetsTop = top,
                        sdkInt = Build.VERSION.SDK_INT,
                    )
                }
                v.setPadding(left, topPad, right, bottom)
                bn.setSafeAreaInsets(0f, 0f, 0f, 0f)
                if (Build.VERSION.SDK_INT >= 30) {
                    // Padding consumes the bars, but the child still needs window-relative IME insets.
                    WindowInsets.Builder(insets)
                        .setInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout(), android.graphics.Insets.NONE)
                        .build()
                } else {
                    @Suppress("DEPRECATION")
                    insets.consumeSystemWindowInsets()
                }
            }
        }
        container.requestApplyInsets()

        val launchScreen = intent.getStringExtra(EXTRA_SCREEN)?.takeIf { it.isNotBlank() }
        val launchScreenParams = parseParamsMap(intent.getStringExtra(EXTRA_SCREEN_PARAMS))
        val explicitBakedFile = intent.getStringExtra(EXTRA_BAKED_FILE)?.takeIf { it.isNotBlank() }
        val useDirectBytes = galleryRoute != null || explicitBakedFile != null

        val hbcExists = when {
            !customHbc.isNullOrBlank() && File(customHbc).isFile -> true
            else -> runCatching { assets.open("$assetPrefix/app.hbc").use { true } }.getOrDefault(false)
        }

        if (!hbcExists) {
            container.removeAllViews()
            container.addView(
                TextView(this).apply {
                    text = "Missing assets/$assetPrefix/app.hbc\nRun: node examples/android-brownfield/make.ts --bundles-only"
                    val pad = (24 * dp).toInt()
                    setPadding(pad, pad, pad, pad)
                },
                LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT),
            )
            return
        }

        val dm = resources.displayMetrics
        val (boundsW, boundsH) = if (fullBleed && Build.VERSION.SDK_INT >= 30) {
            val b = windowManager.currentWindowMetrics.bounds
            b.width() to b.height()
        } else {
            dm.widthPixels to dm.heightPixels
        }
        val wDp = boundsW.toFloat() / dm.density
        val chromeDp = if (fullBleed) 0f else 88f
        val hDp = (boundsH.toFloat() / dm.density - chromeDp).coerceAtLeast(320f)
        if (intent.getBooleanExtra(FrameProbe.EXTRA, false)) {
            FrameProbe(this, probeName, tapNs).start()
        }
        probe.install()
        if (useDirectBytes) {
            val hbcBytes = when {
                !customHbc.isNullOrBlank() && File(customHbc).isFile -> File(customHbc).readBytes()
                else -> assets.open("$assetPrefix/app.hbc").use { it.readBytes() }
            }
            val bakedBytes = when {
                galleryRoute != null -> null
                !customBaked.isNullOrBlank() && File(customBaked).isFile -> File(customBaked).readBytes()
                else -> runCatching { assets.open("$assetPrefix/frame.baked").use { it.readBytes() } }.getOrNull()
                    ?: runCatching { assets.open("$assetPrefix/app.baked").use { it.readBytes() } }.getOrNull()
            }
            bn.loadBundle(bakedBytes, hbcBytes, wDp, hDp)
        } else if (customDir != null && File(customDir, "app.hbc").isFile) {
            bn.loadBundle(customDir, wDp, hDp, launchScreen, launchScreenParams)
        } else {
            bn.loadBundleFromAssets(assetPrefix, wDp, hDp, launchScreen, launchScreenParams)
        }
    }

    private fun parseParamsMap(rawJson: String?): Map<String, String>? {
        val text = rawJson?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val obj = runCatching { JSONObject(text) }.getOrNull() ?: return null
        val out = mutableMapOf<String, String>()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            if (k.isNotEmpty() && !obj.isNull(k)) {
                out[k] = obj.optString(k, "")
            }
        }
        return out.ifEmpty { null }
    }

    private fun jsonToKotlin(value: Any?): Any? {
        return when (value) {
            null, JSONObject.NULL -> null
            is JSONObject -> {
                val map = LinkedHashMap<String, Any?>()
                val keys = value.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    if (k.isNotEmpty() && !value.isNull(k)) {
                        map[k] = jsonToKotlin(value.opt(k))
                    }
                }
                map
            }
            is org.json.JSONArray -> {
                val list = ArrayList<Any?>(value.length())
                for (i in 0 until value.length()) {
                    list.add(jsonToKotlin(value.opt(i)))
                }
                list
            }
            else -> value
        }
    }

    private fun parsePropsMap(rawJson: String?): Map<String, Any?>? {
        val text = rawJson?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val obj = runCatching { JSONObject(text) }.getOrNull() ?: return null
        @Suppress("UNCHECKED_CAST")
        val map = jsonToKotlin(obj) as? Map<String, Any?>
        return map?.takeIf { it.isNotEmpty() }
    }

    private fun handleGalleryNavigation(method: String, args: List<Any?>): Any? {
        when (method) {
            "push" -> {
                val route = args.getOrNull(0)?.toString() ?: ""
                val template = args.getOrNull(1)?.toString() ?: ""
                val screenArgs = args.getOrNull(2) as? Map<*, *>
                val paramsMap = screenArgs?.get("params") as? Map<*, *>
                val photoId = paramsMap?.get("photoId")?.toString()?.takeIf { it.isNotEmpty() }
                val ctxObj = screenArgs?.get("context") as? Map<*, *>
                runOnUiThread {
                    val row = Example(name = bundleId, title = title.toString(), subtitle = "", bundle = bundleId, renderer = renderer)
                    val nextIntent = galleryIntent(this, row, route, photoId)
                    var optionsBundle: Bundle? = null
                    if (BrownfieldApp.noTransitions) {
                        nextIntent.addFlags(Intent.FLAG_ACTIVITY_NO_ANIMATION)
                    } else if (template == "zoom" && ctxObj != null) {
                        val sourceId = ctxObj["sourceId"]?.toString()?.takeIf { it.isNotEmpty() }
                        val destId = ctxObj["destinationId"]?.toString()?.takeIf { it.isNotEmpty() }
                        val postpone = ctxObj["postpone"] as? Boolean ?: false
                        val sourceView = sourceId?.let { rootView?.transitionSource(it) }
                        if (sourceId != null && sourceView != null) {
                            val opts = BakeNativeScreen.sharedElementOptions(this, sourceView, sourceId)
                            if (opts != null) {
                                nextIntent.putExtra(EXTRA_SHARED_ELEMENT, sourceId)
                                if (destId != null) nextIntent.putExtra(EXTRA_SHARED_ELEMENT_TARGET, destId)
                                nextIntent.putExtra(EXTRA_POSTPONE_ENTER, postpone)
                                optionsBundle = opts.toBundle()
                            }
                        }
                    }
                    startActivity(nextIntent, optionsBundle)
                }
            }
            "pop" -> runOnUiThread { finishAfterTransition() }
            "postponeEnterTransition" -> runOnUiThread { holdScreenEnter() }
            "startPostponedEnterTransition" -> runOnUiThread { requestScreenEnter() }
        }
        return null
    }

    private fun resolveExternalBundleDir(relDir: String): File? {
        if (relDir.isBlank()) return null
        val direct = File(relDir)
        if (direct.isAbsolute && File(direct, "app.hbc").isFile) return direct
        val extRoot = getExternalFilesDir(null) ?: return null
        val underExt = File(extRoot, relDir)
        if (File(underExt, "app.hbc").isFile) return underExt
        val underE2e = File(File(extRoot, "e2e"), relDir)
        if (File(underE2e, "app.hbc").isFile) return underE2e
        return null
    }

    private fun renderMetrics(m: BakeNativeMetrics) {
        val bar = metricsBar ?: return
        val adoptStr = if (m.viewsCreatedOnAdopt >= 0) "${m.viewsCreatedOnAdopt}" else "--"
        bar.text = String.format(
            Locale.US,
            "Signal Engine · commit=%.2fms  adopted=%d  newViews=%s  layout=%.3fms",
            m.firstCommitMs,
            m.adoptedNodes,
            adoptStr,
            m.lastLayoutMs,
        )
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        if (ev.actionMasked == MotionEvent.ACTION_DOWN) openProbe?.touched()
        return super.dispatchTouchEvent(ev)
    }

    override fun onOptionsItemSelected(item: MenuItem): Boolean {
        if (item.itemId == android.R.id.home) {
            onBackPressedDispatcher.onBackPressed()
            return true
        }
        return super.onOptionsItemSelected(item)
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        rootView?.onTrimMemory()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.hasExtra("pushId") && intent.getStringExtra(EXTRA_BUNDLE) != bundleId) {
            startActivity(Intent(intent).setFlags(0))
            return
        }
        RelayMessagingService.handleTap(intent)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        bakenative.app.permissions.PermissionsModule.onRequestPermissionsResult(requestCode, permissions, grantResults)
    }

    override fun onDestroy() {
        resumeEnter = null
        rootView?.destroy()
        rootView = null
        super.onDestroy()
    }

    companion object {
        const val EXTRA_NAME = "name"
        const val EXTRA_BUNDLE = "bundle"
        const val EXTRA_BUNDLE_ASSET = "bundleAsset"
        const val EXTRA_RENDERER = "renderer"
        const val EXTRA_TITLE = "title"
        const val EXTRA_EDGE = "edgeToEdge"
        const val EXTRA_PROMO = "promo"
        const val EXTRA_BUNDLE_FILE = "bundleFile"
        const val EXTRA_BAKED_FILE = "bakedFile"
        const val EXTRA_SCREEN = "screen"
        const val EXTRA_SCREEN_PARAMS = "screenParams"
        const val EXTRA_HYDRATION = "BakeHydration"
        const val EXTRA_ALLOW_HTTP_PREFETCH = "BakeAllowHttpPrefetch"
        const val EXTRA_FONT_SCALE = "BakeE2EFontScale"
        const val EXTRA_INITIAL_PROPS_JSON = "initialPropsJson"
        private const val EXTRA_GALLERY_ROUTE = "galleryRoute"
        private const val EXTRA_GALLERY_PHOTO = "galleryPhoto"
        private const val EXTRA_SHARED_ELEMENT = "sharedElement"
        private const val EXTRA_SHARED_ELEMENT_TARGET = "sharedElementTarget"
        private const val EXTRA_POSTPONE_ENTER = "postponeEnter"

        fun galleryIntent(context: Context, row: Example, route: String, photoId: String? = null): Intent {
            val screenTitle = when (route) {
                "gallery" -> "BakeNative Navigation"
                "photo-info" -> "Info"
                else -> "Photo"
            }
            return intent(context, Example(name = row.bundle, title = screenTitle, subtitle = "", bundle = row.bundle, renderer = row.renderer))
                .putExtra(EXTRA_GALLERY_ROUTE, route)
                .putExtra(EXTRA_GALLERY_PHOTO, photoId)
        }

        fun intent(context: Context, e: Example, initialPropsJson: String? = null): Intent =
            Intent(context, ExampleActivity::class.java)
                .putExtra(EXTRA_NAME, e.name)
                .putExtra(EXTRA_BUNDLE, e.bundle)
                .putExtra(EXTRA_BUNDLE_ASSET, e.assetDir)
                .putExtra(EXTRA_RENDERER, e.renderer.folder)
                .putExtra(EXTRA_TITLE, e.title)
                .putExtra(EXTRA_EDGE, e.edgeToEdge)
                .putExtra(EXTRA_PROMO, e.promo)
                .apply {
                    if (initialPropsJson != null) putExtra(EXTRA_INITIAL_PROPS_JSON, initialPropsJson)
                }
    }
}
