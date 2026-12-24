#if canImport(UIKit) && DEBUG
import CBakeNativeRust
import UIKit
import XCTest
@testable import BakeNativeKit

/// The walk that the E2E tests read instead of XCUITest's tree. A window has two branches, as when UIKit
/// presents a view controller over a page: the page and the presented view are no siblings.
/// The branches are built by hand, because UIKit completes no presentation in this test runner (it has no
/// scene). The presented view is the real one of a `<Modal>`.
@MainActor
final class E2EAccessibilityTests: XCTestCase {
  private var window: UIWindow!
  private var page: UIView!
  private var front: UIView!

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.isHidden = false
    page = add(UIView(), to: add(UIView(), to: window))
    front = add(UIView(), to: window)
    button("Behind", in: page)
  }

  override func tearDown() async throws {
    window.isHidden = true
    window = nil
    page = nil
    front = nil
  }

  func testWithoutAModalEveryBranchIsListedInOrder() {
    button("In front", in: front)
    XCTAssertEqual(labels(), ["Behind", "In front"])
    XCTAssertEqual(first(), "Behind")
  }

  func testAPresentedModalHidesThePageInAnotherBranch() {
    let modal = BakeModalViewController()
    button("Open second", in: add(modal.view, to: front))
    XCTAssertEqual(labels(), ["Open second"])
    XCTAssertEqual(first(), "Open second")

    modal.view.removeFromSuperview()
    XCTAssertEqual(labels(), ["Behind"])
  }

  func testAModalHidesItsSiblingsBeforeAndAfterIt() {
    let modal = add(UIView(), to: page)
    modal.accessibilityViewIsModal = true
    button("Inside", in: modal)
    button("After", in: page)
    XCTAssertEqual(labels(), ["Inside"])
  }

  func testOfTwoModalsTheOneInFrontCounts() {
    let lower = add(UIView(), to: page)
    let upper = add(UIView(), to: front)
    for (view, name) in [(lower, "Lower"), (upper, "Upper")] {
      view.accessibilityViewIsModal = true
      button(name, in: view)
    }
    XCTAssertEqual(labels(), ["Upper"])

    upper.isHidden = true
    XCTAssertEqual(labels(), ["Lower"], "a hidden modal hides nothing")
    upper.isHidden = false
    upper.accessibilityElementsHidden = true
    XCTAssertEqual(labels(), ["Lower"], "a modal that is hidden from VoiceOver hides nothing")
  }

  func testOfTwoNestedModalsTheInnerOneCounts() {
    let outer = add(UIView(), to: front)
    outer.accessibilityViewIsModal = true
    button("Outer", in: outer)
    let inner = add(UIView(), to: outer)
    inner.accessibilityViewIsModal = true
    button("Inner", in: inner)
    XCTAssertEqual(labels(), ["Inner"])
  }

  /// A layer above the modal, in the modal's own window part, stays reachable.
  func testALayerInsideThePresentedViewIsListed() {
    let modal = BakeModalViewController()
    add(modal.view, to: front)
    button("In the modal", in: add(UIView(), to: modal.view))
    button("In the overlay", in: add(UIView(), to: modal.view))
    XCTAssertEqual(labels(), ["In the modal", "In the overlay"])
  }

  /// A `<List>` without a style: a plain view that scrolls with the page, with the list role from the core.
  func testAPlainListContainerHasItsBoxInTheWindow() throws {
    let list = add(BakeView(frame: .zero), to: page)
    list.frame = CGRect(x: 16, y: 392, width: 358, height: 264_000)
    applyListRole(to: list)
    button("Row", in: list)

    let found = try onlyList()
    XCTAssertEqual(frame(of: found), list.frame)
    let row = try XCTUnwrap((found["children"] as? [[String: Any]])?.first)
    XCTAssertEqual(row["label"] as? String, "Row")
    XCTAssertNil(row["frame"], "only containers have a frame")
    XCTAssertTrue(JSONSerialization.isValidJSONObject(found))
  }

  /// A `<List>` with a style is a `UICollectionView`. Its bounds move when it scrolls, its box does not.
  func testAScrolledCollectionListHasItsBoxInTheWindow() throws {
    let list = BakeCollectionList()
    add(list, to: page)
    list.frame = CGRect(x: 16, y: 100, width: 358, height: 320)
    applyListRole(to: list)
    list.contentOffset = CGPoint(x: 0, y: 640)
    XCTAssertEqual(list.bounds.minY, 640)
    XCTAssertEqual(frame(of: try onlyList()), list.frame)
  }

  /// An embedded root is smaller than the window and does not start at its top-left corner.
  func testAListInAnOffsetRootHasItsBoxInTheWindow() throws {
    let root = add(UIView(), to: page)
    root.frame = CGRect(x: 40, y: 200, width: 300, height: 400)
    let list = add(BakeView(frame: .zero), to: root)
    list.frame = CGRect(x: 10, y: 20, width: 280, height: 360)
    applyListRole(to: list)
    XCTAssertEqual(frame(of: try onlyList()), CGRect(x: 50, y: 220, width: 280, height: 360))
  }

  /// The role as the host applies it, so a host that drops the list flag fails here too.
  private func applyListRole(to view: UIView) {
    var props = BakeResolvedA11y()
    props.role = 13
    BakeUIKitHost().applyA11y(view: view, descriptor: BakeHostPayloads.accessibility(props))
  }

  private func onlyList(line: UInt = #line) throws -> [String: Any] {
    let lists = E2EAccessibility.elements(in: window).filter { $0["containerType"] as? String == "list" }
    XCTAssertEqual(lists.count, 1, line: line)
    return try XCTUnwrap(lists.first, line: line)
  }

  private func frame(of node: [String: Any]) -> CGRect? {
    guard let f = node["frame"] as? [String: Double],
          let x = f["x"], let y = f["y"], let width = f["width"], let height = f["height"] else { return nil }
    return CGRect(x: x, y: y, width: width, height: height)
  }

  @discardableResult
  private func add(_ view: UIView, to parent: UIView) -> UIView {
    view.frame = parent.bounds
    parent.addSubview(view)
    return view
  }

  private func button(_ label: String, in parent: UIView) {
    let view = add(UIView(), to: parent)
    view.isAccessibilityElement = true
    view.accessibilityLabel = label
    view.accessibilityTraits = .button
  }

  private func labels() -> [String] {
    E2EAccessibility.elements(in: window).compactMap { $0["label"] as? String }
  }

  private func first() -> String? {
    E2EAccessibility.firstElement(in: window)?.accessibilityLabel
  }
}
#endif
