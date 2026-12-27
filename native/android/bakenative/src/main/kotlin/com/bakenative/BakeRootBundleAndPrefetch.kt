package com.bakenative

import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.Debug
import android.os.SystemClock
import android.util.Log
import android.view.Choreographer
import android.view.View
import android.view.ViewTreeObserver
import java.io.File

private fun BakeNativeRootView.screenGroupPrefs() =
    context.getSharedPreferences("bakenative.screen_group", Context.MODE_PRIVATE)

private fun BakeNativeRootView.readSavedScreenGroup(key: String): String? =
    runCatching { screenGroupPrefs().getString(key, null)?.trim()?.takeIf { it.isNotEmpty() } }.getOrNull()

private fun BakeNativeRootView.writeSavedScreenGroup(key: String, group: String?) {
    runCatching {
        val ed = screenGroupPrefs().edit()
        if (group.isNullOrEmpty()) ed.remove(key) else ed.putString(key, group)
        ed.commit()
    }
}

private fun BakeNativeRootView.resolveScreenAndPrefetch(
    handle: Long,
    manifestJson: String?,
    screen: String?,
    params: Map<String, String>?,
): String? {
    val savedGroup = readSavedScreenGroup(devState.screenGroupStorageKey)
    val resolved = resolveScreenAndLocale(handle, manifestJson, screen, savedGroup, encodeParamsJson(params))
    val activeScreen = resolved?.getOrNull(0)
    val frameRelPath = resolved?.getOrNull(1)
    val activeGroup = resolved?.getOrNull(2)
    val resolvedParamsJson = resolved?.getOrNull(3)
    jniSetScreen(handle, activeScreen)
    jniSetScreenGroup(handle, activeGroup)
    jniSetScreenParams(handle, resolvedParamsJson)
    if (resolved != null) {
        startPrefetchesForManifest(manifestJson, activeScreen, resolvedParamsJson)
    } else {
        host.prefetchStore.cancelAll()
        devState.prefetchProps = null
        metrics = metrics.copy(prefetchesStarted = 0, prefetchesClaimed = 0)
    }
    return frameRelPath
}

/**
 * Whether JavaScript has started in this root, or starts with the next frame. A root runs one bundle in its life: another
 * one would add its first screen to the page of the running app. So each way to load asks this first, and does nothing then.
 * [BakeNativeRootView.resetForReload] empties the root for the dev server's next build, which loads as the first one.
 */
private fun BakeNativeRootView.alreadyRunsABundle(): Boolean {
    if (nativeHandle == 0L || !(hermesStarted || hermesStarting || hermesPosted)) return false
    if (!saidOneBundle) {
        saidOneBundle = true
        Log.w("BakeNative", "This root view already runs a bundle. Create a new root view to load another one.")
    }
    return true
}

internal fun BakeNativeRootView.loadBundleDirectoryImpl(
    directory: File,
    initialWidthDp: Float,
    initialHeightDp: Float,
    screen: String?,
    params: Map<String, String>?,
) {
    if (alreadyRunsABundle()) return
    val h = nativeHandle
    if (h == 0L) return
    bundleDir = directory
    bundleAssetPrefix = null
    devState.bundleScreen = screen
    devState.bundleParams = params
    devState.screenGroupStorageKey = "dir:${directory.absolutePath}"
    host.onSetScreenGroup = { grp -> writeSavedScreenGroup(devState.screenGroupStorageKey, grp) }
    val hbcFile = File(directory, "app.hbc").takeIf { it.isFile }
        ?: File(directory, "app.js").takeIf { it.isFile }
        ?: return
    val hbcBytes = runCatching { hbcFile.readBytes() }.getOrNull() ?: return
    val manifestFile = File(directory, "manifest.json")
    val manifestJson = runCatching {
        if (manifestFile.isFile) manifestFile.readText(Charsets.UTF_8) else null
    }.getOrNull()
    applyViewportFit(manifestJson)
    val frameRelPath = resolveScreenAndPrefetch(h, manifestJson, screen, params)

    var bakedBytes: ByteArray? = null
    if (!frameRelPath.isNullOrEmpty()) {
        val frameFile = File(directory, frameRelPath)
        bakedBytes = runCatching {
            if (frameFile.isFile) frameFile.readBytes() else null
        }.getOrNull()
        if (shouldFallbackLegacyBaked(bakedBytes != null, manifestJson, screen, frameRelPath)) {
            val legacy = File(directory, "app.baked")
            bakedBytes = runCatching { if (legacy.isFile) legacy.readBytes() else null }.getOrNull()
        }
    }
    loadBundle(bakedBytes, hbcBytes, initialWidthDp, initialHeightDp)
}

internal fun BakeNativeRootView.loadBundleFromAssetsImpl(
    assetPrefix: String,
    initialWidthDp: Float,
    initialHeightDp: Float,
    screen: String?,
    params: Map<String, String>?,
) {
    if (alreadyRunsABundle()) return
    val h = nativeHandle
    if (h == 0L) return
    val prefix = assetPrefix.trimEnd('/')
    bundleDir = null
    bundleAssetPrefix = prefix
    devState.bundleScreen = screen
    devState.bundleParams = params
    devState.screenGroupStorageKey = "assets:$prefix"
    host.onSetScreenGroup = { grp -> writeSavedScreenGroup(devState.screenGroupStorageKey, grp) }
    val hbcBytes = runCatching { context.assets.open("$prefix/app.hbc").use { it.readBytes() } }.getOrNull()
        ?: runCatching { context.assets.open("$prefix/app.js").use { it.readBytes() } }.getOrNull()
        ?: return
    val manifestJson = runCatching {
        context.assets.open("$prefix/manifest.json").bufferedReader(Charsets.UTF_8).use { it.readText() }
    }.getOrNull()
    applyViewportFit(manifestJson)
    val frameRelPath = resolveScreenAndPrefetch(h, manifestJson, screen, params)

    var bakedBytes: ByteArray? = null
    if (!frameRelPath.isNullOrEmpty()) {
        bakedBytes = runCatching {
            context.assets.open("$prefix/$frameRelPath").use { it.readBytes() }
        }.getOrNull()
        if (shouldFallbackLegacyBaked(bakedBytes != null, manifestJson, screen, frameRelPath)) {
            bakedBytes = runCatching {
                context.assets.open("$prefix/app.baked").use { it.readBytes() }
            }.getOrNull()
        }
    }
    loadBundle(bakedBytes, hbcBytes, initialWidthDp, initialHeightDp)
}

/** The props a manifest's prefetches read ([keysJson]), and the values they were sent with. */
internal class PrefetchProps(private val keysJson: String, private val sentJson: String?) {
    fun sentWith(props: Map<String, Any?>?): Boolean =
        extractPrefetchInputs(keysJson, props) { null }?.propsJson == sentJson
}

/** An app that starts with other props must not get an answer that was asked for with the old ones. */
private fun BakeNativeRootView.dropPrefetchesOfOtherProps(props: Map<String, Any?>?) {
    val sent = devState.prefetchProps ?: return
    devState.prefetchProps = null
    if (!sent.sentWith(props)) host.prefetchStore.cancelAll()
}

private fun BakeNativeRootView.startPrefetchesForManifest(
    manifestJson: String?,
    resolvedScreen: String?,
    resolvedParamsJson: String?,
) {
    host.prefetchStore.cancelAll()
    devState.prefetchProps = null
    metrics = metrics.copy(prefetchesStarted = 0, prefetchesClaimed = 0)
    if (manifestJson.isNullOrEmpty()) return
    val keysJson = jniPrefetchInputKeys(manifestJson, resolvedScreen) ?: return
    val extracted = extractPrefetchInputs(keysJson, initialProps, host::readStorageScalar) ?: return

    val resolvedJson = jniResolvePrefetches(
        manifestJson,
        resolvedScreen,
        resolvedParamsJson,
        extracted.propsJson,
        extracted.storageJson,
        allowHttpPrefetch,
    ) ?: return
    devState.prefetchProps = PrefetchProps(keysJson, extracted.propsJson)
    host.onPrefetchClaimed = { count ->
        metrics = metrics.copy(prefetchesClaimed = count)
        onMetricsUpdated?.invoke(metrics)
    }
    host.prefetchStore.startFromResolvedJson(
        resolvedJson,
        onPrepare = { req -> (onPrepareRequest ?: onPreparePrefetch)?.invoke(req) ?: true },
        allowHttp = allowHttpPrefetch,
        onPersistStorage = { key, value -> host.writeStorageScalar(key, value) },
    )
    metrics = metrics.copy(
        prefetchesStarted = host.prefetchStore.startedCount,
        prefetchesClaimed = host.prefetchStore.claimedCount,
    )
}

internal fun BakeNativeRootView.loadBundleBytesImpl(
    bakedBytes: ByteArray?,
    hbcBytes: ByteArray,
    initialWidthDp: Float,
    initialHeightDp: Float,
) {
    if (alreadyRunsABundle()) return
    val h = nativeHandle
    if (h == 0L) return
    devState.pendingPreHermesEvents.clear()

    val sizeKnown = initialWidthDp > 0f
    if (sizeKnown) {
        viewportWDp = initialWidthDp
        viewportHDp = initialHeightDp
    }
    val waitingCalls = pendingFirstLoad?.calls.orEmpty()
    pendingFirstLoad = null
    pendingHbc = hbcBytes
    connectDevServerFromIntentIfNeeded()

    // Load bundled @font-face fonts from manifest.json BEFORE frame-0 commit so icon fonts
    // (e.g. Material Symbols PUA glyphs) render and measure accurately on the very first frame.
    loadAutoFontsIfAvailable()

    // With a dev server, app.css is the sheet a `css` frame replaces: it goes in first, and a
    // baked frame's own copy of it then adds nothing.
    val cssBeforeBaked = devState.devClient != null
    if (cssBeforeBaked) loadAutoCssIfAvailable(h)

    val first = PendingFirstLoad(bakedBytes, hbcBytes, cssBeforeBaked, initialProps?.toMap())
    first.calls.addAll(waitingCalls)
    if (sizeKnown) {
        showFirstScreen(h, first)
    } else {
        pendingFirstLoad = first
        // A root that is already laid out gets no further layout to wait for.
        if (width > 0) loadAtLaidOutSize(width, height)
    }
}

/**
 * A bundle whose host did not give a size. Its files are read, and its first screen waits for the
 * width of the first layout ([loadAtLaidOutSize]). [props] are those of the load: an app without a
 * baked frame starts with them. Over a baked frame the app starts later, with the props set by then.
 */
internal class PendingFirstLoad(
    val baked: ByteArray?,
    val hbc: ByteArray,
    val cssLoaded: Boolean,
    val props: Map<String, Any?>?,
) {
    /**
     * What the host asked for while the bundle waits: events, scripts, stylesheets and
     * [BakeNativeRootView.hydrate]. They run in this order right after the load, as they would
     * have if it had not waited. Run before it, a script would not find the app and a stylesheet
     * would come before the app's own.
     */
    val calls = ArrayList<() -> Unit>()
}

/**
 * Height of the first render in dp. A root sized by its content has no height of its own yet, and a
 * height of 0 may stay 0 until there is content, so both start with 1 dp.
 */
internal fun firstLoadHeightDp(fitsContent: Boolean, viewportHeightDp: Float): Float =
    if (fitsContent) 1f else viewportHeightDp.coerceAtLeast(1f)

/** Shows the waiting bundle at the root's own size, [w] x [h] px. Only a width is needed. */
internal fun BakeNativeRootView.loadAtLaidOutSize(w: Int, h: Int) {
    val first = pendingFirstLoad ?: return
    val handle = nativeHandle
    if (handle == 0L || w <= 0) return
    if (h <= 0) {
        // The viewport only follows sizes that have a height.
        viewportWDp = w / density
        viewportHDp = 0f
    }
    if (viewportWDp <= 0f) return
    viewportHDp = firstLoadHeightDp(fitsContent, viewportHDp)
    pendingFirstLoad = null
    val contentHeightDp = measuredContentHeightDp
    showFirstScreen(handle, first)
    if (measuredContentHeightDp != contentHeightDp) layoutAgainBeforeDraw()
}

/**
 * Android drops a layout request made inside a layout, so a card would keep the height it had
 * without content, whether it measures its content or its host sets the height from
 * [BakeNativeRootView.onContentHeight]. The request is made again before the frame is drawn, and that frame is skipped.
 */
private fun BakeNativeRootView.layoutAgainBeforeDraw() {
    if (!isAttachedToWindow) return
    viewTreeObserver.addOnPreDrawListener(object : ViewTreeObserver.OnPreDrawListener {
        override fun onPreDraw(): Boolean {
            viewTreeObserver.removeOnPreDrawListener(this)
            requestLayout()
            return false
        }
    })
}

private fun BakeNativeRootView.showFirstScreen(h: Long, first: PendingFirstLoad) {
    host.waitsForJs = true
    val bakedBytes = first.baked
    val bakedRc = if (bakedBytes != null) {
        jniLoadBaked(h, bakedBytes, first.hbc)
    } else {
        -1
    }

    if (bakedRc == 0) {
        val tCommit0 = SystemClock.elapsedRealtimeNanos()
        val stats = jniCommit(h, viewportWDp, viewportHDp, density)
        // A view of the app can close the root while the core makes it.
        if (nativeHandle != h) return
        val firstCommitMs = (SystemClock.elapsedRealtimeNanos() - tCommit0) / 1_000_000.0
        val now = SystemClock.uptimeMillis()
        val visited = stats?.getOrNull(0) ?: 0L
        val updated = metricsAfterBakedCommit(metrics, host.viewsCreated, firstCommitMs, stats)
        metrics = updated
        onMetricsUpdated?.invoke(metrics)
        onAfterNativeMutation()
        Log.d("BakeNative", "first frame committed")
        Log.i(
            BakeNativeRootView.TAG,
            "firstCommit=$now views=${host.viewsCreated} visited=$visited hostCalls=${updated.lastHostCalls} layoutMs=${updated.lastLayoutMs}",
        )
        if (!holdHydration) {
            hermesPosted = true
            Choreographer.getInstance().postFrameCallback {
                post { startHermesIfNeeded() }
            }
        } else {
            noteDevShown("baked")
        }
    } else {
        // Auto-load app.css when no baked snapshot is loaded
        if (!first.cssLoaded) loadAutoCssIfAvailable(h)
        if (bakedBytes != null) {
            Log.w("BakeNative", "first_screen failed ($bakedRc); mounting bundle sent with the hydration")
        }
        Log.w(BakeNativeRootView.TAG, "bakedUnavailable rc=$bakedRc -> mounting from JS")
        startHermesIfNeeded(first.props)
    }
    for (call in first.calls) call()
}

private fun BakeNativeRootView.loadAutoCssIfAvailable(handle: Long) {
    val css: String? = runCatching {
        val dir = bundleDir
        if (dir != null) {
            val f = File(dir, "app.css")
            if (f.isFile) return@runCatching f.readText(Charsets.UTF_8)
        }
        val prefix = bundleAssetPrefix?.trimEnd('/')
        if (!prefix.isNullOrEmpty()) {
            return@runCatching context.assets.open("$prefix/app.css").bufferedReader(Charsets.UTF_8).use { it.readText() }
        }
        null
    }.getOrNull()
    if (!css.isNullOrBlank()) {
        // Keyed, so a dev `css` frame for `app.css` replaces it where it stands in the cascade.
        jniSetStylesheet(handle, BakeNativeRootView.APP_CSS_KEY, css)
    }
}

private fun BakeNativeRootView.loadAutoFontsIfAvailable() {
    BakeTypefaceCache.reportsMissingDefault = (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
    val manifestText: String? = runCatching {
        val dir = bundleDir
        if (dir != null) {
            val f = File(dir, "manifest.json")
            if (f.isFile) return@runCatching f.readText(Charsets.UTF_8)
        }
        val prefix = bundleAssetPrefix?.trimEnd('/')
        if (!prefix.isNullOrEmpty()) {
            return@runCatching context.assets.open("$prefix/manifest.json")
                .bufferedReader(Charsets.UTF_8)
                .use { it.readText() }
        }
        null
    }.getOrNull()
    if (manifestText.isNullOrBlank()) {
        BakeFontRegistry.replaceManifestFontFaces(emptyList())
        return
    }

    val parsedRules = ArrayList<BakeFontFaceRule>()
    val dir = bundleDir
    val prefix = bundleAssetPrefix?.trimEnd('/')
    for (entry in parseManifestFontEntries(manifestText)) {
        for (rawUrl in entry.candidateUrls) {
            if (dir != null) {
                val file = File(dir, rawUrl)
                if (file.isFile) {
                    BakeTypefaceCache.registerFont(entry.family, file, byApp = false)
                    parsedRules.add(
                        BakeFontFaceRule(
                            family = entry.family,
                            familyLower = entry.familyLower,
                            weightMin = entry.weightMin,
                            weightMax = entry.weightMax,
                            italic = entry.italic,
                            unicodeRanges = entry.unicodeRanges,
                            file = file,
                            assetPath = null,
                            assets = null,
                            isVariable = entry.isVariable,
                        ),
                    )
                    break
                }
            } else if (!prefix.isNullOrEmpty()) {
                val assetPath = "$prefix/$rawUrl"
                val assetPackage = context.packageCodePath.orEmpty()
                BakeTypefaceCache.registerAssetFont(entry.family, context.assets, assetPackage, assetPath)
                parsedRules.add(
                    BakeFontFaceRule(
                        family = entry.family,
                        familyLower = entry.familyLower,
                        weightMin = entry.weightMin,
                        weightMax = entry.weightMax,
                        italic = entry.italic,
                        unicodeRanges = entry.unicodeRanges,
                        file = null,
                        assetPath = assetPath,
                        assets = context.assets,
                        isVariable = entry.isVariable,
                        assetPackage = assetPackage,
                    ),
                )
                break
            }
        }
    }
    BakeFontRegistry.replaceManifestFontFaces(parsedRules)
}

private fun BakeNativeRootView.queuePreEvalBootstrap(handle: Long, props: Map<String, Any?>?) {
    if (!props.isNullOrEmpty()) jniSetGlobal(handle, "__bakeInitialProps", props)
    val knownModules = collectAllowedModules(host.registeredModuleNames(), moduleConstants.keys)
    jniSetGlobal(handle, "__bnAllowedModules", knownModules)
    jniSetGlobal(handle, "__bnModuleConstants", HashMap(moduleConstants))
    if (failedConstants.isNotEmpty()) jniSetGlobal(handle, "__bnFailedConstants", HashMap(failedConstants))
}

internal fun BakeNativeRootView.startHermesIfNeeded(props: Map<String, Any?>? = initialProps) {
    if (hermesStarted || hermesStarting) return
    pendingFirstLoad?.let {
        it.calls.add { startHermesIfNeeded() }
        return
    }
    val h = nativeHandle
    val hbc = pendingHbc
    if (h == 0L || hbc == null) return
    hermesStarting = true
    hermesPosted = false
    pendingHbc = null

    appRoots.start(this, isAppRoot)
    dropPrefetchesOfOtherProps(props)
    queuePreEvalBootstrap(h, props)

    val viewsBefore = host.viewsCreated
    val pssBeforeKb = if (measureHermesPss) Debug.getPss() else -1L
    val tStart = SystemClock.uptimeMillis()
    Log.i(BakeNativeRootView.TAG, "hermesStart=$tStart")
    Log.d("BakeNative", "hermes: creating VM")

    val res = jniStartHermesAndHydrate(h, hbc, viewportWDp, viewportHDp, density)
    hermesStarted = true
    hermesStarting = false
    // The bundle's own code can close this root.
    if (nativeHandle != h) return
    // Drain any worker events queued during initial bundle evaluation before hermesStarted flipped.
    jniDrainWorkerEvents(h)
    val tEnd = SystemClock.uptimeMillis()
    val pssAfterKb = if (measureHermesPss) Debug.getPss() else -1L

    val (viewsCreatedOnAdopt, updatedMetrics) = metricsAfterHydrate(
        current = metrics,
        viewsCreatedBefore = viewsBefore,
        viewsCreatedAfter = host.viewsCreated,
        res = res,
        prefetchesStarted = host.prefetchStore.startedCount,
        prefetchesClaimed = host.prefetchStore.claimedCount,
    )
    lastViewsCreatedOnAdopt = viewsCreatedOnAdopt
    metrics = updatedMetrics
    host.prefetchStore.scheduleGraceCleanup(3_000L)
    onMetricsUpdated?.invoke(metrics)
    onAfterNativeMutation()
    notifyJsViewportChange()
    if (isAttachedToWindow && (!isShown || windowVisibility != View.VISIBLE)) {
        updateVisibility("hidden")
    }
    flushPendingHostEvents()
    replayPendingPreHermesEvents()
    host.earlyImages.tell()
    host.waitsForJs = false
    host.activeLists.measureEach { list ->
        // The page can have taken it away in the event of an earlier one.
        if (list.isActive) list.jsListens()
        false
    }
    noteDevShown("hydrated")

    val pssSuffix = if (measureHermesPss) {
        " pssBeforeHermesKb=$pssBeforeKb pssAfterHydrateKb=$pssAfterKb pssHermesDeltaKb=${pssAfterKb - pssBeforeKb}"
    } else {
        ""
    }
    Log.i(
        BakeNativeRootView.TAG,
        "bundleLoaded=${tStart + updatedMetrics.hermesCreateMs.toLong()} hydrated=$tEnd hermesCreateMs=${updatedMetrics.hermesCreateMs} evalMs=${updatedMetrics.evalMs} adoptedNodes=${updatedMetrics.adoptedNodes} viewsCreatedOnAdopt=$viewsCreatedOnAdopt$pssSuffix",
    )
}
