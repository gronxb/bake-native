// Sqlite on Android: built-in android.database.sqlite.SQLiteDatabase (zero external deps).
// Spec: Sqlite.native.ts next to this file. Copied into the app by `bake add sqlite`
// (registry/modules/sqlite); the app owns it.
package bakenative.app.sqlite

import android.content.Context
import android.database.Cursor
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

/** `native.Sqlite`. `context`: the view's context. */
class SqliteModule(context: Context) : SqliteSpec() {
    private class DbEntry(val db: SQLiteDatabase) {
        val lock = Any()
        var closed = false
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
        synchronized(entry.lock) {
            if (entry.closed) return
            entry.closed = true
            try {
                entry.db.close()
            } catch (e: SQLException) {
                throw BakeNativeModuleError("E_FAILED", "Sqlite.close failed: ${e.message ?: e}")
            }
        }
    }

    override suspend fun execute(handle: String, sql: String, params: List<Any?>?): SqliteExecuteResult {
        if (sql.isBlank()) {
            throw BakeNativeModuleError("E_ARGUMENT", "Sqlite.execute: SQL statement is empty")
        }
        if (sql.indexOf('\u0000') >= 0) {
            throw BakeNativeModuleError("E_ARGUMENT", "Sqlite.execute: SQL contains NUL byte")
        }
        val entry = requireEntry(handle)
        return synchronized(entry.lock) {
            if (entry.closed) {
                throw BakeNativeModuleError("E_ARGUMENT", "Sqlite: unknown or closed database handle \"$handle\"")
            }
            val db = entry.db
            try {
                val stmt = db.compileStatement(sql)
                stmt.use { s ->
                    bindProgram(s, params ?: emptyList())
                    s.execute()
                }
                var changes = 0L
                var lastInsertRowId = 0L
                db.rawQuery("SELECT changes(), last_insert_rowid()", null).use { cursor ->
                    if (cursor.moveToFirst()) {
                        changes = cursor.getLong(0)
                        lastInsertRowId = cursor.getLong(1)
                    }
                }
                SqliteExecuteResult(changes = changes, lastInsertRowId = lastInsertRowId)
            } catch (e: BakeNativeModuleError) {
                throw e
            } catch (e: SQLException) {
                throw BakeNativeModuleError("E_FAILED", "Sqlite.execute failed: ${e.message ?: e}")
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
        val entry = requireEntry(handle)
        val boundParams = params ?: emptyList()
        return synchronized(entry.lock) {
            if (entry.closed) {
                throw BakeNativeModuleError("E_ARGUMENT", "Sqlite: unknown or closed database handle \"$handle\"")
            }
            val db = entry.db
            try {
                val factory = SQLiteDatabase.CursorFactory { _, masterQuery, editTable, query ->
                    bindProgram(query, boundParams)
                    SQLiteCursor(masterQuery, editTable, query)
                }
                db.rawQueryWithFactory(factory, sql, null, "").use { cursor ->
                    val colCount = cursor.columnCount
                    val columns = (0 until colCount).map { cursor.getColumnName(it) }
                    val rows = mutableListOf<List<Any?>>()
                    while (cursor.moveToNext()) {
                        val row = ArrayList<Any?>(colCount)
                        for (i in 0 until colCount) {
                            row.add(
                                when (cursor.getType(i)) {
                                    Cursor.FIELD_TYPE_NULL -> null
                                    Cursor.FIELD_TYPE_INTEGER -> cursor.getLong(i).toDouble()
                                    Cursor.FIELD_TYPE_FLOAT -> cursor.getDouble(i)
                                    Cursor.FIELD_TYPE_STRING -> cursor.getString(i)
                                    Cursor.FIELD_TYPE_BLOB -> Base64.getEncoder().encodeToString(cursor.getBlob(i))
                                    else -> null
                                }
                            )
                        }
                        rows.add(row)
                    }
                    SqliteQueryResult(columns = columns, rows = rows)
                }
            } catch (e: BakeNativeModuleError) {
                throw e
            } catch (e: SQLException) {
                throw BakeNativeModuleError("E_FAILED", "Sqlite.query failed: ${e.message ?: e}")
            }
        }
    }

    override suspend fun executeBatch(handle: String, statements: List<String>) {
        for (sql in statements) {
            if (sql.indexOf('\u0000') >= 0) {
                throw BakeNativeModuleError("E_ARGUMENT", "Sqlite.executeBatch: SQL contains NUL byte")
            }
        }
        val entry = requireEntry(handle)
        synchronized(entry.lock) {
            if (entry.closed) {
                throw BakeNativeModuleError("E_ARGUMENT", "Sqlite: unknown or closed database handle \"$handle\"")
            }
            val db = entry.db
            db.beginTransaction()
            try {
                for (sql in statements) {
                    db.execSQL(sql)
                }
                db.setTransactionSuccessful()
            } catch (e: SQLException) {
                throw BakeNativeModuleError("E_FAILED", "Sqlite.executeBatch failed: ${e.message ?: e}")
            } finally {
                db.endTransaction()
            }
        }
    }

    private fun requireEntry(handle: String): DbEntry =
        databases[handle]
            ?: throw BakeNativeModuleError("E_ARGUMENT", "Sqlite: unknown or closed database handle \"$handle\"")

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
