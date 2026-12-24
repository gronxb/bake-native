package com.bakenative

import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.LocaleList
import android.util.Log
import android.view.View

/** The property an embedding app gives the language with, as `setLocale` names it. */
private const val HOST_PROPERTY = "BakeNativeRootView.language"

/** What a root knows about its language. `bake-core` decides (`bake_core::locale`); this carries. */
internal class RootLocale {
    /** The language of the embedding app, or null. */
    var given: String? = null
    /** From the language of the open screen, never from the device. */
    var rtl = false
    var opened = false
}

/**
 * The user's languages for a root: the ones of its own context where the embedding app changed them
 * for it, else the system's. The context of an untouched app is not used itself, because Android
 * moves the first language that the app has resources for to the front of that list.
 */
internal fun <T> systemLanguages(root: T, application: T, system: T): T = if (root != application) root else system

/**
 * The saved choices this process has read. A choice counts from the next launch on, so every root
 * of one launch opens in the same language.
 */
internal class SavedLocales(private val read: (String) -> String?) {
    private val seen = HashMap<String, String?>()

    @Synchronized
    fun get(key: String): String? {
        // Not `getOrPut`: "no choice" (null) is an answer to keep too.
        if (!seen.containsKey(key)) seen[key] = read(key)
        return seen[key]
    }
}

private fun localePrefs(context: Context) = context.getSharedPreferences("bakenative.locale", Context.MODE_PRIVATE)

@Volatile private var savedLocales: SavedLocales? = null

private fun savedLocale(context: Context, key: String): String? {
    val app = context.applicationContext ?: context
    val saved = savedLocales
        ?: SavedLocales { name -> runCatching { localePrefs(app).getString(name, null) }.getOrNull() }.also { savedLocales = it }
    return saved.get(key)
}

private fun saveLocale(context: Context, key: String, tag: String) {
    runCatching {
        val editor = localePrefs(context).edit()
        if (tag.isEmpty()) editor.remove(key) else editor.putString(key, tag)
        editor.commit()
    }
}

/**
 * `nativeResolveScreen` with this root's languages; its answer is given to the document and to JS.
 * Null without a bundle's answer, and for a root that is closed: then nothing is read either.
 */
internal fun BakeNativeRootView.resolveScreenAndLocale(
    handle: Long,
    manifestJson: String?,
    screen: String?,
    savedGroup: String?,
    paramsJson: String?,
): Array<String?>? {
    if (handle == 0L || handle != nativeHandle) return null
    val key = manifestJson?.let { nativeSavedLocaleKey(it) }
    val application = context.applicationContext ?: context
    val languages = systemLanguages(
        root = context.resources.configuration.locales,
        application = application.resources.configuration.locales,
        system = LocaleList.getDefault(),
    )
    val resolved = nativeResolveScreen(
        manifestJson, screen, savedGroup, paramsJson,
        locale.given, key?.let { savedLocale(context, it) }, languages.toLanguageTags(),
    ) ?: return null
    locale.opened = true
    locale.rtl = resolved[5] == "rtl"
    host.onSaveLocale = { tag -> if (key != null) saveLocale(context, key, tag) }
    jniSetLocale(
        handle, resolved[4], locale.rtl, resolved[6], resolved[7],
        if (locale.given != null) HOST_PROPERTY else null, key != null,
    )
    syncLayoutDirection()
    syncEnvironmentFromContext()
    return resolved
}

/** Android's own controls in this root follow the language of the screen as its layout does. */
internal fun BakeNativeRootView.syncLayoutDirection() {
    layoutDirection = if (locale.rtl) View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR
}

internal fun BakeNativeRootView.warnIfLanguageIsLate() {
    if (!locale.opened || (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) == 0) return
    Log.w("BakeNative", "$HOST_PROPERTY was set after the bundle opened. The open screen keeps its language.")
}
