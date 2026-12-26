// Sqlite on iOS and macOS: built-in SQLite3 C API (zero external dependencies, zero ObjC).
// Spec: Sqlite.native.ts next to this file; bake build generates SqliteSpec. Copied into the
// app by `bake add sqlite` (registry/modules/sqlite); the app owns it.
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import Foundation
import SQLite3

/// `native.Sqlite`: local SQLite databases via the system `SQLite3` C library.
public final class SqliteModule: SqliteSpec, @unchecked Sendable {
  private static let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

  private final class DatabaseEntry: @unchecked Sendable {
    let pointer: OpaquePointer
    let lock = NSLock()
    var isClosed = false

    init(pointer: OpaquePointer) {
      self.pointer = pointer
    }
  }

  private let lock = NSLock()
  private var databases: [String: DatabaseEntry] = [:]
  private let baseDirectory: URL?

  public init(baseDirectory: URL? = nil) {
    self.baseDirectory = baseDirectory
    #if os(macOS)
    let own = AppDirectories.current
    ownFolders = [own.documents, own.cache, own.temporary, own.databases]
    #endif
  }

  #if os(macOS)
  private let ownFolders: [URL]

  /// Tests give the folders of the app.
  init(ownFolders: [URL]) {
    baseDirectory = nil
    self.ownFolders = ownFolders
  }

  /// All apps kept their databases in one folder before. Which app a file there belongs to is not known, so
  /// `bake dev` only names it, the one time that the new file is not there yet.
  static func noteOfMove(from old: URL, to new: URL, exists: (URL) -> Bool) -> String? {
    guard !exists(new), exists(old) else { return nil }
    return "Sqlite.open: this app's databases are now in \(new.deletingLastPathComponent().path). The folder that all "
      + "apps shared before has a database with this name. If it is this app's, move it or open it by its path: \(old.path)"
  }
  #endif

  deinit {
    lock.lock()
    let openEntries = Array(databases.values)
    databases.removeAll()
    lock.unlock()
    for entry in openEntries {
      entry.lock.lock()
      if !entry.isClosed {
        entry.isClosed = true
        sqlite3_close_v2(entry.pointer)
      }
      entry.lock.unlock()
    }
  }

  /// Where a database without a path is. Nothing is created or read here.
  var databaseDirectory: URL {
    if let baseDirectory { return baseDirectory }
    #if os(macOS)
    return AppDirectories.current.databases
    #else
    let baseDir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    return baseDir.appendingPathComponent("bakenative-sqlite", isDirectory: true)
    #endif
  }

  private static func validateDatabaseName(_ name: String) throws {
    guard !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Sqlite.open: database name is empty")
    }
    guard !name.contains("\0") else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Sqlite.open: database name contains NUL byte")
    }
    if name == ":memory:" { return }
    let segments = name.split(whereSeparator: { $0 == "/" || $0 == "\\" })
    if segments.contains("..") {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Sqlite.open: database path must not contain \"..\"")
    }
    if !name.hasPrefix("/") {
      if name == "." || name.contains("/") || name.contains("\\") {
        throw BakeNativeModuleError(code: "E_ARGUMENT", "Sqlite.open: relative database name must not contain path separators")
      }
    }
  }

  public func open(name: String) async throws -> String {
    try Self.validateDatabaseName(name)
    let path: String
    if name == ":memory:" || name.hasPrefix("/") {
      path = name
      #if os(macOS)
      // The app's Documents folder, for example, may not be there yet.
      try? AppDirectories.create(ownFolders, for: URL(fileURLWithPath: name))
      #endif
    } else {
      let dbDir = databaseDirectory
      do {
        try FileManager.default.createDirectory(at: dbDir, withIntermediateDirectories: true)
      } catch {
        throw BakeNativeModuleError(code: "E_FAILED", "Sqlite.open: \(error.localizedDescription)")
      }
      let file = dbDir.appendingPathComponent(name)
      path = file.path
      #if os(macOS)
      if baseDirectory == nil, AppDirectories.isDevelopment,
         let old = AppDirectories.current.sharedDatabases?.appendingPathComponent(name),
         let note = Self.noteOfMove(from: old, to: file, exists: { FileManager.default.fileExists(atPath: $0.path) }) {
        AppDirectories.warn(note)
      }
      #endif
    }

    var db: OpaquePointer?
    let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX
    let rc = sqlite3_open_v2(path, &db, flags, nil)
    guard rc == SQLITE_OK, let handlePtr = db else {
      let msg = db.flatMap { sqlite3_errmsg($0) }.map { String(cString: $0) } ?? "sqlite3_open_v2 failed (\(rc))"
      if let db { sqlite3_close_v2(db) }
      throw BakeNativeModuleError(code: "E_FAILED", "Sqlite.open: \(msg)")
    }

    let handle = UUID().uuidString
    lock.withLock {
      databases[handle] = DatabaseEntry(pointer: handlePtr)
    }
    return handle
  }

  public func close(handle: String) async throws {
    let entry = lock.withLock {
      databases.removeValue(forKey: handle)
    }
    guard let entry else { return }
    try entry.lock.withLock {
      guard !entry.isClosed else { return }
      entry.isClosed = true
      let rc = sqlite3_close_v2(entry.pointer)
      if rc != SQLITE_OK {
        throw BakeNativeModuleError(code: "E_FAILED", "Sqlite.close failed (\(rc))")
      }
    }
  }

  public func execute(handle: String, sql: String, params: [BakeNativeAny]?) async throws -> SqliteExecuteResult {
    guard !sql.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Sqlite.execute: SQL statement is empty")
    }
    guard !sql.contains("\0") else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Sqlite.execute: SQL contains NUL byte")
    }
    let entry = try requireEntry(handle)
    return try entry.lock.withLock {
      guard !entry.isClosed else {
        throw BakeNativeModuleError(code: "E_ARGUMENT", "Sqlite: unknown or closed database handle \"\(handle)\"")
      }
      let db = entry.pointer

      var stmt: OpaquePointer?
      guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else {
        throw sqliteError(db, "Sqlite.execute prepare")
      }
      guard let stmt else {
        throw BakeNativeModuleError(code: "E_ARGUMENT", "Sqlite.execute: SQL contains no executable statement")
      }
      defer { sqlite3_finalize(stmt) }

      try bind(stmt, params: params ?? [])

      while true {
        let rc = sqlite3_step(stmt)
        if rc == SQLITE_DONE { break }
        if rc == SQLITE_ROW { continue }
        throw sqliteError(db, "Sqlite.execute step")
      }
      return SqliteExecuteResult(
        changes: Int(sqlite3_changes(db)),
        lastInsertRowId: Int(sqlite3_last_insert_rowid(db))
      )
    }
  }

  public func query(handle: String, sql: String, params: [BakeNativeAny]?) async throws -> SqliteQueryResult {
    guard !sql.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Sqlite.query: SQL statement is empty")
    }
    guard !sql.contains("\0") else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Sqlite.query: SQL contains NUL byte")
    }
    let entry = try requireEntry(handle)
    return try entry.lock.withLock {
      guard !entry.isClosed else {
        throw BakeNativeModuleError(code: "E_ARGUMENT", "Sqlite: unknown or closed database handle \"\(handle)\"")
      }
      let db = entry.pointer

      var stmt: OpaquePointer?
      guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else {
        throw sqliteError(db, "Sqlite.query prepare")
      }
      guard let stmt else {
        throw BakeNativeModuleError(code: "E_ARGUMENT", "Sqlite.query: SQL contains no executable statement")
      }
      defer { sqlite3_finalize(stmt) }

      try bind(stmt, params: params ?? [])

      let colCount = Int(sqlite3_column_count(stmt))
      var columns: [String] = []
      columns.reserveCapacity(colCount)
      for i in 0..<colCount {
        let name = sqlite3_column_name(stmt, Int32(i)).map { String(cString: $0) } ?? "col_\(i)"
        columns.append(name)
      }

      var rows: [[BakeNativeAny]] = []
      while true {
        let rc = sqlite3_step(stmt)
        if rc == SQLITE_DONE { break }
        guard rc == SQLITE_ROW else {
          throw sqliteError(db, "Sqlite.query step")
        }
        var row: [BakeNativeAny] = []
        row.reserveCapacity(colCount)
        for i in 0..<colCount {
          let idx = Int32(i)
          let jsVal: Any
          switch sqlite3_column_type(stmt, idx) {
          case SQLITE_NULL:
            jsVal = NSNull()
          case SQLITE_INTEGER:
            jsVal = Int(sqlite3_column_int64(stmt, idx))
          case SQLITE_FLOAT:
            jsVal = sqlite3_column_double(stmt, idx)
          case SQLITE_TEXT:
            let count = Int(sqlite3_column_bytes(stmt, idx))
            if count > 0, let ptr = sqlite3_column_text(stmt, idx) {
              jsVal = String(decoding: UnsafeBufferPointer(start: ptr, count: count), as: UTF8.self)
            } else {
              jsVal = ""
            }
          case SQLITE_BLOB:
            let count = Int(sqlite3_column_bytes(stmt, idx))
            if count > 0, let ptr = sqlite3_column_blob(stmt, idx) {
              jsVal = Data(bytes: ptr, count: count).base64EncodedString()
            } else {
              jsVal = ""
            }
          default:
            jsVal = NSNull()
          }
          row.append(try BakeNativeAny.fromJS(jsVal))
        }
        rows.append(row)
      }

      return SqliteQueryResult(columns: columns, rows: rows)
    }
  }

  public func executeBatch(handle: String, statements: [String]) async throws {
    for sql in statements where sql.contains("\0") {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Sqlite.executeBatch: SQL contains NUL byte")
    }
    let entry = try requireEntry(handle)
    try entry.lock.withLock {
      guard !entry.isClosed else {
        throw BakeNativeModuleError(code: "E_ARGUMENT", "Sqlite: unknown or closed database handle \"\(handle)\"")
      }
      let db = entry.pointer
      try execRaw(db, "BEGIN IMMEDIATE")
      do {
        for sql in statements {
          try execRaw(db, sql)
        }
        try execRaw(db, "COMMIT")
      } catch {
        _ = try? execRaw(db, "ROLLBACK")
        throw error
      }
    }
  }

  private func requireEntry(_ handle: String) throws -> DatabaseEntry {
    let entry = lock.withLock { databases[handle] }
    guard let entry else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Sqlite: unknown or closed database handle \"\(handle)\"")
    }
    return entry
  }

  private func execRaw(_ db: OpaquePointer, _ sql: String) throws {
    var errPtr: UnsafeMutablePointer<CChar>?
    let rc = sqlite3_exec(db, sql, nil, nil, &errPtr)
    if rc != SQLITE_OK {
      let msg = errPtr.map { String(cString: $0) } ?? String(cString: sqlite3_errmsg(db))
      if let errPtr { sqlite3_free(errPtr) }
      throw BakeNativeModuleError(code: "E_FAILED", "Sqlite: \(msg)")
    }
  }

  private func bind(_ stmt: OpaquePointer, params: [BakeNativeAny]) throws {
    for (i, param) in params.enumerated() {
      let idx = Int32(i + 1)
      let raw = param.toJS()
      let rc: Int32
      if raw is NSNull {
        rc = sqlite3_bind_null(stmt, idx)
      } else if let b = raw as? Bool {
        rc = sqlite3_bind_int64(stmt, idx, b ? 1 : 0)
      } else if let n = raw as? Int {
        rc = sqlite3_bind_int64(stmt, idx, Int64(n))
      } else if let n = raw as? Int64 {
        rc = sqlite3_bind_int64(stmt, idx, n)
      } else if let d = raw as? Double {
        if d.isFinite && d.rounded() == d && d >= Double(Int64.min) && d < 9223372036854775808.0 {
          rc = sqlite3_bind_int64(stmt, idx, Int64(d))
        } else {
          rc = sqlite3_bind_double(stmt, idx, d)
        }
      } else if let s = raw as? String {
        rc = sqlite3_bind_text(stmt, idx, s, -1, Self.transient)
      } else {
        rc = sqlite3_bind_text(stmt, idx, String(describing: raw), -1, Self.transient)
      }
      if rc != SQLITE_OK {
        throw BakeNativeModuleError(code: "E_ARGUMENT", "Sqlite: failed to bind parameter at index \(i)")
      }
    }
  }

  private func sqliteError(_ db: OpaquePointer, _ op: String) -> BakeNativeModuleError {
    let msg = sqlite3_errmsg(db).map { String(cString: $0) } ?? "SQLite error"
    return BakeNativeModuleError(code: "E_FAILED", "\(op): \(msg)")
  }
}
