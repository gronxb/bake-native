#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

@MainActor
final class ActivePressTests: XCTestCase {
  func testRootObservesPressWithoutConsumingTapOrScroll() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    let observer = try XCTUnwrap(root.gestureRecognizers?.compactMap { $0 as? BakeActivePressGesture }.first)
    XCTAssertFalse(observer.cancelsTouchesInView)
    XCTAssertFalse(observer.delaysTouchesBegan)
    XCTAssertFalse(observer.delaysTouchesEnded)
    XCTAssertFalse(observer.canPrevent(UITapGestureRecognizer()))
    XCTAssertFalse(observer.canBePrevented(by: UIPanGestureRecognizer()))
  }
}
#endif
