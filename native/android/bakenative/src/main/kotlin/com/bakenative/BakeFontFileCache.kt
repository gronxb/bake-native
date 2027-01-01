package com.bakenative

import java.io.File
import java.nio.file.Files
import java.nio.file.attribute.BasicFileAttributes

/**
 * What was made from font files, for as long as the files stay the same.
 *
 * A font must not be made again when its bundle opens again: Skia's glyph cache holds every font that was drawn,
 * with the bytes of its file, until many others have been drawn or the system trims the app's memory.
 */
internal class BakeFontFileCache<T : Any>(private val stampOf: (File) -> Any? = ::fontFileStamp) {
    private val stamps = HashMap<String, Any>()
    private val values = HashMap<String, HashMap<String, T>>()

    /** True when [file] is new or not the file it was. Then what was made from it is dropped. */
    fun check(file: File): Boolean {
        val path = file.absolutePath
        val stamp = stampOf(file)
        if (stamp != null && stamp == stamps[path]) return false
        values.remove(path)
        if (stamp == null) stamps.remove(path) else stamps[path] = stamp
        return true
    }

    /** Checks [files] and every file from before, so nothing stays of a file that is gone. True when one of [files] is not the file it was. */
    fun checkAll(files: List<File>): Boolean {
        val changed = stamps.keys.toList().filterTo(HashSet()) { check(File(it)) }
        return files.count { check(it) || it.absolutePath in changed } > 0
    }

    /** What [check] saw of the file last. */
    fun stamp(source: String): Any? = stamps[source]

    operator fun get(source: String, variant: String): T? = values[source]?.get(variant)

    operator fun set(source: String, variant: String, value: T) {
        values.getOrPut(source) { HashMap() }[variant] = value
    }

    fun clear() = values.clear()
}

/** Differs when a file was written again or replaced by another one under the same name. */
private fun fontFileStamp(file: File): Any? = runCatching {
    val now = Files.readAttributes(file.toPath(), BasicFileAttributes::class.java)
    listOf(now.size(), now.lastModifiedTime(), now.fileKey())
}.getOrNull()
