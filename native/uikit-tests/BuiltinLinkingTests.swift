#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// The `Linking` of every iOS host, for an app that installs no copy of the module.
@MainActor
final class BuiltinLinkingTests: XCTestCase {
  func testTheLaunchURLIsReadInTheSameCall() {
    let before = BakeNativeLinking.initialURL
    let root = BakeNativeRootView()
    defer {
      root.destroy()
      BakeNativeLinking.setInitialURL(before.flatMap(URL.init(string:)))
    }
    let read = { (member: String) -> Any? in
      guard case .sync(let value) = root.host.invokeModule(reqId: 1, module: "Linking", method: member) else {
        XCTFail("\(member) did not answer at once")
        return nil
      }
      return value
    }
    BakeNativeLinking.setInitialURL(URL(string: "shop://cart/7"))
    XCTAssertEqual(read("getInitialURLSync") as? String, "shop://cart/7")
    XCTAssertEqual(read("getInitialURL") as? String, "shop://cart/7")
    BakeNativeLinking.setInitialURL(nil)
    XCTAssertNil(read("getInitialURLSync") as? String)
  }

  func testRefusedLinksReachNoApp() {
    let root = BakeNativeRootView()
    defer { root.destroy() }
    for link in ["javascript:void(0)", "data:text/plain,a", "blob:a", "about:blank", "file:///a.txt", "FILE:///a.txt"] {
      if case .sync(let can) = root.host.invokeModule(reqId: 1, module: "Linking", method: "canOpenURL", args: [link]) {
        XCTAssertEqual(can as? Bool, false, link)
      } else {
        XCTFail("canOpenURL did not answer at once: \(link)")
      }
      // An answer in the same call means that the system was not asked.
      if case .error(let why) = root.host.invokeModule(reqId: 2, module: "Linking", method: "openURL", args: [link]) {
        XCTAssertEqual(why, "E_ARGUMENT: refused URL scheme: \(link)")
      } else {
        XCTFail("the system was asked to open \(link)")
      }
    }
  }

  func testALinkWithoutASchemeIsAnArgumentError() {
    let root = BakeNativeRootView()
    defer { root.destroy() }
    for link in ["", "example.com", "/a", "-a"] {
      if case .error(let why) = root.host.invokeModule(reqId: 1, module: "Linking", method: "openURL", args: [link]) {
        XCTAssertEqual(why, "E_ARGUMENT: invalid URL: \(link)")
      } else {
        XCTFail("the system was asked to open \(link)")
      }
    }
  }
}
#endif
