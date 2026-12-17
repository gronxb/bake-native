#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// A press outside an open auto popover closes it (HTML's light dismiss): the host asks the core
/// about the node under the press, which may be drawn by an ancestor of the pressed view, and the
/// press still reaches the control under it.
@MainActor
final class LightDismissTests: XCTestCase {
  private let page = OpaquePointer(bitPattern: 0x10)!
  private let button = OpaquePointer(bitPattern: 0x20)!
  private let popover = OpaquePointer(bitPattern: 0x30)!

  /// Views: a page drawing `page`, a button drawing `button` with an undrawn label inside, and a
  /// popover drawing `popover`. The core's rule: a press on the popover closes nothing.
  private func run(
    openAtStart: OpaquePointer?? = .none,
    pressOn pick: (_ label: UIView, _ inPopover: UIView, _ bare: UIView) -> UIView?
  ) -> (asked: OpaquePointer??, closed: OpaquePointer?) {
    let pageView = UIView()
    let buttonView = UIView()
    let label = UIView()
    let popoverView = UIView()
    let inPopover = UIView()
    let bare = UIView()
    pageView.addSubview(buttonView)
    buttonView.addSubview(label)
    pageView.addSubview(popoverView)
    popoverView.addSubview(inPopover)
    let nodes: [ObjectIdentifier: OpaquePointer] = [
      ObjectIdentifier(pageView): page, ObjectIdentifier(buttonView): button, ObjectIdentifier(popoverView): popover,
    ]
    var asked: OpaquePointer??
    var closed: OpaquePointer?
    BakeLightDismiss(
      node: { nodes[ObjectIdentifier($0)] },
      target: { hit in
        asked = .some(hit)
        return hit == self.popover ? nil : self.popover
      },
      dismiss: { closed = $0 }
    ).press(on: pick(label, inPopover, bare), openAtStart: openAtStart ?? popover)
    return (asked, closed)
  }

  func testAPressOutsideClosesThePopoverTheCoreNames() {
    let outside = run { label, _, _ in label }
    XCTAssertEqual(outside.asked, .some(button), "the core is asked about the node the label's button draws")
    XCTAssertEqual(outside.closed, popover)

    let inside = run { _, inPopover, _ in inPopover }
    XCTAssertEqual(inside.asked, .some(popover))
    XCTAssertNil(inside.closed, "a press inside the popover closes nothing")

    let nowhere = run { _, _, bare in bare }
    XCTAssertEqual(nowhere.asked, .some(nil), "a view that draws no node is a press on nothing")
    XCTAssertEqual(nowhere.closed, popover)

    let noView = run { _, _, _ in nil }
    XCTAssertEqual(noView.asked, .some(nil))
    XCTAssertEqual(noView.closed, popover)
  }

  /// HTML records the popover at pointerdown: a press closes only a popover that was already open
  /// when it began. A long press that opens a menu (Radix's context menu on touch) lifts outside the
  /// menu, and that lift must not close it.
  func testAPressClosesOnlyThePopoverThatWasOpenWhenItBegan() {
    let openedDuringThePress = run(openAtStart: .some(nil)) { label, _, _ in label }
    XCTAssertEqual(openedDuringThePress.asked, .some(button))
    XCTAssertNil(openedDuringThePress.closed, "nothing was open as the finger went down")

    let another = OpaquePointer(bitPattern: 0x40)!
    let replaced = run(openAtStart: .some(another)) { label, _, _ in label }
    XCTAssertNil(replaced.closed, "the popover open at the start is not the one the press would close")

    let wasOpen = run(openAtStart: .some(popover)) { label, _, _ in label }
    XCTAssertEqual(wasOpen.closed, popover, "a popover already open at the start closes")
  }

  /// The press goes on to what is under it: the tap never takes the touch from another recognizer.
  func testTheLightDismissTapLetsThePressThrough() {
    let tap = BakeLightDismissTapGesture { _ in }
    XCTAssertFalse(tap.cancelsTouchesInView)
    XCTAssertFalse(tap.delaysTouchesBegan)
    XCTAssertFalse(tap.delaysTouchesEnded)
    let other = UITapGestureRecognizer()
    XCTAssertEqual(tap.delegate?.gestureRecognizer?(tap, shouldRecognizeSimultaneouslyWith: other), true)
  }

  /// The root view installs it, so a press anywhere in the page is seen.
  func testTheRootViewInstallsTheLightDismissTap() {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    XCTAssertTrue(root.gestureRecognizers?.contains { $0 is BakeLightDismissTapGesture } == true)
    root.destroy()
  }
}
#endif
