#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// No bench: a probe that says where the inline boxes of the text rows are lost (#1017). It keeps the name of the bench, so
/// `build.sh <checkout> <out> boxes` builds it and the command of `gate.py` runs it. Each line is the tree of the bench with
/// one thing changed. It measures no time and judges nothing: it fails only when a tree cannot be made.
@MainActor
final class PlainBoxBench: XCTestCase {
  private static let css = """
  .page { width: 390px; display: flex; flex-direction: row; flex-wrap: wrap }
  .p { font-size: 16px; line-height: 24px; color: #111111 }
  .sides { padding: 2px 6px; border-style: solid; border-width: 1px 4px 3px 2px; border-color: red green blue magenta; border-radius: 6px; background-color: #dddddd }
  .plain { padding: 2px 6px; background-color: #dddddd }
  """

  /// The tags of the paint items of each call that carries properties, as the host gets them.
  private static var calls: [[UInt32]] = []

  private struct Tree {
    var cls = "plain", shown = true, flex = true, textLast = true, boxes = 5, paragraphs = 40
  }

  private func fill(_ doc: OpaquePointer, _ tree: Tree) -> (paragraphs: [OpaquePointer?], boxes: [OpaquePointer?]) {
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "bench", 5, Self.css, Self.css.utf8.count), 0)
    func node(_ kind: UInt32, _ cls: String, _ parent: OpaquePointer?, _ text: String? = nil) -> OpaquePointer? {
      let node = bake_native_node_create(doc, kind)
      bake_native_node_set_attr(node, "class", 5, cls, cls.utf8.count)
      if let text, !tree.textLast { bake_native_node_set_text(node, text, text.utf8.count) }
      bake_native_node_insert(parent, node, nil)
      if let text, tree.textLast { bake_native_node_set_text(node, text, text.utf8.count) }
      return node
    }
    let top = bake_native_doc_root(doc), list = tree.flex ? node(0, "page", top) : top
    var paragraphs: [OpaquePointer?] = [], boxes: [OpaquePointer?] = []
    for _ in 0..<tree.paragraphs {
      let p = node(1, "p", list)
      paragraphs.append(p)
      for b in 0..<tree.boxes { boxes.append(node(1, tree.cls, p, "Item \(b)")) }
    }
    return (paragraphs, boxes)
  }

  private func mounted(_ node: OpaquePointer?) -> UIView? {
    node.flatMap { bake_native_node_view($0) }.map { bakeMountedView($0) }
  }

  /// All labels below `view`, also those that no paragraph names.
  private func labels(_ view: UIView) -> [BakeText] {
    view.subviews.flatMap { ($0 as? BakeText).map { [$0] } ?? [] + labels($0) }
  }

  private func state(_ label: BakeText) -> String {
    // The field once as this test reads it, and once as the object itself describes it.
    let field = Mirror(reflecting: label).children.first { $0.label == "inlinePaint" }.map { "\($0.value)" } ?? "no such field"
    return "inline=\(label.inlinePaint == nil ? "nil" : "\(label.inlinePaint!.boxes.count) boxes, \(label.inlinePaint!.fragments.count) texts, \(label.inlinePaint!.boxPrepareCount) prepared")"
      + " mirror=\(field.prefix(60)) overflow=\(label.overflowTextView != nil) needsDisplay=\(label.layer.needsDisplay())"
      + " frame=\(label.frame) text=\(label.rawText.prefix(12))/\((label.attributedText?.string ?? "").prefix(12))"
  }

  private func change(_ boxes: [OpaquePointer?], _ gray: UInt32) {
    for box in boxes { bake_native_node_set_style(box, 50, Double(0xff00_0000 + gray * 0x1_0101), 0) }
  }

  /// The document of a root view, as the bench has it.
  private func inRoot(_ name: String, _ tree: Tree) throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    let window = tree.shown ? UIWindow(frame: root.frame) : nil
    window?.addSubview(root)
    window?.isHidden = false
    let doc = try XCTUnwrap(root.doc?.use { $0 })
    let (paragraphs, boxes) = fill(doc, tree)
    let first = bake_native_doc_commit(doc, 390, 844)
    let all = paragraphs.map { mounted($0) }
    let label = try XCTUnwrap(all[0] as? BakeText)
    func count() -> String { "with inline paint \(all.filter { ($0 as? BakeText)?.inlinePaint != nil }.count)/\(all.count), of all labels \(labels(root).filter { $0.inlinePaint != nil }.count)/\(labels(root).count)" }
    print("PROBE \(name) mount calls=\(first.host_calls) \(count()) \(state(label)) box view=\(mounted(boxes[0]).map { "\(type(of: $0))" } ?? "none")")
    label.layer.displayIfNeeded()
    change(boxes, 0xee)
    let second = bake_native_doc_commit(doc, 390, 844)
    let same = zip(all, paragraphs).allSatisfy { $0 === mounted($1) }
    print("PROBE \(name) change calls=\(second.host_calls) \(count()) \(state(label)) same views=\(same) core still the root's=\(root.doc?.use { $0 } == doc)")
    if let dump = bake_native_doc_layout_dump_json(doc) {
      let nodes = String(cString: dump).components(separatedBy: "{\"path\":").dropFirst().prefix(4)
      print("PROBE \(name) core \(nodes.map { String($0.prefix(420)) }.joined(separator: "\nPROBE \(name) core "))")
    }
  }

  /// A document whose paint calls are written down on their way to the same host.
  private func logged(_ name: String, _ tree: Tree) throws {
    let services = BakeUIKitHost(), content = BakeView()
    defer { withExtendedLifetime(services) {} }
    var table = services.nativeHost.makeVTable()
    table.apply_paint = { ctx, view, props, items, count, bytes, index in
      if props != nil {
        let tags = (0..<Int(count)).map { items![$0].tag }
        MainActor.assumeIsolated { PlainBoxBench.calls.append(tags) }
      }
      let owner = Unmanaged<BakeNativeUIKitHost>.fromOpaque(ctx!).takeUnretainedValue()
      let apply = MainActor.assumeIsolated { owner.makeVTable().apply_paint }
      apply?(ctx, view, props, items, count, bytes, index)
    }
    let doc = try XCTUnwrap(bake_native_doc_new(&table, Unmanaged.passUnretained(content).toOpaque()))
    defer { bake_native_doc_free(doc) }
    let (paragraphs, boxes) = fill(doc, tree)
    for step in ["mount", "change"] {
      Self.calls = []
      if step == "change" { change(boxes, 0xee) }
      let stats = bake_native_doc_commit(doc, 390, 844)
      let label = try XCTUnwrap(mounted(paragraphs[0]) as? BakeText)
      print("PROBE \(name) \(step) calls=\(stats.host_calls) paint calls=\(Self.calls.count) tags=\(Set(Self.calls.map { "\($0)" }).sorted()) \(state(label))")
    }
  }

  func testRows() throws {
    try inRoot("bench-plain", Tree())
    try inRoot("bench-sides", Tree(cls: "sides"))
    try inRoot("no-window", Tree(shown: false))
    try inRoot("no-flex-parent", Tree(flex: false))
    try inRoot("text-first", Tree(textLast: false))
    try inRoot("one-box", Tree(boxes: 1))
    try inRoot("one-paragraph", Tree(paragraphs: 1))
    // As the tests of the app do it, which are green in a Debug build.
    try inRoot("like-the-tests", Tree(shown: false, flex: false, textLast: false, boxes: 1, paragraphs: 1))
    try logged("logged-plain", Tree(shown: false, paragraphs: 2))
    try logged("logged-sides", Tree(cls: "sides", shown: false, paragraphs: 2))
    try logged("logged-one-box", Tree(shown: false, boxes: 1, paragraphs: 2))
    print("PROBE END")
  }
}
#endif
