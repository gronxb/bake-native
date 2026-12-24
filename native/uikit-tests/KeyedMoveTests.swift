#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import XCTest
@testable import BakeNativeKit

/// The core moves a mounted child with `insertChild` alone , under the same parent and under
/// another one.
@MainActor final class KeyedMoveTests: XCTestCase {
  private var window: UIWindow!
  private let host = BakeUIKitHost()

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 200, height: 300))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
  }

  override func tearDown() async throws {
    window.isHidden = true
    window = nil
  }

  func testAChildMovesToEachIndexOfItsParent() {
    for parent in [BakeView(frame: .zero), BakeScrollView(frame: .zero)] as [UIView] {
      var order = (0..<4).map { _ in BakeView(frame: .zero) }
      for (index, child) in order.enumerated() { host.insertChild(parent: parent, child: child, index: index) }
      for (from, to) in [(3, 0), (0, 3), (1, 2), (2, 1), (2, 2)] {
        let child = order.remove(at: from)
        order.insert(child, at: to)
        host.insertChild(parent: parent, child: child, index: to)
        XCTAssertEqual(parent.subviews.filter { $0 is BakeView }, order)
      }
      // The count of plain children must still be right for the next insertion.
      let last = BakeView(frame: .zero)
      host.insertChild(parent: parent, child: last, index: 4)
      XCTAssertEqual(parent.subviews.filter { $0 is BakeView }, order + [last])
    }
  }

  func testAFocusedFieldKeepsFirstResponderAndSelectionWithoutEvents() throws {
    let page = try XCTUnwrap(window.rootViewController?.view)
    let lists = [BakeView(frame: page.bounds), BakeView(frame: page.bounds)]
    lists.forEach(page.addSubview)
    let rows = (0..<2).map { _ in BakeView(frame: CGRect(x: 0, y: 0, width: 100, height: 40)) }
    let field = BakeTextInput(frame: CGRect(x: 0, y: 0, width: 100, height: 40))
    for (index, row) in rows.enumerated() { host.insertChild(parent: lists[0], child: row, index: index) }
    host.insertChild(parent: rows[1], child: field, index: 0)
    field.text = "typed"
    XCTAssertTrue(field.becomeFirstResponder())
    let start = try XCTUnwrap(field.position(from: field.beginningOfDocument, offset: 1))
    let end = try XCTUnwrap(field.position(from: start, offset: 2))
    field.selectedTextRange = field.textRange(from: start, to: end)
    var events: [String] = []
    field.setHandlers(onChange: nil, onFocus: { events.append("focus") }, onBlur: { events.append("blur") }, onSubmit: nil)
    func check(_ parent: UIView, line: UInt = #line) {
      XCTAssertIdentical(rows[1].superview, parent, line: line)
      XCTAssertTrue(field.isFirstResponder, line: line)
      XCTAssertEqual(field.selectedTextRange.flatMap(field.text(in:)), "yp", line: line)
      XCTAssertEqual(events, [], line: line)
    }

    host.insertChild(parent: lists[0], child: rows[1], index: 0)
    check(lists[0])
    // The calls of the core for another parent: `keyed_move.rs`. The first one is past the end.
    host.insertChild(parent: lists[1], child: rows[1], index: Int(Int32.max))
    host.insertChild(parent: lists[1], child: rows[1], index: 0)
    check(lists[1])
    for list in [lists[0], lists[1], lists[0]] {
      host.insertChild(parent: list, child: rows[1], index: Int(Int32.max))
      check(list)
    }
    // The old parent goes while the row waits in another view of the window.
    let shown = BakeView(frame: page.bounds)
    page.addSubview(shown)
    host.insertChild(parent: shown, child: rows[1], index: Int(Int32.max))
    lists[0].removeFromSuperview()
    let wrapper = BakeView(frame: page.bounds)
    host.insertChild(parent: shown, child: wrapper, index: 0)
    host.insertChild(parent: wrapper, child: rows[1], index: 0)
    check(wrapper)

    host.removeChild(parent: wrapper, child: rows[1])
    let turn = expectation(description: "the turn ends")
    DispatchQueue.main.async { turn.fulfill() }
    wait(for: [turn], timeout: 1)
    XCTAssertEqual(events, ["blur"])
  }

  func testAnOpenSheetThatMovesStaysOpenAndGoesBackToItsNewPlace() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 40, width: 160, height: 200))
    try XCTUnwrap(window.rootViewController?.view).addSubview(root)
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    let nodes = try (0..<3).map { _ in
      let node = try XCTUnwrap(bake_native_node_create(doc, 0))
      bake_native_node_insert(bake_native_doc_root(doc), node, nil)
      return node
    }
    _ = bake_native_doc_commit(doc, 160, 200)
    let views = try nodes.map { bakeMountedView(try XCTUnwrap(bake_native_node_view($0))) }
    let page = try XCTUnwrap(views[0].superview)
    // As `syncOpenSheet` does for an open sheet.
    root.hoistedSheetOriginalParent = page
    root.hoistedSheetOriginalIndex = try XCTUnwrap(page.subviews.firstIndex(of: views[0]))
    root.hoistedSheetView = views[0]
    views[0].bakeIsHoistedOverlay = true
    let controller = root.currentSheetController()
    controller.attach(view: views[0], frame: CGRect(x: 0, y: 0, width: 160, height: 80))
    let place = try XCTUnwrap(views[0].superview)
    XCTAssertFalse(place === page)

    bake_native_node_insert(bake_native_doc_root(doc), nodes[0], nil)
    _ = bake_native_doc_commit(doc, 160, 200)
    XCTAssertIdentical(views[0].superview, place)
    controller.onUserDismiss?()
    XCTAssertEqual(page.subviews.filter(views.contains), [views[1], views[2], views[0]])
  }
}
#endif
