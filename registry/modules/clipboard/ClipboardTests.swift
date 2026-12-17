// Tests for Clipboard.mac.swift / Clipboard.ios.swift: the members as JS calls them
// (invokeAsync), over a private named pasteboard (never mutating the system clipboard).
import Foundation
import XCTest
#if os(macOS)
import AppKit
#elseif canImport(UIKit)
import UIKit
#endif
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
@testable import BakeNativeAppModules

final class ClipboardTests: XCTestCase {
  private var boardName = ""
  private var m: ClipboardModule!

  override func setUp() {
    boardName = "bakenative.tests.clipboard.\(UUID().uuidString)"
    let name = boardName
    #if os(macOS)
    m = ClipboardModule(pasteboard: { NSPasteboard(name: NSPasteboard.Name(name)) })
    #elseif canImport(UIKit)
    m = ClipboardModule(pasteboard: { UIPasteboard(name: UIPasteboard.Name(name), create: true)! })
    #endif
  }

  override func tearDown() async throws {
    let name = boardName
    #if os(macOS)
    await MainActor.run {
      NSPasteboard(name: NSPasteboard.Name(name)).releaseGlobally()
    }
    #elseif canImport(UIKit)
    await MainActor.run {
      UIPasteboard.remove(withName: UIPasteboard.Name(name))
    }
    #endif
  }

  private func code(_ call: () async throws -> Any?) async -> String? {
    do {
      _ = try await call()
      return nil
    } catch {
      return (error as? BakeNativeModuleError)?.code ?? "\(error)"
    }
  }

  func testEmptyPasteboardReadsAsNull() async throws {
    let val = try await m.invokeAsync("readText")
    XCTAssertTrue(val is NSNull, "expected NSNull, got \(String(describing: val))")
  }

  func testWriteAndReadRoundTripIncludingUnicodeAndEmptyString() async throws {
    _ = try await m.invokeAsync("writeText", ["hello 🐙\nline 2"])
    let first = try await m.invokeAsync("readText") as? String
    XCTAssertEqual(first, "hello 🐙\nline 2")

    _ = try await m.invokeAsync("writeText", ["overwritten"])
    let second = try await m.invokeAsync("readText") as? String
    XCTAssertEqual(second, "overwritten")

    _ = try await m.invokeAsync("writeText", [""])
    let empty = try await m.invokeAsync("readText") as? String
    XCTAssertEqual(empty, "")
  }

  func testBadArgumentsFailClosed() async {
    let c1 = await code { try await self.m.invokeAsync("writeText", []) }
    let c2 = await code { try await self.m.invokeAsync("writeText", [123]) }
    let c3 = await code { try await self.m.invokeAsync("writeText", [NSNull()]) }
    let c4 = await code { try await self.m.invokeAsync("writeText", ["a", "b"]) }
    let c5 = await code { try await self.m.invokeAsync("readText", ["extra"]) }
    XCTAssertEqual(c1, "E_ARGUMENT")
    XCTAssertEqual(c2, "E_ARGUMENT")
    XCTAssertEqual(c3, "E_ARGUMENT")
    XCTAssertEqual(c4, "E_ARGUMENT")
    XCTAssertEqual(c5, "E_ARGUMENT")
  }
}
