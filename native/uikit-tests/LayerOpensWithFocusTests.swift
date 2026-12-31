#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import XCTest
@testable import BakeNativeKit

/// The core gives the first field of a `<Modal>` the focus in the commit that opens it. After that the host moves
/// the Modal from the page into a view controller of its own. The field keeps the focus, and the app hears one
/// focus and no blur. The same rule as `LayerOpensWithFocusTest` on Android.
@MainActor
final class LayerOpensWithFocusTests: XCTestCase {
  private var window: UIWindow!
  private var root: BakeNativeRootView!
  private var presenter: ModalPresenter!
  private var bundle: URL!
  private var log: [String] = []

  override func setUp() async throws {
    log = []
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = ModalPresenter()
    presenter = owner
    window.rootViewController = owner
    window.makeKeyAndVisible()
    let card = CGRect(x: 45, y: 300, width: 300, height: 200)
    root = BakeNativeRootView(frame: card)
    root.ignoresSafeArea = true
    owner.serve(root)
    owner.view.addSubview(root)
    let css = """
      body { margin: 0; }
      bake-modal { display: flex; position: fixed; inset: 0; width: 100vw; height: 100dvh; }
      .field { width: 200px; height: 48px; }
    """
    let js = """
      const modal = __bn.create(9);
      __bn.attr(modal, 'data-bake-level', '1');
      __bn.attr(modal, 'aria-modal', 'true');
      const field = __bn.create(5);
      __bn.className(field, 'field');
      __bn.insert(modal, field, null);
      __bn.insert(__bn.root(), modal, null);
      const other = __bn.create(5);
      __bn.className(other, 'field');
      __bn.insert(__bn.root(), other, null);
      globalThis.close = () => { __bn.attr(modal, 'open', null); __bn.hideOverlay(modal); };
      globalThis.leave = () => { __bn.remove(modal, field); };
      globalThis.open = () => { __bn.attr(modal, 'open', 'true'); __bn.showModal(modal); };
      __bn.commit();
    """
    bundle = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: bundle, withIntermediateDirectories: true)
    try css.write(to: bundle.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try js.write(to: bundle.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
    root.loadBundle(at: bundle, initialSize: card.size, deferHermes: false)
    window.layoutIfNeeded()
    // What the first commit left for a later turn is not part of a test.
    for _ in 0..<3 { await drainMainQueue() }
  }

  override func tearDown() async throws {
    root.destroy()
    root = nil
    window.isHidden = true
    window = nil
    presenter = nil
    try? FileManager.default.removeItem(at: bundle)
  }

  private func field(in view: UIView) -> BakeTextInput? {
    if let field = view as? BakeTextInput { return field }
    return view.subviews.lazy.compactMap { self.field(in: $0) }.first
  }

  private func commit(_ source: String) throws {
    let runtime = try XCTUnwrap(root.runtime)
    let bytes = Array((source + "; __bn.commit();").utf8)
    bytes.withUnsafeBufferPointer { code in
      "test.js".withCString { url in
        _ = runtime.use { js in bake_jsi_eval_bundle(js, code.baseAddress, code.count, url, nil, 0) }
      }
    }
  }

  private func turns() { RunLoop.main.run(until: Date().addingTimeInterval(0.1)) }

  /// Opens the Modal in one commit. The host focuses the field in a later turn, so the handlers are in place by then.
  private func openModal(onFocus: @escaping @MainActor () -> Void) throws -> BakeTextInput {
    try commit("open()")
    let field = try XCTUnwrap(root.pageContentView.subviews.compactMap { self.field(in: $0) }.first { $0.superview is BakeModalView })
    field.setHandlers(
      onChange: nil,
      onFocus: { [unowned self] in
        self.log.append("focus")
        onFocus()
      },
      onBlur: { [unowned self] in self.log.append("blur") },
      onSubmit: nil
    )
    return field
  }

  private func check(_ field: BakeTextInput, line: UInt = #line) throws {
    let deadline = Date().addingTimeInterval(2)
    while root.presentedModalVC?.viewIfLoaded?.window == nil && Date() < deadline {
      RunLoop.main.run(until: Date().addingTimeInterval(0.01))
    }
    RunLoop.main.run(until: Date().addingTimeInterval(0.1))
    let surface = try XCTUnwrap(root.presentedModalVC?.viewIfLoaded, line: line)
    XCTAssertNotNil(surface.window, "the Modal is on the screen", line: line)
    XCTAssertTrue(field.isDescendant(of: surface), "the field is in it", line: line)
    XCTAssertEqual(log, ["focus"], line: line)
    XCTAssertTrue(field.isFirstResponder, line: line)
  }

  /// One Modal, no `autoFocus`, the field is its first control: what a `<BottomSheet>` with a field opens. The host
  /// focuses the field in the page, and moves the Modal in a later turn.
  func testTheFirstFieldOfAFirstModalWithoutAutoFocusKeepsTheFocus() throws {
    let field = try openModal(onFocus: {})
    try check(field)
  }

  /// The Modal moves while the focus event of the field still runs.
  func testAFieldWhoseModalMovesInItsFocusEventKeepsTheFocus() throws {
    let field = try openModal(onFocus: { [unowned self] in self.root.syncOverlayBackdrop() })
    try check(field)
  }

  /// The Modal has its fields, but UIKit has not put it in a window yet.
  private func openHalfway() throws -> BakeTextInput {
    presenter.finishesTransitions = false
    let field = try openModal(onFocus: {})
    turns()
    XCTAssertTrue(field.isDescendant(of: try XCTUnwrap(root.presentedModalVC?.viewIfLoaded)), "the layer moved first")
    XCTAssertEqual(log, [], "the focus waits")
    XCTAssertFalse(field.isFirstResponder)
    return field
  }

  func testAFocusThatWaitsForItsModalIsGivenOnce() throws {
    let field = try openHalfway()
    presenter.finishTransition()
    try check(field)
    root.syncOverlayBackdrop()
    turns()
    XCTAssertEqual(log, ["focus"])
  }

  func testAModalThatClosesFirstDropsTheWaitingFocus() throws {
    let field = try openHalfway()
    try commit("close()")
    turns()
    presenter.finishTransition()
    turns()
    XCTAssertEqual(log, [])
    XCTAssertFalse(field.isFirstResponder)
  }

  func testAFieldThatLeavesFirstDropsTheWaitingFocus() throws {
    let field = try openHalfway()
    try commit("leave()")
    presenter.finishTransition()
    turns()
    XCTAssertEqual(log, [])
    XCTAssertFalse(field.isFirstResponder)
  }

  func testAWaitingFocusDoesNotReplaceANewerOne() throws {
    let field = try openHalfway()
    let other = try XCTUnwrap(root.pageContentView.subviews.compactMap { $0 as? BakeTextInput }.first)
    root.host.setFocus(other, focused: 1)
    presenter.finishTransition()
    turns()
    XCTAssertTrue(other.isFirstResponder)
    XCTAssertEqual(log, [])
    XCTAssertFalse(field.isFirstResponder)
  }
}
#endif
