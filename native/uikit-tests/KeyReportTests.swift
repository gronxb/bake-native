#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import XCTest
@testable import BakeNativeKit

/// A hardware key reaches the core, which decides `:focus-visible` by the last input (#444). The real core answers
/// here: the ring of the page is 60 points more width. After a press a script moves focus without a ring, and after
/// a key with one. A `<Modal>` has a view controller of its own, whose keys never pass the root. `KeyReportTest` is
/// the same on Android.
@MainActor
final class KeyReportTests: XCTestCase {
  private final class Key: UIKey {
    private let code: UIKeyboardHIDUsage
    private let held: UIKeyModifierFlags
    init(_ code: UIKeyboardHIDUsage, _ held: UIKeyModifierFlags) {
      self.code = code
      self.held = held
      super.init()
    }
    required init?(coder: NSCoder) { nil }
    override var keyCode: UIKeyboardHIDUsage { code }
    override var modifierFlags: UIKeyModifierFlags { held }
  }

  private final class Press: UIPress {
    private let pressed: UIKey
    init(_ code: UIKeyboardHIDUsage, _ held: UIKeyModifierFlags = []) {
      pressed = Key(code, held)
      super.init()
    }
    override var key: UIKey? { pressed }
  }

  private var window: UIWindow!
  private var root: BakeNativeRootView!
  private var presenter: ModalPresenter!
  private var bundle: URL!

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = ModalPresenter()
    presenter = owner
    window.rootViewController = owner
    window.makeKeyAndVisible()
    // Smaller than the window and away from its corner.
    let card = CGRect(x: 45, y: 300, width: 300, height: 200)
    root = BakeNativeRootView(frame: card)
    root.ignoresSafeArea = true
    owner.serve(root)
    owner.view.addSubview(root)
    let css = """
      body { margin: 0; }
      bake-modal:not([open]) { display: none; }
      bake-modal { display: flex; position: fixed; inset: 0; width: 100vw; height: 100dvh; }
      .box { width: 100px; height: 40px; }
      .box:focus-visible { width: 160px; }
    """
    let js = """
      function box(parent) {
        const node = __bn.create(0);
        __bn.className(node, 'box');
        __bn.attr(node, 'tabindex', '0');
        __bn.insert(parent, node, null);
        return node;
      }
      globalThis.first = box(__bn.root());
      globalThis.second = box(__bn.root());
      const modal = __bn.create(9);
      __bn.attr(modal, 'data-bake-level', '1');
      __bn.attr(modal, 'aria-modal', 'true');
      globalThis.third = box(modal);
      globalThis.fourth = box(modal);
      __bn.insert(__bn.root(), modal, null);
      globalThis.open = () => { __bn.attr(modal, 'open', 'true'); __bn.showModal(modal); };
      __bn.commit();
    """
    bundle = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: bundle, withIntermediateDirectories: true)
    try css.write(to: bundle.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try js.write(to: bundle.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
    root.loadBundle(at: bundle, initialSize: card.size, deferHermes: false)
    window.layoutIfNeeded()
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

  private func commit(_ source: String) throws {
    let runtime = try XCTUnwrap(root.runtime)
    let bytes = Array((source + "; __bn.commit();").utf8)
    bytes.withUnsafeBufferPointer { code in
      "test.js".withCString { url in
        _ = runtime.use { js in bake_jsi_eval_bundle(js, code.baseAddress, code.count, url, nil, 0) }
      }
    }
    window.layoutIfNeeded()
  }

  /// How many boxes in `view` show a ring.
  private func rings(in view: UIView) -> Int {
    (view.frame.width == 160 ? 1 : 0) + view.subviews.reduce(0) { $0 + rings(in: $1) }
  }

  /// A tap on the first box, which had no focus: from now on a script moves focus without a ring.
  private func tapThePage() {
    let point = CGPoint(x: 20, y: 20)
    root.touchStream.down(at: point, surface: .page, facts: [], place: nil)
    root.touchStream.lift(at: point)
  }

  private func check(_ target: UIResponder, in view: UIView, moves: [String]) throws {
    try commit("__bn.focus(\(moves[0]))")
    XCTAssertEqual(rings(in: view), 0, "after a press")
    target.pressesBegan([Press(.keyboardC, .command)], with: nil)
    try commit("__bn.focus(\(moves[1]))")
    XCTAssertEqual(rings(in: view), 0, "after a shortcut")
    target.pressesBegan([Press(.keyboardA)], with: nil)
    try commit("__bn.focus(\(moves[0]))")
    XCTAssertEqual(rings(in: view), 1, "after a key")
  }

  func testAKeyOnThePageReachesTheCore() throws {
    tapThePage()
    try check(root, in: root, moves: ["second", "first"])
  }

  func testAKeyInAModalReachesTheCore() async throws {
    tapThePage()
    try commit("open()")
    for _ in 0..<5 { await drainMainQueue() }
    let modal = try XCTUnwrap(root.presentedModalVC)
    XCTAssertNotNil(modal.viewIfLoaded?.window, "the Modal is on the screen")
    try check(modal, in: modal.view, moves: ["fourth", "third"])
  }

  /// Escape stops at a Modal that is still in the page, so the Modal passes the key on.
  func testEscapeInAModalInThePageReachesTheCore() throws {
    tapThePage()
    try commit("__bn.focus(second)")
    XCTAssertEqual(rings(in: root), 0, "after a press")
    let modal = BakeModalView(frame: .zero)
    root.pageContentView.addSubview(modal)
    modal.pressesBegan([Press(.keyboardEscape)], with: nil)
    modal.removeFromSuperview()
    try commit("__bn.focus(first)")
    XCTAssertEqual(rings(in: root), 1, "after Escape")
  }
}
#endif
