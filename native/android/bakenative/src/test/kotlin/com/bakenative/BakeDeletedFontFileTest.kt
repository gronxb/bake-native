package com.bakenative

import android.graphics.Paint
import android.graphics.Typeface
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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

    private fun assertDefaultIs(regularFile: File, italicFile: File) {
        assertEquals("regular", width(Typeface.createFromFile(regularFile)), width(BakeTypefaceCache.get(400)), 0f)
        assertEquals("italic", width(Typeface.createFromFile(italicFile)), width(BakeTypefaceCache.get(400, italic = true)), 0f)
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

    @Test
    fun aFamilyWithoutAnItalicFileSlantsTheRegularOne() {
        BakeTypefaceCache.setDefaultFamily("No Italic")
        open("no-italic", "No Italic", regular)
        assertDefaultIs(regular, regular)
        assertTrue("slanted", BakeTypefaceCache.get(400, italic = true).isItalic)
        assertFalse("upright", BakeTypefaceCache.get(400).isItalic)
    }

    /** Deletes [gone] of a family of two files: first with nothing drawn yet, then with the family set up again. */
    private fun deleteOne(name: String, gone: File, left: File) {
        BakeTypefaceCache.setDefaultFamily(name)
        val bundle = open(name, name, regular, italic)
        assertTrue("SETUP: not deleted", File(bundle, gone.name).delete())
        // The app has the file open, so it can still draw it.
        assertDefaultIs(regular, italic)
        BakeTypefaceCache.setDefaultFamily(null)
        BakeTypefaceCache.setDefaultFamily(name)
        assertDefaultIs(left, left)
    }

    @Test
    fun withoutItsDeletedRegularFileTheFamilyDrawsTheItalicOne() = deleteOne("Regular Gone", regular, italic)

    @Test
    fun withoutItsDeletedItalicFileTheFamilyDrawsTheRegularOne() = deleteOne("Italic Gone", italic, regular)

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
