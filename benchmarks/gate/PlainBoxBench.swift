#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// Four rows about borders that are drawn side by side (#1017): `inline`, the boxes that change changes; `inline-plain`,
/// `mount` and `change`, boxes without such a border that must not pay for it. One sample is a commit with its writes to the host, and then the drawing
/// of the views it marked. No JavaScript, no compiler. It prints times and judges nothing.
@MainActor
final class PlainBoxBench: XCTestCase {
  private static let css = """
  .page { width: 390px; display: flex; flex-direction: row; flex-wrap: wrap }
  .box { width: 30px; height: 20px; background-color: #dddddd }
  .p { font-size: 16px; line-height: 24px; color: #111111 }
  .sides { padding: 2px 6px; border-style: solid; border-width: 1px 4px 3px 2px; border-color: red green blue magenta; border-radius: 6px; background-color: #dddddd }
  .plain { padding: 2px 6px; background-color: #dddddd }
  """
  private static let background: UInt16 = 50
  private static let colors: [Double] = [Double(0xffee_eeee as UInt32), Double(0xffdd_dddd as UInt32)]

  /// A document of its own. `core` is valid while `root` is not destroyed.
  private struct Page {
    let root: BakeNativeRootView
    let core: OpaquePointer

    @MainActor init() throws {
      root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
      core = try XCTUnwrap(root.doc?.use { $0 })
      XCTAssertEqual(bake_native_doc_set_stylesheet(core, "bench", 5, css, css.utf8.count), 0)
    }

    func node(_ kind: UInt32, _ cls: String, _ parent: OpaquePointer?) -> OpaquePointer? {
      let node = bake_native_node_create(core, kind)
      bake_native_node_set_attr(node, "class", 5, cls, cls.utf8.count)
      bake_native_node_insert(parent, node, nil)
      return node
    }

    func commit() -> bake_commit_stats { bake_native_doc_commit(core, 390, 844) }
  }

  private func layer(_ node: OpaquePointer?) throws -> CALayer {
    bakeMountedView(try XCTUnwrap(bake_native_node_view(try XCTUnwrap(node)))).layer
  }

  /// Nanoseconds of `work`, once per sample. The first samples fill caches and do not count.
  private func times(_ samples: Int, warmUp: Int, batch: Int = 1, _ work: () -> Void) -> [UInt64] {
    var all: [UInt64] = []
    for i in 0..<(samples + warmUp) {
      autoreleasepool {
        let start = DispatchTime.now().uptimeNanoseconds
        for _ in 0..<batch { work() }
        let time = DispatchTime.now().uptimeNanoseconds - start
        if i >= warmUp { all.append(time / UInt64(batch)) }
      }
    }
    return all
  }

  private func row(_ name: String, _ all: [UInt64]) -> String {
    let ns = all.sorted(), n = ns.count
    return "\(name)=\(ns[n / 2]) [\(ns[n / 4]) \(ns[n * 3 / 4])]"
  }

  /// 40 paragraphs with 5 boxes each: `sides` has a color per side and round corners, `plain` neither border nor corners.
  /// One commit gives all 200 another background, and the 40 paragraphs are drawn.
  private func inlineBoxes(_ name: String, _ cls: String) throws -> (String, UInt32) {
    let page = try Page()
    defer { page.root.destroy() }
    let list = page.node(0, "page", bake_native_doc_root(page.core))
    var paragraphs: [OpaquePointer?] = [], boxes: [OpaquePointer?] = []
    for p in 0..<40 {
      paragraphs.append(page.node(1, "p", list))
      for b in 0..<5 {
        boxes.append(page.node(1, cls, paragraphs[p]))
        let text = "Item \(b)"
        bake_native_node_set_text(boxes[boxes.count - 1], text, text.utf8.count)
      }
    }
    _ = page.commit()
    let layers = try paragraphs.map { try layer($0) }
    var turn = 0, stats = bake_commit_stats()
    func change() {
      turn += 1
      for box in boxes { bake_native_node_set_style(box, Self.background, Self.colors[turn % 2], 0) }
      stats = page.commit()
    }
    layers.forEach { $0.displayIfNeeded() }
    change()
    XCTAssertTrue(layers.allSatisfy { $0.needsDisplay() }, "every paragraph has to be drawn again")
    layers.forEach { $0.displayIfNeeded() }
    XCTAssertTrue(layers.allSatisfy { !$0.needsDisplay() && $0.contents != nil }, "every paragraph was drawn")
    let all = times(400, warmUp: 40) {
      change()
      for layer in layers { layer.displayIfNeeded() }
    }
    return (row(name, all), stats.host_calls)
  }

  /// 1,000 boxes with a background, without a border or a radius, below a list.
  private func plainBoxes(_ page: Page) -> [OpaquePointer?] {
    let list = page.node(0, "page", bake_native_doc_root(page.core))
    return (0..<1000).map { _ in page.node(0, "box", list) }
  }

  /// The first commit of a new document: the nodes are made, laid out, and get their views.
  private func mount() throws -> (String, UInt32) {
    var all: [UInt64] = [], calls: UInt32 = 0
    for i in 0..<110 {
      try autoreleasepool {
        let page = try Page()
        defer { page.root.destroy() }
        _ = page.commit()
        let start = DispatchTime.now().uptimeNanoseconds
        let boxes = plainBoxes(page)
        let stats = page.commit()
        let time = DispatchTime.now().uptimeNanoseconds - start
        XCTAssertEqual(try layer(boxes[999]).bounds.size, CGSize(width: 30, height: 20))
        if i >= 10 { all.append(time) }
        calls = stats.host_calls
      }
    }
    XCTAssertGreaterThanOrEqual(calls, 1000, "every box was given to the host")
    return (row("mount", all), calls)
  }

  /// One box among the 1,000 gets another background. 400 commits are timed together, the number is per commit.
  private func change() throws -> (String, UInt32) {
    let page = try Page()
    defer { page.root.destroy() }
    let boxes = plainBoxes(page)
    _ = page.commit()
    let box = boxes[500], view = try layer(box)
    var turn = 0, stats = bake_commit_stats()
    let all = times(400, warmUp: 40, batch: 400) {
      turn += 1
      bake_native_node_set_style(box, Self.background, Self.colors[turn % 2], 0)
      stats = page.commit()
      view.displayIfNeeded()
    }
    XCTAssertGreaterThan(stats.host_calls, 0, "the box was painted again")
    return (row("change", all), stats.host_calls)
  }

  func testRows() throws {
    let rows = [try inlineBoxes("inline", "sides"), try inlineBoxes("inline-plain", "plain"), try mount(), try change()]
    print("BENCH \(rows.map(\.0).joined(separator: " ")) host calls \(rows.map { "\($0.1)" }.joined(separator: ", ")) END")
  }
}
#endif
