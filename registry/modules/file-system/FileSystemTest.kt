@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.filesystem

import android.content.Context
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invoke
import com.bakenative.modules.invokeAsync
import com.sun.net.httpserver.HttpServer
import org.junit.After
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
import java.io.File
import java.net.InetSocketAddress
import java.util.Base64
import java.util.UUID

/**
 * FileSystem.kt's members as JS calls them (`invoke` / `invokeAsync`), over real temp directories
 * inside the Robolectric app context and a loopback HttpServer for downloadFile / toTempFile.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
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
