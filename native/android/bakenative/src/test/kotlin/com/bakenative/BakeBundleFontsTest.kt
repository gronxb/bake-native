package com.bakenative

import android.content.Context
import android.content.res.Configuration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.lang.ref.WeakReference

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeBundleFontsTest {
    @get:Rule val folder = TemporaryFolder()

    private val table = BakeBundleFontsTable()

    /** What `bake build` writes for one font: a face, and the hash of its file. */
    private fun manifest(hash: String = "aa", vararg urls: String = arrayOf("fonts/a.ttf")): String {
        val sources = urls.joinToString(",") { """{"url":"$it"}""" }
        return """{"files":{"fonts/a.ttf":"$hash"},""" +
            """"fonts":[{"family":"Brand","weight":"400","style":"normal","css":"","sources":[$sources]}]}"""
    }

    private fun bundle(name: String, manifest: String?, vararg files: String = arrayOf("fonts/a.ttf")): File {
        val dir = folder.newFolder(name)
        File(dir, "fonts").mkdir()
        for (file in files) File(dir, file).writeText("font")
        manifest?.let { File(dir, "manifest.json").writeText(it) }
        return dir
    }

    private fun open(dir: File) = table.open(BakeFontDirectory(dir))

    @Test
    fun oneBundleHasOneSet() {
        val dir = bundle("a", manifest())
        val fonts = open(dir)
        assertSame(fonts, open(dir))
        assertSame("another spelling of the path", fonts, open(File(dir, "../a")))
        assertNotSame("the same manifest elsewhere", fonts, open(bundle("b", manifest())))
        assertEquals(listOf("Brand"), fonts.rules.map { it.family })
        assertEquals(File(dir, "fonts/a.ttf"), fonts.rules.single().file)
    }

    @Test
    fun aFontReplacedInPlaceGivesANewSet() {
        val dir = bundle("a", manifest(hash = "aa"))
        val before = open(dir)
        File(dir, "manifest.json").writeText(manifest(hash = "bb"))
        assertNotSame(before, open(dir))
    }

    @Test
    fun aDirectoryUsesTheFirstFileThatExists() {
        val dir = bundle("a", manifest("aa", "fonts/none.ttf", "fonts/a.ttf"))
        assertEquals(File(dir, "fonts/a.ttf"), open(dir).rules.single().file)
    }

    /** A root can have both a directory and an asset prefix. */
    @Test
    fun aDirectoryWithoutAManifestUsesTheOneInTheAssets() {
        val assets = object : BakeFontSource {
            override val location = "assets"
            override fun manifest(): String = this@BakeBundleFontsTest.manifest()
            override fun rule(entry: ParsedManifestFontFace): BakeFontFaceRule? = error("files come from the directory")
        }
        val without = bundle("without", manifest = null)
        assertEquals(File(without, "fonts/a.ttf"), table.open(BakeFontDirectory(without, assets)).rules.single().file)
        val own = bundle("own", "{}")
        assertEquals(emptyList<BakeFontFaceRule>(), table.open(BakeFontDirectory(own, assets)).rules)
    }

    @Test
    fun aFileThatArrivesLaterIsFound() {
        val dir = bundle("a", manifest(), files = emptyArray())
        assertEquals(emptyList<BakeFontFaceRule>(), open(dir).rules)
        File(dir, "fonts/a.ttf").writeText("font")
        assertEquals(File(dir, "fonts/a.ttf"), open(dir).rules.single().file)
    }

    @Test
    fun aBundleWithoutFontsHasNoRules() {
        for ((name, manifest) in listOf("none" to null, "blank" to " ", "broken" to "{", "empty" to "{}")) {
            assertEquals(name, emptyList<BakeFontFaceRule>(), open(bundle(name, manifest)).rules)
        }
    }

    /** Activities of one app can have different AssetManager objects for the same files. */
    @Test
    fun anAssetBundleHasOneSetForAllAssetManagersOfTheApp() {
        val app = RuntimeEnvironment.getApplication()
        val other = app.createConfigurationContext(Configuration().apply { fontScale = 2f; densityDpi = 640 })
        assertNotSame(app.assets, other.assets)
        fun source(context: Context, prefix: String = "app"): BakeFontSource {
            // Robolectric has no package path. In an app it is the same for all contexts.
            val assets = BakeFontAssets(context.assets, "/data/app/base.apk", prefix)
            // The test APK has no bundle: only the manifest is given.
            return object : BakeFontSource by assets {
                override fun manifest(): String = this@BakeBundleFontsTest.manifest("aa", "fonts/a.ttf", "fonts/b.ttf")
            }
        }
        val fonts = table.open(source(app))
        assertSame(fonts, table.open(source(other)))
        assertNotSame("another prefix", fonts, table.open(source(app, "admin")))
        val rule = fonts.rules.single()
        assertEquals("app/fonts/a.ttf", rule.assetPath)
        assertSame(app.assets, rule.assets)
    }

    @Test
    fun aSetStaysWhileItIsUsedAndGoesAfterIt() {
        val kept = open(bundle("kept", manifest()))
        val released = openAndDrop(bundle("released", manifest()))
        var tries = 0
        while (released.get() != null && tries++ < 100) {
            System.gc()
            Thread.sleep(20)
        }
        assertEquals("the released set", null, released.get())
        assertEquals(1, table.liveCount)
        assertSame(kept, open(File(folder.root, "kept")))
    }

    private fun openAndDrop(dir: File) = WeakReference(open(dir))
}
