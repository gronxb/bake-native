#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// Two rows about a commit that changes text (#738). 40 paragraphs of five texts each get another class, and one commit brings
/// that to the host. `repaint` changes only the color of the text. `relayout` changes its size, so each paragraph is measured and
/// broken into lines again. Drawing is in neither row. No JavaScript, no compiler. It prints times and judges nothing.
@MainActor
final class TextCommitBench: XCTestCase {
  private static let css = """
  .list { width: 390px }
  .p { font-size: 16px; line-height: 30px; color: #111111 }
  .red { color: #cc0000 }
  .blue { color: #0000cc }
  .small { font-size: 12px }
  .large { font-size: 22px }
  .bold { font-weight: 700 }
  .link { font-style: italic }
  """
  private static let texts = [
    ("", "Order 1204 was updated by "), ("bold", "Mina Kim"), ("", " replied to "), ("link", "the release thread"),
    ("", " and three other people are waiting for an answer today"),
  ]
  private static let paragraphs = 40, samples = 400, warmUp = 40

  private func setClass(_ node: OpaquePointer, _ cls: String) {
    bake_native_node_set_attr(node, "class", 5, cls, cls.utf8.count)
  }

  private func label(_ node: OpaquePointer) throws -> BakeText {
    try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeText)
  }

  /// The color of the first letter as `red` or `blue` or neither, from the text the view holds.
  private func color(_ label: BakeText) -> String {
    guard let text = label.attributedText, text.length > 0,
          let color = text.attribute(.foregroundColor, at: 0, effectiveRange: nil) as? UIColor
    else { return "none" }
    var red: CGFloat = 0, blue: CGFloat = 0
    color.getRed(&red, green: nil, blue: &blue, alpha: nil)
    return red > 0.7 && blue < 0.1 ? "red" : blue > 0.7 && red < 0.1 ? "blue" : "other"
  }

  /// The lines of a paragraph: every line is 30 points high.
  private func lines(_ label: BakeText) -> String { "\(Int((label.bounds.height / 30).rounded())) lines" }

  /// Work of a known length, on the same clock as the samples.
  private func spin(_ nanoseconds: UInt64) {
    let end = DispatchTime.now().uptimeNanoseconds + nanoseconds
    while DispatchTime.now().uptimeNanoseconds < end {}
  }

  /// One row. `classes` are the two values that take turns; the paragraphs start with neither. `read` says what a view shows.
  /// They differ from each other and, with `newToStart`, from what the paragraphs show at the start, which is never timed.
  /// After each sample, outside its time, the commit has to have made as many host calls as the first one, and one of the
  /// paragraphs, in turns, has to show the new value.
  private func row(
    _ name: String, _ classes: [String], _ doc: OpaquePointer, _ nodes: [OpaquePointer], newToStart: Bool = true,
    _ read: (BakeText) -> String
  ) throws -> String {
    let labels = try nodes.map { try label($0) }
    let start = read(labels[0])
    var turn = 0, stats = bake_commit_stats()
    // GATE_STILL=1 plants a commit with nothing to do: the class stays the first one. The checks below have to fail then.
    let still = ProcessInfo.processInfo.environment["GATE_STILL"] == "1"
    func change() {
      let cls = classes[still ? 0 : turn % 2]
      turn += 1
      for node in nodes { setClass(node, cls) }
      stats = bake_native_doc_commit(doc, 390, 844)
    }
    // The value of each class, with all 40 views looked at.
    var shown: [String] = [], calls: [UInt32] = []
    for _ in 0..<4 {
      change()
      let now = Set(labels.map(read))
      XCTAssertEqual(now.count, 1, "\(name): all paragraphs show the same")
      shown.append(now.first ?? "none")
      calls.append(stats.host_calls)
    }
    XCTAssertNotEqual(shown[0], shown[1], "\(name): the two values differ from each other")
    if newToStart { XCTAssertFalse(shown[..<2].contains(start), "\(name): both values differ from the start") }
    XCTAssertEqual(Array(shown[2...]), Array(shown[..<2]), "\(name): a class shows the same each time")
    XCTAssertGreaterThan(calls[0], 0, "\(name): the commit reaches the host")
    XCTAssertEqual(Set(calls).count, 1, "\(name): every commit makes the same number of host calls")

    // `gate.py text prove` asks one side for this share of extra work, in percent of the row's own time.
    let share = UInt64(ProcessInfo.processInfo.environment["GATE_EXTRA_PERCENT"] ?? "0") ?? 0
    var extra: UInt64 = 0, times: [UInt64] = [], wrong = 0
    for i in 0..<(Self.warmUp + Self.samples) {
      if i == Self.warmUp {
        extra = times.sorted()[times.count / 2] * share / 100
        times = []
      }
      autoreleasepool {
        let from = DispatchTime.now().uptimeNanoseconds
        change()
        if extra > 0 { spin(extra) }
        times.append(DispatchTime.now().uptimeNanoseconds - from)
      }
      if stats.host_calls != calls[0] || read(labels[i % labels.count]) != shown[(turn - 1) % 2] { wrong += 1 }
    }
    XCTAssertEqual(wrong, 0, "\(name): every sample did its work")
    print("PROOF \(name) \(start) -> \(shown[0]) / \(shown[1]), wrong samples \(wrong), planted \(extra) ns")
    print("CALLS \(name)=\(calls[0])")
    times.sort()
    let n = times.count
    return "\(name)=\(times[n / 2]) [\(times[n / 4]) \(times[n * 3 / 4])]"
  }

  /// The rows `all` and `one` of FullCommitBench: a background through `set_style`. Not timed here. It says what the commit
  /// after that write still had to do.
  private func oldRows(_ doc: OpaquePointer, _ nodes: [OpaquePointer]) throws {
    let labels = try nodes.map { try label($0) }
    for (name, count) in [("all", nodes.count), ("one", 1)] {
      var before = 0, commit: UInt32 = 0
      for argb: UInt32 in [0xffee_eeee, 0xffdd_dddd] {
        for node in nodes[..<count] { bake_native_node_set_style(node, 50, Double(argb), 0) }
        before = labels[..<count].filter { $0.lastVisual?.bg_argb == argb }.count
        commit = bake_native_doc_commit(doc, 390, 844).host_calls
      }
      print("OLD \(name): \(before) of \(count) views had the new background before the commit, host calls of the commit \(commit)")
    }
  }

  func testRows() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.doc)
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "bench", 5, Self.css, Self.css.utf8.count), 0)
    func node(_ kind: UInt32, _ cls: String, _ parent: OpaquePointer?) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, kind))
      if !cls.isEmpty { setClass(node, cls) }
      bake_native_node_insert(parent, node, nil)
      return node
    }
    let list = try node(0, "list", bake_native_doc_root(doc))
    var nodes: [OpaquePointer] = []
    for _ in 0..<Self.paragraphs {
      let p = try node(1, "p", list)
      for (cls, text) in Self.texts { bake_native_node_set_text(try node(1, cls, p), text, text.utf8.count) }
      nodes.append(p)
    }
    _ = bake_native_doc_commit(doc, 390, 844)
    let repaint = try row("repaint", ["p red", "p blue"], doc, nodes, color)
    for node in nodes { setClass(node, "p") }
    _ = bake_native_doc_commit(doc, 390, 844)
    let relayout = try row("relayout", ["p small", "p large"], doc, nodes, newToStart: false, lines)
    try oldRows(doc, nodes)
    print("BENCH \(repaint) \(relayout) END")
  }
}
#endif
