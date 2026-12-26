#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// Two rows about a commit that gives texts with a color inside a word new letters (kerning over a color, #1159). 40 paragraphs of
/// two texts, the second one red, get new words, and one commit brings that to the host. The color changes between two letters:
/// `kerned` has another pair in each paragraph of each sample, `repeated` one of eight pairs. Every second paragraph is Korean at
/// that place. No word comes twice. Drawing is in neither row. No JavaScript, no compiler. It prints times and judges nothing.
@MainActor
final class KerningCommitBench: XCTestCase {
  private static let css = """
  .list { width: 390px }
  .p { font-size: 16px; line-height: 30px; color: #111111 }
  .red { color: #cc0000 }
  """
  private static let paragraphs = 40, samples = 400, warmUp = 40
  private static let syllables = "bdgkmnpsvz".flatMap { c in "ae".map { "\(c)\($0)" } }
  private static let letters = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789").map(String.init)
  private static let known = [["AV", "To", "LT", "P."], ["가나", "그리", "토요", "하다"]].map { $0.map { $0.map(String.init) } }

  /// Eight letters, another word for each number below 160,000. As in ../text-mount/page/rows.ts.
  private func word(_ k: Int) -> String {
    var rest = k * 7919 % 160_000, text = ""
    for _ in 0..<4 {
      text += Self.syllables[rest % 20]
      rest /= 20
    }
    return text
  }

  private func hangul(_ k: Int) -> String { String(UnicodeScalar(UInt32(0xac00 + k * 7919 % 11_172))!) }

  /// The two letters at the color of text `n`. No pair of `kerned` comes back within 7,000 texts, and the core keeps 512.
  private func pair(_ n: Int, repeated: Bool) -> [String] {
    let at = n / 2, korean = n % 2 == 1
    if repeated { return Self.known[korean ? 1 : 0][at % 4] }
    if korean { return [hangul(at * 2), hangul(at * 2 + 1)] }
    let k = at * 7919 % (62 * 62)
    return [Self.letters[k / 62], Self.letters[k % 62]]
  }

  /// The two texts of paragraph `n`: one line of three words, the color changes inside the second.
  private func texts(_ n: Int, repeated: Bool) -> (String, String) {
    let pair = pair(n, repeated: repeated), first = n * 4 + (repeated ? 72_000 : 0)
    return ("\(word(first)) \(word(first + 1))\(pair[0])", "\(pair[1])\(word(first + 2)) \(word(first + 3))")
  }

  /// Work of a known length, on the same clock as the samples.
  private func spin(_ nanoseconds: UInt64) {
    let end = DispatchTime.now().uptimeNanoseconds + nanoseconds
    while DispatchTime.now().uptimeNanoseconds < end {}
  }

  private func setText(_ node: OpaquePointer, _ text: String) { bake_native_node_set_text(node, text, text.utf8.count) }

  /// After each sample, outside its time, the commit has to have reached the host, and one paragraph, in turns, has to show its new text.
  private func row(
    _ name: String, repeated: Bool, _ doc: OpaquePointer, _ nodes: [(OpaquePointer, OpaquePointer)], _ labels: [BakeText]
  ) -> String {
    var number = 0, stats = bake_commit_stats(), new: [(String, String)] = []
    // GATE_STILL=1 plants a commit with nothing to do: the texts stay the first ones. The checks below have to fail then.
    let still = ProcessInfo.processInfo.environment["GATE_STILL"] == "1"
    func next() {
      if still && number > 0 { return }
      new = nodes.indices.map { texts(number + $0, repeated: repeated) }
      number += nodes.count
    }
    func change() {
      for (node, text) in zip(nodes, new) {
        setText(node.0, text.0)
        setText(node.1, text.1)
      }
      stats = bake_native_doc_commit(doc, 390, 844)
    }
    func shows(_ i: Int) -> Bool { labels[i].attributedText?.string == new[i].0 + new[i].1 }
    next()
    change()
    let calls = stats.host_calls
    XCTAssertGreaterThan(calls, 0, "\(name): the commit reaches the host")
    XCTAssertTrue(labels.indices.allSatisfy(shows), "\(name): all paragraphs show their texts")
    XCTAssertTrue(labels.allSatisfy { abs($0.bounds.height - 30) < 1 }, "\(name): each paragraph is one line")

    // `gate.py kerning prove` asks one side for this share of extra work, in percent of the row's own time.
    let share = UInt64(ProcessInfo.processInfo.environment["GATE_EXTRA_PERCENT"] ?? "0") ?? 0
    var extra: UInt64 = 0, times: [UInt64] = [], wrong = 0
    for i in 0..<(Self.warmUp + Self.samples) {
      if i == Self.warmUp {
        extra = times.sorted()[times.count / 2] * share / 100
        times = []
      }
      autoreleasepool {
        next()
        let from = DispatchTime.now().uptimeNanoseconds
        change()
        if extra > 0 { spin(extra) }
        times.append(DispatchTime.now().uptimeNanoseconds - from)
      }
      if stats.host_calls == 0 || !shows(i % labels.count) { wrong += 1 }
    }
    XCTAssertEqual(wrong, 0, "\(name): every sample did its work")
    print("PROOF \(name) \(new[0].0)|\(new[0].1) and \(new[1].0)|\(new[1].1), wrong samples \(wrong), planted \(extra) ns")
    print("CALLS \(name)=\(calls)")
    times.sort()
    let n = times.count
    return "\(name)=\(times[n / 2]) [\(times[n / 4]) \(times[n * 3 / 4])]"
  }

  func testRows() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.doc)
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "bench", 5, Self.css, Self.css.utf8.count), 0)
    func node(_ kind: UInt32, _ cls: String, _ parent: OpaquePointer?) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, kind))
      if !cls.isEmpty { bake_native_node_set_attr(node, "class", 5, cls, cls.utf8.count) }
      bake_native_node_insert(parent, node, nil)
      return node
    }
    let list = try node(0, "list", bake_native_doc_root(doc))
    var nodes: [(OpaquePointer, OpaquePointer)] = [], paragraphs: [OpaquePointer] = []
    for _ in 0..<Self.paragraphs {
      let p = try node(1, "p", list)
      let parts = (try node(1, "", p), try node(1, "red", p))
      setText(parts.0, "start ")
      setText(parts.1, "text")
      nodes.append(parts)
      paragraphs.append(p)
    }
    _ = bake_native_doc_commit(doc, 390, 844)
    let labels = try paragraphs.map { p in
      try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(p))) as? BakeText)
    }
    let kerned = row("kerned", repeated: false, doc, nodes, labels)
    let repeated = row("repeated", repeated: true, doc, nodes, labels)
    print("BENCH \(kerned) \(repeated) END")
  }
}
#endif
