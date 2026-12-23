package com.bakenative

import android.graphics.Paint
import android.graphics.Typeface
import android.os.Build
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** An app may delete an old update while it runs. Its fonts must not take the default font of the next one with them. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeDeletedFontFileTest {
    @get:Rule val folder = TemporaryFolder()
    @get:Rule val core = CoreFontAnswers()

    private val repository = generateSequence(File("").absoluteFile) { it.parentFile }
        .first { File(it, "packages/core/fonts").isDirectory }
    private val regular = File(repository, "tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf")
    private val italic = File(repository, "packages/core/fonts/Geist-Italic-Variable.ttf")

    @After
    fun noDefaultFont() = BakeTypefaceCache.setDefaultFamily(null)

    private fun width(typeface: Typeface?) =
        Paint().apply { textSize = 40f; this.typeface = typeface }.measureText("Hamburgefonstiv 0123")

    /** Opens a bundle in a folder of its own, as the updates guide says, with [files] of [family]. */
    private fun open(name: String, family: String, vararg files: File): File {
        val bundle = folder.newFolder(name)
        for (file in files) BakeTypefaceCache.registerFont(family, file.copyTo(File(bundle, file.name)))
        return bundle
    }

    /** Android 9 takes one file for a family and slants it, so [italicFile] counts from Android 10 on. */
    private fun assertDefaultIs(regularFile: File, italicFile: File) {
        val italicFace = if (Build.VERSION.SDK_INT >= 29) Typeface.createFromFile(italicFile)
        else Typeface.create(Typeface.createFromFile(regularFile), 400, true)
        assertEquals("regular", width(Typeface.createFromFile(regularFile)), width(BakeTypefaceCache.get(400)), 0f)
        assertEquals("italic", width(italicFace), width(BakeTypefaceCache.get(400, italic = true)), 0f)
    }

    @Test
    fun theThreeFontsAreToldApartByTheirWidth() {
        val widths = listOf(width(Typeface.DEFAULT), width(Typeface.createFromFile(regular)), width(Typeface.createFromFile(italic)))
        assertEquals("$widths", 3, widths.toSet().size)
    }

    @Test
    fun theNextUpdateKeepsItsDefaultFontWhenTheOldOneIsDeleted() {
        BakeTypefaceCache.setDefaultFamily("Deleted Update")
        val first = open("update-1", "Deleted Update", regular, italic)
        assertDefaultIs(regular, italic)
        assertTrue("SETUP: not deleted", first.deleteRecursively())
        open("update-2", "Deleted Update", regular, italic)
        assertNotEquals("the system font", width(Typeface.DEFAULT), width(BakeTypefaceCache.get(400)))
        assertDefaultIs(regular, italic)
    }

    /** The deleted file is of another family, which is only a fallback of the default font. */
    @Test
    fun theDefaultFontKeepsItsItalicFileWhenAFallbackFontIsDeleted() {
        BakeTypefaceCache.setDefaultFamily("Kept Default")
        val other = open("other", "Deleted Fallback", regular)
        open("kept", "Kept Default", regular, italic)
        assertDefaultIs(regular, italic)
        assertTrue("SETUP: not deleted", other.deleteRecursively())
        // Naming the same family again makes nothing new, so another one comes first.
        BakeTypefaceCache.setDefaultFamily(null)
        BakeTypefaceCache.setDefaultFamily("Kept Default")
        assertDefaultIs(regular, italic)
    }
}
