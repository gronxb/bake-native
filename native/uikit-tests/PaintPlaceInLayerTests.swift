#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// The fixed scrim and the boxes above it are drawn in a layer over the navigation bar. A box may get
/// another place in the paint order while it, or its sibling, is there. The order must be right in the
/// layer, and in the page when the scrim is gone.
@MainActor
final class PaintPlaceInLayerTests: XCTestCase {
  private let base = """
    .scrim { position: fixed; inset: 0; background-color: rgba(0,0,0,0.5) }
    .box { width: 160px; height: 40px }
    """
  private var window: UIWindow!
  private var root: BakeNativeRootView!
  private var nodes: [String: OpaquePointer] = [:]

  /// A page that is offset in its window, with these boxes in tree order.
  private func open(_ names: [String]) throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 520))
    root = BakeNativeRootView(frame: CGRect(x: 0, y: 40, width: 320, height: 480))
    root.ignoresSafeArea = true
    window.addSubview(root)
    let doc = try XCTUnwrap(root.doc)
    nodes = [:]
    for name in names {
      let node = try XCTUnwrap(bake_native_node_create(doc, name == "scroll" ? 3 : 0))
      bake_native_node_insert(bake_native_doc_root(doc), node, nil)
      nodes[name] = node
    }
  }

  private func close() {
    root.destroy()
    window = nil
  }

  private func commit(_ looks: [String: String]) throws {
    let doc = try XCTUnwrap(root.doc)
    let sheet = base
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, sheet, sheet.utf8.count), 0)
    for (name, look) in looks {
      let node = try XCTUnwrap(nodes[name])
      let classes = name == "scrim" ? "scrim" : "box"
      bake_native_node_set_attr(node, "class", 5, classes, classes.utf8.count)
      bake_native_node_set_attr(node, "style", 5, look, look.utf8.count)
    }
    _ = bake_native_doc_commit(doc, 320, 480)
    root.host.applyEffects(doc: doc)
    root.syncFixedScrimTopBand()
  }

  private func view(_ name: String) throws -> UIView {
    bakeMountedView(try XCTUnwrap(bake_native_node_view(try XCTUnwrap(nodes[name]))))
  }

  private func names(_ parent: UIView?) throws -> [String] {
    let views = try nodes.mapValues { bakeMountedView(try XCTUnwrap(bake_native_node_view($0))) }
    return (parent?.subviews ?? []).compactMap { sub in views.first { $0.value === sub }?.key }
  }

  private func check(layer: [String], page: [String], _ what: String) throws {
    XCTAssertEqual(try names(root.fixedOverlayContainer), layer, "\(what): the layer")
    XCTAssertEqual(try names(root.pageContentView), page, "\(what): the page")
  }

  func testABoxThatStopsBeingFixedLeavesTheLayerAndComesBack() throws {
    try open(["scrim", "a", "b"])
    defer { close() }
    for turn in 0 ..< 2 {
      try commit(["scrim": "", "a": "position: fixed; top: 0; left: 0", "b": ""])
      try check(layer: ["scrim", "a"], page: ["b"], "fixed \(turn)")
      try commit(["a": ""])
      try check(layer: ["scrim"], page: ["a", "b"], "static \(turn)")
    }
    root.teardownFixedOverlay()
    XCTAssertEqual(try names(root.pageContentView), ["a", "b", "scrim"])
    try commit(["a": "position: fixed; top: 0; left: 0"])
    root.teardownFixedOverlay()
    XCTAssertEqual(try names(root.pageContentView), ["b", "scrim", "a"])
  }

  /// `relative` and `absolute` have the same place in the paint order as `fixed`, only not in the layer.
  func testABoxThatStaysPositionedLeavesTheLayerAndComesBack() throws {
    let fixed = "position: fixed; top: 0; left: 0"
    for position in ["position: relative", "position: absolute; top: 0; left: 0"] {
      for first in [fixed, position] {
        try open(["scrim", "a", "b", "c"])
        defer { close() }
        try commit(["scrim": "", "a": first, "b": "", "c": "position: relative"])
        for turn in 0 ..< 2 {
          let what = "\(position), first \(first), turn \(turn)"
          try commit(["a": fixed])
          try check(layer: ["scrim", "a"], page: ["b", "c"], "\(what), fixed")
          try commit(["a": position])
          try check(layer: ["scrim"], page: ["b", "a", "c"], what)
          // The same place, now after another sibling of it changed.
          try commit(["b": "opacity: 0.5"])
          try check(layer: ["scrim"], page: ["a", "b", "c"], "\(what), a sibling moved")
          try commit(["b": ""])
          if turn == 0 { continue }
          root.teardownFixedOverlay()
          XCTAssertEqual(try names(root.pageContentView), ["b", "scrim", "a", "c"], "\(what), no scrim")
          root.syncFixedScrimTopBand()
          try commit(["a": fixed])
          root.teardownFixedOverlay()
          XCTAssertEqual(try names(root.pageContentView), ["b", "scrim", "a", "c"], "\(what), fixed, no scrim")
        }
      }
    }
  }

  /// Sits in a view and hears when that view leaves the window. UIKit ends the press then.
  private final class Witness: UIView {
    var left = 0
    override func willMove(toWindow newWindow: UIWindow?) {
      if window != nil, newWindow == nil { left += 1 }
      super.willMove(toWindow: newWindow)
    }
  }

  /// The pressed look of a fixed button may change its `z-index`, in the page and in the layer.
  func testAFixedBoxWithAnotherStackLevelStaysInItsWindow() throws {
    for scrim in [false, true] {
      try open((scrim ? ["scrim"] : []) + ["a", "b", "c"])
      defer { close() }
      let fixed = { (z: Int) in "position: fixed; top: 0; left: 0; z-index: \(z)" }
      try commit(["a": fixed(1), "b": fixed(2), "c": ""].merging(scrim ? ["scrim": ""] : [:]) { $1 })
      let layer = { (names: [String]) in scrim ? ["scrim"] + names : [] }
      let page = { (names: [String]) in scrim ? ["c"] : ["c"] + names }
      let witness = Witness(frame: .zero)
      try view("a").addSubview(witness)
      try check(layer: layer(["a", "b"]), page: page(["a", "b"]), "scrim \(scrim)")
      for turn in 0 ..< 2 {
        try commit(["a": fixed(3)])
        try check(layer: layer(["b", "a"]), page: page(["b", "a"]), "scrim \(scrim), pressed \(turn)")
        try commit(["a": fixed(1)])
        try check(layer: layer(["a", "b"]), page: page(["a", "b"]), "scrim \(scrim), up \(turn)")
      }
      XCTAssertEqual(witness.left, 0, "scrim \(scrim): the view left the window")
    }
  }

  func testABoxLiftedNextToTheScrimGetsAnotherPlace() throws {
    try open(["scrim", "a", "c"])
    defer { close() }
    let fixed = "position: fixed; top: 0; left: 0; z-index: 2"
    try commit(["scrim": "", "a": "position: relative; z-index: 1", "c": fixed])
    try view("a").accessibilityViewIsModal = true
    root.syncFixedScrimTopBand()
    try check(layer: ["scrim", "a", "c"], page: [], "below")
    try commit(["a": "position: relative; z-index: 3"])
    try check(layer: ["scrim", "c", "a"], page: [], "above")
    root.teardownFixedOverlay()
    XCTAssertEqual(try names(root.pageContentView), ["scrim", "c", "a"])
    root.syncFixedScrimTopBand()
    try commit(["a": "position: relative; z-index: 1"])
    try check(layer: ["scrim", "a", "c"], page: [], "below again")
    try commit(["a": "position: relative; z-index: -1"])
    try check(layer: ["scrim", "c"], page: ["a"], "under the scrim")
    root.teardownFixedOverlay()
    XCTAssertEqual(try names(root.pageContentView), ["a", "scrim", "c"])
  }

  /// Siblings in the page change places, one and several in a commit, around the scrim and a lifted box.
  func testSiblingsChangePlacesWhileTheScrimIsUp() throws {
    let looks: [(css: String, z: Int, positioned: Bool)] = [
      ("", 0, false), ("transform: translateY(1px)", 0, true), ("opacity: 0.5", 0, true),
      ("position: relative; z-index: 1", 1, false), ("position: relative; z-index: -1", -1, false),
    ]
    let tree = ["a", "scrim", "b", "f", "c", "d"]
    var seed: UInt64 = 0x711
    func next(_ n: Int) -> Int {
      seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17
      return Int(seed % UInt64(n))
    }
    for _ in 0 ..< 12 {
      try open(tree)
      defer { close() }
      var at = ["a": 0, "b": 0, "c": 0, "d": 0]
      var front = 0
      for step in 0 ..< 10 {
        var changed = [String: String]()
        if step == 0 { changed["scrim"] = ""; for name in at.keys { changed[name] = "" } }
        for _ in 0 ..< 1 + next(3) {
          let name = ["a", "b", "c", "d"][next(4)]
          at[name] = next(looks.count)
          changed[name] = looks[at[name]!].css
        }
        if step == 0 || next(4) == 0 {
          front = next(3)
          changed["f"] = "position: fixed; top: 0; left: 0; z-index: \(front)"
        }
        try commit(changed)
        // CSS 2.2 Appendix E: the stack level, at level 0 the boxes in the flow first, then the tree.
        func key(_ name: String) -> [Int] {
          let index = tree.firstIndex(of: name)!
          if name == "scrim" { return [0, 1, index] }
          if name == "f" { return [front, front == 0 ? 1 : 0, index] }
          let look = looks[at[name]!]
          return [look.z, look.positioned ? 1 : 0, index]
        }
        let order = tree.sorted { key($0).lexicographicallyPrecedes(key($1)) }
        let what = "step \(step), \(changed)"
        try check(layer: ["scrim", "f"], page: order.filter { $0 != "scrim" && $0 != "f" }, what)
        if next(3) == 0 {
          root.teardownFixedOverlay()
          XCTAssertEqual(try names(root.pageContentView), order, "\(what): the scrim is gone")
          root.syncFixedScrimTopBand()
        }
      }
    }
  }

  /// Boxes with one stack level are painted in tree order, whichever got the level last.
  func testEqualStackLevelsKeepTheTreeOrderAroundTheScrim() throws {
    try open(["a", "scrim", "b", "f", "c"])
    defer { close() }
    let one = "position: relative; z-index: 1"
    try commit(["scrim": "", "a": "", "b": "", "c": one, "f": "position: fixed; top: 0; left: 0; z-index: 1"])
    for look in [["b": one], ["a": one], ["c": ""], ["c": one]] {
      try commit(look)
    }
    try check(layer: ["scrim", "f"], page: ["a", "b", "c"], "one level")
    root.teardownFixedOverlay()
    XCTAssertEqual(try names(root.pageContentView), ["scrim", "a", "b", "f", "c"])
  }

  func testABoxGetsAnotherPlaceAndBecomesStickyInOneCommit() throws {
    try open(["scroll"])
    defer { close() }
    let doc = try XCTUnwrap(root.doc)
    for name in ["head", "next", "rest"] {
      let node = try XCTUnwrap(bake_native_node_create(doc, 0))
      bake_native_node_insert(nodes["scroll"], node, nil)
      nodes[name] = node
    }
    try commit(["scroll": "width: 320px; height: 200px", "head": "", "next": "", "rest": "height: 2000px; flex-shrink: 0"])
    let scroll = try XCTUnwrap(try view("scroll") as? BakeScrollView)
    let head = try view("head")
    XCTAssertEqual(try names(scroll), ["head", "next", "rest"])
    for turn in 0 ..< 2 {
      try commit(["head": "position: sticky; top: 0; z-index: 1"])
      XCTAssertEqual(try names(scroll), ["next", "rest", "head"], "sticky \(turn)")
      scroll.contentOffset = CGPoint(x: 0, y: 90)
      scroll.scrollViewDidScroll(scroll)
      XCTAssertEqual(head.bakeStickyOffset.y, 90, accuracy: 0.5, "sticky \(turn)")
      try commit(["head": ""])
      XCTAssertEqual(try names(scroll), ["head", "next", "rest"], "static \(turn)")
      scroll.contentOffset = CGPoint(x: 0, y: 40)
      scroll.scrollViewDidScroll(scroll)
      XCTAssertEqual(head.bakeStickyOffset.y, 0, accuracy: 0.5, "static \(turn)")
    }
  }
}
#endif
