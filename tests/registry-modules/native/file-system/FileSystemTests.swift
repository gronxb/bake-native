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

  #if os(macOS)
  /// Only compares paths: the folders of a real app are neither made nor read.
  func testAMacAppGetsFoldersOfItsOwnAndNotThoseOfTheUser() {
    let real = FileSystemModule()
    let own = AppDirectories.current
    XCTAssertEqual(real.documentDirectory, own.documents.absoluteString)
    XCTAssertEqual(real.cacheDirectory, own.cache.absoluteString)
    XCTAssertEqual(real.tempDirectory, own.temporary.absoluteString)
  }

  func testAFolderOfTheAppIsMadeByTheFirstCallThatNamesSomethingInIt() async throws {
    let fm = FileManager.default
    let fresh = root.appendingPathComponent("fresh", isDirectory: true)
    let docs = fresh.appendingPathComponent("docs", isDirectory: true)
    let cache = fresh.appendingPathComponent("cache", isDirectory: true)
    let app = FileSystemModule(
      documentDirectory: docs, cacheDirectory: cache, tempDirectory: fresh.appendingPathComponent("tmp", isDirectory: true))
    _ = try await app.getInfo(uri: fresh.absoluteString)
    _ = try await app.getInfo(uri: fresh.appendingPathComponent("other").absoluteString)
    XCTAssertFalse(fm.fileExists(atPath: fresh.path), "neither a constant nor a path outside makes a folder")

    let empty = try await app.readDirectory(uri: app.documentDirectory)
    XCTAssertEqual(empty, [])
    XCTAssertFalse(fm.fileExists(atPath: cache.path))
    try await app.makeDirectory(uri: "\(app.cacheDirectory)images", options: nil)
    let images = try await app.readDirectory(uri: app.cacheDirectory)
    XCTAssertEqual(images, ["images"])

    try fm.removeItem(at: cache)
    let back = try await app.getInfo(uri: app.cacheDirectory)
    XCTAssertTrue(back.exists, "a cleaned cache folder comes back")
  }
  #endif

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

  private func folder() throws -> (url: URL, uri: String) {
    let uri = try XCTUnwrap(try m.invoke("documentDirectory") as? String)
    return (root.appendingPathComponent("docs", isDirectory: true), uri)
  }

  func testADownloadThatCannotBeSavedLeavesTheOldFile() async throws {
    let (url, uri) = try folder()
    let missing = root.appendingPathComponent("gone")
    let mod = FileSystemModule(documentDirectory: url, downloader: { request in
      (missing, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
    })
    _ = try await mod.invokeAsync("writeAsString", ["\(uri)a.txt", "old"])
    await assertCode("E_FAILED") { try await mod.invokeAsync("downloadFile", ["https://example.com/a", "\(uri)a.txt"]) }
    let text = try await mod.invokeAsync("readAsString", ["\(uri)a.txt"]) as? String
    XCTAssertEqual(text, "old")
    XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: url.path), ["a.txt"])
  }

  func testACopyThatFailsLeavesWhatWasThere() async throws {
    let (url, uri) = try folder()
    _ = try await m.invokeAsync("writeAsString", ["\(uri)from.txt", "new"])
    _ = try await m.invokeAsync("writeAsString", ["\(uri)to.txt", "old"])
    let from = url.appendingPathComponent("from.txt").path
    try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: from)
    defer { try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: from) }
    await assertCode("E_FAILED") { try await self.m.invokeAsync("copy", ["\(uri)from.txt", "\(uri)to.txt"]) }
    let text = try await m.invokeAsync("readAsString", ["\(uri)to.txt"]) as? String
    XCTAssertEqual(text, "old")
    XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: url.path).sorted(), ["from.txt", "to.txt"])
  }

  func testAReaderSeesOnlyWholeFilesWhileOthersReplaceThem() async throws {
    let (url, uri) = try folder()
    let m = self.m!
    let dest = "\(uri)shared.txt"
    let a = String(repeating: "a", count: 200_000)
    let b = String(repeating: "b", count: 300_000)
    let c = String(repeating: "c", count: 100_000)
    _ = try await m.invokeAsync("writeAsString", [dest, a])
    _ = try await m.invokeAsync("writeAsString", ["\(uri)b.txt", b])
    try await withThrowingTaskGroup(of: Int.self) { group in
      group.addTask {
        for _ in 0..<60 { _ = try await m.invokeAsync("writeAsString", [dest, a]) }
        return 0
      }
      group.addTask {
        for _ in 0..<60 { _ = try await m.invokeAsync("copy", ["\(uri)b.txt", dest]) }
        return 0
      }
      group.addTask {
        for i in 0..<60 {
          _ = try await m.invokeAsync("writeAsString", ["\(uri)c\(i).txt", c])
          _ = try await m.invokeAsync("move", ["\(uri)c\(i).txt", dest])
        }
        return 0
      }
      group.addTask {
        var partial = 0
        for _ in 0..<600 {
          let text = try? await m.invokeAsync("readAsString", [dest]) as? String
          if text != a && text != b && text != c { partial += 1 }
        }
        return partial
      }
      var partial = 0
      for try await count in group { partial += count }
      XCTAssertEqual(partial, 0, "reads that found no whole file")
    }
    XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: url.path).sorted(), ["b.txt", "shared.txt"])
  }

  func testReadDirectoryLeavesOutAHalfWrittenFile() async throws {
    let (url, uri) = try folder()
    _ = try await m.invokeAsync("writeAsString", ["\(uri)a.txt", "a"])
    try Data("left by an app that was killed".utf8).write(to: url.appendingPathComponent(".bake-part-1"))
    let names = try await m.invokeAsync("readDirectory", [uri]) as? [String]
    XCTAssertEqual(names, ["a.txt"])
  }

  func testANameMayBeAsLongAsTheFileSystemAllows() async throws {
    let (_, uri) = try folder()
    let file = uri + String(repeating: "a", count: 255)
    _ = try await m.invokeAsync("writeAsString", [file, "long"])
    let text = try await m.invokeAsync("readAsString", [file]) as? String
    XCTAssertEqual(text, "long")
  }

  func testCopyAndMoveReplaceAFolderByAFileAndTheOtherWayRound() async throws {
    let (url, uri) = try folder()
    for call in ["copy", "move"] {
      let base = "\(uri)\(call)/"
      for (name, text) in [("file", "file"), ("dir/inner", "inner"), ("oldDir/old", "old"), ("oldFile", "old"), ("oldDir2/old", "old")] {
        _ = try await m.invokeAsync("writeAsString", [base + name, text])
      }
      _ = try await m.invokeAsync(call, [base + "file", base + "oldDir"])
      _ = try await m.invokeAsync(call, [base + "dir", base + "oldFile"])
      let file = try await m.invokeAsync("readAsString", [base + "oldDir"]) as? String
      let inner = try await m.invokeAsync("readAsString", [base + "oldFile/inner"]) as? String
      XCTAssertEqual([file, inner], ["file", "inner"], call)
      _ = try await m.invokeAsync(call, [base + "oldFile", base + "oldDir2"])
      let names = try await m.invokeAsync("readDirectory", [base + "oldDir2"]) as? [String]
      XCTAssertEqual(names, ["inner"], call)
    }
    let left = try FileManager.default.contentsOfDirectory(atPath: url.appendingPathComponent("move").path)
    XCTAssertEqual(left.sorted(), ["oldDir", "oldDir2"])
  }

  /// The simulator and the Mac take `case` and `Case` for one name.
  func testAFolderThatOnlyChangesTheCaseOfItsNameKeepsItsFiles() async throws {
    let (url, uri) = try folder()
    _ = try await m.invokeAsync("writeAsString", ["\(uri)case/a.txt", "a"])
    _ = try await m.invokeAsync("move", ["\(uri)case", "\(uri)Case"])
    XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: url.path), ["Case"])
    let text = try await m.invokeAsync("readAsString", ["\(uri)Case/a.txt"]) as? String
    XCTAssertEqual(text, "a")
  }

  /// Both names have the same short hash, so their temporary files have the same name.
  func testTwoFilesThatShareATemporaryNameKeepTheirOwnText() async throws {
    let (_, uri) = try folder()
    let m = self.m!
    let faults = await withTaskGroup(of: Int.self) { group in
      for (name, letter) in [("idEz.txt", "a"), ("idFY.txt", "b")] {
        group.addTask {
          let text = String(repeating: letter, count: 300_000)
          var faults = 0
          for _ in 0..<200 {
            do {
              _ = try await m.invokeAsync("writeAsString", [uri + name, text])
              let back = try await m.invokeAsync("readAsString", [uri + name]) as? String
              if back != text { faults += 1 }
            } catch {
              faults += 1
            }
          }
          return faults
        }
      }
      return await group.reduce(0, +)
    }
    XCTAssertEqual(faults, 0, "calls that failed or found another text")
  }

  func testAFolderIsNotReplacedByWhatIsInIt() async throws {
    let (_, uri) = try folder()
    _ = try await m.invokeAsync("writeAsString", ["\(uri)a/b/b/deep.txt", "deep"])
    for call in ["copy", "move"] {
      for source in ["a/b", "a/b/b/deep.txt"] {
        await assertCode("E_ARGUMENT", "\(call) \(source)") { try await self.m.invokeAsync(call, [uri + source, "\(uri)a"]) }
      }
      for (from, to) in [("a/b", "%61/"), ("a", "%61/b/c"), ("missing", "a?b")] {
        await assertCode("E_ARGUMENT", "\(call) \(from)") { try await self.m.invokeAsync(call, [uri + from, uri + to]) }
      }
      _ = try await m.invokeAsync(call, ["\(uri)a", "\(uri)%61/"])
    }
    let text = try await m.invokeAsync("readAsString", ["\(uri)a/b/b/deep.txt"]) as? String
    XCTAssertEqual(text, "deep")
  }

  func testALinkIsDeletedAndNotWhatItNames() async throws {
    let fm = FileManager.default
    let (url, uri) = try folder()
    let outside = root.appendingPathComponent("outside")
    try fm.createDirectory(at: outside, withIntermediateDirectories: true)
    try Data("kept".utf8).write(to: outside.appendingPathComponent("kept.txt"))
    try fm.createDirectory(at: url.appendingPathComponent("folder"), withIntermediateDirectories: true)
    for (link, deleted) in [("folder/link", "folder"), ("link", "link"), ("link", "link/")] {
      try fm.createSymbolicLink(at: url.appendingPathComponent(link), withDestinationURL: outside)
      _ = try await m.invokeAsync("delete", [uri + deleted])
      XCTAssertEqual(try fm.contentsOfDirectory(atPath: outside.path), ["kept.txt"], deleted)
      let left = try fm.contentsOfDirectory(atPath: url.path)
      XCTAssertFalse(left.contains(deleted.replacingOccurrences(of: "/", with: "")), deleted)
    }
  }

  /// A link that took the place of the file would name itself, and the text would be lost.
  func testWhatALinkNamesIsNotReplacedByTheLink() async throws {
    let fm = FileManager.default
    let (url, uri) = try folder()
    for call in ["copy", "move"] {
      _ = try await m.invokeAsync("writeAsString", ["\(uri)\(call)/a.txt", "file"])
      _ = try await m.invokeAsync("writeAsString", ["\(uri)\(call)/dir/a.txt", "folder"])
      for (name, file) in [("a.txt", "a.txt"), ("dir", "dir/a.txt")] {
        let base = url.appendingPathComponent(call)
        try fm.createSymbolicLink(at: base.appendingPathComponent("link \(name)"), withDestinationURL: base.appendingPathComponent(name))
        _ = try await m.invokeAsync(call, ["\(uri)\(call)/link%20\(name)", "\(uri)\(call)/\(name)"])
        let text = try? String(contentsOf: base.appendingPathComponent(file), encoding: .utf8)
        XCTAssertEqual(text, name == "dir" ? "folder" : "file", "\(call) \(name)")
      }
    }
  }

  /// The system takes `..` from where a link leads, not from where the link is. A call checks and writes there.
  func testAStepBackBehindALinkLeadsToOnePlace() async throws {
    let fm = FileManager.default
    let (url, uri) = try folder()
    let elsewhere = root.appendingPathComponent("elsewhere")
    try fm.createDirectory(at: elsewhere.appendingPathComponent("deep"), withIntermediateDirectories: true)
    try fm.createSymbolicLink(at: url.appendingPathComponent("link"), withDestinationURL: elsewhere.appendingPathComponent("deep"))
    _ = try await m.invokeAsync("writeAsString", ["\(uri)kept.txt", "kept"])

    _ = try await m.invokeAsync("writeAsString", ["\(url.path)/link/../x.txt", "x"])
    XCTAssertEqual(try fm.contentsOfDirectory(atPath: elsewhere.path).sorted(), ["deep", "x.txt"])
    XCTAssertEqual(try fm.contentsOfDirectory(atPath: url.path).sorted(), ["kept.txt", "link"])
    let text = try await m.invokeAsync("readAsString", ["\(url.path)/link/.././x.txt"]) as? String
    XCTAssertEqual(text, "x")

    // By its letters this is the folder of the app, and really it is `elsewhere`.
    _ = try await m.invokeAsync("copy", ["\(uri)kept.txt", "\(url.path)/link/.."])
    XCTAssertEqual(try? String(contentsOf: elsewhere, encoding: .utf8), "kept")
    XCTAssertEqual(try? String(contentsOf: url.appendingPathComponent("kept.txt"), encoding: .utf8), "kept")

    // And the other way round.
    let other = root.appendingPathComponent("other")
    try fm.createDirectory(at: url.appendingPathComponent("inside"), withIntermediateDirectories: true)
    try fm.createDirectory(at: other, withIntermediateDirectories: true)
    try fm.createSymbolicLink(at: other.appendingPathComponent("link"), withDestinationURL: url.appendingPathComponent("inside"))
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("delete", ["\(other.path)/link/.."]) }
  }

  /// A Mac has a second path to each file, and no link on it tells. A device has none, so it checks nothing here.
  func testAFolderIsTheSameByItsSecondPath() async throws {
    let (url, uri) = try folder()
    _ = try await m.invokeAsync("writeAsString", ["\(uri)a/b/deep.txt", "deep"])
    let real = try XCTUnwrap(realpath(url.path, nil))
    defer { free(real) }
    let second = "/System/Volumes/Data\(String(cString: real))"
    guard FileManager.default.fileExists(atPath: second) else { return }
    await assertCode("E_ARGUMENT", "delete") { try await self.m.invokeAsync("delete", [second]) }
    for call in ["copy", "move"] {
      for to in ["a/c", "a/c/d"] {
        await assertCode("E_ARGUMENT", "\(call) \(to)") { try await self.m.invokeAsync(call, ["\(uri)a", "\(second)/\(to)"]) }
      }
      await assertCode("E_ARGUMENT", call) { try await self.m.invokeAsync(call, ["\(second)/a/b", "\(uri)a"]) }
      // Onto itself nothing is lost: a file, and a folder with what is in it.
      for name in ["a/b/deep.txt", "a"] {
        _ = try await m.invokeAsync(call, [uri + name, "\(second)/\(name)"])
        let text = try? String(contentsOf: url.appendingPathComponent("a/b/deep.txt"), encoding: .utf8)
        XCTAssertEqual(text, "deep", "\(call) \(name) onto itself")
      }
    }
    XCTAssertEqual(try? String(contentsOf: url.appendingPathComponent("a/b/deep.txt"), encoding: .utf8), "deep")
  }

  func testANameWithSignsOfAURLStaysOneFile() async throws {
    let (folder, _) = try folder()
    let name = "a#b?c%d é 한.txt"
    let uri = "file://\(folder.path)/", written = "a%23b%3Fc%25d%20%C3%A9%20%ED%95%9C.txt"
    _ = try await m.invokeAsync("writeAsString", [uri + written, "text"])
    XCTAssertEqual(try String(contentsOfFile: "\(folder.path)/\(name)", encoding: .utf8), "text")
    for given in [uri + written, "\(folder.path)/\(name)"] {
      let info = try await m.invokeAsync("getInfo", [given]) as? [String: Any]
      XCTAssertEqual(info?["uri"] as? String, uri + written)
    }
    // Raw spaces and letters are taken, on iOS 16 too. A raw # is not: the URL standard ends the path there.
    _ = try await m.invokeAsync("writeAsString", [uri + "b é.txt", "text"])
    XCTAssertTrue(FileManager.default.fileExists(atPath: "\(folder.path)/b é.txt"))
    await assertCode("E_ARGUMENT") { try await self.m.invokeAsync("delete", [uri + "a#b"]) }
    let names = try await m.invokeAsync("readDirectory", [uri]) as? [String]
    XCTAssertEqual(names, [name, "b é.txt"])
  }

  func testAPathWithoutAnAddressIsGivenBackAsItIs() async throws {
    let path = "\(root.path)/docs/../docs/a.txt"
    let info = try await m.invokeAsync("getInfo", [path]) as? [String: Any]
    XCTAssertEqual(info?["uri"] as? String, path)
  }

  func testADownloadGivesItsPathBackAsItIs() async throws {
    let (url, _) = try folder()
    let received = root.appendingPathComponent("received")
    try Data("new".utf8).write(to: received)
    let mod = FileSystemModule(documentDirectory: url, downloader: { request in
      (received, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
    })
    let path = "\(root.path)/docs/../docs/a.txt"
    let result = try await mod.invokeAsync("downloadFile", ["https://example.com/a", path]) as? [String: Any]
    XCTAssertEqual(result?["uri"] as? String, path)
    XCTAssertEqual(try String(contentsOf: url.appendingPathComponent("a.txt"), encoding: .utf8), "new")
  }

  /// The folders an app starts with stay, and so does what is in them. `root` has all three.
  /// Every call here gets a path inside `root`: a call that is not refused deletes what it is given.
  func testNoCallTakesAwayAFolderOfTheApp() async throws {
    let start = ["documentDirectory", "cacheDirectory", "tempDirectory"].compactMap { try? m.invoke($0) as? String }
    let (_, uri) = try folder()
    _ = try await m.invokeAsync("writeAsString", ["\(uri)file.txt", "file"])
    for folder in start { _ = try await m.invokeAsync("writeAsString", ["\(folder)kept.txt", "kept"]) }
    let upper = start[0].dropLast(5) + "DOCS"
    for taken in start + [root.absoluteString, "\(start[0])../docs", String(upper)] {
      await assertCode("E_ARGUMENT", "delete \(taken)") { try await self.m.invokeAsync("delete", [taken]) }
      await assertCode("E_ARGUMENT", "move \(taken)") { try await self.m.invokeAsync("move", [taken, "\(uri)moved"]) }
      for call in ["copy", "move"] {
        await assertCode("E_ARGUMENT", "\(call) to \(taken)") {
          try await self.m.invokeAsync(call, ["\(uri)file.txt", taken])
        }
      }
      await assertCode("E_ARGUMENT", "write \(taken)") { try await self.m.invokeAsync("writeAsString", [taken, "x"]) }
      // Refused before anything is asked: nothing listens there.
      await assertCode("E_ARGUMENT", "download \(taken)") {
        try await self.m.invokeAsync("downloadFile", ["http://127.0.0.1:9/x", taken])
      }
    }
    for folder in start {
      let text = try await m.invokeAsync("readAsString", ["\(folder)kept.txt"]) as? String
      XCTAssertEqual(text, "kept", folder)
      _ = try await m.invokeAsync("delete", ["\(folder)kept.txt"])
    }
    // To copy one of them is fine.
    _ = try await m.invokeAsync("copy", [start[2], "\(uri)copy"])
    _ = try await m.invokeAsync("delete", ["\(uri)copy"])
    // The root of the disk is asked about and never given to a call.
    XCTAssertTrue(m.hasAppFolder(URL(fileURLWithPath: "/")))
    XCTAssertFalse(m.hasAppFolder(root.appendingPathComponent("doc")))
    XCTAssertFalse(m.hasAppFolder(root.appendingPathComponent("docs/x")))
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
