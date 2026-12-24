#if canImport(UIKit) && DEBUG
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
