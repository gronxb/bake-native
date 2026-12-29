package com.bakenative

import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import org.junit.rules.TemporaryFolder

/**
 * Windows keeps a mapped font open without delete sharing. Give the app a directory junction
 * so its path can disappear while Android still reads the old bytes. All targets live inside
 * this rule's temporary folder. Unix uses the original file and directory operations directly.
 */
class FontTestFolder : TemporaryFolder() {
    private val windows = File.separatorChar == '\\'
    private val mounted = mutableSetOf<File>()
    val fonts by lazy { if (windows) bundle("fonts") else root }

    fun newFont(name: String): File = if (windows) Files.createFile(fonts.toPath().resolve(name)).toFile() else newFile(name)

    fun bundle(name: String): File {
        if (!windows) return newFolder(name)
        require(name == File(name).name && name !in listOf("", ".", ".."))
        return File(root, name).also { mount(it, emptyList()) }
    }

    private fun mount(bundle: File, siblings: List<File>) {
        val generation = newFolder()
        val files = File(generation, "files").toPath()
        Files.createDirectory(files)
        for (sibling in siblings) {
            val link = Files.createLink(files.resolve(sibling.name), sibling.toPath())
            check(Files.isSameFile(link, sibling.toPath()))
        }
        // Only constant arguments reach cmd. The working directory selects the generation.
        val process = ProcessBuilder("cmd.exe", "/d", "/c", "mklink", "/J", "active", "files")
            .directory(generation).redirectErrorStream(true).start()
        val output = process.inputStream.bufferedReader().use { it.readText() }
        check(process.waitFor() == 0) { output }
        if (bundle in mounted) Files.delete(bundle.toPath())
        Files.move(File(generation, "active").toPath(), bundle.toPath())
        mounted.add(bundle)
        check(Files.isSameFile(bundle.toPath(), files))
    }

    fun deleteBundle(bundle: File): Boolean {
        if (!windows) return bundle.deleteRecursively()
        check(bundle in mounted)
        Files.delete(bundle.toPath())
        mounted.remove(bundle)
        return Files.notExists(bundle.toPath())
    }

    fun deleteFont(file: File): Boolean {
        if (!windows) return file.delete()
        val bundle = checkNotNull(file.parentFile)
        check(bundle in mounted && file.isFile)
        val siblings = checkNotNull(bundle.listFiles()).filter { it != file }
        mount(bundle, siblings)
        return Files.notExists(file.toPath())
    }

    fun replaceFont(next: File, file: File) {
        if (windows) check(deleteFont(file))
        Files.move(next.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING)
    }

    override fun after() {
        // Detach junctions before JUnit walks the temporary tree.
        for (bundle in mounted) Files.deleteIfExists(bundle.toPath())
        super.after()
    }
}
