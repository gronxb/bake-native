package com.bakenative

import org.robolectric.RuntimeEnvironment

/**
 * Empties the caches in which ICU keeps something for every locale it was asked for: the formats, the symbols and the
 * names. They have no limit, and each API level has its own. An app asks for a few locales; `theDigitsAreNothingButDigits`
 * asks for about 50,000 on each of six levels, which filled about 600 MB and left too little for the tests after it.
 */
internal fun emptyIcuCaches() {
    fun <T> find(what: String, look: () -> T): T = try {
        look()
    } catch (e: ReflectiveOperationException) {
        throw AssertionError("API ${RuntimeEnvironment.getApiLevel()}: ICU has no $what. Find its new place, or the caches fill the heap of all tests.", e)
    }
    fun static(name: String, field: String): Any = find("$name.$field") {
        Class.forName(name).getDeclaredField(field).apply { isAccessible = true }.get(null)!!
    }
    val clear = find("ICUService.clearCaches()") { Class.forName("android.icu.impl.ICUService").getDeclaredMethod("clearCaches").apply { isAccessible = true } }
    val map = find("SoftCache.map") { Class.forName("android.icu.impl.SoftCache").getDeclaredField("map").apply { isAccessible = true } }
    clear.invoke(static("android.icu.text.NumberFormatServiceShim", "service"))
    for (cache in listOf(static("android.icu.text.DecimalFormatSymbols", "cachedLocaleData"), static("android.icu.util.ULocale", "nameCache"))) {
        (map.get(cache) as MutableMap<*, *>).clear()
    }
}
