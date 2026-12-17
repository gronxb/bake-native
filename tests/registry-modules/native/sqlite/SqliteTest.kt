@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.sqlite

import android.content.Context
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invokeAsync
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.util.UUID

/**
 * Sqlite.kt's members as JS calls them (`invokeAsync`), over Robolectric's real SQLiteDatabase
 * (:memory: and temp files).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SqliteTest {
    private lateinit var context: Context
    private lateinit var m: SqliteModule
    private lateinit var tempDir: File

    @Before fun setUp() {
        context = RuntimeEnvironment.getApplication()
        m = SqliteModule(context)
        tempDir = File(context.cacheDir, "sqlite-test-${UUID.randomUUID()}").apply { mkdirs() }
    }

    @After fun tearDown() {
        tempDir.deleteRecursively()
    }

    private fun code(block: () -> Unit) = assertThrows(BakeNativeModuleError::class.java, block).code

    @Test fun crudParameterTypesAndBlobBase64() {
        val handle = m.invokeAsync("open", ":memory:") as String
        m.invokeAsync(
            "execute",
            handle,
            "CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT, score REAL, flag INTEGER, big REAL, bin BLOB, opt TEXT)",
        )

        val hugeDouble = 9223372036854775808.0
        @Suppress("UNCHECKED_CAST")
        val ins = m.invokeAsync(
            "execute",
            handle,
            "INSERT INTO notes (body, score, flag, big, bin, opt) VALUES (?, ?, ?, ?, X'68656C6C6F', ?)",
            listOf("hello 🐙", 3.25, true, hugeDouble, null),
        ) as Map<String, Any?>
        assertEquals(1.0, ins["changes"])
        assertEquals(1.0, ins["lastInsertRowId"])

        m.invokeAsync(
            "execute",
            handle,
            "INSERT INTO notes (body, score, flag, big, bin, opt) VALUES (?, ?, ?, ?, X'', ?)",
            listOf("", 0.0, false, 42, "ok"),
        )

        @Suppress("UNCHECKED_CAST")
        val res = m.invokeAsync(
            "query",
            handle,
            "SELECT body, score, flag, big, bin, opt FROM notes ORDER BY id ASC",
        ) as Map<String, Any?>
        assertEquals(listOf("body", "score", "flag", "big", "bin", "opt"), res["columns"])
        @Suppress("UNCHECKED_CAST")
        val rows = res["rows"] as List<List<Any?>>
        assertEquals(2, rows.size)

        assertEquals("hello 🐙", rows[0][0])
        assertEquals(3.25, rows[0][1])
        assertEquals(1.0, rows[0][2])
        assertEquals(hugeDouble, rows[0][3])
        assertEquals("aGVsbG8=", rows[0][4])
        assertNull(rows[0][5])

        assertEquals("", rows[1][0])
        assertEquals(0.0, rows[1][2])
        assertEquals(42.0, rows[1][3])
        assertEquals("", rows[1][4])
        assertEquals("ok", rows[1][5])

        m.invokeAsync("close", handle)
    }

    @Test fun filePersistenceAcrossReopen() {
        val dbPath = File(tempDir, "persist.db").absolutePath
        val h1 = m.invokeAsync("open", dbPath) as String
        m.invokeAsync("execute", h1, "CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT)")
        m.invokeAsync("execute", h1, "INSERT INTO kv VALUES (?, ?)", listOf("theme", "dark"))
        m.invokeAsync("close", h1)

        val h2 = m.invokeAsync("open", dbPath) as String
        @Suppress("UNCHECKED_CAST")
        val res = m.invokeAsync("query", h2, "SELECT v FROM kv WHERE k = ?", listOf("theme")) as Map<String, Any?>
        @Suppress("UNCHECKED_CAST")
        val rows = res["rows"] as List<List<Any?>>
        assertEquals("dark", rows[0][0])
        m.invokeAsync("close", h2)
    }

    @Test fun executeBatchCommitsAndRollsBackAtomically() {
        val handle = m.invokeAsync("open", ":memory:") as String
        m.invokeAsync(
            "executeBatch",
            handle,
            listOf(
                "CREATE TABLE ledger (id INTEGER PRIMARY KEY, amount INTEGER NOT NULL)",
                "INSERT INTO ledger VALUES (1, 100)",
                "INSERT INTO ledger VALUES (2, 200)",
            ),
        )

        assertEquals(
            "E_FAILED",
            code {
                m.invokeAsync(
                    "executeBatch",
                    handle,
                    listOf(
                        "INSERT INTO ledger VALUES (3, 300)",
                        "INSERT INTO ledger VALUES (1, 999)",
                    ),
                )
            },
        )

        @Suppress("UNCHECKED_CAST")
        val res = m.invokeAsync("query", handle, "SELECT COUNT(*) FROM ledger") as Map<String, Any?>
        @Suppress("UNCHECKED_CAST")
        val rows = res["rows"] as List<List<Any?>>
        assertEquals(2.0, rows[0][0])
        m.invokeAsync("close", handle)
    }

    @Test fun closedUnknownHandlesPathTraversalAndBadArgsFailClosed() {
        // Unknown handle close is a no-op; other calls reject E_ARGUMENT.
        m.invokeAsync("close", "nonexistent")
        assertEquals("E_ARGUMENT", code { m.invokeAsync("execute", "nonexistent", "SELECT 1") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("query", "nonexistent", "SELECT 1") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("executeBatch", "nonexistent", listOf("SELECT 1")) })

        // Closed handle fails closed with E_ARGUMENT; second close is idempotent.
        val handle = m.invokeAsync("open", ":memory:") as String
        m.invokeAsync("close", handle)
        m.invokeAsync("close", handle)
        assertEquals("E_ARGUMENT", code { m.invokeAsync("query", handle, "SELECT 1") })

        // Path traversal, empty/whitespace, NUL bytes rejected with E_ARGUMENT.
        for (bad in listOf("", "   ", ".", "..", "../escape.db", "sub/app.db", "sub\\app.db", "bad\u0000.db", "/tmp/../escape.db")) {
            assertEquals("E_ARGUMENT", code { m.invokeAsync("open", bad) })
        }

        // Empty SQL, NUL SQL, extra bind params, syntax error, and spec type checks.
        val h = m.invokeAsync("open", ":memory:") as String
        assertEquals("E_ARGUMENT", code { m.invokeAsync("execute", h, "   ") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("execute", h, "SELECT 1\u0000") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("query", h, "   ") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("query", h, "SELECT 1\u0000") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("executeBatch", h, listOf("SELECT 1\u0000")) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("query", h, "SELECT ?", listOf(1, 2)) })
        assertEquals("E_FAILED", code { m.invokeAsync("query", h, "NOT VALID SQL") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("open", 123) })
        m.invokeAsync("close", h)
    }
}
