#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

// #620: what a full font cache costs an animated `font-size` beside 40 still texts. Not for `main`.
//
// The rule, written before the run (Audit):
// - The number is the median, over all emptyings, of (the first commit after an emptying minus the median commit of
//   that run). At most 1 ms: the cache empties itself as it does now. More: the oldest half goes instead of all.
// - The largest value is reported too.
// - A run in which the cache never empties says "not reached". The count of sizes is then raised once, not the limit.
//
// The number comes from the rows "still", where nothing but the animated text changes. In the rows "remeasure" all
// still texts get another text in that first commit. They are reported beside it, against the same work with a warm
// cache, and do not decide.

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

  func testTheFirstCommitAfterTheCacheEmptied() {
    #if DEBUG
    XCTFail("SETUP: this needs a Release build")
    #endif
    defer { BakeNativeRootView.setDefaultFontFamily(nil) }
    _ = run(family: nil, frames: 100, worst: false, name: "warm-up, not counted")
    var extra: [Double] = []
    for family in [nil, "Helvetica Neue"] as [String?] {
      for worst in [false, true] {
        for frames in [600, 1200] {
          for index in 1...5 {
            let found = run(family: family, frames: frames, worst: worst, name: "\(index)")
            if !worst { extra += found }
          }
        }
      }
    }
    print("TIMED NUMBER median=\(ms(median(extra))) largest=\(ms(extra.max() ?? .nan)) emptyings=\(extra.count)",
      extra.isEmpty ? "not reached" : median(extra) <= 1 ? "at most 1 ms" : "more than 1 ms")
    print("TIMED end")
  }

  private func run(family: String?, frames: Int, worst: Bool, name: String) -> [Double] {
    let page = TimedPage(family: family)
    defer { page.close() }
    XCTAssertEqual(page.stillEntries, TimedPage.still, "SETUP: one entry for each still text")
    var all: [Double] = [], emptying: [Double] = [], after: [Double] = [], warm: [Double] = []
    var last = BakeFontRegistry.cachedFonts, most = last, wasEmptied = false
    for index in 1...frames {
      let warmNow = worst && !wasEmptied && index % 100 == 50
      let time = page.frame(index, remeasure: worst && (wasEmptied || warmNow))
      let count = BakeFontRegistry.cachedFonts, emptied = count < last
      if wasEmptied { after.append(time) } else if warmNow { warm.append(time) } else { all.append(time) }
      if emptied { emptying.append(time) }
      wasEmptied = emptied; last = count; most = max(most, count)
    }
    let base = median(worst ? warm : all), extra = after.map { $0 - base }
    print("TIMED font=\(family ?? "system") frames=\(frames) case=\(worst ? "remeasure" : "still") run=\(name)",
      "stillEntries=\(page.stillEntries) most=\(most) emptied=\(after.isEmpty ? "not reached" : "\(after.count)")",
      "median=\(ms(median(all))) largest=\(ms(all.max() ?? .nan)) emptying=\(emptying.map(ms))",
      "after=\(after.map(ms)) base=\(ms(base)) extra=\(extra.map(ms))")
    return extra
  }
}
#endif
