package com.bakenative

import org.json.JSONObject
import java.util.Locale

internal val BUILTIN_MODULES: Set<String> = setOf(
    "Platform",
    "Clipboard",
    "Linking",
    "Storage",
    "Share",
    "Haptics",
    "BakeDialogs",
    "HttpStream",
    "Crypto",
    "Keyboard",
)

internal class BakeHostEventQueue {
    private val pending = ArrayList<Pair<String, Any?>>()

    val size: Int
        get() = pending.size

    fun enqueue(name: String, payload: Any?) {
        pending.add(name to payload)
    }

    fun drain(): List<Pair<String, Any?>> {
        if (pending.isEmpty()) return emptyList()
        val copy = ArrayList(pending)
        pending.clear()
        return copy
    }

    fun clear() {
        pending.clear()
    }
}

internal class BakeVisibilityTracker {
    var currentState: String = "visible"
        private set

    fun transition(nextState: String, onChanged: (String) -> Unit): Boolean {
        if (nextState != "visible" && nextState != "hidden") return false
        if (nextState == currentState) return false
        currentState = nextState
        onChanged(nextState)
        return true
    }
}

internal fun collectAllowedModules(
    registeredModuleNames: Collection<String>,
    moduleConstantKeys: Set<String>,
): List<String> = (BUILTIN_MODULES + registeredModuleNames + moduleConstantKeys).toList()

internal fun buildNativeModulesBootstrapShim(): String = """
    (function() {
      var rawNative = globalThis.native;
      var allowedList = globalThis.__bnAllowedModules || [];
      var constants = globalThis.__bnModuleConstants || {};
      var failures = globalThis.__bnFailedConstants || {};
      delete globalThis.__bnFailedConstants;
      delete globalThis.__bnAllowedModules;
      delete globalThis.__bnModuleConstants;
      if (!rawNative) return;
      var allowed = {};
      for (var i = 0; i < allowedList.length; i++) allowed[allowedList[i]] = true;
      var asyncMethods = {
        Clipboard: { writeText: 1, setString: 1, readText: 1, getString: 1 },
        Linking: { openURL: 1, canOpenURL: 1, getInitialURL: 1, openSettings: 1, openNotificationSettings: 1 },
        Share: { share: 1 },
        Storage: { get: 1, getItem: 1, set: 1, setItem: 1, remove: 1, removeItem: 1, clear: 1, keys: 1 },
        Platform: { delay: 1 },
        BakeDialogs: { alert: 1, confirm: 1, prompt: 1, showAlert: 1 }
      };
      var wrapped = {};
      globalThis.native = new Proxy(rawNative, {
        get: function(target, prop) {
          if (prop === '${'$'}views') return target['${'$'}views'];
          if (typeof prop !== 'string') return undefined;
          if (!allowed[prop]) return undefined;
          if (wrapped[prop]) return wrapped[prop];
          var modConsts = constants[prop] || null;
          var failed = failures[prop];
          var modAsync = asyncMethods[prop] || null;
          var base = target[prop];
          if (!base) return undefined;
          var methodCache = {};
          wrapped[prop] = new Proxy(base, {
            get: function(t, k) {
              if (typeof k !== 'string') return undefined;
              if (modConsts && Object.prototype.hasOwnProperty.call(modConsts, k)) {
                return modConsts[k];
              }
              // Reuse the normal sync error bridge for a failed constant read.
              if (failed && failed.indexOf(k) >= 0) return __bn.invokeModule(prop, k, []);
              if (modAsync && modAsync[k]) {
                if (!methodCache[k]) {
                  var orig = t[k];
                  methodCache[k] = function() {
                    try {
                      var r = orig.apply(t, arguments);
                      if (r && typeof r.then === 'function') return r;
                      return Promise.resolve(r);
                    } catch (e) {
                      return Promise.reject(e);
                    }
                  };
                }
                return methodCache[k];
              }
              return t[k];
            },
            has: function(_, k) {
              return typeof k === 'string';
            }
          });
          return wrapped[prop];
        },
        has: function(target, prop) {
          if (prop === '${'$'}views') return true;
          return typeof prop === 'string' && !!allowed[prop];
        },
        ownKeys: function() { return Object.keys(allowed); },
        getOwnPropertyDescriptor: function(_, prop) {
          if (prop === '${'$'}views' || (typeof prop === 'string' && allowed[prop])) {
            return { enumerable: true, configurable: true, value: true };
          }
          return undefined;
        }
      });
    })();
""".trimIndent()

internal fun readNestedPropScalar(root: Map<String, Any?>, dottedPath: String): String? {
    val parts = dottedPath.split('.')
    var cur: Any? = root
    for (p in parts) {
        cur = (cur as? Map<*, *>)?.get(p) ?: return null
    }
    return formatStorageScalar(cur)
}

internal fun encodeParamsJson(params: Map<String, String>?): String? {
    if (params.isNullOrEmpty()) return null
    val obj = JSONObject()
    for ((k, v) in params) {
        if (k.isNotEmpty()) obj.put(k, v)
    }
    return if (obj.length() > 0) obj.toString() else null
}

internal data class ExtractedPrefetchInputs(
    val propsJson: String?,
    val storageJson: String?,
)

internal fun extractPrefetchInputs(
    keysJson: String,
    initialProps: Map<String, Any?>?,
    readStorageScalar: (String) -> String?,
): ExtractedPrefetchInputs? {
    val keysObj = runCatching { JSONObject(keysJson) }.getOrNull() ?: return null
    val propsObj = JSONObject()
    val propKeys = keysObj.optJSONArray("props")
    if (propKeys != null && initialProps != null) {
        for (i in 0 until propKeys.length()) {
            val path = propKeys.optString(i, "")
            if (path.isEmpty()) continue
            val scalar = readNestedPropScalar(initialProps, path)
            if (scalar != null) propsObj.put(path, scalar)
        }
    }
    val storageObj = JSONObject()
    val storageKeys = keysObj.optJSONArray("storage")
    if (storageKeys != null) {
        for (i in 0 until storageKeys.length()) {
            val key = storageKeys.optString(i, "")
            if (key.isEmpty()) continue
            val scalar = readStorageScalar(key)
            if (scalar != null) storageObj.put(key, scalar)
        }
    }
    return ExtractedPrefetchInputs(
        propsJson = if (propsObj.length() > 0) propsObj.toString() else null,
        storageJson = if (storageObj.length() > 0) storageObj.toString() else null,
    )
}

internal data class ParsedManifestFontFace(
    val family: String,
    val familyLower: String,
    val weightMin: Int,
    val weightMax: Int,
    val italic: Boolean,
    val unicodeRanges: List<IntRange>,
    val isVariable: Boolean,
    val candidateUrls: List<String>,
)

internal fun parseManifestFontEntries(manifestText: String): List<ParsedManifestFontFace> {
    val out = ArrayList<ParsedManifestFontFace>()
    runCatching {
        val manifest = JSONObject(manifestText)
        val fonts = manifest.optJSONArray("fonts") ?: return@runCatching
        for (i in 0 until fonts.length()) {
            val entry = fonts.optJSONObject(i) ?: continue
            val family = entry.optString("family").trim().ifEmpty { "bundled-font-$i" }
            val weightRaw = entry.optString("weight").trim()
            val styleRaw = entry.optString("style").trim()
            val cssDecl = entry.optString("css").trim()
            val (wMin, wMax) = parseCssWeightRange(weightRaw)
            val isItalic = styleRaw.equals("italic", ignoreCase = true) ||
                styleRaw.startsWith("oblique", ignoreCase = true)
            val unicodeRanges = parseCssUnicodeRanges(cssDecl)
            val isVariable = wMin < wMax
            val sources = entry.optJSONArray("sources") ?: continue
            val urls = ArrayList<String>()
            for (j in 0 until sources.length()) {
                val src = sources.optJSONObject(j) ?: continue
                var rawUrl = src.optString("url").trim()
                while (rawUrl.startsWith("./")) rawUrl = rawUrl.removePrefix("./")
                rawUrl = rawUrl.trimStart('/')
                if (rawUrl.isEmpty()) continue
                val lower = rawUrl.lowercase(Locale.US)
                if (!lower.endsWith(".ttf") && !lower.endsWith(".otf")) continue
                urls.add(rawUrl)
            }
            if (urls.isNotEmpty()) {
                out.add(
                    ParsedManifestFontFace(
                        family = family,
                        familyLower = family.lowercase(Locale.US),
                        weightMin = wMin,
                        weightMax = wMax,
                        italic = isItalic,
                        unicodeRanges = unicodeRanges,
                        isVariable = isVariable,
                        candidateUrls = urls,
                    ),
                )
            }
        }
    }
    return out
}

internal fun shouldFallbackLegacyBaked(
    bakedBytesPresent: Boolean,
    manifestJson: String?,
    screen: String?,
    frameRelPath: String?,
): Boolean = !bakedBytesPresent && manifestJson == null && screen == null && frameRelPath == "frame.baked"

internal fun parseDevBuildNumber(
    rawExtra: Any?,
    rawStringExtra: String?,
    bundleDirName: String?,
): Long =
    (rawExtra as? Number)?.toLong()
        ?: rawStringExtra?.trim()?.toLongOrNull()
        ?: bundleDirName?.toLongOrNull()
        ?: 0L

internal fun resolveHmrLevel(rawLevel: Double): Int =
    rawLevel.toInt().takeIf { it in 0..3 } ?: 1

internal fun metricsAfterBakedCommit(
    current: BakeNativeMetrics,
    viewsCreated: Int,
    firstCommitMs: Double,
    stats: LongArray?,
): BakeNativeMetrics {
    val hostCalls = stats?.getOrNull(1) ?: 0L
    val layoutMs = (stats?.getOrNull(2) ?: 0L) / 1000.0
    return current.copy(
        bakedLoaded = true,
        viewsBeforeHermes = viewsCreated,
        firstCommitMs = firstCommitMs,
        lastLayoutMs = layoutMs,
        lastHostCalls = hostCalls,
    )
}

internal fun metricsAfterHydrate(
    current: BakeNativeMetrics,
    viewsCreatedBefore: Int,
    viewsCreatedAfter: Int,
    res: LongArray?,
    prefetchesStarted: Int,
    prefetchesClaimed: Int,
): Pair<Int, BakeNativeMetrics> {
    val hermesCreateMs = (res?.getOrNull(0) ?: 0L) / 1000.0
    val evalMs = (res?.getOrNull(1) ?: 0L) / 1000.0
    val adoptedNodes = res?.getOrNull(2) ?: 0L
    val viewsCreatedOnAdopt = viewsCreatedAfter - viewsCreatedBefore
    val updated = current.copy(
        viewsCreatedOnAdopt = viewsCreatedOnAdopt,
        adoptedNodes = adoptedNodes,
        hermesCreateMs = hermesCreateMs,
        evalMs = evalMs,
        prefetchesStarted = prefetchesStarted,
        prefetchesClaimed = prefetchesClaimed,
    )
    return viewsCreatedOnAdopt to updated
}
