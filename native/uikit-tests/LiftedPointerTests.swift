#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

@MainActor
final class LiftedPointerTests: XCTestCase {
  private final class Touch: UITouch {
    let hit: UIView
    init(_ hit: UIView) { self.hit = hit }
    override var view: UIView? { hit }
    override var type: UITouch.TouchType { .direct }
    override func location(in view: UIView?) -> CGPoint { hit.convert(CGPoint(x: 16, y: 16), to: view) }
  }

  private var window: UIWindow!
  private var root: BakeNativeRootView!
  private var events: [String] = []

  override func tearDown() async throws {
    root?.destroy()
    root = nil
    window?.isHidden = true
    window = nil
  }

  private func mount(toggle: Bool = false, pointer: Bool = false) throws -> (UIView, UIView, UIView) {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    root = BakeNativeRootView(frame: CGRect(x: 30, y: 120, width: 250, height: 300))
    try XCTUnwrap(window.rootViewController).view.addSubview(root)
    let page = """
      var b = __bn, card = b.create(0), row = b.create(0), badge = b.create(\(toggle ? 6 : 0));
      b.attr(card, "id", "card"); b.attr(row, "id", "row"); b.attr(badge, "id", "badge");
      b.stylesheet("body { margin:0 } #card { position:relative; width:200px; height:140px } " +
        "#row { width:160px; height:100px } #badge { position:relative; width:64px; height:48px }");
      b.handlers(row, \(BAKE_HANDLER_PRESS));
      if (\(pointer)) b.handlers(card, \(BAKE_HANDLER_POINTER));
      b.insert(row, badge, null); b.insert(card, row, null); b.insert(b.root(), card, null);
      b.commit();
      """
    root.loadBundle(baked: nil, bundle: Data(page.utf8), initialSize: root.bounds.size, deferHermes: false)
    window.layoutIfNeeded()
    let doc = try XCTUnwrap(root.core)
    func view(_ id: String) throws -> UIView {
      bakeMountedView(try XCTUnwrap(bake_native_doc_view_by_id(doc, id, id.utf8.count)))
    }
    let badge = try view("badge"), row = try view("row"), card = try view("card")
    XCTAssertTrue(badge.superview === card && row.superview === card, "SETUP: badge lifted over row")
    root.host.onDispatchEvent = { [weak self] _, type, _, _ in self?.events.append(type) }
    root.host.onDispatchEventFlags = { [weak self] _, type, _, _ in
      self?.events.append(type)
      return 0
    }
    return (card, row, badge)
  }

  private func taps(_ view: UIView) -> [BakeNativeTapGesture] {
    (view.gestureRecognizers ?? []).compactMap { $0 as? BakeNativeTapGesture }
  }

  func testAddingAPointerHandlerDuringATouchKeepsThePress() throws {
    let (_, row, badge) = try mount()
    let tap = try XCTUnwrap(taps(badge).first)
    let finger = Touch(badge)
    tap.touchesBegan([finger], with: UIEvent())
    let node = try XCTUnwrap(root.host.findNode(for: row))
    bake_native_node_set_handlers(node, UInt32(BAKE_HANDLER_PRESS | BAKE_HANDLER_POINTER))
    bake_native_doc_commit_current(try XCTUnwrap(root.core), nil)
    XCTAssertTrue(badge.bakeHasPointerHandler, "SETUP: the new mask reached the badge")
    let active = try XCTUnwrap(taps(badge).first)
    active.touchesEnded([finger], with: UIEvent())
    XCTAssertTrue(active === tap, "only the recognizer that saw the down can finish the tap")
    XCTAssertEqual(taps(badge).count, 1)
    // UIKit does not run target actions for synthetic touches. Drive the surviving action once.
    if active === tap { active.invoke() }
    XCTAssertEqual(events, ["press"])
  }

  func testOnePointerStreamForTheCardAndOnePressForTheRow() throws {
    let (card, _, badge) = try mount(pointer: true)
    let finger = Touch(badge)
    let pointers = [card, badge].flatMap { $0.gestureRecognizers ?? [] }.compactMap { $0 as? BakePointerRecognizer }
    for pointer in pointers { pointer.touchesBegan([finger], with: UIEvent()) }
    for pointer in pointers { pointer.touchesEnded([finger], with: UIEvent()) }
    for tap in taps(badge) { tap.invoke() }
    XCTAssertEqual(events, ["pointerdown", "pointerup", "press"])
  }

  func testALiftedSwitchTogglesAndPressesItsRowOnce() throws {
    let (_, _, badge) = try mount(toggle: true)
    let toggle = try XCTUnwrap(badge.subviews.compactMap { $0 as? UISwitch }.first)
    XCTAssertFalse(toggle.isOn)
    // Drive both paths that can send the row a press from a single switch activation.
    toggle.setOn(true, animated: false)
    toggle.sendActions(for: .valueChanged)
    for tap in taps(badge) { tap.invoke() }
    XCTAssertTrue(toggle.isOn)
    XCTAssertEqual(events, ["press", "input", "change"])
  }
}
#endif
