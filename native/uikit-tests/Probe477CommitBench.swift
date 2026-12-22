// Test only, for #477, never merge. Two commits of the same 40 views, with the real UIKit host:
// one that sets handlers and one that does not (style keys: 3 width, 4 height). Prints the median of 2,000 commits per row.
@testable import BakeNativeKit
import CBakeNativeRust
import Foundation
import XCTest
#if canImport(UIKit)
import UIKit

final class Probe477CommitBench: XCTestCase {
  @MainActor
  func testCommits() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.doc)
    let parent = try XCTUnwrap(bake_native_doc_root(doc))
    let nodes = try (0..<40).map { _ in
      let node = try XCTUnwrap(bake_native_node_create(doc, 0))
      bake_native_node_set_style(node, 3, 100, 0)
      bake_native_node_set_style(node, 4, 10, 0)
      bake_native_node_insert(parent, node, nil)
      return node
    }
    _ = bake_native_doc_commit(doc, 390, 844)

    func measure(_ name: String, _ change: (Int, Bool) -> Void) {
      var times: [UInt64] = []
      for i in 0..<2_200 {
        for n in nodes.indices { change(n, i % 2 == 0) }
        let start = DispatchTime.now().uptimeNanoseconds
        _ = bake_native_doc_commit(doc, 390, 844)
        let end = DispatchTime.now().uptimeNanoseconds
        if i >= 200 { times.append(end - start) }
      }
      times.sort()
      print("P477 \(name)=\(times[times.count / 2])ns")
    }
    measure("handlers") { n, on in bake_native_node_set_handlers(nodes[n], on ? 1 : 0) }
    measure("width") { n, on in bake_native_node_set_style(nodes[n], 3, on ? 101 : 100, 0) }
  }
}
#endif
