// Tests for FileSystem.swift: the members as JS calls them (invoke / invokeAsync), over real
// temporary directories removed in tearDown, plus an injected downloader for offline HTTP tests.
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

final class FileSystemTests: XCTestCase {
  private var root: URL!
  private var m: FileSystemModule!

  override func setUpWithError() throws {
    root = FileManager.default.temporaryDirectory
      .appendingPathComponent("FileSystemTests-\(UUID().uuidString)", isDirectory: true)
    let docs = root.appendingPathComponent("docs", isDirectory: true)
    let cache = root.appendingPathComponent("cache", isDirectory: true)
    let tmp = root.appendingPathComponent("tmp", isDirectory: true)
    try FileManager.default.createDirectory(at: docs, withIntermediateDirectories: true)
    try FileManager.default.createDirectory(at: cache, withIntermediateDirectories: true)
    try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
    m = FileSystemModule(documentDirectory: docs, cacheDirectory: cache, tempDirectory: tmp)
  }

  override func tearDown() {
    if let root { try? FileManager.default.removeItem(at: root) }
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

  func testDirectoryConstantsEndWithSlash() throws {
    let docs = try XCTUnwrap(try m.invoke("documentDirectory") as? String)
    let cache = try XCTUnwrap(try m.invoke("cacheDirectory") as? String)
    let tmp = try XCTUnwrap(try m.invoke("tempDirectory") as? String)
    XCTAssertTrue(docs.hasPrefix("file://") && docs.hasSuffix("/"))
    XCTAssertTrue(cache.hasPrefix("file://") && cache.hasSuffix("/"))
    XCTAssertTrue(tmp.hasPrefix("file://") && tmp.hasSuffix("/"))
  }

  func testWriteReadInfoBase64AndTempHandoff() async throws {
    let docs = try XCTUnwrap(try m.invoke("documentDirectory") as? String)
    let file = "\(docs)nested/notes.txt"

    let missingRaw = try await m.invokeAsync("getInfo", [file])
    let missing = try XCTUnwrap(missingRaw as? [String: Any])
    XCTAssertEqual(missing["exists"] as? Bool, false)
    XCTAssertEqual(missing["isDirectory"] as? Bool, false)

    _ = try await m.invokeAsync("writeAsString", [file, "hello 🐙"])
    let readText = try await m.invokeAsync("readAsString", [file]) as? String
    XCTAssertEqual(readText, "hello 🐙")
    let b64Raw = try await m.invokeAsync("readAsString", [file, ["encoding": "base64"]])
    let b64 = try XCTUnwrap(b64Raw as? String)
    XCTAssertEqual(b64, Data("hello 🐙".utf8).base64EncodedString())

    let infoRaw = try await m.invokeAsync("getInfo", [file])
    let info = try XCTUnwrap(infoRaw as? [String: Any])
    XCTAssertEqual(info["exists"] as? Bool, true)
    XCTAssertEqual(info["isDirectory"] as? Bool, false)
    XCTAssertEqual((info["size"] as? NSNumber)?.intValue, Data("hello 🐙".utf8).count)
    XCTAssertEqual(info["mimeType"] as? String, "text/plain")
    XCTAssertNotNil(info["modificationTime"])

    // Base64 write with whitespace succeeds; invalid base64 rejects E_ARGUMENT.
    let bin = "\(docs)bin.dat"
    _ = try await m.invokeAsync("writeAsString", [bin, "aGVs\nbG8=", ["encoding": "base64"]])
    let binText = try await m.invokeAsync("readAsString", [bin]) as? String
    XCTAssertEqual(binText, "hello")
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("writeAsString", [bin, "not!base64!", ["encoding": "base64"]]) }
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("writeAsString", [bin, "!!!", ["encoding": "base64"]]) }

    // toTempFile copies into configured tempDirectory handoff folder.
    let tempDir = try XCTUnwrap(try m.invoke("tempDirectory") as? String)
    let handoffRaw = try await m.invokeAsync("toTempFile", [file])
    let handoff = try XCTUnwrap(handoffRaw as? [String: Any])
    let handoffUri = try XCTUnwrap(handoff["uri"] as? String)
    XCTAssertTrue(handoffUri.hasPrefix(tempDir), "expected \(handoffUri) under \(tempDir)")
    XCTAssertTrue(handoffUri.hasSuffix(".txt"))
    let handoffText = try await m.invokeAsync("readAsString", [handoffUri]) as? String
    XCTAssertEqual(handoffText, "hello 🐙")
  }

  func testCopyMoveDeleteAndDirectoryOperations() async throws {
    let docs = try XCTUnwrap(try m.invoke("documentDirectory") as? String)
    let cache = try XCTUnwrap(try m.invoke("cacheDirectory") as? String)

    // makeDirectory without intermediates fails if parent missing, succeeds with intermediates and is idempotent.
    let deepDir = "\(docs)a/b/c"
    await assertCode("E_FAILED") { try await self.m.invokeAsync("makeDirectory", [deepDir]) }
    _ = try await m.invokeAsync("makeDirectory", [deepDir, ["intermediates": true]])
    _ = try await m.invokeAsync("makeDirectory", [deepDir])

    let f1 = "\(deepDir)/z.txt"
    let f2 = "\(deepDir)/a.txt"
    _ = try await m.invokeAsync("writeAsString", [f1, "z"])
    _ = try await m.invokeAsync("writeAsString", [f2, "a"])
    let listed = try await m.invokeAsync("readDirectory", [deepDir]) as? [String]
    XCTAssertEqual(listed, ["a.txt", "z.txt"])

    // Self-copy and self-move must NOT destroy the file.
    _ = try await m.invokeAsync("copy", [f1, f1])
    _ = try await m.invokeAsync("move", [f1, f1])
    let stillThere = try await m.invokeAsync("readAsString", [f1]) as? String
    XCTAssertEqual(stillThere, "z")

    // Copy and move across directories.
    let copied = "\(cache)copied.txt"
    let moved = "\(cache)moved.txt"
    _ = try await m.invokeAsync("copy", [f1, copied])
    _ = try await m.invokeAsync("move", [copied, moved])
    let copiedInfo = try await m.invokeAsync("getInfo", [copied]) as? [String: Any]
    XCTAssertEqual(copiedInfo?["exists"] as? Bool, false)
    let movedText = try await m.invokeAsync("readAsString", [moved]) as? String
    XCTAssertEqual(movedText, "z")

    // Copying or moving a directory into itself must fail with E_ARGUMENT.
    let dirA = "\(docs)a"
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("copy", [dirA, "\(dirA)/sub"]) }
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("move", [dirA, "\(dirA)/sub"]) }

    // Delete & idempotent delete.
    _ = try await m.invokeAsync("delete", [moved])
    await assertCode("E_NOT_FOUND") { try await self.m.invokeAsync("delete", [moved]) }
    _ = try await m.invokeAsync("delete", [moved, ["idempotent": true]])

    // Error codes for type/existence mismatches.
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("readDirectory", [f1]) }
    await assertCode("E_NOT_FOUND") { try await self.m.invokeAsync("readDirectory", ["\(docs)nope"]) }
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("toTempFile", [deepDir]) }
    await assertCode("E_FAILED") { try await self.m.invokeAsync("makeDirectory", [f1]) }
    await assertCode("E_NOT_FOUND") { try await self.m.invokeAsync("readAsString", ["\(docs)missing.txt"]) }
    await assertCode("E_NOT_FOUND") { try await self.m.invokeAsync("copy", ["\(docs)missing.txt", "\(cache)x.txt"]) }
    await assertCode("E_NOT_FOUND") { try await self.m.invokeAsync("move", ["\(docs)missing.txt", "\(cache)x.txt"]) }
  }

  func testDownloadFileAndRemoteToTempFile() async throws {
    let tmpDir = root.appendingPathComponent("tmp", isDirectory: true)
    let docs = root.appendingPathComponent("docs", isDirectory: true)
    let cache = root.appendingPathComponent("cache", isDirectory: true)
    final class AuthBox: @unchecked Sendable {
      private let lock = NSLock()
      private var value: String?
      func set(_ v: String?) { lock.withLock { value = v } }
      func get() -> String? { lock.withLock { value } }
    }
    let authBox = AuthBox()

    let mod = FileSystemModule(
      documentDirectory: docs,
      cacheDirectory: cache,
      tempDirectory: tmpDir,
      downloader: { request in
        authBox.set(request.value(forHTTPHeaderField: "Authorization"))
        let url = request.url!
        let status = url.path.contains("fail") ? 500 : 200
        let scratch = tmpDir.appendingPathComponent("dl-\(UUID().uuidString)")
        try Data("downloaded payload".utf8).write(to: scratch)
        let response = HTTPURLResponse(
          url: url,
          statusCode: status,
          httpVersion: "HTTP/1.1",
          headerFields: ["Content-Type": "text/plain", "X-Test": "1"]
        )!
        return (scratch, response)
      }
    )

    let dest = "\(mod.documentDirectory)dl.txt"
    let resRaw = try await mod.invokeAsync("downloadFile", [
      "https://example.com/file.txt",
      dest,
      ["headers": ["Authorization": "Bearer secret"]],
    ])
    let res = try XCTUnwrap(resRaw as? [String: Any])
    XCTAssertEqual((res["status"] as? NSNumber)?.intValue, 200)
    XCTAssertEqual(authBox.get(), "Bearer secret")
    let dlText = try await mod.invokeAsync("readAsString", [dest]) as? String
    XCTAssertEqual(dlText, "downloaded payload")

    let handoffRaw = try await mod.invokeAsync("toTempFile", ["https://example.com/report.txt"])
    let handoff = try XCTUnwrap(handoffRaw as? [String: Any])
    XCTAssertEqual(handoff["exists"] as? Bool, true)
    XCTAssertTrue((handoff["uri"] as? String)?.hasSuffix(".txt") == true)

    // Non-2xx from remote toTempFile fails with E_FAILED.
    await assertCode("E_FAILED") { try await mod.invokeAsync("toTempFile", ["https://example.com/fail.txt"]) }
  }

  func testBadUrisUrlsAndSpecArgumentsFailClosed() async throws {
    let docs = try XCTUnwrap(try m.invoke("documentDirectory") as? String)
    for bad in ["", "file://", "ftp://example.com/a", "data:text/plain,hi", "bad\0path"] {
      await assertCode("E_ARGUMENT", bad) { try await self.m.invokeAsync("getInfo", [bad]) }
    }
    for badUrl in ["", "ftp://example.com/a", "http://", "https://", "file:///tmp/a"] {
      await assertCode("E_ARGUMENT", badUrl) { try await self.m.invokeAsync("downloadFile", [badUrl, "\(docs)out.txt"]) }
    }
    // Spec argument checks
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("readAsString", [123]) }
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("writeAsString", ["\(docs)a.txt", "x", ["encoding": "hex"]]) }
  }
}
