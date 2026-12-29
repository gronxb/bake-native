package com.bakenative

import java.io.File
import java.nio.channels.FileChannel
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class FontTestFolderTest {
    @get:Rule val folder = FontTestFolder()

    @Test
    fun onlyTheReplacedFileChangesWhileTheOldBytesStayMapped() {
        val bundle = folder.bundle("update")
        val font = File(bundle, "regular.ttf").apply { writeText("old") }
        val sibling = File(bundle, "italic.ttf").apply { writeText("kept") }
        val next = folder.newFile("next.ttf").apply { writeText("new") }
        fun identity(file: File) = Files.createLink(folder.root.toPath().resolve(file.name), file.toPath())
        val old = identity(font)
        val kept = identity(sibling)
        val replacement = Files.createLink(folder.root.toPath().resolve("replacement"), next.toPath())
        val mapped = font.inputStream().use { it.channel.map(FileChannel.MapMode.READ_ONLY, 0, 3) }

        folder.replaceFont(next, font)
        assertFalse(next.exists())
        assertFalse(Files.isSameFile(old, font.toPath()))
        assertTrue(Files.isSameFile(replacement, font.toPath()))
        assertTrue(Files.isSameFile(kept, sibling.toPath()))
        assertEquals("new", font.readText())
        assertTrue(folder.deleteFont(font))
        assertFalse(font.exists())
        assertTrue(Files.isSameFile(kept, sibling.toPath()))
        assertTrue(folder.deleteBundle(bundle))
        assertFalse(bundle.exists())
        assertEquals("old", String(ByteArray(3).also { mapped.get(it) }, Charsets.UTF_8))
    }
}
