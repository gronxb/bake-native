// Tests for Share.mac.swift / Share.ios.swift: the members as JS calls them (invokeAsync),
// replacing `present` so no system share sheet is ever shown.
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

final class ShareTests: XCTestCase {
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

  func testShareResolvesSharedAndAppliesSubjectOrTitle() async throws {
    let m = ShareModule()
    #if os(macOS)
    final class SubjectBox: @unchecked Sendable {
      var subject: String?
    }
    let box = SubjectBox()
    await MainActor.run {
      m.present = { picker, _ in
        let service = NSSharingService(title: "Test", image: NSImage(), alternateImage: nil, handler: {})
        DispatchQueue.main.async {
          picker.delegate?.sharingServicePicker?(picker, didChoose: service)
          // A second callback must be ignored (continuation settles once).
          picker.delegate?.sharingServicePicker?(picker, didChoose: nil)
          box.subject = service.subject
        }
        return true
      }
    }
    let result = try await m.invokeAsync("share", [["title": "Docs", "text": "Read", "url": "https://bake-native.com/docs"]]) as? [String: Any]
    XCTAssertEqual(result?["action"] as? String, "shared")
    let subject = await MainActor.run { box.subject }
    XCTAssertEqual(subject, "Docs")
    #elseif canImport(UIKit)
    await MainActor.run {
      m.present = { sheet, _ in
        DispatchQueue.main.async {
          sheet.completionWithItemsHandler?(nil, true, nil, nil)
          // Second invocation must be ignored.
          sheet.completionWithItemsHandler?(nil, false, nil, nil)
        }
        return true
      }
    }
    let result = try await m.invokeAsync("share", [["title": "Docs", "text": "Read", "url": "https://bake-native.com/docs"]]) as? [String: Any]
    XCTAssertEqual(result?["action"] as? String, "shared")
    #endif
  }

  func testShareResolvesDismissedWhenUserCancels() async throws {
    let m = ShareModule()
    #if os(macOS)
    await MainActor.run {
      m.present = { picker, _ in
        DispatchQueue.main.async {
          picker.delegate?.sharingServicePicker?(picker, didChoose: nil)
        }
        return true
      }
    }
    #elseif canImport(UIKit)
    await MainActor.run {
      m.present = { sheet, _ in
        DispatchQueue.main.async {
          sheet.completionWithItemsHandler?(nil, false, nil, nil)
        }
        return true
      }
    }
    #endif
    let result = try await m.invokeAsync("share", [["text": "hello"]]) as? [String: Any]
    XCTAssertEqual(result?["action"] as? String, "dismissed")
  }

  func testUnavailableWhenNoWindowToPresentFrom() async {
    let m = ShareModule()
    await MainActor.run {
      m.present = { _, _ in false }
    }
    await assertCode("E_UNAVAILABLE") {
      try await m.invokeAsync("share", [["url": "https://bake-native.com"]])
    }
  }

  func testEmptyPayloadInvalidUrlAndBadArgumentsFailClosed() async {
    let m = ShareModule()
    final class Flag: @unchecked Sendable {
      var presented = false
    }
    let flag = Flag()
    await MainActor.run {
      m.present = { _, _ in
        flag.presented = true
        return true
      }
    }

    // Nothing to share (empty or title-only)
    await assertCode("E_ARGUMENT") { try await m.invokeAsync("share", [[:]]) }
    await assertCode("E_ARGUMENT") { try await m.invokeAsync("share", [["title": "only title"]]) }
    await assertCode("E_ARGUMENT") { try await m.invokeAsync("share", [["text": "", "url": ""]]) }

    // Invalid or relative URLs must not be silently dropped or accepted
    await assertCode("E_ARGUMENT") { try await m.invokeAsync("share", [["url": "/relative/path"]]) }
    await assertCode("E_ARGUMENT") { try await m.invokeAsync("share", [["text": "hi", "url": "not a url"]]) }
    await assertCode("E_ARGUMENT") { try await m.invokeAsync("share", [["url": "https://"]]) }

    // Spec-level type mismatches
    await assertCode("E_ARGUMENT") { try await m.invokeAsync("share", []) }
    await assertCode("E_ARGUMENT") { try await m.invokeAsync("share", ["plain"]) }
    await assertCode("E_ARGUMENT") { try await m.invokeAsync("share", [["url": 5]]) }
    XCTAssertFalse(flag.presented, "present must not be called for invalid arguments")
  }
}
