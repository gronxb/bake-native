#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import XCTest
@testable import BakeNativeKit

/// JavaScript can take a list away in an event of a list. Its node is free from then on, and the next node can get the
/// same address. So the host sends nothing more for a list that is released.
final class BakeListReleaseTests: XCTestCase {
  private struct Bind: Equatable {
    let node: OpaquePointer
    let row: Int
  }

  /// Two lists of a first screen that stand at row 20 before JavaScript runs. Each has 4 cells without a slot then.
  @MainActor
  private func firstScreen(in host: BakeUIKitHost) throws -> [(list: BakeCollectionList, node: OpaquePointer)] {
    host.isRuntimeReady = false
    return try (0..<2).map { _ in
      let list = try XCTUnwrap(host.createView(kind: BAKE_VIEW_KIND_LIST) as? BakeCollectionList)
      for i in 0..<8 { list.registerSlot(UIView(), at: i) }
      let node = OpaquePointer(Unmanaged.passUnretained(list).toOpaque())
      host.setHandlers(view: list, node: node, mask: BAKE_HANDLER_SCROLL)
      list.applyFrame(CGRect(x: 0, y: 0, width: 400, height: 256))
      list.setListConfig(itemCount: 100, itemHeight: 64)
      list.layoutIfNeeded()
      list.setContentOffset(CGPoint(x: 0, y: 20 * 64), animated: false)
      list.layoutIfNeeded()
      return (list, node)
    }
  }

  /// JavaScript starts, and `onFirst` runs in the first bind. Returns each bind that JavaScript hears.
  @MainActor
  private func start(_ host: BakeUIKitHost, onFirst: @escaping (OpaquePointer) -> Void) -> [Bind] {
    var binds: [Bind] = []
    host.onDispatchEvent = { node, type, payload, _ in
      guard type == "bind", host.isRuntimeReady else { return }
      binds.append(Bind(node: node, row: Int(payload) & 0xffffff))
      if binds.count == 1 { onFirst(node) }
    }
    host.flushPendingCustomEvents()
    host.onDispatchEvent = nil
    return binds
  }

  @MainActor
  func testEachListHearsItsRowsWhenJavaScriptStarts() throws {
    let host = BakeUIKitHost()
    let lists = try firstScreen(in: host)
    let binds = start(host) { _ in }
    for (_, node) in lists {
      XCTAssertEqual(binds.filter { $0.node == node }.map(\.row).sorted(), Array(20..<24))
    }
  }

  @MainActor
  func testAListThatLeavesInTheEventOfAnotherHearsNothing() throws {
    let host = BakeUIKitHost()
    let lists = try firstScreen(in: host)
    var first: OpaquePointer?
    let binds = start(host) { node in
      first = node
      for other in lists where other.node != node { host.released(other.list) }
    }
    XCTAssertEqual(binds.filter { $0.node == first }.map(\.row).sorted(), Array(20..<24), "the list that stays")
    XCTAssertEqual(binds.filter { $0.node != first }.map(\.row), [], "the list that is gone")
  }

  @MainActor
  func testAListThatLeavesInItsOwnEventHearsNothingMore() throws {
    let host = BakeUIKitHost()
    let lists = try firstScreen(in: host)
    var first: OpaquePointer?
    let binds = start(host) { node in
      first = node
      for own in lists where own.node == node { host.released(own.list) }
    }
    XCTAssertEqual(binds.filter { $0.node == first }.count, 1, "the event in which it left")
    XCTAssertEqual(binds.filter { $0.node != first }.map(\.row).sorted(), Array(20..<24), "the list that stays")
  }
}
#endif
