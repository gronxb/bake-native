#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import XCTest
@testable import BakeNativeKit

final class BakeListOrderTests: XCTestCase {
  // For every committed vertical List, visible row indices in y order start at
  // the first visible index and are consecutive. Read the labels inside the cells.
  @MainActor
  func testVisibleRowsFollowDataThroughAdoptionScrollAndFiltering() throws {
    let host = BakeUIKitHost()
    host.isRuntimeReady = false
    let list = try XCTUnwrap(host.createView(kind: BAKE_VIEW_KIND_LIST) as? BakeCollectionList)
    let slots = (0..<24).map { _ in UILabel() }
    var data = Array(1...5000)
    for (index, label) in slots.enumerated() {
      label.text = String(data[index])
      list.registerSlot(label, at: index)
    }

    func assertRows(_ phase: String, line: UInt = #line) throws {
      list.layoutIfNeeded()
      let cells = list.visibleCells.sorted { $0.frame.minY < $1.frame.minY }
      let actual = try cells.map { cell in
        let label = try XCTUnwrap(cell.contentView.subviews.first as? UILabel)
        return try XCTUnwrap(label.text.flatMap(Int.init))
      }
      let first = Int(floor(list.bounds.minY / 64))
      let end = min(data.count, Int(ceil(list.bounds.maxY / 64)))
      XCTAssertEqual(actual, Array(data[first..<end]), phase, line: line)
    }

    // The binary .baked file supplies the slot labels before Hermes can handle binds.
    list.applyFrame(CGRect(x: 0, y: 0, width: 402, height: 757))
    list.setListConfig(itemCount: data.count, itemHeight: 64)
    try assertRows("launch")
    list.applyFrame(CGRect(x: 0, y: 0, width: 402, height: 607))
    try assertRows("navigation bar and safe area applied")

    list.applyFrame(CGRect(x: 0, y: 0, width: 390, height: 757))
    try assertRows("viewport expands before hydration")

    list.setBindHandlers(onBind: { slot, row in
      slots[slot].text = String(data[row])
    }, onUnbind: nil)
    host.flushPendingCustomEvents()
    try assertRows("hydrated")
    list.setContentOffset(CGPoint(x: 0, y: 1917), animated: false)
    try assertRows("scrolled")
    list.setContentOffset(.zero, animated: false)
    try assertRows("back at top")
    data = data.filter { !$0.isMultiple(of: 2) }
    list.setListConfig(itemCount: data.count, itemHeight: 64)
    try assertRows("gainers")
  }

  @MainActor
  func testGrowthAfterHydrationBindsOnlyNewlyVisibleRows() throws {
    let host = BakeUIKitHost()
    host.isRuntimeReady = false
    let list = try XCTUnwrap(host.createView(kind: BAKE_VIEW_KIND_LIST) as? BakeCollectionList)
    let slots = (0..<12).map { _ in UILabel() }
    for (index, label) in slots.enumerated() {
      label.text = String(index)
      list.registerSlot(label, at: index)
    }
    list.applyFrame(CGRect(x: 0, y: 0, width: 402, height: 320))
    list.setListConfig(itemCount: 20, itemHeight: 64)
    list.layoutIfNeeded()

    var binds: [Int] = []
    list.setBindHandlers(onBind: { slot, row in
      binds.append(row)
      slots[slot].text = String(row)
    }, onUnbind: nil)
    host.flushPendingCustomEvents()
    list.layoutIfNeeded()
    func orderedCells() -> [UICollectionViewCell] {
      list.visibleCells.sorted { $0.frame.minY < $1.frame.minY }
    }
    let original = orderedCells()
    XCTAssertEqual(original.count, 5)
    binds.removeAll()

    list.applyFrame(CGRect(x: 0, y: 0, width: 402, height: 512))
    list.layoutIfNeeded()
    XCTAssertEqual(binds.sorted(), [5, 6, 7])
    let cells = orderedCells()
    XCTAssertEqual(Array(cells.prefix(5)), original)
    let rows = try cells.map { cell in
      let label = try XCTUnwrap(cell.contentView.subviews.first as? UILabel)
      return try XCTUnwrap(label.text.flatMap(Int.init))
    }
    XCTAssertEqual(rows, Array(0...7))
  }

  @MainActor
  func testResizePreservesVisibleBindings() {
    let list = BakeCollectionList()
    var bindings = 0
    list.setBindHandlers(onBind: { _, _ in bindings += 1 }, onUnbind: nil)
    for i in 0..<12 { list.registerSlot(UIView(), at: i) }
    list.applyFrame(CGRect(x: 0, y: 0, width: 402, height: 640))
    list.setListConfig(itemCount: 20, itemHeight: 64)
    list.layoutIfNeeded()
    XCTAssertEqual(bindings, 10)
    for size in [CGSize(width: 402, height: 512), CGSize(width: 340, height: 512)] {
      bindings = 0
      list.applyFrame(CGRect(origin: .zero, size: size))
      list.layoutIfNeeded()
      XCTAssertEqual(bindings, 0, "Resizing must keep the surviving cells")
      XCTAssertEqual(list.visibleCells.count, 8)
      for cell in list.visibleCells { XCTAssertEqual(cell.frame.width, size.width) }
    }
  }

  @MainActor
  func testScrollBeforeHydrationBindsOnlyTheCurrentWindowWhenReady() throws {
    try checkAdoption(first: 4)
    try checkAdoption(first: 20)
  }

  @MainActor
  private func checkAdoption(first: Int) throws {
    let host = BakeUIKitHost()
    host.isRuntimeReady = false
    let list = try XCTUnwrap(host.createView(kind: BAKE_VIEW_KIND_LIST) as? BakeCollectionList)
    let slots = (0..<8).map { _ in UILabel() }
    for (i, label) in slots.enumerated() {
      label.text = String(i)
      list.registerSlot(label, at: i)
    }
    let node = OpaquePointer(Unmanaged.passUnretained(list).toOpaque())
    host.setHandlers(view: list, node: node, mask: BAKE_HANDLER_SCROLL)
    var binds: [Int] = []
    host.onDispatchEvent = { _, type, payload, _ in
      guard type == "bind", host.isRuntimeReady else { return }
      let row = Int(payload) & 0xffffff
      binds.append(row)
      slots[Int(payload) >> 24].text = String(row)
    }
    defer { host.onDispatchEvent = nil }

    func check(_ first: Int, _ count: Int, line: UInt = #line) {
      list.setContentOffset(CGPoint(x: 0, y: first * 64), animated: false)
      list.layoutIfNeeded()
      let cells = list.visibleCells.sorted { $0.frame.minY < $1.frame.minY }
      let actual = cells.map { ($0.contentView.subviews.first as? UILabel)?.text }
      let expected: [String?] = (first..<(first + count)).map {
        host.isRuntimeReady || $0 < slots.count ? String($0) : nil
      }
      XCTAssertEqual(actual, expected, line: line)
    }

    list.applyFrame(CGRect(x: 0, y: 0, width: 400, height: 256))
    list.setListConfig(itemCount: 100, itemHeight: 64)
    check(0, 4)
    check(20, 4)
    check(2, 4)
    list.applyFrame(CGRect(x: 0, y: 0, width: 360, height: 320))
    check(6, 5)
    check(first, 5)
    host.flushPendingCustomEvents()
    check(first, 5)
    XCTAssertEqual(binds.sorted(), Array(max(first, slots.count)..<(first + 5)),
                   "Each waiting row must bind exactly once at hydration")
    check(6, 5)
    list.applyFrame(CGRect(x: 0, y: 0, width: 402, height: 192))
    check(40, 3)
    check(0, 3)
  }
}
#endif
