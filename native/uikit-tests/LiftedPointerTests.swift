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
  private var nativePressPayloads: [Double] = []

  override func tearDown() async throws {
    root?.destroy()
    root = nil
    window?.isHidden = true
    window = nil
  }

  private func mount(toggle: Bool = false, pointer: Bool = false, throughJS: Bool = false) throws -> (UIView, UIView, UIView) {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    root = BakeNativeRootView(frame: CGRect(x: 30, y: 120, width: 250, height: 300))
    try XCTUnwrap(window.rootViewController).view.addSubview(root)
    root.registerModule("Heard") { [weak self] _, args in
      if let result = args.first as? String { self?.events.append(result) }
      return ""
    }
    let page = """
      var b = __bn, card = b.create(0), row = b.create(0), badge = b.create(\(toggle ? 6 : 0));
      b.attr(card, "id", "card"); b.attr(row, "id", "row"); b.attr(badge, "id", "badge");
      b.stylesheet("body { margin:0 } #card { position:relative; width:200px; height:140px } " +
        "#row { width:160px; height:100px } #badge { position:relative; width:64px; height:48px }");
      b.handlers(row, \(BAKE_HANDLER_PRESS));
      if (\(pointer)) b.handlers(card, \(BAKE_HANDLER_POINTER));
      b.insert(row, badge, null); b.insert(card, row, null); b.insert(b.root(), card, null);
      globalThis.__bnDispatch = function(key, type, value) {
        if (type === "press") {
          var who = key === b.key(badge) ? "badge" : key === b.key(row) ? "row" : "other";
          b.invokeModule("Heard", "record", [who + ":" + value]);
        }
        return 0;
      };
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
    if throughJS {
      let forward = root.host.onDispatchEvent
      root.host.onDispatchEvent = { [weak self] node, type, payload, extra in
        if type == "press" { self?.nativePressPayloads.append(payload) }
        forward?(node, type, payload, extra)
      }
      return (card, row, badge)
    }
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
    try changeListenersDuringTouch(ownPress: false)
  }

  func testAddingAnOwnClickDuringATouchFinishesTheBorrowedPress() throws {
    try changeListenersDuringTouch(ownPress: true)
  }

  private func changeListenersDuringTouch(ownPress: Bool) throws {
    let (_, row, badge) = try mount(throughJS: true)
    root.touchStream.clock = { 1000 }
    let tap = try XCTUnwrap(taps(badge).first)
    let finger = Touch(badge)
    let observer = try XCTUnwrap(BakeActivePressGesture.nearest(to: badge))
    XCTAssertTrue(observer.gestureRecognizer(observer, shouldReceive: finger))
    observer.touchesBegan([finger], with: UIEvent())
    XCTAssertEqual(root.touchStream.relayPayload, -1001)
    tap.touchesBegan([finger], with: UIEvent())
    let node = try XCTUnwrap(root.host.findNode(for: row))
    bake_native_node_set_handlers(node, UInt32(BAKE_HANDLER_PRESS | BAKE_HANDLER_POINTER))
    if ownPress {
      bake_native_node_set_handlers(try XCTUnwrap(root.host.findNode(for: badge)), UInt32(BAKE_HANDLER_PRESS))
    }
    bake_native_doc_commit_current(try XCTUnwrap(root.core), nil)
    XCTAssertTrue(badge.bakeHasPointerHandler, "SETUP: the new mask reached the badge")
    let active = try XCTUnwrap(taps(badge).first)
    root.touchStream.clock = { 1040 }
    active.touchesEnded([finger], with: UIEvent())
    observer.touchesEnded([finger], with: UIEvent())
    XCTAssertFalse(root.touchStream.touching)
    XCTAssertTrue(active === tap, "only the recognizer that saw the down can finish the tap")
    XCTAssertEqual(taps(badge).count, 1)
    // UIKit does not run target actions for synthetic touches. Drive the surviving action once.
    if active === tap { active.invoke() }
    active.reset()
    observer.reset()
    XCTAssertEqual(nativePressPayloads, [-1001])
    XCTAssertEqual(events, ["badge:0"], "JS receives a single ordinary press through JSI")
    XCTAssertEqual(taps(badge).count, 1)
    XCTAssertEqual(badge.accessibilityActivate(), ownPress)
    if ownPress {
      XCTAssertEqual(nativePressPayloads, [-1001, 0])
      XCTAssertEqual(events, ["badge:0", "badge:0"])
    }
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
