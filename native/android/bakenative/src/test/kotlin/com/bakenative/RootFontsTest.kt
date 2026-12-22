package com.bakenative

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.res.AssetManager
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlin.concurrent.thread

private const val TEXT = "Order total"
private const val NEXT = "Paid in full"
private const val SHALOM = "\u05e9\u05dc\u05d5\u05dd"

/**
 * Fonts belong to a root (#564): what one root loads or closes never changes the text of another.
 *
 * App fonts stay registered for the process, so here they are always the mono file, and only Hebrew text
 * asks for a gap to be filled.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "xhdpi",
    shadows = [ShadowNativeRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RootFontsTest {
    private val sans = parityFontFile("Sans")
    private val hebrew = parityFontFile("Hebrew")
    /** Unlike the Arabic file it has Latin glyphs, so the text is drawn with it and not with a fallback. */
    private val mono = repositoryFile("examples/codex-relay/assets/fonts/GeistMono-Regular.ttf")
    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    private val activity = controller.get()
    private val window = FrameLayout(activity).also { activity.setContentView(it) }
    private val roots = ArrayList<FontRoot>()

    private fun openRoot(context: Context = activity) = FontRoot(activity, window, context).also { roots.add(it) }

    @After
    fun tearDown() {
        roots.forEach { it.close() }
        BakeNativeRootView.setDefaultFontFamily(null)
        controller.pause().stop().destroy()
        NativeCalls.reset()
    }

    /** [file] under a family name nothing else uses. */
    private fun lookAlone(file: File, text: String): TextLook {
        val family = "Alone ${file.nameWithoutExtension}"
        return openRoot().load(fontBundle(BundleFace(family, file))).show(text, family).look(text, family)
    }

    @Test
    fun theTwoFilesAndTheSystemFontGiveDifferentText() {
        for (text in listOf(TEXT, NEXT)) {
            val system = openRoot().load(fontBundle(withManifest = false)).show(text, "Missing").look(text, "Missing")
            val looks = listOf(lookAlone(sans, text), lookAlone(mono, text), system)
            for ((a, b) in listOf(looks[0] to looks[1], looks[0] to looks[2], looks[1] to looks[2])) {
                assertNotEquals(a.size, b.size)
                assertNotEquals(a.metrics, b.metrics)
                assertNotEquals(a.advances, b.advances)
                assertNotEquals(a.plainPixels, b.plainPixels)
                assertNotEquals(a.mixedPixels, b.mixedPixels)
            }
        }
    }

    @Test
    fun aRootKeepsItsFontWhenAnotherBundleLoadsTheSameFamily() {
        val expectedFirst = lookAlone(sans, TEXT)
        val expectedSecond = lookAlone(mono, TEXT)
        val first = openRoot().load(fontBundle(BundleFace("Shared", sans))).show(TEXT, "Shared")
        assertEquals(expectedFirst, first.look(TEXT, "Shared"))

        val second = openRoot().load(fontBundle(BundleFace("Shared", mono))).show(TEXT, "Shared")
        assertEquals("root 2", expectedSecond, second.look(TEXT, "Shared"))
        assertEquals("root 1 after root 2 loaded", expectedFirst, first.look(TEXT, "Shared"))
    }

    @Test
    fun aTextChangeAfterAnotherRootLoadedUsesTheRootsOwnFont() {
        val expected = lookAlone(sans, NEXT)
        val other = lookAlone(mono, NEXT)
        val first = openRoot().load(fontBundle(BundleFace("Shared", sans))).show(TEXT, "Shared")
        first.look(TEXT, "Shared")
        openRoot().load(fontBundle(BundleFace("Shared", mono))).show(TEXT, "Shared").look(TEXT, "Shared")

        val changed = first.show(NEXT, "Shared").look(NEXT, "Shared")
        assertEquals("root 1; exactly as with root 2's font: ${changed == other}", expected, changed)
    }

    @Test
    fun aRootWithoutFontsLeavesTheOthersAlone() {
        val expected = lookAlone(sans, TEXT)
        for (withManifest in listOf(false, true)) {
            val first = openRoot().load(fontBundle(BundleFace("Shared", sans))).show(TEXT, "Shared")
            openRoot().load(fontBundle(withManifest = withManifest))
            assertEquals("manifest: $withManifest", expected, first.look(TEXT, "Shared"))
            assertEquals("manifest: $withManifest", expected, first.show(TEXT, "Shared").look(TEXT, "Shared"))
        }
    }

    @Test
    fun closingOrReloadingARootLeavesTheOthersAlone() {
        val expectedFirst = lookAlone(sans, NEXT)
        val expectedSecond = lookAlone(mono, TEXT)
        val bundle = fontBundle(BundleFace("Shared", sans))
        val first = openRoot().load(bundle).show(TEXT, "Shared")
        openRoot().load(fontBundle(BundleFace("Shared", mono))).close()
        assertEquals("root 2 closed", expectedFirst, first.show(NEXT, "Shared").look(NEXT, "Shared"))

        val third = openRoot().load(fontBundle(BundleFace("Shared", mono))).show(TEXT, "Shared")
        first.load(bundle)
        assertEquals("root 1 loaded again", expectedSecond, third.look(TEXT, "Shared"))
        assertEquals("root 1 loaded again", expectedFirst, first.look(NEXT, "Shared"))
    }

    @Test
    fun theDefaultFamilyIsLookedUpInEachRootsOwnBundle() {
        BakeNativeRootView.setDefaultFontFamily("House")
        val first = openRoot().load(fontBundle(BundleFace("House", sans)))
        val second = openRoot().load(fontBundle(BundleFace("House", mono)))
        for ((name, root, file) in listOf(Triple("root 1", first, sans), Triple("root 2", second, mono))) {
            val expected = ascent(Paint().apply { typeface = Typeface.createFromFile(file) })
            val host = root.host
            assertEquals("$name: core metrics", expected, host.fontMetrics(100f, 400)[0] / 100f, 0.02f)

            val input = host.createView(VIEW_KIND_INPUT)
            host.setText(input, "", Color.BLACK, FONT_TEST_SIZE, 400, 1, 0)
            assertEquals("$name: input", expected, ascent((input as TextView).paint), 0.05f)

            val header = host.createView(VIEW_KIND_HEADER)
            host.setCustomPayload(
                header, CUSTOM_TYPE_HEADER,
                """{"title":"Inbox","largeTitle":false,"transparent":false,"hidden":false}""",
            )
            val titles = textViews(header).filter { it.text.toString() == "Inbox" }
            assertTrue("$name: the header has a title", titles.isNotEmpty())
            for (title in titles) assertEquals("$name: header", expected, ascent(title.paint), 0.05f)
        }
    }

    /** Not CSS: Chromium asks only the families in `font-family`. Kept as it is, for the root's own bundle. */
    @Test
    fun aBundleFillsMissingCharactersFromItsOwnFonts() {
        val root = openRoot().load(fontBundle(BundleFace("Latin", sans), BundleFace("Filler", hebrew)))
        fun advances(family: String) =
            root.host.measurer.runAdvances(family, SHALOM, FONT_TEST_SIZE, 400, false, true, 0)
        val expected = advances("Filler")
        assertTrue(expected.sum() > 0f)
        assertEquals(expected.toList(), advances("Latin").toList())
    }

    @Test
    fun aBundleNeverFillsMissingCharactersOfAnother() {
        openRoot().load(fontBundle(BundleFace("Latin", sans), BundleFace("Filler", hebrew)))
        val second = openRoot().load(fontBundle(BundleFace("Latin", sans)))
        val measurer = second.host.measurer
        fun measure(face: Typeface) =
            measurer.measureFace(SHALOM, FONT_TEST_SIZE, face, 0, Float.POSITIVE_INFINITY)
        val system = measure(Typeface.createFromFile(sans))
        assertNotEquals("The system font must differ from the filler", measure(Typeface.createFromFile(hebrew)), system)
        assertEquals(
            system,
            measurer.measureStyled(
                "Latin", SHALOM, FONT_TEST_SIZE, 400, false, 0, Float.POSITIVE_INFINITY, FONT_SYNTHESIS_ALL,
            ),
        )
    }

    /** CSS Fonts 4: an `@font-face` family hides an installed font with the same name. */
    @Test
    fun aBundleFontWinsOverAnAppFontWithTheSameName() {
        val expected = lookAlone(sans, TEXT)
        BakeNativeRootView.registerFont("Brand", mono)
        BakeNativeRootView.setDefaultFontFamily("Brand")
        val root = openRoot().load(fontBundle(BundleFace("Brand", sans))).show(TEXT, "Brand")
        assertEquals(expected.plainPixels, root.look(TEXT, "Brand").plainPixels)
        assertEquals(expected.mixedPixels, root.look(TEXT, "Brand").mixedPixels)
        assertEquals(
            expected.size,
            root.host.measureText(TEXT, FONT_TEST_SIZE, 400, 0, Float.POSITIVE_INFINITY),
        )
    }

    @Test
    fun anAppFontIsFoundByItsNameInEveryRoot() {
        val expected = lookAlone(mono, TEXT)
        BakeNativeRootView.registerFont("App Only", mono)
        val withoutFonts = openRoot().load(fontBundle(withManifest = false)).show(TEXT, "App Only")
        assertEquals(expected, withoutFonts.look(TEXT, "App Only"))
        val withFonts = openRoot().load(fontBundle(BundleFace("Other", sans))).show(TEXT, "App Only")
        assertEquals(expected, withFonts.look(TEXT, "App Only"))
    }

    /** No looper runs between the end of `registerFont` on another thread and the draw. */
    @Test
    fun theNextDrawSeesADefaultFontRegisteredOnAnotherThread() {
        val expected = lookAlone(mono, TEXT)
        BakeNativeRootView.setDefaultFontFamily("Late Default")
        val root = openRoot().load(fontBundle(withManifest = false)).show(TEXT, "")
        assertNotEquals(expected.plainPixels, pixels(root.plain))
        thread { BakeNativeRootView.registerFont("Late Default", mono) }.join()

        assertEquals("a text that was drawn before", expected.plainPixels, pixels(root.plain))
        val fresh = openRoot().load(fontBundle(withManifest = false)).show(TEXT, "")
        assertEquals("a new text", expected.plainPixels, pixels(fresh.plain))
        assertEquals(
            expected.size,
            root.host.measureText(TEXT, FONT_TEST_SIZE, 400, 0, Float.POSITIVE_INFINITY),
        )
    }

    @Test
    fun theNextDrawSeesANamedFontRegisteredOnAnotherThread() {
        val expected = lookAlone(mono, TEXT)
        val root = openRoot().load(fontBundle(withManifest = false)).show(TEXT, "Late Named")
        assertNotEquals(expected.plainPixels, pixels(root.plain))
        thread { BakeNativeRootView.registerFont("Late Named", mono) }.join()

        assertEquals("texts that were drawn before", expected, root.look(TEXT, "Late Named"))
        val fresh = openRoot().load(fontBundle(withManifest = false)).show(TEXT, "Late Named")
        assertEquals("new texts", expected, fresh.look(TEXT, "Late Named"))
    }

    @Test
    fun rootsOfOneBundleShareItsFaces() {
        val bundle = fontBundle(BundleFace("Shared", sans))
        val first = openRoot().load(bundle).show(TEXT, "Shared")
        val second = openRoot().load(bundle).show(TEXT, "Shared")
        assertSame(first.plain.paint.typeface, second.plain.paint.typeface)
    }

    /** Activities of one app can have different AssetManager objects for the same files. */
    @Test
    fun rootsOfOneAssetBundleShareItsFacesAcrossAssetManagers() {
        val apk = assetApk(BundleFace("Shared", sans))
        val expected = lookAlone(sans, TEXT)
        val (first, second) = List(2) {
            val assets = openAssets(apk)
            val context = object : ContextWrapper(activity) {
                override fun getAssets(): AssetManager = assets
            }
            openRoot(context).also { it.root.loadBundleFromAssets("bundle", 300f, 200f) }.show(TEXT, "Shared")
        }
        assertSame(first.plain.paint.typeface, second.plain.paint.typeface)
        assertEquals(expected, first.look(TEXT, "Shared"))
        assertEquals(expected, second.look(TEXT, "Shared"))
    }

    private fun assetApk(vararg faces: BundleFace): File {
        val apk = File.createTempFile("bake-fonts", ".apk").also { it.deleteOnExit() }
        ZipOutputStream(apk.outputStream()).use { zip ->
            fun add(path: String, bytes: ByteArray) {
                zip.putNextEntry(ZipEntry("assets/bundle/$path"))
                zip.write(bytes)
                zip.closeEntry()
            }
            add("app.hbc", byteArrayOf(0))
            add("manifest.json", fontManifest(faces.toList()).toByteArray())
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

    /** The ascent of a paint's font in em: it differs between the files by more than any rounding. */
    private fun ascent(paint: Paint): Float = -paint.fontMetrics.ascent / paint.textSize

    private fun textViews(view: View): List<TextView> = when (view) {
        is TextView -> listOf(view)
        is ViewGroup -> (0 until view.childCount).flatMap { textViews(view.getChildAt(it)) }
        else -> emptyList()
    }
}
