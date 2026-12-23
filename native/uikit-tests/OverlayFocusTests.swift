#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import XCTest
@testable import BakeNativeKit

/// The focus event of a field in an open overlay changes the place of the overlay (#784). The overlay stays
/// open, so the field keeps its focus and the app hears one focus and no blur, as with any other move.
/// The root is offset and smaller than the window, so the host shows the overlay in a layer of the window.
@MainActor final class OverlayFocusTests: XCTestCase {
  /// Where the focus event moves the overlay.
  private enum Move: String, CaseIterable {
    /// The control: nothing moves.
    case none
    /// Past another view of the layer. It stays there.
    case inFront
    /// Behind the scrim, so back into the page.
    case behindTheScrim
    /// To another parent, with the same style.
    case otherParent
  }

  private var window: UIWindow!
  private var root: BakeNativeRootView!

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 520))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
  }

  override func tearDown() async throws {
    window.isHidden = true
    window = nil
  }

  private func add(_ name: String) throws -> OpaquePointer {
    let doc = try XCTUnwrap(root.doc)
    let node = try XCTUnwrap(bake_native_node_create(doc, 0))
    bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
    bake_native_node_insert(bake_native_doc_root(doc), node, nil)
    return node
  }

  private func view(_ node: OpaquePointer) throws -> UIView {
    bakeMountedView(try XCTUnwrap(bake_native_node_view(node)))
  }

  private func commit(panel z: Int) {
    guard let doc = root.doc else { return XCTFail("no document") }
    let css = """
      .scrim {position:fixed;inset:0;background-color:rgba(0,0,0,0.5);z-index:0}
      .still, .panel {position:fixed;top:0;left:0;width:160px;height:80px}
      .still {z-index:2}
      .panel {z-index:\(z)}
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    _ = bake_native_doc_commit(doc, 320, 480)
    root.host.applyEffects(doc: doc)
    root.syncFixedScrimTopBand()
  }

  private func turns() async {
    for _ in 0..<3 { await drainMainQueue() }
  }

  /// Mounts the overlay, focuses its field and moves the overlay in the focus event, or two turns later.
  private func run(_ move: Move, inEvent: Bool) async throws {
    let name = "\(move), \(inEvent ? "in the event" : "later")"
    root = BakeNativeRootView(frame: CGRect(x: 0, y: 40, width: 320, height: 480))
    root.ignoresSafeArea = true
    try XCTUnwrap(window.rootViewController?.view).addSubview(root)
    defer {
      root.destroy()
      root.removeFromSuperview()
      root = nil
    }
    _ = try add("scrim")
    let still = try add("still"), panel = try add("panel"), other = try add("other")
    commit(panel: 3)
    let layer = try XCTUnwrap(root.fixedOverlayContainer, name)
    let panelView = try view(panel)
    XCTAssertIdentical(panelView.superview, layer, "\(name): the overlay is not in the layer")

    var log: [String] = []
    let field = BakeTextInput(frame: CGRect(x: 0, y: 0, width: 160, height: 40))
    let change = { [unowned self, unowned field] in
      switch move {
      case .none: break
      case .inFront: self.commit(panel: 1)
      case .behindTheScrim: self.commit(panel: -1)
      case .otherParent:
        bake_native_node_insert(other, panel, nil)
        self.commit(panel: 3)
      }
      log.append("# first after the move: \(field.isFirstResponder), in a window: \(field.window != nil)")
    }
    field.setHandlers(
      onChange: nil,
      onFocus: {
        log.append("focus")
        if inEvent { change() }
      },
      onBlur: { log.append("blur") },
      onSubmit: nil
    )
    root.host.insertChild(parent: panelView, child: field, index: 0)
    let took = field.becomeFirstResponder()
    log.append("# became first: \(took)")
    await turns()
    if !inEvent {
      change()
      await turns()
    }
    print("OVERLAY \(name) | \(log) | first at the end: \(field.isFirstResponder)")

    // The move did happen, or the test would prove nothing.
    XCTAssertIdentical(try view(panel), panelView, "\(name): the overlay got a new view")
    let shown = layer.subviews.filter { $0 === panelView || $0 === (try? view(still)) }
    switch move {
    case .none: XCTAssertEqual(shown, [try view(still), panelView], name)
    case .inFront: XCTAssertEqual(shown, [panelView, try view(still)], name)
    case .behindTheScrim: XCTAssertIdentical(panelView.superview, root.pageContentView, name)
    case .otherParent: XCTAssertTrue(panelView.isDescendant(of: try view(other)) || panelView.superview === layer, name)
    }
    XCTAssertNotNil(field.window, name)
    XCTAssertTrue(field.isFirstResponder, "\(name): \(log)")
    XCTAssertEqual(log.filter { !$0.hasPrefix("#") }, ["focus"], name)
    _ = field.resignFirstResponder()
  }

  func testAFieldKeepsTheFocusWhenItsFocusEventMovesTheOverlay() async throws {
    for move in Move.allCases { try await run(move, inEvent: true) }
  }

  /// The same moves after the focus event has ended: UIKit is no longer inside `becomeFirstResponder`.
  func testAFieldKeepsTheFocusWhenTheOverlayMovesLater() async throws {
    for move in Move.allCases { try await run(move, inEvent: false) }
  }
}
#endif
