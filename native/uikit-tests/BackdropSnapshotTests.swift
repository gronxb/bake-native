#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// A `backdrop-filter` blur snapshots what lies behind its element with the element and what
/// covers it hidden for a moment. A layout pass the tree still owes must not run inside that
/// moment: it would see the element (a dialog's scrim) hidden and act on it, as the fixed overlay
/// did when it tore down an open dialog and took its text field's keyboard focus away.
@MainActor
final class BackdropSnapshotTests: XCTestCase {
  /// A root that records, on each layout pass, whether the blurred element was hidden.
  private final class Root: UIView {
    weak var watched: UIView?
    var sawHidden: [Bool] = []
    override func layoutSubviews() {
      super.layoutSubviews()
      if let watched { sawHidden.append(watched.isHidden) }
    }
  }

  private func scene() -> (window: UIWindow, root: Root, scrim: UIView) {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 200, height: 300))
    let root = Root(frame: window.bounds)
    root.backgroundColor = .white
    let behind = UIView(frame: CGRect(x: 0, y: 0, width: 200, height: 100))
    behind.backgroundColor = .red
    let scrim = UIView(frame: root.bounds)
    scrim.backgroundColor = UIColor.black.withAlphaComponent(0.1)
    root.addSubview(behind)
    root.addSubview(scrim)
    window.addSubview(root)
    window.isHidden = false
    root.layoutIfNeeded()
    root.watched = scrim
    return (window, root, scrim)
  }

  func testALayoutTheTreeOwesRunsWithTheBlurredElementShown() {
    let (window, root, scrim) = scene()
    root.sawHidden = []
    root.setNeedsLayout()
    bakeRefreshBackdropBlur(for: scrim, in: root, radiusPt: 4)
    XCTAssertFalse(root.sawHidden.contains(true), "a layout pass saw the scrim hidden: \(root.sawHidden)")
    XCTAssertFalse(scrim.isHidden)
    _ = window
  }

  func testTheBlurStillLandsBehindTheElement() {
    let (window, root, scrim) = scene()
    root.setNeedsLayout()
    bakeRefreshBackdropBlur(for: scrim, in: root, radiusPt: 4)
    XCTAssertNotNil(scrim.superview?.layer.sublayers?.first { $0.contents != nil && $0 !== scrim.layer })
    _ = window
  }
}
#endif
