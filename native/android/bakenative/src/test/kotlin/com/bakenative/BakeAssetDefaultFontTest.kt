package com.bakenative

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ApplicationInfo
import android.content.res.AssetManager
import android.os.Build
import android.widget.FrameLayout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLog
import java.io.File
import java.util.concurrent.atomic.AtomicInteger
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

private const val TEXT = "WiWiWi"
private const val SHALOM = "\u05e9\u05dc\u05d5\u05dd"

/**
 * `setDefaultFontFamily` with a font of a bundle that ships in the APK (#659): the text looks as with the same bundle
 * in a folder. Fonts are kept by family name and path for the process, so each bundle here has names of its own.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "xhdpi",
    shadows = [ShadowNativeRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeAssetDefaultFontTest {
    private val regular = parityFontFile("Sans")
    private val bold = repositoryFile("examples/codex-relay/assets/fonts/Geist-Bold.ttf")
    private val hebrew = parityFontFile("Hebrew")
    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    private val activity = controller.get()
    private val window = FrameLayout(activity).also { activity.setContentView(it) }
    private val roots = ArrayList<FontRoot>()

    @After
    fun tearDown() {
        roots.forEach { it.close() }
        BakeNativeRootView.setDefaultFontFamily(null)
        controller.pause().stop().destroy()
        NativeCalls.reset()
    }

    private enum class Place { FOLDER, ASSETS }
    private enum class Order { DEFAULT_FIRST, BUNDLE_FIRST }

    private fun newFamily() = "Brand ${number.incrementAndGet()}"

    private fun openRoot(context: Context = activity) = FontRoot(activity, window, context).also { roots.add(it) }

    private fun faces(family: String, withBold: Boolean) =
        listOf(BundleFace(family, regular)) + if (withBold) listOf(BundleFace(family, bold, weight = 700)) else emptyList()

    private fun open(place: Place, family: String, withBold: Boolean = false) = open(place, faces(family, withBold))

    private fun open(place: Place, faces: List<BundleFace>): FontRoot {
        if (place == Place.FOLDER) return openRoot().load(fontBundle(*faces.toTypedArray()))
        val prefix = "bundle-${number.incrementAndGet()}"
        val assets = openAssets(assetApk(prefix, faces))
        val context = object : ContextWrapper(activity) {
            override fun getAssets(): AssetManager = assets
        }
        return openRoot(context).also { it.root.loadBundleFromAssets(prefix, 300f, 200f) }
    }

    /** What a text looks like that names [css], or no font, with the bundle's font as the default family. */
    private fun look(place: Place, order: Order, css: Boolean, weight: Int = 400, withBold: Boolean = false): TextLook {
        val family = newFamily()
        if (order == Order.DEFAULT_FIRST) BakeNativeRootView.setDefaultFontFamily(family)
        val root = open(place, family, withBold)
        if (order == Order.BUNDLE_FIRST) BakeNativeRootView.setDefaultFontFamily(family)
        val name = if (css) family else ""
        return root.show(TEXT, name, weight).look(TEXT, name, weight).also { BakeNativeRootView.setDefaultFontFamily(null) }
    }

    private fun systemLook(weight: Int = 400) =
        openRoot().load(fontBundle(withManifest = false)).show(TEXT, "", weight).look(TEXT, "", weight)

    private fun assertAssetsLookLikeAFolder(css: Boolean, weight: Int = 400, withBold: Boolean = false) {
        for (order in Order.entries) {
            val folder = look(Place.FOLDER, order, css, weight, withBold)
            assertNotEquals("SETUP: $order, the folder gives the system font", systemLook(weight).size, folder.size)
            assertEquals("$order", folder, look(Place.ASSETS, order, css, weight, withBold))
        }
    }

    /** Without it a red test could mean that the assets of the test cannot be read. */
    @Test
    fun cssFindsTheFontInTheAssetsWithoutADefaultFamily() {
        val (folder, assets) = listOf(Place.FOLDER, Place.ASSETS).map { place ->
            val family = newFamily()
            open(place, family).show(TEXT, family).look(TEXT, family)
        }
        assertNotEquals(systemLook().size, folder.size)
        assertEquals(folder, assets)
    }

    @Test
    fun aTextWithoutAFontFamilyUsesTheDefaultFontOfTheAssets() = assertAssetsLookLikeAFolder(css = false)

    @Test
    fun aTextThatNamesTheDefaultFamilyUsesTheFontOfTheAssets() = assertAssetsLookLikeAFolder(css = true)

    @Test
    fun boldTextInTheDefaultFontOfTheAssetsLooksLikeAFolder() =
        assertAssetsLookLikeAFolder(css = false, weight = 700, withBold = true)

    /** Android 9 takes one file for the default family and makes the bold one from it, also for a folder. */
    @Test
    fun boldTextInTheDefaultFontUsesTheBoldFileOfTheAssets() {
        assumeTrue(Build.VERSION.SDK_INT >= 29)
        val family = newFamily()
        val expected = openRoot().load(fontBundle(BundleFace(family, bold, weight = 700)))
            .show(TEXT, family, 700).look(TEXT, family, 700)
        val found = look(Place.ASSETS, Order.BUNDLE_FIRST, css = false, weight = 700, withBold = true)
        assertEquals(expected.size, found.size)
        assertEquals(expected.advances, found.advances)
        assertEquals(expected.plainPixels, found.plainPixels)
    }

    /** From Android 10 on, as for a folder. The assets come first, because every fallback font stays for the process. */
    @Test
    fun aFontOfTheAssetsFillsMissingCharactersAsInAFolder() {
        assumeTrue(Build.VERSION.SDK_INT >= 29)
        fun FontRoot.advances(family: String) = show(SHALOM, family).look(SHALOM, family).advances
        val alone = newFamily()
        val unfilled = open(Place.ASSETS, alone).advances(alone)
        val looks = listOf(Place.ASSETS, Place.FOLDER).map { place ->
            val latin = newFamily()
            val filler = newFamily()
            val root = open(place, listOf(BundleFace(latin, regular), BundleFace(filler, hebrew)))
            val filled = root.advances(filler)
            assertNotEquals("SETUP: $place, the system font looks like the filler", unfilled, filled)
            assertEquals("$place", filled, root.advances(latin))
            root.show(SHALOM, latin).look(SHALOM, latin)
        }
        assertEquals(looks[1], looks[0])
    }

    /** CSS compares names without case, the default family does not. */
    @Test
    fun aDefaultFamilyWithoutAFontLeavesCssAlone() {
        for (place in Place.entries) {
            val family = newFamily()
            val root = open(place, family)
            val expected = root.show(TEXT, family).look(TEXT, family)
            assertNotEquals("SETUP: $place", systemLook().size, expected.size)
            BakeNativeRootView.setDefaultFontFamily(family.uppercase())
            assertEquals("$place", expected, open(place, family).show(TEXT, family).look(TEXT, family))
            BakeNativeRootView.setDefaultFontFamily(null)
        }
    }

    @Test
    fun aDevelopmentBuildNamesAMissingDefaultFamilyOnce() {
        val info = activity.applicationInfo
        val flags = info.flags
        fun warnings(debuggable: Boolean): Int {
            info.flags = if (debuggable) flags or ApplicationInfo.FLAG_DEBUGGABLE else flags and ApplicationInfo.FLAG_DEBUGGABLE.inv()
            val missing = newFamily()
            BakeNativeRootView.setDefaultFontFamily(missing)
            repeat(2) { systemLook(400); systemLook(700) }
            return ShadowLog.getLogs().count { "\"$missing\"" in it.msg.orEmpty() }
        }
        try {
            assertEquals("development", 1, warnings(debuggable = true))
            assertEquals("release", 0, warnings(debuggable = false))
        } finally {
            info.flags = flags
        }
    }

    private fun assetApk(prefix: String, faces: List<BundleFace>): File {
        val apk = File.createTempFile("bake-fonts", ".apk").also { it.deleteOnExit() }
        ZipOutputStream(apk.outputStream()).use { zip ->
            fun add(path: String, bytes: ByteArray) {
                zip.putNextEntry(ZipEntry("assets/$prefix/$path"))
                zip.write(bytes)
                zip.closeEntry()
            }
            add("app.hbc", byteArrayOf(0))
            add("manifest.json", fontManifest(faces).toByteArray())
            for (face in faces) add("fonts/${face.file.name}", face.file.readBytes())
        }
        return apk
    }

    private fun openAssets(apk: File): AssetManager {
        val assets = AssetManager::class.java.getDeclaredConstructor().apply { isAccessible = true }.newInstance()
        val cookie = AssetManager::class.java.getMethod("addAssetPath", String::class.java).invoke(assets, apk.path)
        check(cookie != 0) { "$apk is not readable as an APK" }
        return assets
    }

    private companion object {
        val number = AtomicInteger()
    }
}
