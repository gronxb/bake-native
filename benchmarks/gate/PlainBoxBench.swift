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
  /// Neither is the color of the style sheet: the first change has to be one too.
  private static let grays = [0xee, 0xcc]
  private static func color(_ turn: Int) -> Double { Double(0xff00_0000 + UInt32(grays[turn % 2]) * 0x1_0101) }

  /// A document of its own. `core` is valid while `root` is not destroyed.
  private struct Page {
    let root: BakeNativeRootView
    let core: OpaquePointer
    private let window: UIWindow?

    /// Text that is drawn is `shown` in a window, so that it has the scale of the screen.
    @MainActor init(shown: Bool = false) throws {
      root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
      window = shown ? UIWindow(frame: root.frame) : nil
      window?.addSubview(root)
      window?.isHidden = false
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

  private func view(_ node: OpaquePointer?) throws -> UIView {
    bakeMountedView(try XCTUnwrap(bake_native_node_view(try XCTUnwrap(node))))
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
  /// One commit gives all 200 another background, and the 40 paragraphs are drawn. A paragraph draws in its own layer, or
  /// in that of its `overflowTextView` when a box reaches beyond its line, as those of `sides` do. It prepares its changed
  /// boxes while it draws and counts that, so the count says that every sample has drawn every paragraph once.
  private func inlineBoxes(_ name: String, _ cls: String) throws -> (String, UInt32) {
    let page = try Page(shown: true)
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
    let labels = try paragraphs.map { try XCTUnwrap(try view($0) as? BakeText) }
    var turn = 0, stats = bake_commit_stats()
    func change() {
      turn += 1
      for box in boxes { bake_native_node_set_style(box, Self.background, Self.color(turn), 0) }
      stats = page.commit()
    }
    func draw() {
      for label in labels {
        label.layer.displayIfNeeded()
        label.overflowTextView?.layer.displayIfNeeded()
      }
    }
    func drawn() -> [Int] { labels.map { $0.inlinePaint?.boxPrepareCount ?? -1 } }
    draw()
    let mounted = drawn()
    change()
    let marked = labels.filter { ($0.overflowTextView ?? $0).layer.needsDisplay() }.count
    XCTAssertEqual(marked, 40, "\(name): the change marks every paragraph")
    XCTAssertEqual(drawn(), mounted, "\(name): nothing is drawn before it is asked for")
    draw()
    let first = drawn()
    XCTAssertEqual(first, mounted.map { $0 + 1 }, "\(name): every paragraph was drawn again")
    let all = times(400, warmUp: 40) {
      change()
      draw()
    }
    XCTAssertEqual(drawn(), first.map { $0 + 440 }, "\(name): every sample drew every paragraph once")
    let own = labels.filter { $0.overflowTextView == nil }.count
    print("DRAWN \(name) marked=\(marked) times=\(Set(zip(drawn(), first).map { $0 - $1 }).sorted()) in their own layer=\(own) scale=\(labels[0].contentScaleFactor)")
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
        XCTAssertEqual(try view(boxes[999]).bounds.size, CGSize(width: 30, height: 20))
        if i >= 10 { all.append(time) }
        calls = stats.host_calls
      }
    }
    XCTAssertGreaterThanOrEqual(calls, 1000, "every box was given to the host")
    return (row("mount", all), calls)
  }

  /// One box among the 1,000 gets another background. 400 changes are timed together, the number is per change.
  /// `set_style` hands such a background to the host at once, and the commit after it has nothing left to do. So its
  /// count of host calls is 0, and the color of the view says whether the change arrived.
  private func change() throws -> (String, UInt32) {
    let page = try Page()
    defer { page.root.destroy() }
    let boxes = plainBoxes(page)
    _ = page.commit()
    let box = boxes[500], shown = try view(box)
    var turn = 0, stats = bake_commit_stats()
    func change() {
      turn += 1
      bake_native_node_set_style(box, Self.background, Self.color(turn), 0)
      stats = page.commit()
    }
    func gray() -> Int { Int(((shown.layer.backgroundColor?.components?.first ?? -1) * 255).rounded()) }
    XCTAssertEqual(gray(), 0xdd, "the color of the style sheet")
    for _ in 0..<2 {
      change()
      XCTAssertEqual(gray(), Self.grays[turn % 2], "each change arrives at the view")
    }
    let all = times(400, warmUp: 40, batch: 400) { change() }
    change()
    XCTAssertEqual(gray(), Self.grays[turn % 2], "also the last one")
    return (row("change", all), stats.host_calls)
  }

  func testRows() throws {
    let rows = [try inlineBoxes("inline", "sides"), try inlineBoxes("inline-plain", "plain"), try mount(), try change()]
    print("BENCH \(rows.map(\.0).joined(separator: " ")) host calls \(rows.map { "\($0.1)" }.joined(separator: ", ")) END")
  }
}
#endif
