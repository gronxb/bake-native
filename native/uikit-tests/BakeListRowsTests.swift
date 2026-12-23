#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import XCTest
@testable import BakeNativeKit

final class BakeListRowsTests: XCTestCase {
  private func move(_ from: Int, _ to: Int) -> BakeListRowMove { BakeListRowMove(from: from, to: to) }

  /// Applies the changes as UIKit does: the rows that nobody names keep their order.
  private func result(_ changes: BakeListRowChanges, before: Int, after: Int) -> [Int?] {
    var rows = [Int??](repeating: .none, count: after)
    for at in changes.inserted { rows[at] = .some(nil) }
    for move in changes.moves { rows[move.to] = .some(move.from) }
    let named = Set(changes.deleted + changes.moves.map(\.from))
    let rest = (0..<before).filter { !named.contains($0) }
    let free = rows.indices.filter { rows[$0] == nil }
    XCTAssertEqual(rest.count, free.count)
    for (at, row) in zip(free, rest) { rows[at] = .some(row) }
    return rows.map { $0 ?? nil }
  }

  func testKeptRowsGoToTheirPlacesAndTheCountsAgree() {
    var random = SystemRandomNumberGenerator()
    for _ in 0..<500 {
      let before = Int.random(in: 1...12, using: &random), after = Int.random(in: 1...12, using: &random)
      let kept = Int.random(in: 0...min(before, after), using: &random)
      let moves = zip((0..<before).shuffled().prefix(kept), (0..<after).shuffled()).map { move($0, $1) }
      let changes = BakeListRowChanges(before: before, after: after, moves: moves)
      XCTAssertEqual(before - changes.deleted.count + changes.inserted.count, after)
      let rows = result(changes, before: before, after: after)
      for m in moves { XCTAssertEqual(rows[m.to], m.from, "\(before) \(after) \(moves)") }
    }
  }

  func testACellWithoutARowOfItsOwnNeedsAReload() {
    let bound = [(slot: 0, row: 4), (slot: 1, row: 5)]
    XCTAssertEqual(BakeListRowChanges.moves(bound: bound, rows: [5, 6], count: 7), [move(4, 5), move(5, 6)])
    XCTAssertNil(BakeListRowChanges.moves(bound: bound, rows: [5, 5], count: 7))
    XCTAssertNil(BakeListRowChanges.moves(bound: bound, rows: [5, 7], count: 7))
    XCTAssertNil(BakeListRowChanges.moves(bound: bound, rows: [5], count: 7))
  }

  /// A list of ten 64 pt rows with six slots in a box of 320 pt, in a window so that a field can have the focus.
  @MainActor
  private func makeList() throws -> (list: BakeCollectionList, fields: [UITextField], window: UIWindow) {
    let list = BakeCollectionList()
    let fields = (0..<6).map { _ in UITextField() }
    for (index, field) in fields.enumerated() { list.registerSlot(field, at: index) }
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
    window.rootViewController = UIViewController()
    window.isHidden = false
    window.rootViewController?.view.addSubview(list)
    list.applyFrame(CGRect(x: 0, y: 0, width: 402, height: 320))
    list.setListConfig(itemCount: 10, itemHeight: 64)
    list.layoutIfNeeded()
    return (list, fields, window)
  }

  @MainActor
  func testAnInsertMovesTheCellsWithoutABindAndKeepsTheFocus() throws {
    let (list, fields, window) = try makeList()
    defer { window.isHidden = true }
    let before = Dictionary(uniqueKeysWithValues: list.indexPathsForVisibleItems.map { path in
      (path.item, list.cellForItem(at: path)?.contentView.subviews.first)
    })
    XCTAssertEqual(before.keys.sorted(), [0, 1, 2, 3, 4])
    let focused = try XCTUnwrap(before[2] as? UITextField)
    XCTAssertTrue(focused.becomeFirstResponder())

    var binds: [Int] = []
    list.setBindHandlers(onBind: { _, row in binds.append(row) }, onUnbind: nil)
    // One row comes in at index 1. The slot of row 4 shows it, the rows 1 to 3 move down by one.
    var rows = [Int](repeating: 5, count: fields.count)
    for (row, view) in before {
      let slot = try XCTUnwrap(fields.firstIndex { $0 === view })
      rows[slot] = row == 4 ? 1 : row == 0 ? 0 : row + 1
    }
    list.nextRows = rows
    list.followRows(itemCount: 11, itemHeight: 64, horizontal: false, flags: [])
    list.layoutIfNeeded()

    XCTAssertEqual(binds, [])
    XCTAssertTrue(focused.isFirstResponder)
    for (row, view) in before {
      let next = row == 4 ? 1 : row == 0 ? 0 : row + 1
      let cell = try XCTUnwrap(list.cellForItem(at: IndexPath(item: next, section: 0)))
      XCTAssertTrue(cell.contentView.subviews.first === view, "row \(row)")
      XCTAssertEqual(cell.frame.minY, CGFloat(next) * 64)
    }
    XCTAssertEqual(list.numberOfItems(inSection: 0), 11)
  }

  @MainActor
  func testRowsAtTheTopMoveTheOffsetAndBindNothing() throws {
    let (list, fields, window) = try makeList()
    defer { window.isHidden = true }
    var binds: [Int] = []
    var rows = [Int](repeating: 7, count: fields.count)
    for path in list.indexPathsForVisibleItems {
      let view = list.cellForItem(at: path)?.contentView.subviews.first
      rows[try XCTUnwrap(fields.firstIndex { $0 === view })] = path.item + 2
    }
    list.setBindHandlers(onBind: { _, row in binds.append(row) }, onUnbind: nil)
    list.nextRows = rows
    list.nextPrepend = 2
    list.followRows(itemCount: 12, itemHeight: 64, horizontal: false, flags: [])
    list.layoutIfNeeded()
    XCTAssertEqual(binds, [])
    XCTAssertEqual(list.contentOffset.y, 128)
    XCTAssertEqual(list.indexPathsForVisibleItems.map(\.item).sorted(), [2, 3, 4, 5, 6])
  }
}
#endif
