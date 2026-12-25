// Sqlite on Android: built-in android.database.sqlite.SQLiteDatabase (zero external deps).
// Spec: Sqlite.native.ts next to this file. Copied into the app by `bake add sqlite`
// (registry/modules/sqlite); the app owns it.
package bakenative.app.sqlite

import android.content.Context
import android.database.Cursor
import android.database.DatabaseUtils
import android.database.SQLException
import android.database.sqlite.SQLiteCursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteProgram
import com.bakenative.generated.SqliteExecuteResult
import com.bakenative.generated.SqliteQueryResult
import com.bakenative.generated.SqliteSpec
import com.bakenative.modules.BakeNativeModuleError
import java.io.File
import java.util.Base64
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import kotlin.coroutines.suspendCoroutine

/** `native.Sqlite`. `context`: the view's context. */
class SqliteModule(context: Context) : SqliteSpec() {
    /**
     * An open database and its thread. Android ties a transaction to the thread that began it, and a
     * statement from another one waits for its end. So every call runs here, in the order it came.
     * The running thread holds its factory, this entry, so a database in use is not collected.
     */
    private class DbEntry(private val db: SQLiteDatabase) : ThreadFactory {
        private val thread = ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, LinkedBlockingQueue(), this)

        override fun newThread(work: Runnable) = Thread(work, "bakenative-sqlite").apply { isDaemon = true }

        /** Runs [work] on the thread of the database. The caller's thread is free meanwhile. */
        suspend fun <T> run(handle: String, member: String, work: (SQLiteDatabase) -> T): T = try {
            suspendCoroutine { caller ->
                thread.execute {
                    caller.resumeWith(runCatching {
                        if (!db.isOpen) throw unknownHandle(handle)
                        sqlite(member) { work(db) }
                    })
                }
            }
        } catch (e: RejectedExecutionException) {
            throw unknownHandle(handle)
        }

        /** Ends an open transaction without its changes, then the database and its thread. */
        fun close(done: (Result<Unit>) -> Unit) {
            thread.execute {
                done(runCatching {
                    sqlite("close") {
                        try {
                            while (db.inTransaction()) db.endTransaction()
                        } finally {
                            db.close()
                        }
                    }
                })
            }
            thread.shutdown()
        }
    }

    private val appContext: Context = context.applicationContext ?: context
    private val databases = ConcurrentHashMap<String, DbEntry>()

    override suspend fun open(name: String): String {
        validateDatabaseName(name)
        val db = try {
            if (name == ":memory:") {
                SQLiteDatabase.create(null)
            } else {
                val file = if (name.startsWith("/")) File(name) else appContext.getDatabasePath(name)
                file.parentFile?.mkdirs()
                SQLiteDatabase.openOrCreateDatabase(file, null)
            }
        } catch (e: BakeNativeModuleError) {
            throw e
        } catch (e: SQLException) {
            throw BakeNativeModuleError("E_FAILED", "Sqlite.open failed: ${e.message ?: e}")
        } catch (e: IllegalArgumentException) {
            throw BakeNativeModuleError("E_ARGUMENT", "Sqlite.open failed: ${e.message ?: e}")
        } catch (e: SecurityException) {
            throw BakeNativeModuleError("E_FAILED", "Sqlite.open failed: ${e.message ?: e}")
        }
        val handle = UUID.randomUUID().toString()
        databases[handle] = DbEntry(db)
        return handle
    }

    override suspend fun close(handle: String) {
        val entry = databases.remove(handle) ?: return
        suspendCoroutine<Unit> { caller -> entry.close { caller.resumeWith(it) } }
    }

    /** Closes what the app left open when the module goes away with its root, as `deinit` does on iOS. */
    protected fun finalize() {
        // A database without a call has no thread, and it closes itself.
        for (entry in databases.values) runCatching { entry.close {} }
    }

    override suspend fun execute(handle: String, sql: String, params: List<Any?>?): SqliteExecuteResult {
        if (sql.isBlank()) {
            throw BakeNativeModuleError("E_ARGUMENT", "Sqlite.execute: SQL statement is empty")
        }
        if (sql.indexOf('\u0000') >= 0) {
            throw BakeNativeModuleError("E_ARGUMENT", "Sqlite.execute: SQL contains NUL byte")
        }
        return requireEntry(handle).run(handle, "execute") { db ->
            val plain = withoutLeadingComments(sql)
            if (begins(plain)) requireNoTransaction(db)
            db.compileStatement(plain).use { statement ->
                bindProgram(statement, params ?: emptyList())
                statement.execute()
            }
            db.rawQuery("SELECT changes(), last_insert_rowid()", null).use { cursor ->
                cursor.moveToFirst()
                SqliteExecuteResult(changes = cursor.getLong(0), lastInsertRowId = cursor.getLong(1))
            }
        }
    }

    override suspend fun query(handle: String, sql: String, params: List<Any?>?): SqliteQueryResult {
        if (sql.isBlank()) {
            throw BakeNativeModuleError("E_ARGUMENT", "Sqlite.query: SQL statement is empty")
        }
        if (sql.indexOf('\u0000') >= 0) {
            throw BakeNativeModuleError("E_ARGUMENT", "Sqlite.query: SQL contains NUL byte")
        }
        val boundParams = params ?: emptyList()
        return requireEntry(handle).run(handle, "query") { db ->
            val plain = withoutLeadingComments(sql)
            if (begins(plain)) requireNoTransaction(db)
            val factory = SQLiteDatabase.CursorFactory { _, masterQuery, editTable, query ->
                bindProgram(query, boundParams)
                SQLiteCursor(masterQuery, editTable, query)
            }
            db.rawQueryWithFactory(factory, plain, null, "").use { cursor ->
                val columns = cursor.columnNames.toList()
                val rows = ArrayList<List<Any?>>()
                while (cursor.moveToNext()) rows.add(columns.indices.map { value(cursor, it) })
                SqliteQueryResult(columns = columns, rows = rows)
            }
        }
    }

    override suspend fun executeBatch(handle: String, statements: List<String>) {
        for (sql in statements) {
            if (sql.indexOf('\u0000') >= 0) {
                throw BakeNativeModuleError("E_ARGUMENT", "Sqlite.executeBatch: SQL contains NUL byte")
            }
        }
        requireEntry(handle).run(handle, "executeBatch") { db ->
            requireNoTransaction(db)
            db.beginTransaction()
            try {
                for (sql in statements) {
                    val plain = withoutLeadingComments(sql)
                    if (begins(plain)) requireNoTransaction(db)
                    db.execSQL(plain)
                }
                db.setTransactionSuccessful()
            } finally {
                // A statement of the batch can have ended the transaction.
                if (db.inTransaction()) db.endTransaction()
            }
        }
    }

    private fun requireEntry(handle: String): DbEntry =
        databases[handle] ?: throw unknownHandle(handle)

    private fun value(cursor: Cursor, column: Int): Any? = when (cursor.getType(column)) {
        Cursor.FIELD_TYPE_INTEGER -> cursor.getLong(column).toDouble()
        Cursor.FIELD_TYPE_FLOAT -> cursor.getDouble(column)
        Cursor.FIELD_TYPE_STRING -> cursor.getString(column)
        Cursor.FIELD_TYPE_BLOB -> Base64.getEncoder().encodeToString(cursor.getBlob(column))
        else -> null
    }

    private fun bindProgram(program: SQLiteProgram, params: List<Any?>) {
        for (i in params.indices) {
            val idx = i + 1
            try {
                when (val v = params[i]) {
                    null -> program.bindNull(idx)
                    is Boolean -> program.bindLong(idx, if (v) 1L else 0L)
                    is Byte, is Short, is Int, is Long -> program.bindLong(idx, (v as Number).toLong())
                    is Float, is Double -> {
                        val d = (v as Number).toDouble()
                        if (d.isFinite() && d % 1.0 == 0.0 && d >= Long.MIN_VALUE.toDouble() && d < 9223372036854775808.0) {
                            program.bindLong(idx, d.toLong())
                        } else {
                            program.bindDouble(idx, d)
                        }
                    }
                    is String -> program.bindString(idx, v)
                    else -> program.bindString(idx, v.toString())
                }
            } catch (e: IllegalArgumentException) {
                throw BakeNativeModuleError("E_ARGUMENT", "Sqlite: failed to bind parameter at index $i: ${e.message ?: e}")
            }
        }
    }

    companion object {
        private fun unknownHandle(handle: String) =
            BakeNativeModuleError("E_ARGUMENT", "Sqlite: unknown or closed database handle \"$handle\"")

        private val LEADING_COMMENTS = Regex("""^(?:\s++|--[^\n]*+|/\*[\s\S]*?\*/)++""")

        /** Android reads the kind of a statement from its first letters, and SQLite allows comments before them. */
        private fun withoutLeadingComments(sql: String) = sql.replaceFirst(LEADING_COMMENTS, "").ifEmpty { sql }

        private fun begins(sql: String) =
            DatabaseUtils.getSqlStatementType(sql) == DatabaseUtils.STATEMENT_BEGIN

        /**
         * SQLite has no transaction inside a transaction. Android counts them instead, and when an
         * inner one fails, the outer COMMIT takes everything back without an error.
         */
        private fun requireNoTransaction(db: SQLiteDatabase) {
            if (db.inTransaction()) throw SQLException("cannot start a transaction within a transaction")
        }

        /** What SQLite refuses is `E_FAILED` in JS. Android reports a COMMIT without BEGIN as a wrong state. */
        private inline fun <T> sqlite(member: String, work: () -> T): T = try {
            work()
        } catch (e: SQLException) {
            throw BakeNativeModuleError("E_FAILED", "Sqlite.$member failed: ${e.message ?: e}")
        } catch (e: IllegalStateException) {
            throw BakeNativeModuleError("E_FAILED", "Sqlite.$member failed: ${e.message ?: e}")
        }

        private fun validateDatabaseName(name: String) {
            if (name.isBlank()) {
                throw BakeNativeModuleError("E_ARGUMENT", "Sqlite.open: database name is empty")
            }
            if (name.indexOf('\u0000') >= 0) {
                throw BakeNativeModuleError("E_ARGUMENT", "Sqlite.open: database name contains NUL byte")
            }
            if (name == ":memory:") return
            val segments = name.split('/', '\\')
            if (segments.any { it == ".." }) {
                throw BakeNativeModuleError("E_ARGUMENT", "Sqlite.open: database path must not contain \"..\"")
            }
            if (!name.startsWith("/")) {
                if (name == "." || name.contains('/') || name.contains('\\')) {
                    throw BakeNativeModuleError("E_ARGUMENT", "Sqlite.open: relative database name must not contain path separators")
                }
            }
        }
    }
}
