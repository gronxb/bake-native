// Tests for Sqlite.swift: the members as JS calls them (invokeAsync), over real SQLite3
// databases (:memory: and temp files cleaned up in tearDown).
import Foundation
import XCTest
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
@testable import BakeNativeAppModules

final class SqliteTests: XCTestCase {
  private var dir: URL!
  private var m: SqliteModule!

  override func setUpWithError() throws {
    dir = FileManager.default.temporaryDirectory
      .appendingPathComponent("SqliteTests-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    m = SqliteModule(baseDirectory: dir)
  }

  override func tearDown() {
    m = nil
    if let dir {
      try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: dir.path)
      if let items = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) {
        for item in items {
          try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: item.path)
        }
      }
      try? FileManager.default.removeItem(at: dir)
    }
  }

  private func assertCode(
    _ expected: String,
    _ label: String = "",
    file: StaticString = #filePath,
    line: UInt = #line,
    _ call: () async throws -> Any?
  ) async {
    do {
      _ = try await call()
      XCTFail("expected \(expected) \(label)", file: file, line: line)
    } catch {
      let actual = (error as? BakeNativeModuleError)?.code ?? "\(error)"
      XCTAssertEqual(actual, expected, label, file: file, line: line)
    }
  }

  func testCrudParameterTypesAndBlobBase64() async throws {
    let handleRaw = try await m.invokeAsync("open", [":memory:"])
    let handle = try XCTUnwrap(handleRaw as? String)

    _ = try await m.invokeAsync("execute", [
      handle,
      "CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT, score REAL, flag INTEGER, big REAL, bin BLOB, opt TEXT)",
    ])

    let hugeDouble = 9223372036854775808.0 // Double(Int64.max): must bind as float, never trap Int64 conversion
    let insRaw = try await m.invokeAsync("execute", [
      handle,
      "INSERT INTO notes (body, score, flag, big, bin, opt) VALUES (?, ?, ?, ?, X'68656C6C6F', ?)",
      ["hello 🐙", 3.25, true, hugeDouble, NSNull()],
    ])
    let ins = try XCTUnwrap(insRaw as? [String: Any])
    XCTAssertEqual((ins["changes"] as? NSNumber)?.intValue, 1)
    XCTAssertEqual((ins["lastInsertRowId"] as? NSNumber)?.intValue, 1)

    // Empty string column must come back as "" (not NSNull).
    _ = try await m.invokeAsync("execute", [
      handle,
      "INSERT INTO notes (body, score, flag, big, bin, opt) VALUES (?, ?, ?, ?, X'', ?)",
      ["", 0.0, false, 42, "ok"],
    ])

    let qRaw = try await m.invokeAsync("query", [
      handle,
      "SELECT body, score, flag, big, bin, opt FROM notes ORDER BY id ASC",
    ])
    let q = try XCTUnwrap(qRaw as? [String: Any])
    XCTAssertEqual(q["columns"] as? [String], ["body", "score", "flag", "big", "bin", "opt"])
    let rows = try XCTUnwrap(q["rows"] as? [[Any]])
    XCTAssertEqual(rows.count, 2)

    XCTAssertEqual(rows[0][0] as? String, "hello 🐙")
    XCTAssertEqual((rows[0][1] as? NSNumber)?.doubleValue, 3.25)
    XCTAssertEqual((rows[0][2] as? NSNumber)?.intValue, 1)
    XCTAssertEqual((rows[0][3] as? NSNumber)?.doubleValue, hugeDouble)
    XCTAssertEqual(rows[0][4] as? String, "aGVsbG8=")
    XCTAssertTrue(rows[0][5] is NSNull)

    XCTAssertEqual(rows[1][0] as? String, "")
    XCTAssertEqual((rows[1][2] as? NSNumber)?.intValue, 0)
    XCTAssertEqual((rows[1][3] as? NSNumber)?.intValue, 42)
    XCTAssertEqual(rows[1][4] as? String, "")
    XCTAssertEqual(rows[1][5] as? String, "ok")

    _ = try await m.invokeAsync("close", [handle])
  }

  func testFilePersistenceAcrossReopenAndReadOnlyFailClosed() async throws {
    // Bare DB name lives inside injected baseDirectory and persists across reopen.
    let h1Raw = try await m.invokeAsync("open", ["app.db"])
    let h1 = try XCTUnwrap(h1Raw as? String)
    _ = try await m.invokeAsync("execute", [h1, "CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT)"])
    _ = try await m.invokeAsync("execute", [h1, "INSERT INTO kv VALUES (?, ?)", ["mode", "dark"]])
    _ = try await m.invokeAsync("close", [h1])

    let h2Raw = try await m.invokeAsync("open", ["app.db"])
    let h2 = try XCTUnwrap(h2Raw as? String)
    let resRaw = try await m.invokeAsync("query", [h2, "SELECT v FROM kv WHERE k = ?", ["mode"]])
    let res = try XCTUnwrap(resRaw as? [String: Any])
    let rows = try XCTUnwrap(res["rows"] as? [[Any]])
    XCTAssertEqual(rows.first?.first as? String, "dark")
    _ = try await m.invokeAsync("close", [h2])

    // Read-only file: reading succeeds, writing fails closed with E_FAILED.
    let dbFile = dir.appendingPathComponent("app.db")
    try FileManager.default.setAttributes([.posixPermissions: 0o444], ofItemAtPath: dbFile.path)
    let hRoRaw = try await m.invokeAsync("open", [dbFile.path])
    let hRo = try XCTUnwrap(hRoRaw as? String)
    let roResRaw = try await m.invokeAsync("query", [hRo, "SELECT v FROM kv"])
    let roRes = try XCTUnwrap(roResRaw as? [String: Any])
    XCTAssertEqual((roRes["rows"] as? [[Any]])?.count, 1)
    await assertCode("E_FAILED") { try await self.m.invokeAsync("execute", [hRo, "INSERT INTO kv VALUES ('a', 'b')"]) }
    _ = try await m.invokeAsync("close", [hRo])
  }

  #if os(macOS)
  /// Only compares paths: the folder of a real app is neither made nor read.
  func testAMacAppGetsAFolderOfItsOwn() {
    XCTAssertEqual(SqliteModule().databaseDirectory, AppDirectories.current.databases)
  }

  func testADatabaseInAFolderOfTheAppOpensBeforeTheFolderIsThere() async throws {
    let docs = dir.appendingPathComponent("docs", isDirectory: true)
    let app = SqliteModule(ownFolders: [docs])
    let handle = try await app.open(name: docs.appendingPathComponent("app.db").path)
    try await app.close(handle: handle)
    await assertCode("E_FAILED", "a folder that is not the app's is not made") {
      try await app.open(name: self.dir.appendingPathComponent("other/app.db").path)
    }
  }

  func testADatabaseInTheOldFolderIsNamedWhileTheNewOneIsMissing() {
    let old = dir.appendingPathComponent("shared/app.db")
    let new = dir.appendingPathComponent("own/app.db")
    let note = { (there: [URL]) in SqliteModule.noteOfMove(from: old, to: new) { there.contains($0) } }
    XCTAssertNil(note([]))
    XCTAssertNil(note([new]))
    XCTAssertNil(note([old, new]))
    XCTAssertEqual(note([old])?.hasSuffix("by its path: \(old.path)"), true)
  }
  #endif

  func testExecuteBatchCommitsAndRollsBackAtomically() async throws {
    let handleRaw = try await m.invokeAsync("open", [":memory:"])
    let handle = try XCTUnwrap(handleRaw as? String)
    _ = try await m.invokeAsync("executeBatch", [
      handle,
      [
        "CREATE TABLE ledger (id INTEGER PRIMARY KEY, amount INTEGER NOT NULL)",
        "INSERT INTO ledger VALUES (1, 100)",
        "INSERT INTO ledger VALUES (2, 200)",
      ],
    ])

    // Failing statement in the middle must roll back the entire batch.
    await assertCode("E_FAILED") {
      try await self.m.invokeAsync("executeBatch", [
        handle,
        [
          "INSERT INTO ledger VALUES (3, 300)",
          "INSERT INTO ledger VALUES (1, 999)", // duplicate PRIMARY KEY
        ],
      ])
    }

    let qRaw = try await m.invokeAsync("query", [handle, "SELECT COUNT(*) FROM ledger"])
    let q = try XCTUnwrap(qRaw as? [String: Any])
    let rows = try XCTUnwrap(q["rows"] as? [[Any]])
    XCTAssertEqual((rows[0][0] as? NSNumber)?.intValue, 2)
    _ = try await m.invokeAsync("close", [handle])
  }

  func testATransactionMadeOfSeparateCalls() async throws {
    let raw = try await m.invokeAsync("open", ["steps.db"])
    let handle = try XCTUnwrap(raw as? String)
    for sql in ["BEGIN IMMEDIATE", "CREATE TABLE t (id INTEGER PRIMARY KEY)", "INSERT INTO t VALUES (1)"] {
      _ = try await m.invokeAsync("execute", [handle, sql])
    }
    // SQLite has no transaction inside a transaction, and the open one keeps its rows.
    await assertCode("E_FAILED") {
      try await self.m.invokeAsync("executeBatch", [handle, ["INSERT INTO t VALUES (2)"]])
    }
    await assertCode("E_FAILED") { try await self.m.invokeAsync("execute", [handle, "BEGIN"]) }
    _ = try await m.invokeAsync("execute", [handle, "COMMIT"])
    let result = try await m.invokeAsync("query", [handle, "SELECT COUNT(*) FROM t"])
    let rows = try XCTUnwrap((result as? [String: Any])?["rows"] as? [[Any]])
    XCTAssertEqual((rows[0][0] as? NSNumber)?.intValue, 1)
    _ = try await m.invokeAsync("close", [handle])
  }

  func testClosedUnknownHandlesPathTraversalAndBadArgsFailClosed() async throws {
    // Unknown handle close is a no-op; execute/query/executeBatch reject E_ARGUMENT.
    _ = try await m.invokeAsync("close", ["nonexistent"])
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("execute", ["nonexistent", "SELECT 1"]) }
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("query", ["nonexistent", "SELECT 1"]) }
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("executeBatch", ["nonexistent", ["SELECT 1"]]) }

    // Closed handle fails closed with E_ARGUMENT; second close is idempotent.
    let handleRaw = try await m.invokeAsync("open", [":memory:"])
    let handle = try XCTUnwrap(handleRaw as? String)
    _ = try await m.invokeAsync("close", [handle])
    _ = try await m.invokeAsync("close", [handle])
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("query", [handle, "SELECT 1"]) }

    // Path traversal, empty/whitespace, NUL bytes rejected with E_ARGUMENT.
    for badName in ["", "   ", ".", "..", "../escape.db", "sub/app.db", "sub\\app.db", "bad\0.db", "/tmp/../escape.db"] {
      await assertCode("E_ARGUMENT", badName) { try await self.m.invokeAsync("open", [badName]) }
    }

    // Empty SQL, comment-only SQL, NUL SQL, extra bind params, and syntax errors.
    let hRaw = try await m.invokeAsync("open", [":memory:"])
    let h = try XCTUnwrap(hRaw as? String)
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("execute", [h, "   "]) }
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("execute", [h, "-- only a comment"]) }
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("execute", [h, "SELECT 1\0"]) }
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("query", [h, "   "]) }
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("query", [h, "SELECT 1\0"]) }
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("executeBatch", [h, ["SELECT 1\0"]]) }
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("query", [h, "SELECT ?", [1, 2]]) }
    await assertCode("E_FAILED") { try await self.m.invokeAsync("query", [h, "NOT VALID SQL"]) }
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("open", [123]) }
    _ = try await m.invokeAsync("close", [h])
  }
}
