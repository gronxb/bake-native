#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// The time of #970. ../gate/build.sh puts this file in the place of the gate's own bench, so it has its name.
@MainActor
final class FullCommitBench: XCTestCase {
  private static let rows = 100
  private static let css = ".p { width: 320px; font-size: 16px; line-height: 24px; color: #111111 } .bold { font-weight: 700 } .large { font-size: 20px } .link { color: #0a84ff }"

  private struct Page {
    let root: BakeNativeRootView
    let doc: OpaquePointer
    let parts: [OpaquePointer]
    let labels: [BakeText]
    let commit: UInt64
    let total: UInt64
  }

  /// UIKit draws a label at the end of the run loop. Here it is drawn at once, so that its time counts.
  private func draw(_ labels: [BakeText]) {
    for label in labels {
      label.layer.setNeedsDisplay()
      label.layer.displayIfNeeded()
    }
  }

  /// A new root with 100 paragraphs of three parts. `cls`: the class of the part in the middle.
  private func page(_ cls: String, _ window: UIWindow, _ seed: Int) throws -> Page {
    let root = BakeNativeRootView(frame: CGRect(x: 20, y: 60, width: 340, height: 700))
    window.addSubview(root)
    let doc = try XCTUnwrap(root.doc?.use { $0 })
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "bench", 5, Self.css, Self.css.utf8.count), 0)
    var paragraphs: [OpaquePointer] = [], parts: [OpaquePointer] = []
    for row in 0..<Self.rows {
      let p = try XCTUnwrap(bake_native_node_create(doc, 1))
      bake_native_node_set_attr(p, "class", 5, "p", 1)
      for (c, s) in [("", "Order \(seed)\(row) was updated by "), (cls, "Mina \(seed)\(row)"), ("", " and other people are waiting for an answer today")] {
        let part = try XCTUnwrap(bake_native_node_create(doc, 1))
        if !c.isEmpty { bake_native_node_set_attr(part, "class", 5, c, c.utf8.count) }
        bake_native_node_set_text(part, s, s.utf8.count)
        bake_native_node_insert(p, part, nil)
        if !c.isEmpty { parts.append(part) }
      }
      bake_native_node_insert(bake_native_doc_root(doc), p, nil)
      paragraphs.append(p)
    }
    let start = DispatchTime.now().uptimeNanoseconds
    _ = bake_native_doc_commit(doc, 340, 700)
    let committed = DispatchTime.now().uptimeNanoseconds
    let labels = try paragraphs.map { try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view($0))) as? BakeText) }
    let found = DispatchTime.now().uptimeNanoseconds
    draw(labels)
    let end = DispatchTime.now().uptimeNanoseconds
    return Page(root: root, doc: doc, parts: parts, labels: labels, commit: committed - start, total: committed - start + end - found)
  }

  func testMixedFonts() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.makeKeyAndVisible()
    defer { window.isHidden = true }
    var line = "", pieces = ""
    func add(_ name: String, _ ns: [UInt64]) {
      let n = ns.sorted()
      line += "\(name)=\(n[n.count / 2]) [\(n[n.count / 4]) \(n[n.count * 3 / 4])] "
    }
    for cls in ["bold", "large", "link"] {
      var commit: [UInt64] = [], total: [UInt64] = []
      for i in 0..<70 {
        try autoreleasepool {
          let p = try page(cls, window, 1000 + i)
          if i >= 10 { commit.append(p.commit); total.append(p.total) }
          p.root.destroy()
          p.root.removeFromSuperview()
        }
      }
      add("\(cls)Mount", commit)
      add("\(cls)MountDraw", total)

      let p = try page(cls, window, 5000)
      commit = []; total = []
      for i in 0..<220 {
        autoreleasepool {
          // Each text is new, so no size of it is known.
          let texts = (0..<Self.rows).map { "Mina \(100_000 + i * Self.rows + $0)" }
          let start = DispatchTime.now().uptimeNanoseconds
          for (part, s) in zip(p.parts, texts) { bake_native_node_set_text(part, s, s.utf8.count) }
          _ = bake_native_doc_commit(p.doc, 340, 700)
          let committed = DispatchTime.now().uptimeNanoseconds
          draw(p.labels)
          let end = DispatchTime.now().uptimeNanoseconds
          if i >= 20 { commit.append(committed - start); total.append(end - start) }
        }
      }
      add("\(cls)Update", commit)
      add("\(cls)UpdateDraw", total)
      XCTAssertTrue(p.labels.allSatisfy { $0.layer.contents != nil }, "a label was not drawn")
      // Not a time, so without a bracket: the program does not take it for a row.
      pieces += "\(cls)Pieces:\(p.labels.filter(\.hasInlinePaint).count) "
      p.root.destroy()
      p.root.removeFromSuperview()
    }
    print("BENCH \(line)\(pieces)END")
  }
}
#endif
