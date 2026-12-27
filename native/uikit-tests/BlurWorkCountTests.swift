#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import ObjectiveC
import UIKit
import XCTest

/// A COUNT, not a law: what the host does on the main thread in one frame for 60 letters with a blurred `text-shadow`, and
/// for a `backdrop-filter`. It prints lines that start with `BLUR`. What Core Animation's server rasters is not counted.
@MainActor
final class BlurWorkCountTests: XCTestCase {
  private struct Count: Hashable, CustomStringConvertible {
    var labels = 0, overlays = 0, shadows = 0, blurs = 0
    var description: String { "labels drawn \(labels), overlays drawn \(overlays), shadows painted \(shadows), new blurred pictures \(blurs)" }
  }

  private static var now = Count()
  private var restore: [() -> Void] = []

  /// Counts the calls of `draw(_:)`, which UIKit makes for each view that is painted again, also in `render(in:)`.
  private func watch<V: UIView>(_ type: V.Type, _ note: @escaping @MainActor (V) -> Void) throws {
    typealias Draw = @convention(c) (AnyObject, Selector, CGRect) -> Void
    let selector = #selector(UIView.draw(_:))
    let method = try XCTUnwrap(class_getInstanceMethod(type, selector))
    XCTAssertNotEqual(method, class_getInstanceMethod(UIView.self, selector), "SETUP: \(type) draws itself")
    let old = method_getImplementation(method)
    let call = unsafeBitCast(old, to: Draw.self)
    let block: @convention(block) (UIView, CGRect) -> Void = { view, rect in
      MainActor.assumeIsolated { if let view = view as? V { note(view) } }
      call(view, selector, rect)
    }
    method_setImplementation(method, imp_implementationWithBlock(block))
    restore.append { method_setImplementation(method, old) }
  }

  override func tearDown() async throws {
    restore.forEach { $0() }
    restore = []
    try await super.tearDown()
  }

  private func add(_ name: String, to root: BakeNativeRootView, text: String? = nil) throws -> OpaquePointer {
    let doc = try XCTUnwrap(root.core)
    let node = try XCTUnwrap(bake_native_node_create(doc, text == nil ? 0 : 1))
    bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
    if let text { bake_native_node_set_text(node, text, text.utf8.count) }
    bake_native_node_insert(bake_native_doc_root(doc), node, nil)
    return node
  }

  /// `move` is the animation of the letters, `glass` that of the glass (`nil`: there is none).
  private func count(
    _ row: String, letters: Int = 60, move: String = "", glass: String? = nil, blur: ((Int) -> Int)? = nil
  ) throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    let root = BakeNativeRootView(frame: window.bounds)
    root.backgroundColor = .white
    window.addSubview(root)
    window.isHidden = false
    defer {
      root.destroy()
      window.isHidden = true
    }
    root.layoutIfNeeded()
    var nodes: [OpaquePointer] = []
    for i in 0..<letters { nodes.append(try add("l", to: root, text: String(Array("abcdefghij")[i % 10]))) }
    let pane = try glass.map { _ in try add("g", to: root) }
    func css(_ radius: Int) -> String {
      """
      @keyframes slide { from { transform: translateX(0px) } to { transform: translateX(60px) } }
      @keyframes grow { from { transform: scale(1) } to { transform: scale(2) } }
      @keyframes fade { from { opacity: 0.2 } to { opacity: 0.9 } }
      .l { width: 28px; height: 6px; font-size: 20px; color: black; text-shadow: 0 2px \(radius)px red; \(move) }
      .g { position: absolute; left: 20px; top: 20px; width: 100px; height: 100px; backdrop-filter: blur(4px); \(glass ?? "") }
      """
    }
    let doc = try XCTUnwrap(root.core)
    func commit(_ radius: Int) {
      let sheet = css(radius)
      XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, sheet, sheet.utf8.count), 0)
      _ = bake_native_doc_commit(doc, 320, 480)
      if let d = root.doc { root.host.applyEffects(doc: d) }
      root.host.refreshBackdropBlurs(in: root)
    }
    commit(8)
    let shown = nodes.compactMap { bake_native_node_view($0).map { bakeMountedView($0) as? BakeText } ?? nil }
    XCTAssertEqual(shown.count, letters, "SETUP: each letter is a view")
    XCTAssertTrue(shown.allSatisfy { !$0.textShadows.isEmpty }, "SETUP: each letter has its shadow")
    let paneView = try pane.map { bakeMountedView(try XCTUnwrap(bake_native_node_view($0))) }

    var last: AnyObject?
    func frame(_ n: Int) -> Count {
      Self.now = Count()
      if let blur { commit(blur(n)) }
      _ = root.handleMotionTick(nowMs: Double(n) * 16)
      CATransaction.flush()
      if let paneView, let picture = bakeBackdropBlurLayer(of: paneView, create: false)?.contents as AnyObject? {
        if picture !== last { Self.now.blurs += 1 }
        last = picture
      }
      return Self.now
    }
    for n in 0..<3 { _ = frame(n) }
    // A box that is only shifted moves by its layer's `position` (`BakeView.reapplyDirectTransform`), a letter by its matrix.
    let before = (shown.first?.alpha, shown.first?.layer.transform.m41, shown.first?.layer.transform.m11, paneView?.layer.position.x)
    let all = (3..<13).map(frame)
    let after = (shown.first?.alpha, shown.first?.layer.transform.m41, shown.first?.layer.transform.m11, paneView?.layer.position.x)
    if move.contains("animation") || glass?.contains("animation") == true {
      XCTAssertFalse(before == after, "SETUP \(row): something moves")
    }
    for each in Set(all) { print("BLUR ios | \(row) | \(each) | in \(all.filter { $0 == each }.count) of \(all.count) frames") }
  }

  func testCountTheWorkOfOneFrame() throws {
    try watch(BakeText.self) { _ in Self.now.labels += 1 }
    try watch(BakeOverflowTextView.self) { view in
      Self.now.overlays += 1
      Self.now.shadows += view.owner?.textShadows.count ?? 0
    }
    let slide = "animation: slide 2s linear infinite"
    let fade = "animation: fade 2s linear infinite"
    try count("letters, nothing changes")
    try count("letters, translate", move: slide)
    try count("letters, scale", move: "animation: grow 2s linear infinite")
    try count("letters, opacity", move: fade)
    try count("letters, the shadow's blur", blur: { 4 + $0 })
    try count("glass moves, empty page", letters: 0, glass: slide)
    try count("glass moves, 60 resting letters", glass: slide)
    try count("glass rests, 60 letters translate", move: slide, glass: "")
    try count("glass rests, 60 letters change opacity", move: fade, glass: "")
    try count("glass rests, a tick that changes nothing", glass: "")
  }
}
#endif
