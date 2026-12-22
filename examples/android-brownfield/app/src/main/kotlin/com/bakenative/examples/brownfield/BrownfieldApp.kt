package com.bakenative.examples.brownfield

import android.app.Activity
import android.app.Application
import android.app.UiModeManager
import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.os.Bundle
import org.json.JSONArray
import org.json.JSONObject

/** The catalog's bundle folders (examples/brownfield-catalog.ts RENDERER). */
enum class Renderer(val folder: String, val label: String) {
    REACT("react", "React"),
    OCTANE("octane", "Octane");

    companion object {
        fun fromFolder(folder: String?): Renderer =
            entries.firstOrNull { it.folder.equals(folder, ignoreCase = true) } ?: OCTANE
    }
}

/** One launch preset for a multi-screen catalog row (from `examples.json`). */
data class ScreenPreset(
    val title: String,
    val subtitle: String = "",
    val screen: String = "",
    val params: Map<String, String> = emptyMap(),
    val holdHydration: Boolean = false,
)

/**
 * One row of a tab's generated catalog (`assets/<renderer>/examples.json`), produced from
 * `examples/brownfield-catalog.json` via `examples/brownfield-catalog.ts`.
 */
data class Example(
    val name: String,
    val title: String,
    val subtitle: String,
    val edgeToEdge: Boolean = false,
    val section: String = "screen",
    val bundle: String = name,
    val promo: Boolean = false,
    val gallery: Boolean = false,
    val nativeModules: Boolean = false,
    val pushNotifications: Boolean = false,
    val haptics: Boolean = false,
    val imageAttachments: Boolean = false,
    val perFragmentHeader: Boolean = false,
    val screenPresets: List<ScreenPreset> = emptyList(),
    val renderer: Renderer = Renderer.OCTANE,
    val category: String = "",
    val categoryOrder: Int = 0,
    val group: String = name,
) {
    /** Asset folder inside the APK (`<renderer>/<bundle>`). */
    val assetDir: String get() = "${renderer.folder}/$bundle"

    /** Tab-qualified launch reference (`<renderer>/<name>`). */
    val ref: String get() = "${renderer.folder}/$name"
}

class BrownfieldApp : Application() {
    override fun onCreate() {
        super.onCreate()
        reportNonSdkCalls()
        Settings.init(this)
        installDeveloperTools()
        Settings.applyAppearance(this)
        com.bakenative.BakeNativeCustomViewRegistry.register("ArrangementView") { ctx ->
            bakenative.app.arrangement.ArrangementView(ctx)
        }
        com.bakenative.BakeNativeCustomViewRegistry.register("EnrichedMarkdown") { ctx ->
            bakenative.app.enrichedmarkdown.EnrichedMarkdownView(ctx)
        }
        registerActivityLifecycleCallbacks(object : ActivityLifecycleCallbacks {
            override fun onActivityPostCreated(activity: Activity, savedInstanceState: Bundle?) {
                if (activity is ExampleActivity || activity is PlainHostActivity) return
                if (activity is FittedWindowActivity && Build.VERSION.SDK_INT < 35) return
                val content = activity.findViewById<android.view.View>(android.R.id.content) ?: return
                content.setOnApplyWindowInsetsListener { v, insets ->
                    if (Build.VERSION.SDK_INT >= 30) {
                        val bars = insets.getInsets(
                            android.view.WindowInsets.Type.systemBars() or
                                android.view.WindowInsets.Type.displayCutout()
                        )
                        v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                        insets.inset(bars.left, bars.top, bars.right, bars.bottom)
                    } else {
                        @Suppress("DEPRECATION")
                        val cutout = insets.displayCutout
                        @Suppress("DEPRECATION")
                        val top = maxOf(insets.systemWindowInsetTop, cutout?.safeInsetTop ?: 0)
                        @Suppress("DEPRECATION")
                        val right = maxOf(insets.systemWindowInsetRight, cutout?.safeInsetRight ?: 0)
                        @Suppress("DEPRECATION")
                        val bottom = maxOf(insets.systemWindowInsetBottom, cutout?.safeInsetBottom ?: 0)
                        @Suppress("DEPRECATION")
                        val left = maxOf(insets.systemWindowInsetLeft, cutout?.safeInsetLeft ?: 0)
                        v.setPadding(left, top, right, bottom)
                        @Suppress("DEPRECATION")
                        insets.replaceSystemWindowInsets(0, 0, 0, 0)
                    }
                }
                content.requestApplyInsets()
            }
            override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {
                if (activity is ExampleActivity) {
                    HostDialogTour.startIfAsked(activity)
                    DrawLog.startIfAsked(activity)
                }
            }
            override fun onActivityStarted(activity: Activity) {}
            override fun onActivityResumed(activity: Activity) {}
            override fun onActivityPaused(activity: Activity) {}
            override fun onActivityStopped(activity: Activity) {}
            override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
            override fun onActivityDestroyed(activity: Activity) {}
        })
    }

    /**
     * Test switch: `adb shell settings put global bakenative_non_sdk 1`, then restart the app. Logs every
     * use of a hidden Android method that StrictMode reports, with its stack.
     */
    private fun reportNonSdkCalls() {
        if (android.provider.Settings.Global.getInt(contentResolver, "bakenative_non_sdk", 0) != 1) return
        android.util.Log.i("BakeNonSdk", "reporting is on")
        android.os.StrictMode.setVmPolicy(
            android.os.StrictMode.VmPolicy.Builder()
                .detectNonSdkApiUsage()
                .penaltyLog()
                .penaltyListener({ it.run() }) { android.util.Log.w("BakeNonSdk", "hidden method used", it) }
                .build()
        )
    }

    companion object {
        @Volatile
        var noTransitions: Boolean = false

        @Volatile
        var noPrewarm: Boolean = false

        /** Every row of a tab's generated catalog, in catalog order. */
        fun catalog(context: Context, renderer: Renderer): List<Example> {
            val text = runCatching {
                context.assets.open("${renderer.folder}/examples.json").bufferedReader().use { it.readText() }
            }.getOrNull() ?: return emptyList()
            val array = JSONArray(text)
            return (0 until array.length()).map { array.getJSONObject(it) }.map { o ->
                Example(
                    name = o.getString("name"),
                    category = o.getString("category"),
                    categoryOrder = o.getInt("categoryOrder"),
                    group = o.getString("group"),
                    title = o.getString("title"),
                    subtitle = o.getString("subtitle"),
                    edgeToEdge = o.optBoolean("edgeToEdge", false),
                    section = o.optString("section", "screen"),
                    bundle = o.optString("bundle", o.getString("name")),
                    promo = o.optBoolean("promo", false),
                    gallery = o.optBoolean("gallery", false),
                    nativeModules = o.optBoolean("nativeModules", false),
                    pushNotifications = o.optBoolean("pushNotifications", false),
                    haptics = o.optBoolean("haptics", false),
                    imageAttachments = o.optBoolean("imageAttachments", false),
                    perFragmentHeader = o.optBoolean("perFragmentHeader", false),
                    screenPresets = parseScreenPresets(o.optJSONArray("screenPresets")),
                    renderer = renderer,
                )
            }
        }

        fun parseScreenPresets(arr: JSONArray?): List<ScreenPreset> {
            if (arr == null || arr.length() == 0) return emptyList()
            return (0 until arr.length()).mapNotNull { i ->
                val obj = arr.optJSONObject(i) ?: return@mapNotNull null
                val title = obj.optString("title", "").takeIf { it.isNotBlank() } ?: return@mapNotNull null
                val params = mutableMapOf<String, String>()
                obj.optJSONObject("params")?.let { po ->
                    val keys = po.keys()
                    while (keys.hasNext()) {
                        val k = keys.next()
                        if (k.isNotEmpty() && !po.isNull(k)) {
                            params[k] = po.optString(k, "")
                        }
                    }
                }
                ScreenPreset(
                    title = title,
                    subtitle = obj.optString("subtitle", ""),
                    screen = obj.optString("screen", ""),
                    params = params,
                    holdHydration = obj.optBoolean("holdHydration", false),
                )
            }
        }

        /** Every tab's rows combined. */
        fun catalog(context: Context): List<Example> = Renderer.entries.flatMap { catalog(context, it) }

        /** A tab's whole screens (`section == "screen"`). */
        fun examples(context: Context, renderer: Renderer): List<Example> =
            catalog(context, renderer).filter { it.section == "screen" }

        /** A tab's embedded demos (`section == "embedded"`). */
        fun embedded(context: Context, renderer: Renderer): List<Example> =
            catalog(context, renderer).filter { it.section == "embedded" }

        /** The catalog screen entry backing the Native Modules verification tab. */
        fun nativeModulesEntry(context: Context): Example? =
            catalog(context).firstOrNull { it.nativeModules }

        /**
         * Find a row by launch ref (`--es open <name>` or `--es open <renderer>/<name>`).
         * Bare names check the Octane tab first, then React.
         */
        fun find(context: Context, ref: String): Example? {
            val all = catalog(context)
            val slash = ref.indexOf('/')
            if (slash > 0) {
                return all.firstOrNull { it.ref == ref }
            }
            return all.sortedBy { if (it.renderer == Renderer.OCTANE) 0 else 1 }
                .firstOrNull { it.name == ref }
        }

        /** The commit hash `make.ts` recorded in `build.json`. */
        fun buildCommit(context: Context): String {
            for (r in listOf(Renderer.OCTANE, Renderer.REACT)) {
                val c = runCatching {
                    JSONObject(
                        context.assets.open("${r.folder}/build.json").bufferedReader().use { it.readText() }
                    ).getString("commit")
                }.getOrNull()
                if (!c.isNullOrBlank()) return c
            }
            return "local"
        }
    }
}

/**
 * Developer settings persisted in SharedPreferences.
 * Every debug overlay and outline defaults to OFF so screens render cleanly out of the box.
 */
object Settings {
    private lateinit var prefs: SharedPreferences

    fun init(context: Context) {
        prefs = context.getSharedPreferences("developer", Context.MODE_PRIVATE)
    }

    /** Optional Signal Engine debug metrics strip on non-promo screens (OFF by default). */
    var perfMonitor: Boolean
        get() = prefs.getBoolean("perfMonitor", false)
        set(v) = prefs.edit().putBoolean("perfMonitor", v).apply()

    /** 0 = Follow system, 1 = Light, 2 = Dark. */
    var appearance: Int
        get() = prefs.getInt("appearance", 0)
        set(v) = prefs.edit().putInt("appearance", v).apply()

    /** Dashed border + renderer label over embedded Signal Engine views (OFF by default). */
    var outline: Boolean
        get() = prefs.getBoolean("outline", false)
        set(v) = prefs.edit().putBoolean("outline", v).apply()

    fun reset(context: Context) {
        prefs.edit().clear().apply()
        applyAppearance(context)
    }

    fun applyAppearance(context: Context) {
        if (Build.VERSION.SDK_INT < 31) return
        val ui = context.getSystemService(UiModeManager::class.java) ?: return
        ui.setApplicationNightMode(
            when (appearance) {
                1 -> UiModeManager.MODE_NIGHT_NO
                2 -> UiModeManager.MODE_NIGHT_YES
                else -> UiModeManager.MODE_NIGHT_AUTO
            }
        )
    }
}
