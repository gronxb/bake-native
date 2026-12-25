#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

// #620: what it costs an animated `font-size` beside 40 still texts that the font cache drops all its fonts when it is
// full. Not for `main`.
//
// The rules, written before the run (Audit, 25 December 2026):
// 1. The first commit after an emptying: a count decides, not a time. `FontSizeCacheTests` counts the fonts it makes:
//    as many as a normal commit (1), so the difference is 0, and exactly 41 in the harder case, where all 40 still
//    texts change in that commit (40 and the animated one). If a count is not exact, its cause goes to Audit. No time
//    takes its place.
// 2. Two kinds of commits have an absolute limit, without a control:
//    - the commit that empties the cache: its whole time;
//    - the harder case: its time minus the median time of the same work with a full cache in the same run.
//    - The median of each kind is at most 1 ms.
//    - At most one value of each kind is above 4 ms, and it is reported with its place.
//    If the emptying commit is over a limit, the cache drops only its older half instead of everything. If only the
//    harder case is, the code does not change before the gate and the pull request names the number; a median of the
//    difference above 8 ms goes to Audit before the label.
//    The whole times of both sides of the harder case, and a normal commit, are printed for information.
// 3. One font, still text, 1,200 frames, 5 runs, Release, stopped at 600 seconds. A run that was cut off or had other
//    than 2 emptyings counts as not run.
// 4. Right before it, the row's script runs `benchmarks/host-check/own.py --sim <the simulator>` inside `slot bench`. If a
//    process of ours runs that is not on the list of that file, nothing starts, and the row counts as not run.
//    After each run the test waits 5 seconds. In that pause `benchmarks/host-check/row.py` looks for new processes of
//    ours and for changed session files. If anything was seen, or a look missed its pause, no number is printed.
// 5. It measures a simulator on a Mac, not a phone, so it shows only the order of size.
//
// One run gives both kinds: the text stays as it is up to and in the commit that empties the cache, and the next commit
// is the harder case.

@MainActor
final class TimedPage {
  static let still = 40
  let root: BakeNativeRootView
  let doc: OpaquePointer
  var stills: [OpaquePointer] = []
  let moving: OpaquePointer
  let movingView: UIView
  let stillEntries: Int
  let text = Array(repeating: "mmm", count: 12).joined(separator: " ")

  init(family: String?) {
    BakeNativeRootView.setDefaultFontFamily(family)
    root = BakeNativeRootView(frame: .zero)
    doc = root.doc!.use { $0 }
    bake_native_doc_set_environment(doc, 0, Float(root.host.textScale), 0, "en", 2)
    let css = "bake-container { display: flex; flex-direction: column; align-items: flex-start }"
      + " bake-text { width: max-content; font-family: system-ui; color: black }"
    precondition(bake_native_doc_set_stylesheet(doc, "timed", 5, css, css.utf8.count) == 0)
    let column = bake_native_node_create(doc, 0)!
    bake_native_node_insert(bake_native_doc_root(doc), column, nil)
    let page = (doc, text)
    func add(_ size: Double) -> OpaquePointer {
      let node = bake_native_node_create(page.0, 1)!
      Self.size(node, size)
      bake_native_node_set_text(node, page.1, page.1.utf8.count)
      bake_native_node_insert(column, node, nil)
      return node
    }
    moving = add(13)
    root.viewportSize = CGSize(width: 1000, height: 800)
    Self.commit(root, doc)
    movingView = bakeMountedView(bake_native_node_view(moving)!)
    let before = BakeFontRegistry.cachedFonts
    // Never a size of the animation, which ends at 25px.
    for i in 0..<Self.still { stills.append(add(30 + Double(i) / 10)) }
    Self.commit(root, doc)
    stillEntries = BakeFontRegistry.cachedFonts - before
  }

  static func size(_ node: OpaquePointer, _ size: Double) {
    let style = "font-size: \(size)px"
    bake_native_node_set_attr(node, "style", 5, style, style.utf8.count)
  }

  static func commit(_ root: BakeNativeRootView, _ doc: OpaquePointer) {
    _ = bake_native_doc_commit(doc, 1000, 800)
    root.host.applyEffects(doc: root.doc!)
  }

  /// One frame up to the drawn label, in ms.
  func frame(_ index: Int, remeasure: Bool) -> Double {
    Self.size(moving, 13 + Double(index) / 100)
    if remeasure { for node in stills { let t = "\(text) \(index)"; bake_native_node_set_text(node, t, t.utf8.count) } }
    let start = CACurrentMediaTime()
    Self.commit(root, doc)
    movingView.layoutIfNeeded()
    movingView.layer.displayIfNeeded()
    let end = CACurrentMediaTime()
    CATransaction.flush() // The work of the system between two frames is not part of the number.
    return (end - start) * 1000
  }

  func close() { root.destroy() }
}

@MainActor
final class FontCacheTimedTests: XCTestCase {
  private func median(_ v: [Double]) -> Double {
    let s = v.sorted(), n = s.count
    return n == 0 ? .nan : (s[(n - 1) / 2] + s[n / 2]) / 2
  }
  private func ms(_ v: Double) -> String { String(format: "%.3f", v) }

  func testTheCommitsAroundAnEmptiedCache() {
    #if DEBUG
    XCTFail("SETUP: this needs a Release build")
    #endif
    defer { BakeNativeRootView.setDefaultFontFamily(nil) }
    _ = run(0, frames: 100) // Warm-up, not counted.
    var emptying: [Value] = [], harder: [Value] = []
    for index in 1...5 {
      let found = run(index, frames: 1200)
      XCTAssertEqual(found.emptying.count, 2, "SETUP: run \(index) empties the cache twice")
      XCTAssertEqual(found.harder.count, 2, "SETUP: run \(index) has the harder case twice")
      print("TIMED pause \(index) from \(Date().timeIntervalSince1970)")
      fflush(stdout)
      Thread.sleep(forTimeInterval: 5)
      print("TIMED pause \(index) to \(Date().timeIntervalSince1970)")
      fflush(stdout)
      emptying += found.emptying
      harder += found.harder
    }
    judge("emptying", emptying)
    judge("harderDifference", harder)
    print("TIMED end")
  }

  private typealias Value = (ms: Double, place: String)

  private func judge(_ kind: String, _ values: [Value]) {
    let middle = median(values.map(\.ms)), above = values.filter { $0.ms > 4 }
    print("TIMED NUMBER \(kind) values=\(values.count) median=\(ms(middle)) largest=\(ms(values.map(\.ms).max() ?? .nan))",
      "above4=\(above.map { "\(ms($0.ms)) at \($0.place)" })",
      middle <= 1 && above.count <= 1 ? "within the limits" : "NOT within the limits")
  }

  private func run(_ index: Int, frames: Int) -> (emptying: [Value], harder: [Value]) {
    let page = TimedPage(family: nil)
    defer { page.close() }
    XCTAssertEqual(page.stillEntries, TimedPage.still, "SETUP: one entry for each still text")
    // `harder` has the whole times here and the differences in the result.
    var normal: [Double] = [], warm: [Double] = [], emptying: [Value] = [], harder: [Value] = []
    var last = BakeFontRegistry.cachedFonts, wasEmptied = false
    for frame in 1...frames {
      let changes = wasEmptied || frame % 100 == 50
      let time = page.frame(frame, remeasure: changes), place = "run \(index), frame \(frame)"
      let count = BakeFontRegistry.cachedFonts, emptied = count < last
      if wasEmptied { harder.append((time, place)) } else if emptied { emptying.append((time, place)) }
      else if changes { warm.append(time) } else { normal.append(time) }
      wasEmptied = emptied
      last = count
    }
    print("TIMED run=\(index) frames=\(frames) normal=\(ms(median(normal))) largest=\(ms(normal.max() ?? .nan))",
      "harderWithFullCache=\(ms(median(warm))) largest=\(ms(warm.max() ?? .nan))",
      "emptying=\(emptying.map { "\(ms($0.ms)) at \($0.place)" }) harder=\(harder.map { "\(ms($0.ms)) at \($0.place)" })")
    let full = median(warm)
    return (emptying, harder.map { ($0.ms - full, "\($0.place), whole \(ms($0.ms)), full cache \(ms(full))") })
  }
}
#endif
