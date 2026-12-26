// FileSystem on Android: sandboxed filesDir/cacheDir I/O, ContentResolver handoff for content://
// URIs, Base64 encoding and HttpURLConnection downloads. Spec: FileSystem.native.ts next to this file.
// Copied into the app by `bake add file-system` (registry/modules/file-system); the app owns it.
package bakenative.app.filesystem

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import com.bakenative.BakeFileAddress
import com.bakenative.generated.DeleteOptions
import com.bakenative.generated.DownloadOptions
import com.bakenative.generated.DownloadResult
import com.bakenative.generated.FileEncoding
import com.bakenative.generated.FileInfo
import com.bakenative.generated.FileSystemSpec
import com.bakenative.generated.MakeDirOptions
import com.bakenative.generated.ReadOptions
import com.bakenative.generated.WriteOptions
import com.bakenative.modules.BakeNativeModuleError
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.Base64
import java.util.UUID
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/** `native.FileSystem` on Android. */
class FileSystemModule(private val context: Context) : FileSystemSpec() {
    private val tmpDir: File = File(context.cacheDir, "bakenative-tmp").apply { mkdirs() }

    override val documentDirectory: String = ensureSlash(uriOf(context.filesDir))
    override val cacheDirectory: String = ensureSlash(uriOf(context.cacheDir))
    override val tempDirectory: String = ensureSlash(uriOf(tmpDir))

    private val folders = listOf(context.filesDir, context.cacheDir, tmpDir)

    /**
     * An app never loses a folder that it has from the start: neither the folder nor one above it is deleted,
     * moved or replaced.
     */
    private fun keepAppFolders(file: File, call: String, uri: String) {
        if (hasAppFolder(file)) {
            throw BakeNativeModuleError("E_ARGUMENT", "FileSystem.$call: \"$uri\" is a folder of the app, or has one in it")
        }
    }

    /** [file] is a folder of the app or one above it. Follows links, and only looks. */
    internal fun hasAppFolder(file: File): Boolean = folders.any { isIn(File(it, "in it"), file) }

    override suspend fun toTempFile(uri: String): FileInfo {
        val handoffDir = File(tmpDir, "handoff").apply { mkdirs() }
        if (uri.startsWith("http://", ignoreCase = true) || uri.startsWith("https://", ignoreCase = true)) {
            val ext = extensionFromString(uri)
            val name = if (ext.isNotEmpty()) "${UUID.randomUUID()}.$ext" else UUID.randomUUID().toString()
            val dest = File(handoffDir, name)
            val result = downloadFile(uri, uriOf(dest), null)
            if (result.status < 200 || result.status >= 300) {
                dest.delete()
                throw BakeNativeModuleError("E_FAILED", "FileSystem.toTempFile: HTTP ${result.status}")
            }
            return fileInfo(dest)
        }
        if (uri.startsWith("content://", ignoreCase = true)) {
            val contentUri = Uri.parse(uri)
            val mime = context.contentResolver.getType(contentUri)
            val ext = queryExtension(contentUri, mime)
            val name = if (ext.isNotEmpty()) "${UUID.randomUUID()}.$ext" else UUID.randomUUID().toString()
            val dest = File(handoffDir, name)
            try {
                val stream = context.contentResolver.openInputStream(contentUri)
                    ?: throw BakeNativeModuleError("E_NOT_FOUND", "FileSystem.toTempFile: cannot open \"$uri\"")
                stream.use { input ->
                    dest.outputStream().use { output -> input.copyTo(output) }
                }
            } catch (e: BakeNativeModuleError) {
                throw e
            } catch (e: IOException) {
                throw BakeNativeModuleError("E_FAILED", "FileSystem.toTempFile: ${e.message ?: e}")
            }
            return fileInfo(dest, mimeOverride = mime)
        }
        val source = resolveFile(uri)
        if (!source.exists()) {
            throw BakeNativeModuleError("E_NOT_FOUND", "FileSystem.toTempFile: \"$uri\" does not exist")
        }
        if (source.isDirectory) {
            throw BakeNativeModuleError("E_ARGUMENT", "FileSystem.toTempFile: \"$uri\" is a directory")
        }
        val ext = source.extension
        val name = if (ext.isNotEmpty()) "${UUID.randomUUID()}.$ext" else UUID.randomUUID().toString()
        val dest = File(handoffDir, name)
        try {
            source.copyTo(dest, overwrite = true)
        } catch (e: IOException) {
            throw BakeNativeModuleError("E_FAILED", "FileSystem.toTempFile: ${e.message ?: e}")
        }
        return fileInfo(dest)
    }

    override suspend fun getInfo(uri: String): FileInfo {
        if (uri.startsWith("content://", ignoreCase = true)) {
            val parsed = Uri.parse(uri)
            val mime = context.contentResolver.getType(parsed)
            var size: Long? = null
            var exists = false
            try {
                context.contentResolver.query(parsed, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { c ->
                    if (c.moveToFirst()) {
                        exists = true
                        val idx = c.getColumnIndex(OpenableColumns.SIZE)
                        if (idx >= 0 && !c.isNull(idx)) size = c.getLong(idx)
                    }
                }
            } catch (_: RuntimeException) {
                exists = false
            }
            return FileInfo(
                exists = exists,
                uri = uri,
                isDirectory = false,
                size = size,
                modificationTime = null,
                mimeType = mime,
            )
        }
        return fileInfo(resolveFile(uri))
    }

    override suspend fun readAsString(uri: String, options: ReadOptions?): String {
        val bytes = try {
            if (uri.startsWith("content://", ignoreCase = true)) {
                val stream = context.contentResolver.openInputStream(Uri.parse(uri))
                    ?: throw BakeNativeModuleError("E_NOT_FOUND", "FileSystem.readAsString: cannot open \"$uri\"")
                stream.use { it.readBytes() }
            } else {
                val file = resolveFile(uri)
                if (!file.exists()) {
                    throw BakeNativeModuleError("E_NOT_FOUND", "FileSystem.readAsString: \"$uri\" does not exist")
                }
                file.readBytes()
            }
        } catch (e: BakeNativeModuleError) {
            throw e
        } catch (e: IOException) {
            throw BakeNativeModuleError("E_FAILED", "FileSystem.readAsString: ${e.message ?: e}")
        }
        return when (options?.encoding ?: FileEncoding.UTF8) {
            FileEncoding.UTF8 -> String(bytes, Charsets.UTF_8)
            FileEncoding.BASE64 -> Base64.getEncoder().encodeToString(bytes)
        }
    }

    override suspend fun writeAsString(uri: String, content: String, options: WriteOptions?) {
        val file = resolveFile(uri)
        val bytes = when (options?.encoding ?: FileEncoding.UTF8) {
            FileEncoding.UTF8 -> content.toByteArray(Charsets.UTF_8)
            FileEncoding.BASE64 -> try {
                Base64.getDecoder().decode(content.filterNot { it.isWhitespace() })
            } catch (e: IllegalArgumentException) {
                throw BakeNativeModuleError("E_ARGUMENT", "FileSystem.writeAsString: invalid base64 content")
            }
        }
        try {
            keepAppFolders(file, "writeAsString", uri)
            replace(file) { it.writeBytes(bytes) }
        } catch (e: IOException) {
            throw BakeNativeModuleError("E_FAILED", "FileSystem.writeAsString: ${e.message ?: e}")
        }
    }

    override suspend fun delete(uri: String, options: DeleteOptions?) {
        val file = resolveFile(uri)
        if (!file.exists()) {
            if (options?.idempotent == true) return
            throw BakeNativeModuleError("E_NOT_FOUND", "FileSystem.delete: \"$uri\" does not exist")
        }
        keepAppFolders(file, "delete", uri)
        val ok = if (file.isDirectory) file.deleteRecursively() else file.delete()
        if (!ok) {
            throw BakeNativeModuleError("E_FAILED", "FileSystem.delete: could not delete \"$uri\"")
        }
    }

    override suspend fun copy(from: String, to: String) {
        val src = resolveFile(from)
        val dst = resolveFile(to)
        if (!src.exists()) {
            throw BakeNativeModuleError("E_NOT_FOUND", "FileSystem.copy: \"$from\" does not exist")
        }
        try {
            val srcCanon = src.canonicalPath
            val dstCanon = dst.canonicalPath
            if (srcCanon == dstCanon) return
            keepAppFolders(dst, "copy", to)
            if (src.isDirectory && dstCanon.startsWith(srcCanon + File.separator)) {
                throw BakeNativeModuleError("E_ARGUMENT", "FileSystem.copy: cannot copy directory \"$from\" into itself \"$to\"")
            }
            if (isIn(src, dst)) {
                throw BakeNativeModuleError("E_ARGUMENT", "FileSystem.copy: cannot replace directory \"$to\" by \"$from\", which is in it")
            }
            replace(dst) { src.copyRecursively(it) }
        } catch (e: IOException) {
            throw BakeNativeModuleError("E_FAILED", "FileSystem.copy: ${e.message ?: e}")
        }
    }

    override suspend fun move(from: String, to: String) {
        val src = resolveFile(from)
        val dst = resolveFile(to)
        if (!src.exists()) {
            throw BakeNativeModuleError("E_NOT_FOUND", "FileSystem.move: \"$from\" does not exist")
        }
        try {
            val srcCanon = src.canonicalPath
            val dstCanon = dst.canonicalPath
            if (srcCanon == dstCanon) return
            keepAppFolders(src, "move", from)
            keepAppFolders(dst, "move", to)
            if (src.isDirectory && dstCanon.startsWith(srcCanon + File.separator)) {
                throw BakeNativeModuleError("E_ARGUMENT", "FileSystem.move: cannot move directory \"$from\" into itself \"$to\"")
            }
            if (isIn(src, dst)) {
                throw BakeNativeModuleError("E_ARGUMENT", "FileSystem.move: cannot replace directory \"$to\" by \"$from\", which is in it")
            }
            val dest = placeOf(dst)
            try {
                alone(beside(dest)) { put(src, dest) }
            } catch (_: IOException) {
                // Another disk: no file can be renamed to there.
                replace(dst) { src.copyRecursively(it) }
                if (!src.deleteRecursively()) throw IOException("could not delete \"$from\"")
            }
        } catch (e: IOException) {
            throw BakeNativeModuleError("E_FAILED", "FileSystem.move: ${e.message ?: e}")
        }
    }

    override suspend fun makeDirectory(uri: String, options: MakeDirOptions?) {
        val dir = resolveFile(uri)
        if (dir.exists()) {
            if (dir.isDirectory) return
            throw BakeNativeModuleError("E_FAILED", "FileSystem.makeDirectory: \"$uri\" exists and is not a directory")
        }
        val ok = if (options?.intermediates == true) dir.mkdirs() else dir.mkdir()
        if (!ok) {
            throw BakeNativeModuleError("E_FAILED", "FileSystem.makeDirectory: could not create \"$uri\"")
        }
    }

    override suspend fun readDirectory(uri: String): List<String> {
        val dir = resolveFile(uri)
        if (!dir.exists()) {
            throw BakeNativeModuleError("E_NOT_FOUND", "FileSystem.readDirectory: \"$uri\" does not exist")
        }
        if (!dir.isDirectory) {
            throw BakeNativeModuleError("E_ARGUMENT", "FileSystem.readDirectory: \"$uri\" is not a directory")
        }
        // `cacheDirectory` has `tempDirectory` in it here only. Left out, an app can delete all that is listed.
        return (dir.list() ?: emptyArray())
            .filterNot { it.startsWith(PART) || File(dir, it).canonicalFile == tmpDir.canonicalFile }
            .sorted()
    }

    override suspend fun downloadFile(url: String, to: String, options: DownloadOptions?): DownloadResult {
        val parsedUrl = try {
            URL(url)
        } catch (_: Exception) {
            throw BakeNativeModuleError("E_ARGUMENT", "FileSystem.downloadFile: \"$url\" must be an http or https URL")
        }
        val proto = parsedUrl.protocol.lowercase()
        if ((proto != "http" && proto != "https") || parsedUrl.host.isNullOrEmpty()) {
            throw BakeNativeModuleError("E_ARGUMENT", "FileSystem.downloadFile: \"$url\" must be an http or https URL")
        }
        val dest = resolveFile(to)
        keepAppFolders(dest, "downloadFile", to)
        var conn: HttpURLConnection? = null
        try {
            conn = (parsedUrl.openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = true
                connectTimeout = 30_000
                readTimeout = 30_000
                options?.headers?.forEach { (k, v) -> setRequestProperty(k, v) }
            }
            val status = conn.responseCode
            val stream = if (status in 200..399) conn.inputStream else conn.errorStream
            replace(dest) { part ->
                val received = part.outputStream().use { output -> stream?.use { it.copyTo(output) } }
                if (received != null && isCutOff(status, conn.contentLengthLong, conn.contentEncoding, received)) {
                    throw IOException("the connection broke after $received of ${conn.contentLengthLong} bytes")
                }
            }
            val headers = buildMap {
                conn.headerFields.forEach { (k, values) ->
                    if (k != null && values.isNotEmpty()) put(k, values.joinToString(", "))
                }
            }
            return DownloadResult(uri = uriOf(dest), status = status.toLong(), headers = headers)
        } catch (e: IOException) {
            throw BakeNativeModuleError("E_FAILED", "FileSystem.downloadFile: ${e.message ?: e}")
        } finally {
            conn?.disconnect()
        }
    }

    private fun queryExtension(uri: Uri, mime: String?): String {
        try {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idx >= 0 && !c.isNull(idx)) {
                        val ext = File(c.getString(idx)).extension
                        if (ext.isNotEmpty()) return ext
                    }
                }
            }
        } catch (_: RuntimeException) {
            // Fall back to MIME mapping.
        }
        return mime?.let { MimeTypeMap.getSingleton().getExtensionFromMimeType(it) }.orEmpty()
    }

    companion object {
        /** How the name of a file starts that is not complete yet. An app that is killed can leave one. */
        private const val PART = ".bake-part-"

        private val lock = ReentrantLock()
        private val free = lock.newCondition()

        /** The temporary files that calls of any module instance use now. Two places can share one. */
        private val busy = HashSet<File>()

        private inline fun alone(part: File, work: () -> Unit) {
            lock.withLock { while (!busy.add(part)) free.awaitUninterruptibly() }
            try {
                work()
            } finally {
                lock.withLock {
                    busy.remove(part)
                    free.signalAll()
                }
            }
        }

        /** Where [file] really is, with its parent folders made. */
        private fun placeOf(file: File): File = file.canonicalFile.also { it.parentFile?.mkdirs() }

        /** Compares the files and not their paths, because storage can take `a` and `A` for one name. */
        private fun isIn(file: File, folder: File): Boolean = folder.exists() &&
            generateSequence(file.canonicalFile.parentFile) { it.parentFile }.any { it.exists() && isSame(it, folder) }

        private fun isSame(a: File, b: File): Boolean = Files.isSameFile(a.toPath(), b.toPath())

        /** Fills a file or folder beside [file] and then puts it there. A failure leaves what was there. */
        private inline fun replace(file: File, fill: (File) -> Unit) {
            val place = placeOf(file)
            val part = beside(place)
            alone(part) {
                part.deleteRecursively()
                try {
                    fill(part)
                    put(part, place)
                } finally {
                    part.deleteRecursively()
                }
            }
        }

        /** The name has a fixed length, because the name of [place] can be as long as the disk allows. */
        private fun beside(place: File, suffix: String = ""): File {
            val hash = place.name.toByteArray().fold(5381L) { sum, byte -> sum * 33 + byte }
            return File(place.parentFile, PART + java.lang.Long.toHexString(hash) + suffix)
        }

        private fun put(from: File, place: File) {
            // A rename of `a` to `A` finds the source itself there, on storage that takes both for one name.
            if (!place.exists() || isSame(from, place) || (from.isFile && place.isFile)) return rename(from, place)
            // No system call puts something in the place of a full folder.
            val old = beside(place, "-old")
            old.deleteRecursively()
            rename(place, old)
            try {
                rename(from, place)
            } catch (e: IOException) {
                rename(old, place)
                throw e
            }
            old.deleteRecursively()
        }

        private fun rename(from: File, to: File) {
            Files.move(from.toPath(), to.toPath(), StandardCopyOption.ATOMIC_MOVE)
        }

        /**
         * Not every HTTP stack reports a connection that broke before the end of the body, so the length is compared.
         * A 204 and a 304 have no body by the standard, but a 304 may name the length it would have. The length of a
         * compressed answer can count other bytes than the ones that arrive here. [length] is -1 when the server names none.
         */
        internal fun isCutOff(status: Int, length: Long, encoding: String?, received: Long): Boolean =
            status != 204 && status != 304 && (encoding == null || encoding.equals("identity", ignoreCase = true)) &&
                received < length

        /** A path with `..` has no address, because a link can lead elsewhere. The calls here take the path too. */
        private fun uriOf(file: File): String {
            val uri = try {
                BakeFileAddress.address(file.absolutePath)
            } catch (_: IllegalArgumentException) {
                file.absolutePath
            }
            return if (file.isDirectory) ensureSlash(uri) else uri
        }

        private fun ensureSlash(uri: String): String = if (uri.endsWith("/")) uri else "$uri/"

        private val SCHEME_RE = Regex("^[A-Za-z][A-Za-z0-9+.-]*:")

        private fun resolveFile(raw: String): File {
            if (raw.isEmpty()) throw BakeNativeModuleError("E_ARGUMENT", "FileSystem: URI must not be empty")
            if (raw.indexOf('\u0000') >= 0) throw BakeNativeModuleError("E_ARGUMENT", "FileSystem: URI must not contain NUL byte")
            if (BakeFileAddress.isAddress(raw)) {
                return try {
                    File(BakeFileAddress.path(raw))
                } catch (e: IllegalArgumentException) {
                    throw BakeNativeModuleError("E_ARGUMENT", "FileSystem: ${e.message}: \"$raw\"")
                }
            }
            if (raw.contains("://") || SCHEME_RE.containsMatchIn(raw)) {
                throw BakeNativeModuleError("E_ARGUMENT", "FileSystem: unsupported URI scheme in \"$raw\"")
            }
            return File(raw)
        }

        private fun extensionFromString(url: String): String {
            val clean = url.substringBefore('?').substringBefore('#')
            val last = clean.substringAfterLast('/')
            return if ('.' in last) last.substringAfterLast('.') else ""
        }

        private fun fileInfo(file: File, mimeOverride: String? = null): FileInfo {
            if (!file.exists()) {
                return FileInfo(
                    exists = false,
                    uri = uriOf(file),
                    isDirectory = false,
                    size = null,
                    modificationTime = null,
                    mimeType = null,
                )
            }
            val isDir = file.isDirectory
            val mime = if (isDir) null else {
                mimeOverride ?: MimeTypeMap.getSingleton()
                    .getMimeTypeFromExtension(file.extension.lowercase())
            }
            return FileInfo(
                exists = true,
                uri = uriOf(file),
                isDirectory = isDir,
                size = if (isDir) null else file.length(),
                modificationTime = file.lastModified() / 1000.0,
                mimeType = mime,
            )
        }
    }
}
