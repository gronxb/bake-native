@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.filesystem

import android.content.Context
import android.content.ContextWrapper
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invoke
import com.bakenative.modules.invokeAsync
import com.sun.net.httpserver.HttpServer
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.nio.file.Files
import java.util.Base64
import java.util.UUID
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.zip.GZIPOutputStream
import kotlin.concurrent.thread

/**
 * FileSystem.kt's members as JS calls them (`invoke` / `invokeAsync`), over real temp directories
 * inside the Robolectric app context and a loopback HttpServer for downloadFile / toTempFile.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class FileSystemTest {
    private lateinit var context: Context
    private lateinit var m: FileSystemModule
    private lateinit var testSubdir: File

    @Before fun setUp() {
        context = RuntimeEnvironment.getApplication()
        m = FileSystemModule(context)
        testSubdir = File(context.filesDir, "fs-test-${UUID.randomUUID()}").apply { mkdirs() }
    }

    @After fun tearDown() {
        testSubdir.deleteRecursively()
    }

    private fun code(block: () -> Unit) = assertThrows(BakeNativeModuleError::class.java, block).code
    private fun subUri(rel: String) = "${testSubdir.toURI()}$rel"

    @Test fun directoryConstantsEndWithSlash() {
        val docs = m.invoke("documentDirectory") as String
        val cache = m.invoke("cacheDirectory") as String
        val tmp = m.invoke("tempDirectory") as String
        assertTrue(docs.endsWith("/"))
        assertTrue(cache.endsWith("/"))
        assertTrue(tmp.endsWith("/"))
    }

    @Test fun aNameWithSignsOfAUrlStaysOneFile() {
        val name = "a#b?c%d é 한.txt"
        val written = "a%23b%3Fc%25d%20%C3%A9%20%ED%95%9C.txt"
        m.invokeAsync("writeAsString", subUri(written), "text")
        assertEquals("text", File(testSubdir, name).readText())
        for (given in listOf(subUri(written), File(testSubdir, name).path)) {
            @Suppress("UNCHECKED_CAST")
            val info = m.invokeAsync("getInfo", given) as Map<String, Any?>
            assertEquals("file://$testSubdir/$written", info["uri"])
        }
        // Raw spaces and letters are taken, a raw # is not: the URL standard ends the path there.
        m.invokeAsync("writeAsString", subUri("b é.txt"), "text")
        assertTrue(File(testSubdir, "b é.txt").exists())
        assertEquals("E_ARGUMENT", code { m.invokeAsync("delete", subUri("a#b")) })
        assertEquals(listOf(name, "b é.txt"), m.invokeAsync("readDirectory", subUri("")))
    }

    @Test fun aPathWithoutAnAddressIsGivenBackAsItIs() {
        val path = "$testSubdir/../${testSubdir.name}/a.txt"
        @Suppress("UNCHECKED_CAST")
        val info = m.invokeAsync("getInfo", path) as Map<String, Any?>
        assertEquals(path, info["uri"])
    }

    @Test fun writeReadBase64InfoAndTempHandoff() {
        val file = subUri("nested/notes.txt")
        @Suppress("UNCHECKED_CAST")
        val missing = m.invokeAsync("getInfo", file) as Map<String, Any?>
        assertEquals(false, missing["exists"])

        m.invokeAsync("writeAsString", file, "hello 🐙")
        assertEquals("hello 🐙", m.invokeAsync("readAsString", file))
        assertEquals(
            Base64.getEncoder().encodeToString("hello 🐙".toByteArray(Charsets.UTF_8)),
            m.invokeAsync("readAsString", file, mapOf("encoding" to "base64")),
        )

        @Suppress("UNCHECKED_CAST")
        val info = m.invokeAsync("getInfo", file) as Map<String, Any?>
        assertEquals(true, info["exists"])
        assertEquals(false, info["isDirectory"])
        assertEquals("hello 🐙".toByteArray(Charsets.UTF_8).size.toDouble(), info["size"])

        val bin = subUri("bin.dat")
        m.invokeAsync("writeAsString", bin, "aGVs\nbG8=", mapOf("encoding" to "base64"))
        assertEquals("hello", m.invokeAsync("readAsString", bin))
        // Invalid base64 must fail closed (never silently strip unknown characters).
        assertEquals("E_ARGUMENT", code { m.invokeAsync("writeAsString", bin, "not!base64!", mapOf("encoding" to "base64")) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("writeAsString", bin, "!!!", mapOf("encoding" to "base64")) })

        @Suppress("UNCHECKED_CAST")
        val tempInfo = m.invokeAsync("toTempFile", file) as Map<String, Any?>
        val tempUri = tempInfo["uri"] as String
        assertEquals(true, tempInfo["exists"])
        assertTrue(tempUri.endsWith(".txt"))
        assertEquals("hello 🐙", m.invokeAsync("readAsString", tempUri))
    }

    @Test fun copyMoveDeleteAndDirectoryOperations() {
        val deep = subUri("a/b/c")
        assertEquals("E_FAILED", code { m.invokeAsync("makeDirectory", deep) })
        m.invokeAsync("makeDirectory", deep, mapOf("intermediates" to true))
        m.invokeAsync("makeDirectory", deep) // idempotent on existing directory

        val f1 = "$deep/z.txt"
        val f2 = "$deep/a.txt"
        m.invokeAsync("writeAsString", f1, "z")
        m.invokeAsync("writeAsString", f2, "a")
        assertEquals(listOf("a.txt", "z.txt"), m.invokeAsync("readDirectory", deep))

        // Self-copy and self-move must preserve the source file.
        m.invokeAsync("copy", f1, f1)
        m.invokeAsync("move", f1, f1)
        assertEquals("z", m.invokeAsync("readAsString", f1))

        val copied = subUri("copied.txt")
        val moved = subUri("moved.txt")
        m.invokeAsync("copy", f1, copied)
        m.invokeAsync("move", copied, moved)
        @Suppress("UNCHECKED_CAST")
        assertEquals(false, (m.invokeAsync("getInfo", copied) as Map<String, Any?>)["exists"])
        assertEquals("z", m.invokeAsync("readAsString", moved))

        // Copying or moving a directory into itself must reject E_ARGUMENT.
        val dirA = subUri("a")
        assertEquals("E_ARGUMENT", code { m.invokeAsync("copy", dirA, "$dirA/sub") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("move", dirA, "$dirA/sub") })

        m.invokeAsync("delete", moved)
        assertEquals("E_NOT_FOUND", code { m.invokeAsync("delete", moved) })
        m.invokeAsync("delete", moved, mapOf("idempotent" to true))

        assertEquals("E_ARGUMENT", code { m.invokeAsync("readDirectory", f1) })
        assertEquals("E_NOT_FOUND", code { m.invokeAsync("readDirectory", subUri("missing-dir")) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("toTempFile", deep) })
        assertEquals("E_FAILED", code { m.invokeAsync("makeDirectory", f1) })
        assertEquals("E_NOT_FOUND", code { m.invokeAsync("readAsString", subUri("missing.txt")) })
    }

    @Test fun downloadFileAndRemoteToTempFileAgainstLoopbackServer() {
        var seenHeader: String? = null
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/ok.txt") { ex ->
            seenHeader = ex.requestHeaders.getFirst("X-Custom")
            val body = "hello-http".toByteArray(Charsets.UTF_8)
            ex.responseHeaders.add("Content-Type", "text/plain")
            ex.sendResponseHeaders(200, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        server.createContext("/err.txt") { ex ->
            val body = "boom".toByteArray(Charsets.UTF_8)
            ex.sendResponseHeaders(500, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        server.start()
        try {
            val port = server.address.port
            val dest = subUri("dl.txt")
            @Suppress("UNCHECKED_CAST")
            val res = m.invokeAsync(
                "downloadFile",
                "http://127.0.0.1:$port/ok.txt",
                dest,
                mapOf("headers" to mapOf("X-Custom" to "bake")),
            ) as Map<String, Any?>
            assertEquals(200.0, res["status"])
            assertEquals("bake", seenHeader)
            assertEquals("hello-http", m.invokeAsync("readAsString", dest))

            @Suppress("UNCHECKED_CAST")
            val temp = m.invokeAsync("toTempFile", "http://127.0.0.1:$port/ok.txt") as Map<String, Any?>
            assertEquals(true, temp["exists"])
            assertEquals("hello-http", m.invokeAsync("readAsString", temp["uri"] as String))

            assertEquals("E_FAILED", code { m.invokeAsync("toTempFile", "http://127.0.0.1:$port/err.txt") })
        } finally {
            server.stop(0)
        }
    }

    /** A server that gives this answer to one request and hangs up. */
    private fun withAnswer(answer: ByteArray, block: (String) -> Unit) {
        ServerSocket(0, 1, InetAddress.getLoopbackAddress()).use { server ->
            thread {
                server.accept().use { client ->
                    val request = client.getInputStream().bufferedReader()
                    while (!request.readLine().isNullOrEmpty()) Unit
                    client.getOutputStream().write(answer)
                }
            }
            block("http://127.0.0.1:${server.localPort}/a.txt")
        }
    }

    private fun answer(head: String, body: ByteArray = "hello".toByteArray()) =
        "HTTP/1.1 200 OK\r\n${head}Connection: close\r\n\r\n".toByteArray() + body

    @Test fun aDownloadThatBreaksLeavesTheOldFile() {
        val dest = subUri("dl.txt")
        m.invokeAsync("writeAsString", dest, "old")
        // Promises 100 bytes, sends 5 and hangs up.
        withAnswer(answer("Content-Length: 100\r\n")) { url ->
            assertEquals("E_FAILED", code { m.invokeAsync("downloadFile", url, dest) })
        }
        assertEquals("old", m.invokeAsync("readAsString", dest))
        assertEquals(listOf("dl.txt"), testSubdir.list()!!.toList())
    }

    @Test fun aDownloadOfUnknownLengthIsSaved() {
        val dest = subUri("dl.txt")
        for ((name, answer) in listOf(
            "no length" to answer(""),
            "chunked" to answer("Transfer-Encoding: chunked\r\n", "5\r\nhello\r\n0\r\n\r\n".toByteArray()),
        )) {
            m.invokeAsync("writeAsString", dest, "old")
            withAnswer(answer) { url -> m.invokeAsync("downloadFile", url, dest) }
            assertEquals(name, "hello", m.invokeAsync("readAsString", dest))
        }
    }

    @Test fun aCompressedDownloadIsSaved() {
        val dest = subUri("dl.gz")
        val body = ByteArrayOutputStream().also { out -> GZIPOutputStream(out).use { it.write(ByteArray(1000)) } }.toByteArray()
        withAnswer(answer("Content-Encoding: gzip\r\nContent-Length: ${body.size}\r\n", body)) { url ->
            m.invokeAsync("downloadFile", url, dest)
        }
        assertArrayEquals(body, File(testSubdir, "dl.gz").readBytes())
        // Android unpacks an answer by itself, the Java of this test does not. Then more or fewer bytes arrive than the length says.
        assertFalse(FileSystemModule.isCutOff(200, 100, "gzip", 5))
        assertFalse(FileSystemModule.isCutOff(200, 100, "gzip", 500))
    }

    @Test fun anAnswerWithoutABodyIsWhole() {
        assertTrue(FileSystemModule.isCutOff(200, 100, null, 5))
        assertTrue(FileSystemModule.isCutOff(200, 100, "identity", 5))
        assertFalse(FileSystemModule.isCutOff(200, 5, null, 5))
        assertFalse(FileSystemModule.isCutOff(200, -1, null, 5))
        assertFalse(FileSystemModule.isCutOff(204, 100, null, 0))
        assertFalse(FileSystemModule.isCutOff(304, 100, null, 0))
    }

    @Test fun aCopyThatFailsLeavesWhatWasThere() {
        m.invokeAsync("writeAsString", subUri("from/a.txt"), "new")
        // A link to nothing: the copy of the folder fails there.
        Files.createSymbolicLink(File(testSubdir, "from/b.txt").toPath(), File(testSubdir, "nothing").toPath())
        m.invokeAsync("writeAsString", subUri("to/old.txt"), "old")
        assertEquals("E_FAILED", code { m.invokeAsync("copy", subUri("from"), subUri("to")) })
        assertEquals("old", m.invokeAsync("readAsString", subUri("to/old.txt")))
        assertEquals(listOf("from", "to"), testSubdir.list()!!.sorted())
    }

    @Test fun aReaderSeesOnlyWholeFilesWhileOthersReplaceThem() {
        val dest = subUri("shared.txt")
        val texts = setOf("a".repeat(200_000), "b".repeat(300_000), "c".repeat(100_000))
        val (a, b, c) = texts.toList()
        m.invokeAsync("writeAsString", dest, a)
        m.invokeAsync("writeAsString", subUri("b.txt"), b)
        val errors = ConcurrentLinkedQueue<Throwable>()
        fun repeated(work: (Int) -> Unit) = thread {
            runCatching { repeat(60) { work(it) } }.onFailure(errors::add)
        }
        val writers = listOf(
            repeated { m.invokeAsync("writeAsString", dest, a) },
            repeated { m.invokeAsync("copy", subUri("b.txt"), dest) },
            repeated {
                m.invokeAsync("writeAsString", subUri("c$it.txt"), c)
                m.invokeAsync("move", subUri("c$it.txt"), dest)
            },
        )
        var partial = 0
        while (writers.any { it.isAlive }) {
            val text = runCatching { m.invokeAsync("readAsString", dest) }.getOrNull()
            if (text !in texts) partial++
        }
        writers.forEach { it.join() }
        assertEquals("reads that found no whole file", 0, partial)
        assertEquals("calls that failed", emptyList<Throwable>(), errors.toList())
        assertEquals(listOf("b.txt", "shared.txt"), testSubdir.list()!!.sorted())
    }

    /** Every platform: an app empties a directory with what [readDirectory] lists. */
    @Test fun allThatADirectoryListsCanBeDeleted() {
        val cache = m.invoke("cacheDirectory") as String
        m.invokeAsync("writeAsString", "${cache}images/a.txt", "a")
        m.invokeAsync("writeAsString", "${m.invoke("tempDirectory")}handoff.txt", "b")
        val names = m.invokeAsync("readDirectory", cache) as List<*>
        assertTrue(names.contains("images"))
        for (name in names) m.invokeAsync("delete", "$cache$name")
        assertEquals(emptyList<String>(), m.invokeAsync("readDirectory", cache))
        assertEquals("b", m.invokeAsync("readAsString", "${m.invoke("tempDirectory")}handoff.txt"))
    }

    @Test fun readDirectoryLeavesOutAHalfWrittenFile() {
        m.invokeAsync("writeAsString", subUri("a.txt"), "a")
        File(testSubdir, ".bake-part-1").writeText("left by an app that was killed")
        assertEquals(listOf("a.txt"), m.invokeAsync("readDirectory", testSubdir.toURI().toString()))
    }

    @Test fun aNameMayBeAsLongAsTheFileSystemAllows() {
        val name = "a".repeat(255)
        m.invokeAsync("writeAsString", subUri(name), "long")
        assertEquals("long", m.invokeAsync("readAsString", subUri(name)))
    }

    @Test fun copyAndMoveReplaceAFolderByAFileAndTheOtherWayRound() {
        for (call in listOf("copy", "move")) {
            m.invokeAsync("writeAsString", subUri("$call/file"), "file")
            m.invokeAsync("writeAsString", subUri("$call/dir/inner"), "inner")
            m.invokeAsync("writeAsString", subUri("$call/oldDir/old"), "old")
            m.invokeAsync("writeAsString", subUri("$call/oldFile"), "old")
            m.invokeAsync("writeAsString", subUri("$call/oldDir2/old"), "old")
            m.invokeAsync(call, subUri("$call/file"), subUri("$call/oldDir"))
            m.invokeAsync(call, subUri("$call/dir"), subUri("$call/oldFile"))
            assertEquals("file", m.invokeAsync("readAsString", subUri("$call/oldDir")))
            assertEquals("inner", m.invokeAsync("readAsString", subUri("$call/oldFile/inner")))
            m.invokeAsync(call, subUri("$call/oldFile"), subUri("$call/oldDir2"))
            assertEquals(listOf("inner"), m.invokeAsync("readDirectory", subUri("$call/oldDir2")))
        }
        assertEquals(listOf("oldDir", "oldDir2"), File(testSubdir, "move").list()!!.sorted())
    }

    /** Both names have the same short hash, so their temporary files have the same name. */
    @Test fun twoFilesThatShareATemporaryNameKeepTheirOwnText() {
        val faults = ConcurrentLinkedQueue<String>()
        listOf("idEz.txt" to "a", "idFY.txt" to "b").map { (name, letter) ->
            thread {
                val text = letter.repeat(300_000)
                repeat(200) {
                    runCatching {
                        m.invokeAsync("writeAsString", subUri(name), text)
                        if (m.invokeAsync("readAsString", subUri(name)) != text) faults += "$name has another text"
                    }.onFailure { faults += "$name: $it" }
                }
            }
        }.forEach { it.join() }
        assertEquals(emptyList<String>(), faults.distinct())
    }

    @Test fun aFolderIsNotReplacedByWhatIsInIt() {
        m.invokeAsync("writeAsString", subUri("a/b/b/deep.txt"), "deep")
        for (call in listOf("copy", "move")) {
            assertEquals("E_ARGUMENT", code { m.invokeAsync(call, subUri("a/b"), subUri("a")) })
            assertEquals("E_ARGUMENT", code { m.invokeAsync(call, subUri("a/b/b/deep.txt"), subUri("a")) })
            assertEquals("E_ARGUMENT", code { m.invokeAsync(call, subUri("a/b"), subUri("%61/")) })
            assertEquals("E_ARGUMENT", code { m.invokeAsync(call, subUri("a"), subUri("%61/b/c")) })
            assertEquals("E_ARGUMENT", code { m.invokeAsync(call, subUri("missing"), subUri("a?b")) })
            m.invokeAsync(call, subUri("a"), subUri("%61/"))
        }
        assertEquals("deep", m.invokeAsync("readAsString", subUri("a/b/b/deep.txt")))
    }

    /**
     * The folders an app starts with stay, and so does what is in them. Every call here gets a path inside the
     * test's own app folder: a call that is not refused deletes what it is given.
     */
    @Test fun noCallTakesAwayAFolderOfTheApp() {
        val start = listOf("documentDirectory", "cacheDirectory", "tempDirectory").map { m.invoke(it) as String }
        m.invokeAsync("writeAsString", subUri("file.txt"), "file")
        for (folder in start) m.invokeAsync("writeAsString", "${folder}kept.txt", "kept")
        val app = context.filesDir.parentFile!!.toURI().toString()
        for (taken in start + listOf(app, "${start[0]}../${context.filesDir.name}")) {
            assertEquals("delete $taken", "E_ARGUMENT", code { m.invokeAsync("delete", taken) })
            assertEquals("move $taken", "E_ARGUMENT", code { m.invokeAsync("move", taken, subUri("moved")) })
            for (call in listOf("copy", "move")) {
                assertEquals("$call to $taken", "E_ARGUMENT", code { m.invokeAsync(call, subUri("file.txt"), taken) })
            }
            assertEquals("write $taken", "E_ARGUMENT", code { m.invokeAsync("writeAsString", taken, "x") })
            // Refused before anything is asked: nothing listens there.
            assertEquals("download $taken", "E_ARGUMENT", code { m.invokeAsync("downloadFile", "http://127.0.0.1:9/x", taken) })
        }
        for (folder in start) {
            assertEquals("kept", m.invokeAsync("readAsString", "${folder}kept.txt"))
            m.invokeAsync("delete", "${folder}kept.txt")
        }
        m.invokeAsync("copy", start[2], subUri("copy"))
        m.invokeAsync("delete", subUri("copy"))
        // The root of the disk is asked about and never given to a call.
        assertTrue(m.hasAppFolder(File("/")))
        assertFalse(m.hasAppFolder(testSubdir))
    }

    /** Shared storage and a Mac take `case` and `Case` for one name. */
    @Test fun aFolderThatOnlyChangesTheCaseOfItsNameKeepsItsFiles() {
        m.invokeAsync("writeAsString", subUri("case/a.txt"), "a")
        m.invokeAsync("move", subUri("case"), subUri("Case"))
        assertEquals("a", m.invokeAsync("readAsString", subUri("Case/a.txt")))
        assertEquals(1, testSubdir.list()!!.size)
    }

    /** A folder that links name. What is in it stays, whatever happens to the links. */
    private fun outside(): File = File(testSubdir, "outside").apply {
        mkdirs()
        File(this, "kept.txt").writeText("kept")
    }

    private fun link(at: String, to: File) {
        val link = File(testSubdir, at).apply { parentFile!!.mkdirs() }
        Files.createSymbolicLink(link.toPath(), to.toPath())
    }

    @Test fun aDeletedFolderTakesItsLinksWithItAndNotWhatTheyName() {
        val outside = outside()
        val cache = File(testSubdir, "cache").apply { mkdirs() }
        val app = FileSystemModule(object : ContextWrapper(context) {
            override fun getCacheDir(): File = cache
        })
        app.invokeAsync("writeAsString", "${app.invoke("cacheDirectory")}kept.txt", "kept")
        link("folder/deep/outside", outside)
        link("folder/cache", cache)
        app.invokeAsync("delete", subUri("folder"))
        assertFalse(File(testSubdir, "folder").exists())
        assertEquals("kept", File(outside, "kept.txt").readText())
        assertEquals("kept", File(cache, "kept.txt").readText())
    }

    @Test fun aLinkIsDeletedAndNotTheFolderThatItNames() {
        val outside = outside()
        for (end in listOf("", "/")) {
            link("link", outside)
            m.invokeAsync("delete", subUri("link$end"))
            assertEquals("link$end", listOf("outside"), testSubdir.list()!!.toList())
            assertEquals("link$end", listOf("kept.txt"), outside.list()!!.toList())
        }
    }

    @Test fun whatIsReplacedLosesItsLinksAndNotWhatTheyName() {
        val outside = outside()
        for (call in listOf("copy", "move")) {
            m.invokeAsync("writeAsString", subUri("new.txt"), call)
            link("$call/link", outside)
            m.invokeAsync(call, subUri("new.txt"), subUri(call))
            assertEquals(call, m.invokeAsync("readAsString", subUri(call)))
            assertEquals(call, listOf("kept.txt"), outside.list()!!.toList())
        }
    }

    /** The names are the ones that belong to `a.txt`. An app that is killed can leave both. */
    @Test fun whatAKilledAppLeftLosesItsLinksAndNotWhatTheyName() {
        val outside = outside()
        for (left in listOf(".bake-part-310ef57fd4", ".bake-part-310ef57fd4-old")) {
            link("$left/link", outside)
            File(testSubdir, "a.txt").mkdirs()
            m.invokeAsync("writeAsString", subUri("new.txt"), "new")
            m.invokeAsync("copy", subUri("new.txt"), subUri("a.txt"))
            assertEquals(left, listOf("a.txt", "new.txt", "outside"), testSubdir.list()!!.sorted())
            assertEquals(left, listOf("kept.txt"), outside.list()!!.toList())
            File(testSubdir, "a.txt").delete()
        }
    }

    /** Nothing can be renamed out of a folder that is closed for writing, as between two disks: `move` copies then. */
    @Test fun aMoveThatHasToCopyLeavesWhatALinkNames() {
        val outside = outside()
        val closed = File(testSubdir, "closed")
        link("closed/from/link", outside)
        assertTrue(closed.setWritable(false))
        try {
            // The folder itself cannot be deleted there. All that is in it can.
            assertEquals("E_FAILED", code { m.invokeAsync("move", subUri("closed/from"), subUri("to")) })
        } finally {
            closed.setWritable(true)
        }
        assertEquals(emptyList<String>(), File(closed, "from").list()!!.toList())
        assertEquals("kept", m.invokeAsync("readAsString", subUri("to/link/kept.txt")))
        assertEquals(listOf("kept.txt"), outside.list()!!.toList())
    }

    /** Shared storage and a Mac take `A` for `a`. A Mac also has a second path to each file, which no name in it tells. */
    @Test fun aFolderIsNotPutIntoItselfByAnotherPath() {
        val real = testSubdir.canonicalPath
        m.invokeAsync("writeAsString", subUri("a/b/deep.txt"), "deep")
        val (same, others) = listOf("$real/A", "/System/Volumes/Data$real/a")
            .partition { File(it).exists() && Files.isSameFile(File(it).toPath(), File(real, "a").toPath()) }
        for (call in listOf("copy", "move")) {
            for (folder in same) {
                for (to in listOf("$folder/c", "$folder/c/d")) {
                    assertEquals("$call a to $to", "E_ARGUMENT", code { m.invokeAsync(call, subUri("a"), to) })
                }
                assertEquals("$call into $folder", "E_ARGUMENT", code { m.invokeAsync(call, "$folder/b", subUri("a")) })
                // Onto itself nothing is lost: a file, and a folder with what is in it.
                for (name in listOf("/b/deep.txt", "")) {
                    m.invokeAsync(call, subUri("a$name"), "$folder$name")
                    assertEquals("$call a$name onto itself", "deep", m.invokeAsync("readAsString", subUri("a/b/deep.txt")))
                }
            }
        }
        assertEquals(listOf("b"), File(real, "a").list()!!.toList())
        if ("$real/A" in others) m.invokeAsync("copy", subUri("a"), "$real/A/c")
        val copied = if ("$real/A" in others) "$real/A/c/b/deep.txt" else "$real/a/b/deep.txt"
        assertEquals("deep", m.invokeAsync("readAsString", copied))
    }

    @Test fun badUrisUrlsAndSpecArgumentsFailClosed() {
        for (bad in listOf("", "file://", "ftp://example.com/a", "data:text/plain,hi", "bad\u0000path")) {
            assertEquals("E_ARGUMENT", code { m.invokeAsync("getInfo", bad) })
        }
        for (badUrl in listOf("", "ftp://example.com/a", "http://", "https://", "file:///tmp/a")) {
            assertEquals("E_ARGUMENT", code { m.invokeAsync("downloadFile", badUrl, subUri("out.txt")) })
        }
        assertEquals("E_ARGUMENT", code { m.invokeAsync("readAsString", 123) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("writeAsString", subUri("a.txt"), "x", mapOf("encoding" to "hex")) })
        assertFalse(File(testSubdir, "out.txt").exists())
    }
}
