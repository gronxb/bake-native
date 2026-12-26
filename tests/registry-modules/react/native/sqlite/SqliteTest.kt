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
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutionException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.coroutines.Continuation
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.startCoroutine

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

    /** Two of the threads that module calls come from. Both live as long as the test. */
    private val callers = List(2) { Executors.newSingleThreadExecutor { r -> Thread(r).apply { isDaemon = true } } }
    private val a = callers[0]
    private val b = callers[1]

    @Before fun setUp() {
        context = RuntimeEnvironment.getApplication()
        m = SqliteModule(context)
        tempDir = File(context.cacheDir, "sqlite-test-${UUID.randomUUID()}").apply { mkdirs() }
    }

    @After fun tearDown() {
        callers.forEach { it.shutdown() }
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

    private fun <T> ExecutorService.start(call: suspend SqliteModule.() -> T): CompletableFuture<T> {
        val answer = CompletableFuture<T>()
        execute {
            val work: suspend () -> T = { m.call() }
            work.startCoroutine(
                Continuation(EmptyCoroutineContext) { result ->
                    result.fold({ answer.complete(it) }, { answer.completeExceptionally(it) })
                },
            )
        }
        return answer
    }

    /** A call that never answers fails the test here. */
    private fun <T> CompletableFuture<T>.answer(): T = try {
        get(5, TimeUnit.SECONDS)
    } catch (e: ExecutionException) {
        throw e.cause ?: e
    }

    private fun ExecutorService.run(handle: String, sql: String) = start { execute(handle, sql, null) }.answer()

    private fun ExecutorService.count(handle: String) =
        start { query(handle, "SELECT COUNT(*) FROM t", null) }.answer().rows[0][0]

    /** A file database with an empty table `t`. */
    private fun ExecutorService.table(path: String): String {
        val handle = start { open(path) }.answer()
        run(handle, "CREATE TABLE t (id INTEGER PRIMARY KEY)")
        return handle
    }

    private fun path(name: String) = File(tempDir, name).absolutePath

    @Test fun aTransactionGoesOnFromAnotherThread() {
        val path = path("commit.db")
        val handle = a.start { open(path) }.answer()
        a.run(handle, "BEGIN IMMEDIATE")
        b.run(handle, "CREATE TABLE t (id INTEGER PRIMARY KEY)")
        a.run(handle, "INSERT INTO t VALUES (1)")
        assertEquals(1.0, b.count(handle))
        b.run(handle, "COMMIT")
        a.start { close(handle) }.answer()

        val again = b.start { open(path) }.answer()
        assertEquals(1.0, a.count(again))
        b.start { close(again) }.answer()
    }

    /** How apps set a database up: settings with `query`, then the tables, each statement a call. */
    @Test fun aSchemaIsMadeStepByStep() {
        val setUp = listOf(
            "BEGIN IMMEDIATE",
            "CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)",
            "CREATE INDEX t_name ON t (name)",
            "CREATE TABLE u (id INTEGER REFERENCES t (id))",
        )
        for ((end, tables) in listOf("ROLLBACK" to 0.0, "COMMIT" to 3.0)) {
            val handle = a.start { open(path("schema-$end.db")) }.answer()
            fun value(from: ExecutorService, sql: String) = from.start { query(handle, sql, null) }.answer().rows[0][0]
            assertEquals("wal", value(a, "PRAGMA journal_mode = WAL"))
            value(b, "PRAGMA foreign_keys")
            (setUp + end).forEachIndexed { i, sql -> callers[i % 2].run(handle, sql) }
            assertEquals(0.0, value(b, "PRAGMA user_version"))
            assertEquals(end, tables, value(a, "SELECT COUNT(*) FROM sqlite_master WHERE tbl_name IN ('t', 'u')"))
            a.start { close(handle) }.answer()
        }
    }

    @Test fun aCallFromElsewhereOnTheSameHandleJoinsTheTransaction() {
        val handle = a.table(path("joined.db"))
        a.run(handle, "BEGIN")
        val inside = a.start { execute(handle, "INSERT INTO t VALUES (1)", null) }
        val elsewhere = b.start { execute(handle, "INSERT INTO t VALUES (2)", null) }
        inside.answer()
        elsewhere.answer()
        assertEquals(2.0, b.count(handle))
        a.run(handle, "ROLLBACK")
        assertEquals(0.0, b.count(handle))
        a.start { close(handle) }.answer()
    }

    @Test fun rollbackFromAnotherThreadTakesTheTransactionBack() {
        val handle = a.table(path("rollback.db"))
        a.run(handle, "BEGIN")
        a.run(handle, "INSERT INTO t VALUES (1)")
        b.run(handle, "ROLLBACK")
        assertEquals(0.0, a.count(handle))
        b.run(handle, "BEGIN")
        a.run(handle, "INSERT INTO t VALUES (2)")
        b.run(handle, "COMMIT")
        assertEquals(1.0, a.count(handle))
        a.start { close(handle) }.answer()
    }

    @Test fun closeRollsAnOpenTransactionBackAndFreesTheFile() {
        val path = path("close.db")
        val handle = a.table(path)
        a.run(handle, "BEGIN IMMEDIATE")
        a.run(handle, "INSERT INTO t VALUES (1)")
        b.start { close(handle) }.answer()

        val again = b.start { open(path) }.answer()
        b.run(again, "BEGIN IMMEDIATE")
        b.run(again, "INSERT INTO t VALUES (2)")
        b.run(again, "COMMIT")
        assertEquals(1.0, b.count(again))
        b.start { close(again) }.answer()
    }

    @Test fun aStatementThatFailsLeavesTheTransactionToTheApp() {
        val handle = a.table(path("failing.db"))
        a.run(handle, "BEGIN")
        b.run(handle, "INSERT INTO t VALUES (1)")
        assertEquals("E_FAILED", code { a.run(handle, "INSERT INTO t VALUES (1)") })
        assertEquals(1.0, b.count(handle))
        b.run(handle, "ROLLBACK")
        a.run(handle, "BEGIN")
        b.run(handle, "INSERT INTO t VALUES (2)")
        a.run(handle, "COMMIT")
        assertEquals(1.0, b.count(handle))
        a.start { close(handle) }.answer()
    }

    @Test fun callsRunInTheOrderInWhichTheyReachTheModule() {
        val handle = a.start { open(":memory:") }.answer()
        a.run(handle, "CREATE TABLE o (n INTEGER)")
        val calls = List(100) { n -> a.start { execute(handle, "INSERT INTO o VALUES (?)", listOf(n)) } }
        calls.forEach { it.answer() }
        val rows = a.start { query(handle, "SELECT n FROM o ORDER BY rowid", null) }.answer().rows
        assertEquals(List(100) { listOf<Any?>(it.toDouble()) }, rows)
        a.start { close(handle) }.answer()
    }

    @Test fun aTransactionLeavesOtherDatabasesAlone() {
        val first = a.table(path("first.db"))
        val second = b.table(path("second.db"))
        a.run(first, "BEGIN IMMEDIATE")
        b.run(second, "BEGIN IMMEDIATE")
        b.run(first, "INSERT INTO t VALUES (1)")
        a.run(second, "INSERT INTO t VALUES (1)")
        a.run(second, "ROLLBACK")
        b.run(first, "COMMIT")
        assertEquals(listOf(1.0, 0.0), listOf(b.count(first), a.count(second)))
        for (handle in listOf(first, second)) a.start { close(handle) }.answer()
    }

    @Test fun aSecondTransactionInsideOneFailsAndTheFirstKeepsItsRows() {
        val handle = a.table(path("nested.db"))
        a.run(handle, "BEGIN")
        a.run(handle, "INSERT INTO t VALUES (1)")
        assertEquals("E_FAILED", code { a.run(handle, "BEGIN") })
        a.run(handle, "COMMIT")
        assertEquals(1.0, a.count(handle))
        a.start { close(handle) }.answer()
    }

    @Test fun aBatchInsideATransactionFailsAndRunsNothing() {
        val handle = a.table(path("batch.db"))
        a.run(handle, "BEGIN")
        a.run(handle, "INSERT INTO t VALUES (1)")
        assertEquals("E_FAILED", code { a.start { executeBatch(handle, listOf("INSERT INTO t VALUES (2)")) }.answer() })
        a.run(handle, "COMMIT")
        assertEquals(1.0, a.count(handle))
        a.start { close(handle) }.answer()
    }

    @Test fun aBatchThatFailsInsideATransactionLosesNoRowsOfTheApp() {
        val handle = a.table(path("lost.db"))
        a.run(handle, "BEGIN")
        a.run(handle, "INSERT INTO t VALUES (1)")
        assertEquals("E_FAILED", code { a.start { executeBatch(handle, listOf("NOT SQL")) }.answer() })
        a.run(handle, "COMMIT")
        assertEquals(1.0, a.count(handle))
        a.start { close(handle) }.answer()
    }

    @Test fun aTransactionInsideABatchFailsAndLeavesNoneOpen() {
        val handle = a.table(path("inside-batch.db"))
        assertEquals("E_FAILED", code { a.start { executeBatch(handle, listOf("BEGIN")) }.answer() })
        a.run(handle, "BEGIN")
        a.run(handle, "ROLLBACK")
        a.start { close(handle) }.answer()
    }

    /** Android reads the kind of a statement from its first letters. */
    @Test fun aCommentBeforeAStatementChangesNothing() {
        val handle = a.table(path("comment.db"))
        a.run(handle, "/* one */ -- two\n BEGIN")
        a.run(handle, "/* a -- b */ INSERT INTO t VALUES (1)")
        assertEquals("E_FAILED", code { a.run(handle, "-- again\nBEGIN") })
        b.run(handle, "/**/COMMIT")
        assertEquals(1.0, a.start { query(handle, "/* all */ SELECT COUNT(*) FROM t", null) }.answer().rows[0][0])
        assertEquals("E_FAILED", code { a.start { executeBatch(handle, listOf("/* x */ BEGIN")) }.answer() })
        a.run(handle, "BEGIN")
        a.run(handle, "/* back */ ROLLBACK")
        a.start { close(handle) }.answer()
    }

    @Test fun commitWithoutATransactionFails() {
        val handle = a.table(path("no-transaction.db"))
        assertEquals("E_FAILED", code { a.run(handle, "COMMIT") })
        a.start { close(handle) }.answer()
    }

    @Test fun savepointsWorkInsideATransaction() {
        val handle = a.table(path("savepoint.db"))
        a.run(handle, "BEGIN")
        a.run(handle, "INSERT INTO t VALUES (1)")
        a.run(handle, "SAVEPOINT one")
        a.run(handle, "INSERT INTO t VALUES (2)")
        a.run(handle, "ROLLBACK TO one")
        a.run(handle, "RELEASE one")
        a.run(handle, "SAVEPOINT two")
        a.run(handle, "INSERT INTO t VALUES (3)")
        a.run(handle, "RELEASE two")
        a.run(handle, "COMMIT")
        assertEquals(2.0, a.count(handle))
        a.start { close(handle) }.answer()
    }

    @Test fun everyCallThatMeetsCloseGetsAnAnswer() {
        val handle = a.table(path("race.db"))
        val calls = List(200) { i ->
            if (i == 100) b.start { close(handle) }
            a.start { execute(handle, "INSERT INTO t (id) VALUES (NULL)", null) }
        }
        val codes = calls.map { call -> runCatching { call.answer() }.exceptionOrNull()?.let { (it as BakeNativeModuleError).code } }
        assertEquals(emptySet<String>(), codes.filterNotNull().toSet() - "E_ARGUMENT")
        assertEquals("E_ARGUMENT", code { a.run(handle, "SELECT 1") })
    }

    @Test fun aDatabaseHasAThreadOnlyWhileItIsOpen() {
        fun threads() = Thread.getAllStackTraces().keys.count { it.isAlive && it.name == "bakenative-sqlite" }
        val before = threads()
        assertThrows(BakeNativeModuleError::class.java) { a.start { open(tempDir.absolutePath) }.answer() }
        assertEquals("after an open that failed", before, threads())
        val handles = List(2) { a.table(path("thread-$it.db")) }
        assertEquals("while two are open", before + 2, threads())
        assertEquals("E_FAILED", code { a.run(handles[0], "NOT SQL") })
        a.run(handles[0], "BEGIN")
        for (handle in handles) b.start { close(handle) }.answer()
        val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
        while (threads() > before && System.nanoTime() < end) Thread.sleep(5)
        assertEquals("after close", before, threads())
    }

    /** As when a root closes and its app never called `close`. */
    @Test fun aModuleThatGoesAwayClosesItsDatabases() {
        fun threads() = Thread.getAllStackTraces().keys.count { it.isAlive && it.name == "bakenative-sqlite" }
        val before = threads()
        val path = path("left-open.db")
        a.run(a.table(path), "BEGIN IMMEDIATE")
        m = SqliteModule(context)
        val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
        while (threads() > before && System.nanoTime() < end) {
            System.gc()
            System.runFinalization()
            Thread.sleep(20)
        }
        assertEquals("threads", before, threads())
        val again = b.start { open(path) }.answer()
        b.run(again, "BEGIN IMMEDIATE")
        b.run(again, "COMMIT")
        b.start { close(again) }.answer()
    }
}
