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
}
#endif
