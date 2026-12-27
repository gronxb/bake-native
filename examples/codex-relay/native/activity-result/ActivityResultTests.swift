// Tests for ActivityResult (.mac.swift / .ios.swift): URL & scheme validation, option bounds,
// fail-closed E_UNAVAILABLE when handlers are absent, custom Handlers, and cache copy helper.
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

final class ActivityResultTests: XCTestCase {
  private func code(_ call: () async throws -> Any?) async -> String? {
    do {
      _ = try await call()
      return nil
    } catch {
      return (error as? BakeNativeModuleError)?.code ?? "\(error)"
    }
  }

  func testAPickedFileHasItsAddress() throws {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("bakenative-test-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    // The é and the 한 in one letter, and in parts. Each address comes back as it was, byte for byte.
    for letters in ["%C3%A9%20%ED%95%9C", "e%CC%81%20%E1%84%92%E1%85%A1%E1%86%AB"] {
      let address = "file://\(folder.path)/a%23b%3Fc%25d%20\(letters).txt"
      // Not `appendingPathComponent`: it writes the letters in parts before the module sees the file.
      let signs = try XCTUnwrap(URL(string: address))
      try "hello".write(to: signs, atomically: true, encoding: .utf8)
      XCTAssertEqual(ActivityResultModule.asset(from: signs).uri, address)
      XCTAssertEqual(try ActivityResultModule.document(from: signs, copyToCache: false).uri, address)
    }
  }

  func testUrlAndRedirectValidationFailClosed() async {
    let m = ActivityResultModule(handlers: .init(
      openBrowser: { _, _ in .opened }
    ))
    for badUrl in ["", "http:foo", "http://", "javascript:alert(1)", "file:///etc/passwd", "https://example.com/a b"] {
      let c1 = await code { try await m.invokeAsync("openBrowser", [badUrl]) }
      let c2 = await code { try await m.invokeAsync("openAuthSession", [badUrl, "myapp://cb"]) }
      XCTAssertEqual(c1, "E_ARGUMENT", "openBrowser(\(badUrl))")
      XCTAssertEqual(c2, "E_ARGUMENT", "openAuthSession url=\(badUrl)")
    }

    for badRedirect in ["", "no-scheme", "javascript:alert(1)", "data:text/html,hi", "blob:https://x/1", "about:blank", "123bad://x", "myapp://a b"] {
      let c = await code { try await m.invokeAsync("openAuthSession", ["https://auth.example/login", badRedirect]) }
      XCTAssertEqual(c, "E_ARGUMENT", "redirect=\(badRedirect)")
    }
  }

  func testOptionBoundsAndUnavailableWithoutHandlers() async {
    let m = ActivityResultModule()

    let badLimit = await code { try await m.invokeAsync("pickMedia", [["selectionLimit": 0]]) }
    XCTAssertEqual(badLimit, "E_ARGUMENT")
    let badMediaQ = await code { try await m.invokeAsync("pickMedia", [["quality": 1.5]]) }
    XCTAssertEqual(badMediaQ, "E_ARGUMENT")
    let badCapQ = await code { try await m.invokeAsync("captureMedia", [["quality": -0.1]]) }
    XCTAssertEqual(badCapQ, "E_ARGUMENT")

    // Missing handlers fail closed with E_UNAVAILABLE
    let capUnavail = await code { try await m.invokeAsync("captureMedia", [["kind": "photo", "quality": 0.8]]) }
    XCTAssertEqual(capUnavail, "E_UNAVAILABLE")

    let authUnavail = await code { try await m.invokeAsync("openAuthSession", ["https://auth.example/login", "myapp://cb"]) }
    XCTAssertEqual(authUnavail, "E_UNAVAILABLE")
  }

  func testCustomHandlersAndDocumentCopyToCache() async throws {
    let m = ActivityResultModule(handlers: .init(
      pickMedia: { _ in
        PickerResult(canceled: false, assets: [PickedAsset(uri: "file:///photo.png", name: "photo.png", mimeType: "image/png")])
      },
      captureMedia: { opts in
        PickerResult(canceled: false, assets: [PickedAsset(uri: "file:///cap.jpg", name: opts?.camera == .front ? "front.jpg" : "back.jpg")])
      },
      pickDocument: { _ in
        DocumentPickerResult(canceled: false, assets: [PickedDocument(uri: "file:///doc.pdf", name: "doc.pdf", mimeType: "application/pdf", size: 42)])
      },
      openBrowser: { url, _ in
        XCTAssertEqual(url.absoluteString, "https://bake-native.com")
        return .opened
      },
      openAuthSession: { _, redirect in
        .success(url: "\(redirect.absoluteString)?code=123")
      }
    ))

    let rawMedia = try await m.invokeAsync("pickMedia", [["kind": "images"]])
    let media = try XCTUnwrap(rawMedia as? [String: Any])
    XCTAssertEqual(media["canceled"] as? Bool, false)
    XCTAssertEqual((media["assets"] as? [[String: Any]])?.first?["name"] as? String, "photo.png")

    let rawCap = try await m.invokeAsync("captureMedia", [["kind": "photo", "camera": "front"]])
    let cap = try XCTUnwrap(rawCap as? [String: Any])
    XCTAssertEqual((cap["assets"] as? [[String: Any]])?.first?["name"] as? String, "front.jpg")

    let rawDoc = try await m.invokeAsync("pickDocument", [["mimeTypes": ["application/pdf"]]])
    let doc = try XCTUnwrap(rawDoc as? [String: Any])
    XCTAssertEqual((doc["assets"] as? [[String: Any]])?.first?["name"] as? String, "doc.pdf")

    let rawBrowser = try await m.invokeAsync("openBrowser", ["https://bake-native.com"])
    let browser = try XCTUnwrap(rawBrowser as? [String: Any])
    XCTAssertEqual(browser["type"] as? String, "opened")

    let rawAuth = try await m.invokeAsync("openAuthSession", ["https://auth.example/login", "myapp://cb"])
    let auth = try XCTUnwrap(rawAuth as? [String: Any])
    XCTAssertEqual(auth["type"] as? String, "success")
    XCTAssertEqual(auth["url"] as? String, "myapp://cb?code=123")

    // Test document(from:copyToCache:) with a real temp file and a missing file -> E_FAILED
    let src = FileManager.default.temporaryDirectory.appendingPathComponent("bakenative-test-\(UUID().uuidString).txt")
    try "hello".write(to: src, atomically: true, encoding: .utf8)
    defer { try? FileManager.default.removeItem(at: src) }

    let copied = try ActivityResultModule.document(from: src, copyToCache: true)
    XCTAssertTrue(copied.uri.hasPrefix("file://"))
    XCTAssertNotEqual(copied.uri, src.absoluteString)
    XCTAssertEqual(copied.size, 5)
    #if os(macOS)
    XCTAssertTrue(copied.uri.hasPrefix(AppDirectories.current.temporary.absoluteString), copied.uri)
    #endif
    if let copiedURL = URL(string: copied.uri) { try? FileManager.default.removeItem(at: copiedURL) }

    let missing = FileManager.default.temporaryDirectory.appendingPathComponent("does-not-exist-\(UUID().uuidString).txt")
    XCTAssertThrowsError(try ActivityResultModule.document(from: missing, copyToCache: true)) { err in
      XCTAssertEqual((err as? BakeNativeModuleError)?.code, "E_FAILED")
    }
  }
}
