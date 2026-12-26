#if canImport(UIKit)
import UIKit
import XCTest
@testable import BakeNativeKit

/// The first screen of a list comes from a binary `.baked` file, before JavaScript runs. The core sends the config of a
/// list before its first frame, so the list is at its place at once. The numbers are Chromium's
/// (`docs/design/list-place/padding.json`, "padding and a border" and "follows its end, more padding below").
final class BakeListFirstScreenTests: XCTestCase {
  @MainActor
  func testAListWithPaddingFromABakedFileStartsAtItsPlace() throws {
    let expected: [(name: String, flags: Double, offset: CGFloat, row: Int, y: CGFloat)] = [
      ("from its start", 0, 0, 0, 12),
      ("from its end", Double(BakeListFlags.stickyToBottom.rawValue), 394, 9, 68),
    ]
    for c in expected {
      let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 400, height: 500))
      defer { root.destroy() }
      root.holdHydration = true
      let app = Data("__bn.takeHydrationTree(); __bn.commit();".utf8)
      root.loadBundle(baked: page(flags: c.flags, app: app), bundle: app, initialSize: root.bounds.size, deferHermes: true)
      XCTAssertTrue(root.metrics.bakedLoaded, c.name)
      XCTAssertTrue(root.isSnapshotHeld, "SETUP: \(c.name), JavaScript has not run")
      let list = try XCTUnwrap(find(in: root.pageContentView), c.name)

      func check(_ when: String) throws {
        list.layoutIfNeeded()
        XCTAssertEqual(list.frame, CGRect(x: 40, y: 120, width: 200, height: 150), "\(c.name), \(when)")
        XCTAssertEqual(list.contentOffset.y, c.offset, accuracy: 0.01, "\(c.name), \(when)")
        let cell = try XCTUnwrap(list.cellForItem(at: [0, c.row]), "\(c.name), \(when): row \(c.row)")
        let place = cell.frame.offsetBy(dx: 0, dy: -list.contentOffset.y)
        XCTAssertEqual(place, CGRect(x: 42, y: c.y, width: 136, height: 50), "\(c.name), \(when)")
      }
      try check("before JavaScript")
      root.startHermesIfNeeded()
      XCTAssertFalse(root.isSnapshotHeld, "SETUP: \(c.name), JavaScript has run")
      XCTAssertTrue(find(in: root.pageContentView) === list, "\(c.name): JavaScript takes the list over")
      try check("after JavaScript")
    }
  }

  /// 10 rows of 50 in a box of 200 by 150 with a border of 2 and a padding of 10, 20, 30 and 40, at (40, 120).
  private func page(flags: Double, app: Data) -> Data {
    let row = UIKitBakedFixture.BakedNodeSpec(kind: 0, styles: [(4, 0, 50)])
    let list = UIKitBakedFixture.BakedNodeSpec(
      kind: 4,
      styles: [
        (3, 0, 200), (4, 0, 150), // width, height
        (26, 0, 10), (27, 0, 20), (28, 0, 30), (29, 0, 40), // padding: top, right, bottom, left
        (30, 0, 120), (33, 0, 40), // margin: top, left
        (59, 0, 2), (69, 0, 0), // border: width, solid
        (110, 0, 10), (111, 0, 50), (113, 0, flags), // the rows, their height, the kind of list
      ],
      children: Array(repeating: row, count: 10)
    )
    return UIKitBakedFixture.encodeBaked(roots: [list], bundleBytes: app, w: 400, h: 500)
  }

  @MainActor
  private func find(in view: UIView) -> BakeCollectionList? {
    if let list = view as? BakeCollectionList { return list }
    return view.subviews.lazy.compactMap { self.find(in: $0) }.first
  }
}
#endif
