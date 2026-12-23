#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// Issue 565, red on the base: the `.baked` first screen of a List that sticks to its bottom.
/// The file holds the first 24 rows. A List that jumps to its end before JavaScript runs shows rows
/// that the file does not have. Here JavaScript never starts, as with `resumable: 'interaction'` before
/// the first tap, so the first rows of the file have to stay.
/// It loads the screen through the core, because the core tells the List whether it sticks.
final class StickyListFirstPictureTests: XCTestCase {
  private typealias Spec = UIKitBakedFixture.BakedNodeSpec
  private static let rowHeight = 40, viewport = 240

  /// The text of every visible row from top to bottom, "empty" for a row without one.
  @MainActor
  private func firstPicture(flags: BakeListFlags, rows: Int) throws -> [String] {
    let width = 320, bundle = Data("__bn.takeHydrationTree(); __bn.commit();".utf8)
    let slots = (0..<min(rows, 24)).map { row in
      Spec(
        kind: 0, // View
        styles: [(3, 0, Double(width)), (4, 0, Double(Self.rowHeight))], // width, height
        children: [
          Spec(kind: 1, styles: [(3, 0, 200), (4, 0, 20), (96, 0, 15)], text: "Line \(row + 1)") // Text, fontSize
        ]
      )
    }
    let list = Spec(
      kind: 4, // List
      styles: [
        (3, 0, Double(width)), (4, 0, Double(Self.viewport)),
        (110, 0, Double(rows)), (111, 0, Double(Self.rowHeight)), // listItemCount, listItemHeight
        (113, 0, Double(flags.rawValue)), // listFlags
      ],
      children: slots
    )
    let page = Spec(kind: 0, styles: [(3, 0, Double(width)), (4, 0, 400)], children: [list])
    let baked = UIKitBakedFixture.encodeBaked(roots: [page], bundleBytes: bundle, w: Float(width), h: 400)

    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: width, height: 400))
    let controller = UIViewController()
    let root = BakeNativeRootView(frame: window.bounds)
    controller.view.addSubview(root)
    window.rootViewController = controller
    window.makeKeyAndVisible()
    defer {
      root.destroy()
      window.isHidden = true
    }
    root.holdHydration = true
    root.loadBundle(baked: baked, bundle: bundle, initialSize: window.bounds.size, deferHermes: true)
    XCTAssertTrue(root.isSnapshotHeld, "JavaScript must not run in this test")
    window.layoutIfNeeded()

    let view = try XCTUnwrap(root.pageContentView.subviews.first?.subviews.first as? BakeCollectionList)
    view.layoutIfNeeded()
    return view.visibleCells.sorted { $0.frame.minY < $1.frame.minY }.map { cell in
      Self.firstLabel(in: cell.contentView)?.text ?? "empty"
    }
  }

  @MainActor
  private static func firstLabel(in view: UIView) -> UILabel? {
    if let label = view as? UILabel { return label }
    for child in view.subviews {
      if let found = firstLabel(in: child) { return found }
    }
    return nil
  }

  private let firstRows = (1...6).map { "Line \($0)" }

  /// Control: the page and the way it is read are right. Green on the base.
  @MainActor
  func testAListThatDoesNotStickShowsItsBakedRows() throws {
    XCTAssertEqual(try firstPicture(flags: [], rows: 32), firstRows)
    XCTAssertEqual(try firstPicture(flags: .dynamicHeight, rows: 32), firstRows)
  }

  @MainActor
  func testAStickyListWithFixedRowsKeepsItsBakedRowsWithoutJavaScript() throws {
    XCTAssertEqual(try firstPicture(flags: .stickyToBottom, rows: 32), firstRows)
  }

  @MainActor
  func testAStickyListWithMeasuredRowsKeepsItsBakedRowsWithoutJavaScript() throws {
    XCTAssertEqual(try firstPicture(flags: [.dynamicHeight, .stickyToBottom], rows: 32), firstRows)
  }

  /// All rows are in the file, so this List may open at its end. Green on the base.
  @MainActor
  func testAStickyListWithAllRowsInTheFileOpensAtItsEnd() throws {
    XCTAssertEqual(try firstPicture(flags: .stickyToBottom, rows: 12), (7...12).map { "Line \($0)" })
  }
}
#endif
