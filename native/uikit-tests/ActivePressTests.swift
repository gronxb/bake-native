#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

@MainActor
final class ActivePressTests: XCTestCase {
  func testPresentedPressUsesTheModalOriginAndTheSheetsScrollingParent() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    let presenter = UIView(frame: root.bounds)
    let modal = UIView(frame: CGRect(x: 40, y: 120, width: 200, height: 220))
    modal.bakeLayoutFrame = modal.frame
    modal.bakeHoistedOriginOffset = CGPoint(x: 12, y: 32)
    root.hoistedModalView = modal
    presenter.addSubview(modal)
    root.observeActivePress(in: presenter, surface: .modal)
    let observer = try XCTUnwrap(BakeActivePressGesture.nearest(to: modal))
    XCTAssertTrue(observer.view === presenter)
    XCTAssertEqual(
      root.pressPoint(CGPoint(x: 70, y: 166), in: presenter, surface: .modal),
      CGPoint(x: 18, y: 14)
    )
    let scroll = UIScrollView(frame: presenter.bounds)
    presenter.addSubview(scroll)
    let sheet = UIView(frame: CGRect(x: 0, y: 0, width: 390, height: 1200))
    scroll.addSubview(sheet)
    scroll.contentSize = sheet.bounds.size
    scroll.contentOffset.y = 80
    root.hoistedSheetView = sheet
    XCTAssertEqual(
      root.pressPoint(CGPoint(x: 32, y: 40), in: presenter, surface: .sheet),
      CGPoint(x: 32, y: 120)
    )
  }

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
