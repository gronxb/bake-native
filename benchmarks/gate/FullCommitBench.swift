#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

private typealias Usage = @convention(c) (Int32, Int32, UnsafeMutableRawPointer) -> Int32
private let usage = unsafeBitCast(dlsym(UnsafeMutableRawPointer(bitPattern: -2), "proc_pid_rusage"), to: Usage.self)
/// Size in bytes of a Rust type in this build. build.sh adds this function.
@_silgen_name("bake_gate_size") private func gateSize(_ of: UInt32) -> UInt
/// Retired instructions and cycles of this process so far.
private func work() -> (UInt64, UInt64) {
  var u = rusage_info_v4()
  precondition(usage(getpid(), 4, &u) == 0 && u.ri_instructions > 0)
  return (u.ri_instructions, u.ri_cycles)
}
private func perCommit(_ row: String, _ from: (UInt64, UInt64), _ commits: Int) -> String {
  let to = work(), n = UInt64(commits)
  return "\(row) instructions/commit \((to.0 - from.0) / n) cycles/commit \((to.1 - from.1) / n)"
}

@MainActor
final class FullCommitBench: XCTestCase {
  func testRootBackground() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.doc)
    let css = ".list { width: 390px } .p { font-size: 16px; line-height: 24px; color: #111111 } .bold { font-weight: 700 } .link { color: #0a84ff } .small { font-size: 13px } .fx { display: flex; flex-direction: row; gap: 4px } .col { display: flex; flex-direction: column; flex: 1; gap: 3px } .cell { flex: 1; padding: 2.3px } .t { font-size: 13px; line-height: 18px } .pill { padding: 2px 6px; border: 1px solid #0a84ff; border-radius: 6px; background-color: #e6f2ff }"
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "bench", 5, css, css.utf8.count), 0)
    func node(_ kind: UInt32, _ cls: String, _ parent: OpaquePointer?) throws -> OpaquePointer {
      let n = try XCTUnwrap(bake_native_node_create(doc, kind))
      if !cls.isEmpty { bake_native_node_set_attr(n, "class", 5, cls, cls.utf8.count) }
      bake_native_node_insert(parent, n, nil)
      return n
    }
    func page(_ cls: String) throws -> [OpaquePointer] {
      let list = try node(0, "list", bake_native_doc_root(doc))
      var ps: [OpaquePointer] = []
      for _ in 0..<40 {
        let p = try node(1, "p", list)
        for (c, s) in [("", "Order 1204 was updated by "), (cls, "Mina Kim"), ("", " replied to "), ("link", "the release thread"), ("small", " and three other people are waiting for an answer today")] {
          let t = try node(1, c, p)
          bake_native_node_set_text(t, s, s.utf8.count)
        }
        ps.append(p)
      }
      _ = bake_native_doc_commit(doc, 390, 844)
      return ps
    }
    var ps = try page("bold")
    let first = bakeMountedView(try XCTUnwrap(bake_native_node_view(ps[0])))
    var lines: [String] = []
    func med(_ k: Int, _ n: Int, batch: Int = 1) -> String {
      var ns: [UInt64] = []
      var flip = false
      var from = (UInt64(0), UInt64(0))
      for i in 0..<(n + 300) {
        if i == 300 { from = work() }
        autoreleasepool {
          let t = DispatchTime.now().uptimeNanoseconds
          for _ in 0..<batch {
            flip.toggle()
            let argb = Double(flip ? 0xffeeeeee as UInt32 : 0xffdddddd)
            for j in 0..<k { bake_native_node_set_style(ps[j], 50, argb, 0) }
            _ = bake_native_doc_commit(doc, 390, 844)
          }
          let d = DispatchTime.now().uptimeNanoseconds - t
          if i >= 300 { ns.append(d / UInt64(batch)) }
        }
      }
      lines.append(perCommit(k == 1 ? "one" : "all", from, n * batch))
      ns.sort()
      return "\(ns[n / 2]) [\(ns[n / 4]) \(ns[n * 3 / 4])]"
    }
    let a = med(40, 4000), b = med(1, 400, batch: 400)
    // Nested flex boxes with text, whose outer width changes on each commit.
    let outer = try node(0, "fx", bake_native_doc_root(doc))
    var leaf: OpaquePointer?
    for c in 0..<3 {
      let col = try node(0, "col", outer)
      for r in 0..<4 {
        let row = try node(0, "fx", col)
        for x in 0..<2 {
          let cell = try node(0, "cell", row)
          let t = try node(1, "t", cell)
          let s = "Item \(c)\(r)\(x)"
          bake_native_node_set_text(t, s, s.utf8.count)
          leaf = cell
        }
      }
    }
    func width(_ w: Double) -> bake_commit_stats {
      bake_native_node_set_style(outer, 3, w, 0)
      return bake_native_doc_commit(doc, 390, 844)
    }
    _ = width(361.3)
    let leafView = bakeMountedView(try XCTUnwrap(bake_native_node_view(try XCTUnwrap(leaf))))
    let w0 = leafView.frame
    let s1 = width(377.7)
    let w1 = leafView.frame
    XCTAssertNotEqual(w0.width, w1.width)
    var ns: [UInt64] = []
    var flip = false
    var from = (UInt64(0), UInt64(0))
    for i in 0..<4300 {
      if i == 300 { from = work() }
      autoreleasepool {
        let t = DispatchTime.now().uptimeNanoseconds
        flip.toggle()
        _ = width(flip ? 361.3 : 377.7)
        let d = DispatchTime.now().uptimeNanoseconds - t
        if i >= 300 { ns.append(d) }
      }
    }
    lines.append(perCommit("flex", from, 4000))
    lines.append("sizes Node \(gateSize(0)) StyleComputed \(gateSize(1)) Applied \(gateSize(2)) bake_css::ComputedStyle \(gateSize(3)) bytes")
    for line in lines { print("WORK \(line)") }
    ns.sort()
    print("BENCH all=\(a) one=\(b) flex=\(ns[2000]) [\(ns[1000]) \(ns[3000])] leaf=\(w0.width)->\(w1.width) stats=\(s1) scale=\(first.contentScaleFactor) END")
  }
}
#endif
