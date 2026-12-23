package com.bakenative

import android.app.Application
import android.content.res.Resources
import android.graphics.Color
import android.util.TypedValue
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.w3c.dom.Element
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory

/**
 * The system theme under the app template's theme and the Brownfield app's, read from their XML and
 * looked up in the Android version's own resources. Android ignores a parent that it does not have:
 * the app still starts, without the system's background and text colours.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class)
class AppThemeParentTest {
    private val resources: Resources = RuntimeEnvironment.getApplication().resources

    /** The parents in one app's res folder; the first of [folders] that has a style decides. */
    private fun systemParent(app: App, folders: List<String>): String {
        var name = app.theme
        while (true) {
            val parent = folders.firstNotNullOfOrNull { styles(File(app.res, "$it/themes.xml"))[name] }
                ?: error("${app.res}: no style $name in $folders")
            if (parent.startsWith(SYSTEM)) return parent.removePrefix(SYSTEM)
            name = parent.removePrefix("@style/")
        }
    }

    private fun styles(file: File): Map<String, String> {
        if (!file.exists()) return emptyMap()
        val found = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file).getElementsByTagName("style")
        return (0 until found.length).map { found.item(it) as Element }
            .associate { it.getAttribute("name") to it.getAttribute("parent") }
    }

    private fun systemTheme(name: String): Resources.Theme {
        val id = resources.getIdentifier(name, "style", "android")
        assertNotEquals("Android ${android.os.Build.VERSION.SDK_INT} has no $name", 0, id)
        return resources.newTheme().apply { applyStyle(id, true) }
    }

    private fun Resources.Theme.value(attribute: Int): TypedValue =
        TypedValue().also { assertTrue("no value for $attribute", resolveAttribute(attribute, it, true)) }

    private fun Resources.Theme.color(attribute: Int): Int {
        val value = value(attribute)
        return if (value.type in TypedValue.TYPE_FIRST_COLOR_INT..TypedValue.TYPE_LAST_COLOR_INT) {
            value.data
        } else {
            resources.getColorStateList(value.resourceId, this).defaultColor
        }
    }

    private fun check(folders: List<String>, dark: Boolean) {
        for (app in APPS) {
            val theme = systemTheme(systemParent(app, folders))
            val background = Color.luminance(theme.color(android.R.attr.colorBackground))
            val text = Color.luminance(theme.color(android.R.attr.textColorPrimary))
            assertEquals("${app.theme}: dark background ($background)", dark, background < 0.2f)
            assertEquals("${app.theme}: light text ($text)", dark, text > 0.5f)
        }
    }

    /** Every public attribute has the value it has in the system's own day and night theme. */
    private fun checkLikeDayNight(folders: List<String>) {
        val expected = systemTheme("Theme.DeviceDefault.DayNight")
        val attributes = android.R.attr::class.java.fields.map { it.name to it.getInt(null) }
        for (app in APPS) {
            val theme = systemTheme(systemParent(app, folders))
            var compared = 0
            for ((name, attribute) in attributes) {
                val want = TypedValue()
                val got = TypedValue()
                val has = expected.resolveAttribute(attribute, want, true)
                assertEquals("${app.theme}: $name", has, theme.resolveAttribute(attribute, got, true))
                if (!has) continue
                compared++
                assertEquals("${app.theme}: $name", listOf(want.type, want.data, want.resourceId), listOf(got.type, got.data, got.resourceId))
            }
            assertTrue("compared only $compared", compared > 100)
        }
    }

    @Test
    @Config(sdk = [28], qualifiers = "notnight")
    fun android9HasTheLightTheme() = check(listOf("values"), dark = false)

    @Test
    @Config(sdk = [28], qualifiers = "night")
    fun android9HasTheDarkTheme() = check(listOf("values-night", "values"), dark = true)

    @Test
    @Config(sdk = [29, 34], qualifiers = "notnight")
    fun fromAndroid10TheDayLooksLikeDayNight() = checkLikeDayNight(listOf("values"))

    @Test
    @Config(sdk = [29, 34], qualifiers = "night")
    fun fromAndroid10TheNightLooksLikeDayNight() = checkLikeDayNight(listOf("values-night", "values"))

    private class App(val theme: String, val res: File)

    private companion object {
        const val SYSTEM = "@android:style/"
        val APPS = listOf(
            App("Theme.App", File("../../../packages/create-bake-app/templates/base/android/app/src/main/res")),
            App("Theme.Brownfield", File("../../../examples/android-brownfield/app/src/main/res")),
        )
    }
}
