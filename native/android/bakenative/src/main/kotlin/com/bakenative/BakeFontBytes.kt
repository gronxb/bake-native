package com.bakenative

import android.content.res.AssetManager
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.Channels
import java.nio.channels.FileChannel

/**
 * Each font file once in memory, for all the fonts made from it. `Font.Builder(File)` and
 * `Font.Builder(AssetManager, String)` read it again for every weight, and Android keeps each copy.
 */
internal object BakeFontBytes {
    private val buffers = BakeFontFileCache<ByteBuffer>()

    @Synchronized
    fun of(file: File): ByteBuffer {
        buffers.check(file)
        return shared(file.absolutePath) {
            FileInputStream(file).use { it.channel.map(FileChannel.MapMode.READ_ONLY, 0, it.channel.size()) }
        }
    }

    /** [packagePath] is the APK of [assets]. */
    @Synchronized
    fun of(assets: AssetManager, packagePath: String, path: String): ByteBuffer =
        shared(assetSource(packagePath, path)) { map(assets, path) ?: read(assets, path) }

    @Synchronized
    fun dropMissingFiles() = buffers.checkAll(emptyList())

    fun assetSource(packagePath: String, path: String) = "$packagePath!$path"

    private inline fun shared(source: String, read: () -> ByteBuffer): ByteBuffer =
        buffers[source, ""] ?: read().also { buffers[source, ""] = it }

    /** Null when the APK compresses the file. */
    private fun map(assets: AssetManager, path: String): ByteBuffer? = try {
        assets.openFd(path).use { fd ->
            fd.createInputStream().use { it.channel.map(FileChannel.MapMode.READ_ONLY, fd.startOffset, fd.declaredLength) }
        }
    } catch (_: IOException) {
        null
    }

    private fun read(assets: AssetManager, path: String): ByteBuffer =
        assets.open(path, AssetManager.ACCESS_BUFFER).use { stream ->
            val buffer = ByteBuffer.allocateDirect(stream.available())
            val channel = Channels.newChannel(stream)
            while (buffer.hasRemaining() && channel.read(buffer) >= 0) Unit
            if (buffer.hasRemaining() || stream.read() != -1) throw IOException("$path has another length than it says")
            buffer.rewind()
            buffer
        }
}
