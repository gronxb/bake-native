#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// Pull to refresh in both scrollers, through the calls of the core. A test has no finger: `sendActions(for: .valueChanged)`
/// is UIKit's own word that a pull was far enough. What UIKit does by itself is in `RefreshControlFactsTests`.
@MainActor
final class RefreshTests: XCTestCase {
  private var window: UIWindow!
  private let host = BakeUIKitHost()
  private var table: BakeCHostVTable!
  private var events: [String] = []

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    table = host.nativeHost.makeVTable()
    host.onDispatchEvent = { [weak self] node, type, _, _ in self?.events.append("\(type) \(Int(bitPattern: node))") }
  }

  override func tearDown() async throws {
    window.isHidden = true
    window = nil
  }

  private struct Box {
    let name: String
    let view: UIScrollView
    let pointer: UnsafeMutableRawPointer
    let node: Int
  }

  /// Both kinds, smaller than the window and not at its corner, with 1200 of content in 400.
  private func boxes() throws -> [Box] {
    let scroll = BakeScrollView()
    let list = BakeCollectionList()
    let frame = CGRect(x: 45, y: 200, width: 300, height: 400)
    scroll.frame = frame
    scroll.contentSize = CGSize(width: 300, height: 1200)
    list.frame = frame
    for slot in 0..<12 { list.registerSlot(UIView(), at: slot) }
    list.setListConfig(itemCount: 20, itemHeight: 60)
    return try [("ScrollView", scroll, 16), ("List", list, 32)].map { (name: String, view: UIScrollView, node: Int) in
      try XCTUnwrap(window.rootViewController).view.addSubview(view)
      host.viewToNode[ObjectIdentifier(view)] = OpaquePointer(bitPattern: node)
      window.layoutIfNeeded()
      return Box(name: name, view: view, pointer: Unmanaged.passUnretained(view).toOpaque(), node: node)
    }
  }

  private func onRefresh(_ box: Box, _ on: Bool) { table.set_on_refresh?(table.ctx, box.pointer, on ? 1 : 0) }
  private func refreshing(_ box: Box, _ on: Bool) { table.set_refreshing?(table.ctx, box.pointer, on ? 1 : 0) }
  private func color(_ box: Box, _ argb: UInt32) { table.set_refresh_color?(table.ctx, box.pointer, argb) }

  private func settle() async throws {
    for _ in 0..<3 { await drainMainQueue() }
    window.layoutIfNeeded()
  }

  func testAPullAsksTheAppOnceAndOnlyWithOnRefresh() async throws {
    for box in try boxes() {
      XCTAssertNil(box.view.refreshControl, "\(box.name): no prop, no control")
      onRefresh(box, true)
      try await settle()
      let control = try XCTUnwrap(box.view.refreshControl, "\(box.name): nothing to pull")
      events = []
      control.sendActions(for: .valueChanged)
      XCTAssertEqual(events, ["refresh \(box.node)"], box.name)
      onRefresh(box, false)
      try await settle()
      XCTAssertNil(box.view.refreshControl, "\(box.name): `onRefresh` is gone")
    }
  }

  func testTheAppShowsAndHidesTheSpinnerWithAndWithoutOnRefresh() async throws {
    for hears in [true, false] {
      for box in try boxes() {
        if hears { onRefresh(box, true) }
        refreshing(box, true)
        try await settle()
        XCTAssertEqual(box.view.refreshControl?.isRefreshing, true, "\(box.name), onRefresh \(hears): it loads")
        refreshing(box, false)
        try await settle()
        XCTAssertNotEqual(box.view.refreshControl?.isRefreshing, true, "\(box.name), onRefresh \(hears): it is done")
        XCTAssertEqual(box.view.refreshControl != nil, hears, "\(box.name): only `onRefresh` keeps the control")
      }
    }
  }

  /// Row 16 of cases.json.
  func testOnRefreshThatGoesAwayLeavesTheSpinnerWhileItLoads() async throws {
    for box in try boxes() {
      onRefresh(box, true)
      refreshing(box, true)
      try await settle()
      onRefresh(box, false)
      try await settle()
      let control = try XCTUnwrap(box.view.refreshControl, "\(box.name): it still loads")
      XCTAssertTrue(control.isRefreshing, "\(box.name): it still loads")
      events = []
      control.sendActions(for: .valueChanged)
      XCTAssertEqual(events, [], "\(box.name): nobody listens")
      refreshing(box, false)
      try await settle()
      XCTAssertNil(box.view.refreshControl, "\(box.name): it is done")
    }
  }

  /// The color can come before the control, and another one after it.
  func testTheSpinnerHasTheColorOfTheScroller() async throws {
    for box in try boxes() {
      color(box, 0xFFDC_2626)
      onRefresh(box, true)
      try await settle()
      XCTAssertEqual(box.view.refreshControl?.tintColor, bakeColor(0xFFDC_2626), "\(box.name): the first color")
      color(box, 0xFF25_63EB)
      XCTAssertEqual(box.view.refreshControl?.tintColor, bakeColor(0xFF25_63EB), "\(box.name): another color")
    }
  }

  /// A hidden scroller leaves the window. The core may leave its offset alone or send it to its start, and UIKit may count
  /// the room of the spinner in that scroll or not. The spinner has its room again in every case.
  func testAScrollerThatWasHiddenWhileItLoadsHasRoomForTheSpinnerAgain() async throws {
    let page = try XCTUnwrap(window.rootViewController).view!
    let meanwhile: [(String, (Box) -> Void)] = [
      ("the offset stays", { _ in }),
      ("the content at 0", { $0.view.contentOffset = .zero }),
      ("a scroll to 0", { self.table.set_scroll_to?(self.table.ctx, $0.pointer, 0, 0, 0) }),
    ]
    // Shown again after a while, or in the same turn.
    for waits in [true, false] {
      for (what, act) in meanwhile {
        for box in try boxes() {
          let name = "\(box.name), \(what), waits \(waits)"
          refreshing(box, true)
          try await settle()
          let control = try XCTUnwrap(box.view.refreshControl, name)
          let room = -control.frame.height
          XCTAssertEqual(box.view.contentOffset.y, room, accuracy: 1, "SETUP \(name): room for the spinner")
          box.view.removeFromSuperview()
          act(box)
          if waits { try await settle() }
          page.addSubview(box.view)
          try await settle()
          XCTAssertTrue(control.isRefreshing, "\(name): it still loads")
          XCTAssertEqual(box.view.contentOffset.y, room, accuracy: 1, "\(name): room for the spinner again")
          refreshing(box, false)
          try await settle()
          XCTAssertNil(box.view.refreshControl, "\(name): it is done")
          box.view.removeFromSuperview()
        }
      }
    }
  }

  /// Only a scroller at its start makes room.
  func testAScrollerThatWasHiddenFurtherDownStaysThere() async throws {
    let page = try XCTUnwrap(window.rootViewController).view!
    for box in try boxes() {
      refreshing(box, true)
      try await settle()
      box.view.contentOffset = CGPoint(x: 0, y: 100)
      box.view.removeFromSuperview()
      try await settle()
      page.addSubview(box.view)
      try await settle()
      XCTAssertEqual(box.view.refreshControl?.isRefreshing, true, "\(box.name): it still loads")
      XCTAssertEqual(box.view.contentOffset.y, 100, accuracy: 0.5, box.name)
    }
  }

  /// The core counts its own children only.
  func testAChildIsInsertedAndMovedToItsPlaceBesideTheControl() async throws {
    let box = try XCTUnwrap(try boxes().first)
    let rows = (0..<3).map { _ in BakeView() }
    host.insertChild(parent: box.view, child: rows[0], index: 0)
    host.insertChild(parent: box.view, child: rows[2], index: 1)
    onRefresh(box, true)
    try await settle()
    XCTAssertTrue(box.view.refreshControl?.superview === box.view, "SETUP: the control is a subview")
    func order() -> [Int] { box.view.subviews.compactMap { view in rows.firstIndex { $0 === view } } }
    host.insertChild(parent: box.view, child: rows[1], index: 1)
    XCTAssertEqual(order(), [0, 1, 2], "a new child")
    host.insertChild(parent: box.view, child: rows[2], index: 0)
    XCTAssertEqual(order(), [2, 0, 1], "a child that moves")
  }

  /// A correction by the list itself that keeps the reported position writes no offset. Rows arrive while the content
  /// stands over its start, as it does while it loads.
  func testRowsThatArriveOverTheStartOfAListMoveNothing() async throws {
    let box = try XCTUnwrap(try boxes().last)
    let list = try XCTUnwrap(box.view as? BakeCollectionList)
    list.contentOffset.y = -60
    XCTAssertEqual(list.contentOffset.y, -60, "SETUP: over the start")
    list.setListConfig(itemCount: 0, itemHeight: 60)
    list.layoutIfNeeded()
    XCTAssertEqual(list.contentOffset.y, -60, "the rows leave")
    list.setListConfig(itemCount: 30, itemHeight: 60)
    list.layoutIfNeeded()
    XCTAssertEqual(list.contentOffset.y, -60, "other rows arrive")
    list.scrollToProgrammatic(.zero, animated: false)
    XCTAssertEqual(list.contentOffset.y, 0, "the app's own scroll to 0 goes to 0")
  }
}
#endif
