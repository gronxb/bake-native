// Tests for Linking.ios.swift / Linking.mac.swift: URL validation, refused schemes,
// settings URLs, canOpenURL, openURL, getInitialURL / getInitialURLSync, and fail-closed
// E_ARGUMENT / E_UNAVAILABLE / E_FAILED / E_UNKNOWN_FUNCTION via invoke / invokeAsync.
import Foundation
import XCTest
#if canImport(UIKit)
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

final class LinkingTests: XCTestCase {
  @MainActor final class Spy {
    var opened: [URL] = []
    var checked: [URL] = []
    var canOpenResult = true
    var openSucceeds = true
  }

  private func makeOpener(_ spy: Spy) -> LinkingModule.Opener {
    #if os(macOS)
    return LinkingModule.Opener(
      open: { url, done in
        spy.opened.append(url)
        if spy.openSucceeds {
          done(nil)
        } else {
          done(NSError(domain: "LinkingTests", code: 1, userInfo: [NSLocalizedDescriptionKey: "launch refused"]))
        }
      },
      canOpen: { url in
        spy.checked.append(url)
        return spy.canOpenResult
      })
    #else
    return LinkingModule.Opener(
      open: { url, done in
        spy.opened.append(url)
        done(spy.openSucceeds)
      },
      canOpen: { url in
        spy.checked.append(url)
        return spy.canOpenResult
      })
    #endif
  }

  private func makeModule(_ spy: Spy, initialURL: String? = nil) async -> LinkingModule {
    let opener = makeOpener(spy)
    #if os(macOS)
    return LinkingModule(opener: opener, initialURL: initialURL)
    #else
    return await MainActor.run { LinkingModule(opener: opener, initialURL: initialURL) }
    #endif
  }

  func testRefusedSchemesAndRelativeURLsFailClosed() async throws {
    let spy = await MainActor.run { Spy() }
    let m = await makeModule(spy)
    let badURLs = [
      "javascript:alert(1)",
      "JavaScript:void(0)",
      "data:text/html,<script>alert(1)</script>",
      "DATA:text/plain,hello",
      "blob:https://example.com/123",
      "about:blank",
      "file:///a.txt",
      "FILE:///a.txt",
      "ABOUT:srcdoc",
      "/relative/path",
      "example.com/no-scheme",
      "",
      "   https://example.com",
      "123:bad-scheme",
      "not a url",
    ]
    for bad in badURLs {
      do {
        _ = try await m.invokeAsync("openURL", [bad])
        XCTFail("openURL accepted refused/invalid URL: \(bad)")
      } catch {
        XCTAssertEqual((error as? BakeNativeModuleError)?.code, "E_ARGUMENT", bad)
      }
      let canOpen = try await m.invokeAsync("canOpenURL", [bad]) as? Bool
      XCTAssertEqual(canOpen, false, "canOpenURL should return false for \(bad)")
    }
    let opened = await MainActor.run { spy.opened }
    let checked = await MainActor.run { spy.checked }
    XCTAssertEqual(opened, [], "opener.open must never be called for invalid or refused URLs")
    XCTAssertEqual(checked, [], "opener.canOpen must never be called for invalid or refused URLs")
  }

  func testCanOpenURLAndOpenURLSuccessAndErrors() async throws {
    let spy = await MainActor.run { Spy() }
    let m = await makeModule(spy)

    let validURLs = [
      "https://bake-native.com/docs?q=1",
      "mailto:hi@example.com",
      "tel:+15551234567",
      "my-app+1.0://open/item",
    ]
    for url in validURLs {
      let ok = try await m.invokeAsync("canOpenURL", [url]) as? Bool
      XCTAssertEqual(ok, true, url)
    }

    _ = try await m.invokeAsync("openURL", ["https://bake-native.com"])
    let opened = await MainActor.run { spy.opened.map(\.absoluteString) }
    XCTAssertEqual(opened, ["https://bake-native.com"])

    // Unhandled scheme -> E_UNAVAILABLE
    await MainActor.run {
      spy.canOpenResult = false
      spy.openSucceeds = false
    }
    let canOpenMissing = try await m.invokeAsync("canOpenURL", ["unknownapp://test"]) as? Bool
    XCTAssertEqual(canOpenMissing, false)
    do {
      _ = try await m.invokeAsync("openURL", ["unknownapp://test"])
      XCTFail("openURL resolved when no app handles it")
    } catch {
      XCTAssertEqual((error as? BakeNativeModuleError)?.code, "E_UNAVAILABLE")
    }

    #if os(macOS)
    // Handler exists, but opening fails -> E_FAILED
    await MainActor.run {
      spy.canOpenResult = true
      spy.openSucceeds = false
    }
    do {
      _ = try await m.invokeAsync("openURL", ["https://bake-native.com"])
      XCTFail("openURL resolved when workspace open returned error")
    } catch {
      XCTAssertEqual((error as? BakeNativeModuleError)?.code, "E_FAILED")
    }
    #endif
  }

  func testOpenSettingsAndNotificationSettings() async throws {
    let spy = await MainActor.run { Spy() }
    let m = await makeModule(spy)
    _ = try await m.invokeAsync("openSettings")
    _ = try await m.invokeAsync("openNotificationSettings")

    let opened = await MainActor.run { spy.opened.map(\.absoluteString) }
    #if os(macOS)
    XCTAssertEqual(opened, [LinkingModule.privacySettings, LinkingModule.notificationSettings])
    #else
    XCTAssertEqual(opened, [UIApplication.openSettingsURLString, UIApplication.openNotificationSettingsURLString])
    #endif

    // System refuses to open Settings -> E_FAILED
    await MainActor.run { spy.openSucceeds = false }
    for member in ["openSettings", "openNotificationSettings"] {
      do {
        _ = try await m.invokeAsync(member)
        XCTFail("\(member) resolved when system open failed")
      } catch {
        XCTAssertEqual((error as? BakeNativeModuleError)?.code, "E_FAILED", member)
      }
    }
  }

  func testGetInitialURLAndSync() async throws {
    let spy = await MainActor.run { Spy() }
    let empty = await makeModule(spy, initialURL: nil)
    let asyncNil = try await empty.invokeAsync("getInitialURL")
    XCTAssertTrue(asyncNil is NSNull)
    XCTAssertTrue(try empty.invoke("getInitialURLSync") is NSNull)

    let withLaunch = await makeModule(spy, initialURL: "myapp://detail/42?tab=info")
    let asyncURL = try await withLaunch.invokeAsync("getInitialURL") as? String
    XCTAssertEqual(asyncURL, "myapp://detail/42?tab=info")
    XCTAssertEqual(try withLaunch.invoke("getInitialURLSync") as? String, "myapp://detail/42?tab=info")
  }

  func testSpecArgumentChecksAndUnknownMembersFailClosed() async {
    let spy = await MainActor.run { Spy() }
    let m = await makeModule(spy)
    for (name, args) in [
      ("openURL", [] as [Any]),
      ("openURL", [123] as [Any]),
      ("openURL", ["https://bake-native.com", "extra"] as [Any]),
      ("canOpenURL", [] as [Any]),
      ("canOpenURL", [NSNull()] as [Any]),
      ("getInitialURL", ["extra"] as [Any]),
      ("openSettings", [1] as [Any]),
      ("openNotificationSettings", [true] as [Any]),
    ] {
      do {
        _ = try await m.invokeAsync(name, args)
        XCTFail("\(name)(\(args)) resolved")
      } catch {
        XCTAssertEqual((error as? BakeNativeModuleError)?.code, "E_ARGUMENT", "\(name)(\(args))")
      }
    }
    XCTAssertThrowsError(try m.invoke("getInitialURLSync", ["extra"])) {
      XCTAssertEqual(($0 as? BakeNativeModuleError)?.code, "E_ARGUMENT")
    }
    XCTAssertThrowsError(try m.invoke("openURL", ["https://bake-native.com"])) {
      XCTAssertEqual(($0 as? BakeNativeModuleError)?.code, "E_NATIVE")
    }
    XCTAssertThrowsError(try m.invoke("noSuchMember", [])) {
      XCTAssertEqual(($0 as? BakeNativeModuleError)?.code, "E_UNKNOWN_FUNCTION")
    }
    do {
      _ = try await m.invokeAsync("getInitialURLSync")
      XCTFail("sync member accepted invokeAsync")
    } catch {
      XCTAssertEqual((error as? BakeNativeModuleError)?.code, "E_NATIVE")
    }
  }
}
