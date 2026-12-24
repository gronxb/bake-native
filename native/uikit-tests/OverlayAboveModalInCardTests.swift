#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import XCTest
@testable import BakeNativeKit

/// A 300 x 200 card at (45, 300) in a 390 x 844 window has a `<Modal>` and an `<Overlay>` below and above it.
/// Each layer has a button that is docked to its bottom. The upper overlay also has a text field.
@MainActor
final class OverlayAboveModalInCardTests: XCTestCase {
  private var window: UIWindow!
  private var root: BakeNativeRootView!
  private var bundle: URL!
  private let card = CGRect(x: 45, y: 300, width: 300, height: 200)

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    root = BakeNativeRootView(frame: card)
    root.ignoresSafeArea = true
    owner.view.addSubview(root)
    let css = """
      body { margin: 0; }
      bake-modal {
        display: flex; flex-direction: column; justify-content: flex-end; position: fixed; inset: 0;
        margin: 0; padding: 0; border: 0; width: 100vw; height: 100dvh; max-width: none; max-height: none;
      }
      .button { height: 48px; }
      .field { height: 40px; }
    """
    let js = """
      globalThis.layers = {};
      for (const [name, level, modal] of [['lower', '0', false], ['modal', '1', true], ['upper', '2', false]]) {
        const layer = __bn.create(9);
        __bn.attr(layer, 'data-testid', name);
        __bn.attr(layer, 'data-bake-level', level);
        __bn.attr(layer, modal ? 'aria-modal' : 'data-bake-pass', 'true');
        if (name === 'upper') {
          const field = __bn.create(5);
          __bn.className(field, 'field');
          __bn.attr(field, 'data-testid', 'field');
          __bn.insert(layer, field, null);
        }
        const button = __bn.create(0);
        __bn.className(button, 'button');
        __bn.attr(button, 'data-testid', name + '-button');
        __bn.insert(layer, button, null);
        __bn.insert(__bn.root(), layer, null);
        layers[name] = layer;
      }
      globalThis.open = (name) => { __bn.attr(layers[name], 'open', 'true'); __bn.showModal(layers[name]); };
      globalThis.close = (name) => { __bn.attr(layers[name], 'open', null); __bn.hideOverlay(layers[name]); };
      __bn.commit();
    """
    bundle = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: bundle, withIntermediateDirectories: true)
    try css.write(to: bundle.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try js.write(to: bundle.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
    root.loadBundle(at: bundle, initialSize: card.size, deferHermes: false)
    window.layoutIfNeeded()
  }

  override func tearDown() async throws {
    root.destroy()
    root = nil
    window.isHidden = true
    window = nil
    try? FileManager.default.removeItem(at: bundle)
  }

  /// One commit, then what the host does after each commit.
  private func commit(_ js: String, line: UInt = #line) throws {
    let runtime = try XCTUnwrap(root.runtime, line: line)
    let bytes = Array((js + "; __bn.commit();").utf8)
    bytes.withUnsafeBufferPointer { code in
      "test.js".withCString { url in
        _ = bake_jsi_eval_bundle(runtime, code.baseAddress, code.count, url, nil, 0)
      }
    }
    root.syncOverlayBackdrop()
    RunLoop.main.run(until: Date().addingTimeInterval(0.05))
  }

  /// UIKit shows and removes a view controller when it can, not at the call.
  private func wait(_ what: String, line: UInt = #line, until done: () -> Bool) {
    let end = Date().addingTimeInterval(5)
    while !done(), Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) }
    XCTAssertTrue(done(), what, line: line)
  }

  /// A commit that opens the modal. Returns when the modal is on the screen.
  private func commitAndShow(_ js: String, line: UInt = #line) throws {
    try commit(js, line: line)
    wait("the modal is on the screen", line: line) { root.presentedModalVC?.viewIfLoaded?.window === window }
  }

  private func view(_ id: String, line: UInt = #line) throws -> UIView {
    func find(_ parent: UIView) -> UIView? {
      if parent.accessibilityIdentifier == id { return parent }
      for child in parent.subviews {
        if let found = find(child) { return found }
      }
      return nil
    }
    let surfaces: [UIView?] = [root.presentedModalVC?.view, window]
    return try XCTUnwrap(surfaces.lazy.compactMap { $0.flatMap(find) }.first, id, line: line)
  }

  private func box(_ id: String, line: UInt = #line) throws -> CGRect {
    let view = try view(id, line: line)
    return view.convert(view.bounds, to: window)
  }

  private func isInModalWindow(_ id: String, line: UInt = #line) throws -> Bool {
    guard let surface = root.presentedModalVC?.view else { return false }
    return try view(id, line: line).isDescendant(of: surface)
  }

  func testTheModalAndTheOverlayAboveItHaveTheWindow() throws {
    try commitAndShow("open('modal')")
    let presented = try XCTUnwrap(root.presentedModalVC)
    XCTAssertEqual(try box("modal"), window.bounds, "the modal alone")
    try commit("open('upper')")
    XCTAssertTrue(root.presentedModalVC === presented, "the modal keeps its view controller")
    XCTAssertEqual(try box("modal"), window.bounds, "the modal")
    XCTAssertEqual(try box("upper"), window.bounds, "the overlay above it")
    XCTAssertEqual(try box("upper-button"), CGRect(x: 0, y: 796, width: 390, height: 48))
    XCTAssertTrue(try isInModalWindow("modal"))
    XCTAssertTrue(try isInModalWindow("upper"))
    let button = try view("upper-button")
    let surface = try XCTUnwrap(presented.viewIfLoaded)
    XCTAssertTrue(surface.hitTest(CGPoint(x: 195, y: 820), with: nil) === button, "a tap reaches the overlay's button")
    XCTAssertTrue(surface.accessibilityViewIsModal, "VoiceOver stays in the modal's window")
    XCTAssertFalse(try view("upper").accessibilityElementsHidden)
    XCTAssertFalse(try view("modal").accessibilityViewIsModal, "VoiceOver reaches the overlay above the modal")
  }

  func testTheModalKeepsTheWindowWhenTheOverlayAboveItCloses() throws {
    try commitAndShow("open('modal')")
    let presented = try XCTUnwrap(root.presentedModalVC)
    try commit("open('upper')")
    try commit("close('upper')")
    XCTAssertTrue(root.presentedModalVC === presented)
    XCTAssertEqual(try box("modal"), window.bounds)
    XCTAssertEqual(try box("modal-button"), CGRect(x: 0, y: 796, width: 390, height: 48))
  }

  func testOnlyTheOverlayAboveTheModalHasTheWindow() throws {
    try commitAndShow("open('lower'); open('modal'); open('upper')")
    XCTAssertEqual(try ["lower", "modal", "upper"].map { try box($0) }, [card, window.bounds, window.bounds])
    XCTAssertEqual(try ["lower", "modal", "upper"].map { try isInModalWindow($0) }, [false, true, true])
  }

  func testAFieldKeepsItsFocusAndTextWhenTheModalBelowItsOverlayCloses() throws {
    try commitAndShow("open('modal'); open('upper')")
    XCTAssertEqual(try box("upper"), window.bounds, "while the modal is open")
    let field = try XCTUnwrap(try view("field") as? BakeTextInput)
    XCTAssertTrue(field.becomeFirstResponder())
    field.insertText("half a wo")
    let start = try XCTUnwrap(field.position(from: field.beginningOfDocument, offset: 1))
    let end = try XCTUnwrap(field.position(from: start, offset: 3))
    field.selectedTextRange = field.textRange(from: start, to: end)
    var events: [String] = []
    field.setHandlers(onChange: nil, onFocus: { events.append("focus") }, onBlur: { events.append("blur") }, onSubmit: nil)
    try commit("close('modal')")
    XCTAssertNil(root.presentedModalVC)
    XCTAssertEqual(try box("upper"), card, "the overlay is back in the card")
    XCTAssertTrue(field.isFirstResponder, "the field has the focus")
    XCTAssertEqual(field.text, "half a wo")
    XCTAssertEqual(field.selectedTextRange.flatMap(field.text(in:)), "alf")
    XCTAssertEqual(events, [], "no focus event")
  }

  func testAnOverlayThatWasInTheModalsWindowGoesBackToItsParentWhenItCloses() throws {
    let parent = try XCTUnwrap(try view("upper").superview)
    try commitAndShow("open('modal'); open('upper')")
    try commit("__bn.attr(layers.upper, 'data-bake-level', '0')")
    XCTAssertEqual(try box("upper"), card, "lowered below the modal")
    XCTAssertTrue(try view("upper").bakeIsHoistedOverlay)
    try commit("close('upper')")
    XCTAssertTrue(try view("upper").superview === parent, "closed")
  }

  /// UIKit has no call that says what VoiceOver reaches. This checks what it decides by: the whole page with its
  /// bars is the presenter, the presented view is modal, and nothing of that is left on the page after closing.
  func testTheBarsAreBehindTheModalAndItsOverlayUntilTheModalCloses() throws {
    let page = UIViewController()
    let tabs = UITabBarController()
    let navigation = UINavigationController(rootViewController: page)
    tabs.viewControllers = [navigation]
    window.rootViewController = tabs
    page.view.addSubview(root)
    window.layoutIfNeeded()
    let bars: [UIView] = [navigation.navigationBar, tabs.tabBar]
    func marks() -> [Bool] {
      bars.flatMap { bar in
        sequence(first: bar) { $0.superview }.flatMap { [$0.accessibilityViewIsModal, $0.accessibilityElementsHidden] }
      }
    }
    let before = marks()

    try commitAndShow("open('modal'); open('upper')")
    let presented = try XCTUnwrap(root.presentedModalVC)
    let surface = try XCTUnwrap(presented.viewIfLoaded)
    XCTAssertTrue(surface.window === window)
    XCTAssertTrue(tabs.presentedViewController === presented, "the page with both bars is behind the modal")
    XCTAssertTrue(surface.accessibilityViewIsModal)
    for bar in bars { XCTAssertFalse(bar.isDescendant(of: surface)) }
    XCTAssertTrue(try isInModalWindow("upper"), "the overlay is in front of the bars too")

    try commit("close('modal')")
    wait("the modal is gone") { tabs.presentedViewController == nil && surface.window == nil }
    XCTAssertEqual(marks(), before, "the bars are as they were")
    XCTAssertFalse(try view("upper").accessibilityViewIsModal)
  }

  /// The page is new, so UIKit has not shown the modal yet when it closes.
  func testAModalThatClosesBeforeItIsShownDoesNotStay() throws {
    let page = UIViewController()
    window.rootViewController = page
    page.view.addSubview(root)
    window.layoutIfNeeded()
    try commit("open('modal'); open('upper')")
    let surface = try XCTUnwrap(root.presentedModalVC?.viewIfLoaded)
    try commit("close('modal')")
    wait("nothing stays above the page") { page.presentedViewController == nil && surface.window == nil }
    RunLoop.main.run(until: Date().addingTimeInterval(0.5))
    XCTAssertNil(page.presentedViewController, "and nothing comes later")
    XCTAssertNil(surface.window)
    XCTAssertEqual(try box("upper"), card)
  }

  func testAnOverlayWithoutAModalStaysInTheCard() throws {
    try commit("open('upper')")
    XCTAssertNil(root.presentedModalVC)
    XCTAssertEqual(try box("upper"), card)
    XCTAssertEqual(try box("upper-button"), CGRect(x: 45, y: 452, width: 300, height: 48))
  }
}
#endif
