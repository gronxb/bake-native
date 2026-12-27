#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// What `UIRefreshControl` does in our two scrollers without a finger. The pull to refresh of this host builds on each of
/// these, and no document of Apple names them. When one fails on another iOS version, docs/design/pull-to-refresh.md
/// changes first. The boxes are smaller than the window and not at its corner.
@MainActor
final class RefreshControlFactsTests: XCTestCase {
  private var window: UIWindow!

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
  }

  override func tearDown() async throws {
    window.isHidden = true
    window = nil
  }

  /// Both kinds with content of 1200 in a box of 400, at rest at their top.
  private func scrollers() throws -> [(name: String, box: UIScrollView, control: UIRefreshControl)] {
    let frame = CGRect(x: 45, y: 200, width: 300, height: 400)
    let scroll = BakeScrollView(frame: frame)
    scroll.addSubview(UIView(frame: CGRect(x: 0, y: 0, width: 300, height: 1200)))
    scroll.contentSize = CGSize(width: 300, height: 1200)
    let list = BakeCollectionList()
    list.frame = frame
    for slot in 0..<12 { list.registerSlot(UIView(), at: slot) }
    list.setListConfig(itemCount: 20, itemHeight: 60)
    return try [("ScrollView", scroll), ("List", list)].map { name, box in
      let control = UIRefreshControl()
      box.refreshControl = control
      try XCTUnwrap(window.rootViewController).view.addSubview(box)
      window.layoutIfNeeded()
      XCTAssertEqual(box.contentSize.height, 1200, "\(name), SETUP: the content")
      XCTAssertGreaterThan(control.frame.height, 0, "\(name), SETUP: the control's height")
      return (name, box, control)
    }
  }

  private func settle(_ box: UIScrollView, until done: () -> Bool = { false }) async throws {
    for _ in 0..<20 where !done() { try await Task.sleep(nanoseconds: 50_000_000) }
    box.layoutIfNeeded()
  }

  /// The way in which the host shows the spinner: the content moves by the control's height, then the control begins.
  private func begin(_ box: UIScrollView, _ control: UIRefreshControl) async throws {
    box.setContentOffset(CGPoint(x: 0, y: -control.frame.height), animated: false)
    control.beginRefreshing()
    try await settle(box)
  }

  /// The room is in `contentInset` itself and not only in the adjusted one, and the content rests below the spinner.
  func testTheRoomIsInTheContentInset() async throws {
    for (name, box, control) in try scrollers() {
      let height = control.frame.height
      try await begin(box, control)
      XCTAssertTrue(control.isRefreshing, name)
      XCTAssertEqual(box.contentInset.top, height, accuracy: 0.5, "\(name): the inset")
      XCTAssertEqual(box.adjustedContentInset.top, height, accuracy: 0.5, "\(name): the adjusted inset")
      XCTAssertEqual(box.contentOffset.y, -height, accuracy: 0.5, "\(name): the content")
    }
  }

  /// A bar or the keyboard changes the bottom while it loads: the present inset is read, one side changed, and written.
  func testTheSystemTakesOnlyItsRoomBackAfterWeWroteTheInset() async throws {
    for (name, box, control) in try scrollers() {
      let height = control.frame.height
      try await begin(box, control)
      BakeNativeRootView.syncBottomInset(of: box, tabBar: 80)
      try await settle(box)
      XCTAssertEqual(box.contentInset.bottom, 80, "\(name): the bottom while it loads")
      XCTAssertEqual(box.contentInset.top, height, accuracy: 0.5, "\(name): the top while it loads")
      XCTAssertEqual(box.contentOffset.y, -height, accuracy: 0.5, "\(name): the content while it loads")
      control.endRefreshing()
      try await settle(box) { box.contentInset.top == 0 && box.contentOffset.y == 0 }
      XCTAssertEqual(box.contentInset, UIEdgeInsets(top: 0, left: 0, bottom: 80, right: 0), "\(name): the inset after")
      XCTAssertEqual(box.contentOffset.y, 0, accuracy: 0.5, "\(name): the content after")
    }
  }

  /// The app scrolls to 0 while it loads: the spinner goes out of sight, and the end moves nothing.
  func testTheEndLeavesContentThatStandsAtZero() async throws {
    for (name, box, control) in try scrollers() {
      let height = control.frame.height
      try await begin(box, control)
      box.setContentOffset(.zero, animated: false)
      try await settle(box)
      XCTAssertEqual(box.contentInset.top, height, accuracy: 0.5, "\(name): it still loads")
      XCTAssertEqual(box.contentOffset.y, 0, accuracy: 0.5, "\(name): the content while it loads")
      control.endRefreshing()
      try await settle(box) { box.contentInset.top == 0 }
      XCTAssertEqual(box.contentInset.top, 0, accuracy: 0.5, "\(name): the inset after")
      XCTAssertEqual(box.contentOffset.y, 0, accuracy: 0.5, "\(name): the content after")
    }
  }

  /// `refreshing` goes false, and the scroller has no `onRefresh`: the host wants to end and drop the control in one go.
  func testAControlThatLeavesRightAfterItsEndTakesItsRoomWithIt() async throws {
    for (name, box, control) in try scrollers() {
      try await begin(box, control)
      XCTAssertEqual(box.contentInset.top, control.frame.height, accuracy: 0.5, "\(name), SETUP: it loads")
      control.endRefreshing()
      box.refreshControl = nil
      try await settle(box) { box.contentInset.top == 0 && box.contentOffset.y == 0 }
      XCTAssertEqual(box.contentInset.top, 0, accuracy: 0.5, "\(name): the inset after")
      XCTAssertEqual(box.contentOffset.y, 0, accuracy: 0.5, "\(name): the content after")
    }
  }

  /// `refreshing` goes true and false before UIKit has shown anything.
  func testAnEndRightAfterTheBeginLeavesNoRoom() async throws {
    for (name, box, control) in try scrollers() {
      box.setContentOffset(CGPoint(x: 0, y: -control.frame.height), animated: false)
      control.beginRefreshing()
      XCTAssertTrue(control.isRefreshing, "\(name), SETUP: it began")
      control.endRefreshing()
      try await settle(box) { box.contentInset.top == 0 && box.contentOffset.y == 0 }
      XCTAssertFalse(control.isRefreshing, name)
      XCTAssertEqual(box.contentInset.top, 0, accuracy: 0.5, "\(name): the inset after")
      XCTAssertEqual(box.contentOffset.y, 0, accuracy: 0.5, "\(name): the content after")
    }
  }

  /// A bar covers the top 96 of the box, and the app pads its content for that (`place` in cases.json). Moved bounds of
  /// the control are to draw the spinner 96 lower, and its room stays as high as before.
  func testMovedBoundsDrawTheSpinnerBelowABar() async throws {
    for (name, box, control) in try scrollers() {
      let height = control.frame.height
      control.bounds.origin.y = -96
      try await begin(box, control)
      XCTAssertEqual(box.contentInset.top, height, accuracy: 0.5, "\(name): the room")
      let drawn = control.subviews.filter { !$0.isHidden && $0.bounds.height > 0 }
      XCTAssertFalse(drawn.isEmpty, "\(name), SETUP: the control has a view that draws")
      for view in drawn {
        let middle = view.convert(CGPoint(x: view.bounds.midX, y: view.bounds.midY), to: window).y - box.frame.minY
        XCTAssertEqual(middle, 96 + height / 2, accuracy: 1, "\(name): the middle of \(type(of: view)) in the box")
      }
    }
  }

  /// The control is one more subview of the scroller, and the host counts subviews to place a child.
  func testTheControlIsASubview() throws {
    for (name, box, control) in try scrollers() {
      XCTAssertTrue(control.superview === box, name)
    }
  }
}
#endif
