#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import XCTest
@testable import BakeNativeKit

/// The focus event of a field takes the field's row out of the window (#784). UIKit is still inside
/// `becomeFirstResponder` then. The app must hear one focus and one blur, and the field must not stay
/// the first responder.
@MainActor final class HiddenFocusTests: XCTestCase {
  private enum Editor: String, CaseIterable { case field, area }
  private var window: UIWindow!
  private let host = BakeUIKitHost()
  private var log: [String] = []

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 300, height: 400))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    log = []
  }

  override func tearDown() async throws {
    window.isHidden = true
    window = nil
  }

  /// A row with an editor in the window. `onFocus` runs in the editor's focus event.
  private func mount(_ kind: Editor, onFocus: @escaping @MainActor (UIView, UIView, UIView) -> Void) throws -> UIView {
    let page = try XCTUnwrap(window.rootViewController?.view)
    let row = BakeView(frame: CGRect(x: 0, y: 40, width: 200, height: 60))
    host.insertChild(parent: page, child: row, index: 0)
    let frame = CGRect(x: 0, y: 0, width: 200, height: 60)
    let editor: UIView
    switch kind {
    case .field:
      let field = BakeTextInput(frame: frame)
      field.setHandlers(
        onChange: nil,
        onFocus: { [unowned self, unowned field] in
          self.log.append("focus")
          onFocus(page, row, field)
        },
        onBlur: { [unowned self] in self.log.append("blur") },
        onSubmit: nil
      )
      editor = field
    case .area:
      let area = BakeTextArea()
      area.frame = frame
      area.setHandlers(
        onChange: nil,
        onFocus: { [unowned self, unowned area] in
          self.log.append("focus")
          onFocus(page, row, area)
        },
        onBlur: { [unowned self] in self.log.append("blur") }
      )
      editor = area
    }
    host.insertChild(parent: row, child: editor, index: 0)
    return editor
  }

  /// The next case starts with no first responder.
  private func leave(_ editor: UIView) {
    _ = editor.resignFirstResponder()
    window.rootViewController?.view.subviews.forEach { $0.removeFromSuperview() }
  }

  private func turns() async {
    for _ in 0..<3 { await drainMainQueue() }
  }

  private func check(_ kind: Editor, _ editor: UIView, line: UInt = #line) {
    let events = log.filter { !$0.hasPrefix("#") }
    XCTAssertEqual(events, ["focus", "blur"], "\(kind): \(log)", line: line)
    XCTAssertFalse(editor.isFirstResponder, "\(kind): \(log)", line: line)
  }

  /// What the host reports when the focus event hides the row: the core then takes the row's view out of the page.
  /// The host makes the same call when the app removes the row and cannot tell the two apart. It reports the blur in
  /// both cases, and core's JavaScript keeps it from the app for a removed field, as Chromium does (`commit-reports.test.ts`).
  func testARowThatTheCoreTakesOutInTheFocusEventReportsABlur() async throws {
    for kind in Editor.allCases {
      log = []
      let editor = try mount(kind) { [unowned self] page, row, editor in
        self.log.append("# first in the event: \(editor.isFirstResponder)")
        self.host.removeChild(parent: page, child: row)
        self.log.append("# first after the removal: \(editor.isFirstResponder)")
      }
      let took = editor.becomeFirstResponder()
      log.append("# became first: \(took), first after the call: \(editor.isFirstResponder)")
      await turns()
      log.append("# first two turns later: \(editor.isFirstResponder)")
      check(kind, editor)
      leave(editor)
    }
  }

  /// The control: the same removal one turn after the focus event.
  func testARowThatTheCoreTakesOutAfterTheFocusEventReportsABlur() async throws {
    for kind in Editor.allCases {
      log = []
      let editor = try mount(kind) { [unowned self] page, row, _ in
        DispatchQueue.main.async { self.host.removeChild(parent: page, child: row) }
      }
      XCTAssertTrue(editor.becomeFirstResponder())
      await turns()
      check(kind, editor)
      leave(editor)
    }
  }

  /// Another row that goes in the focus event takes nothing from the field, and a field that has already passed
  /// the focus on is not blurred twice.
  func testOnlyTheFieldThatHasTheFocusIsBlurred() async throws {
    for kind in Editor.allCases {
      log = []
      let other = BakeView(frame: CGRect(x: 0, y: 120, width: 200, height: 60))
      let next = BakeTextInput(frame: CGRect(x: 0, y: 0, width: 200, height: 60))
      let first = try mount(kind) { [unowned self] page, _, _ in self.host.removeChild(parent: page, child: other) }
      let page = try XCTUnwrap(window.rootViewController?.view)
      host.insertChild(parent: page, child: other, index: 1)
      XCTAssertTrue(first.becomeFirstResponder())
      await turns()
      XCTAssertTrue(first.isFirstResponder, "\(kind): \(log)")
      XCTAssertEqual(log, ["focus"], "\(kind)")
      leave(first)

      log = []
      let passing = try mount(kind) { [unowned self] page, row, _ in
        _ = next.becomeFirstResponder()
        self.host.removeChild(parent: page, child: row)
      }
      host.insertChild(parent: page, child: next, index: 1)
      _ = passing.becomeFirstResponder()
      await turns()
      XCTAssertTrue(next.isFirstResponder, "\(kind): \(log)")
      XCTAssertEqual(log, ["focus", "blur"], "\(kind)")
      leave(next)
    }
  }

  /// A row that moves in the focus event stays in the window, so its field keeps the focus.
  func testARowThatMovesInTheFocusEventKeepsTheFocus() async throws {
    for kind in Editor.allCases {
      log = []
      let page = try XCTUnwrap(window.rootViewController?.view)
      let editor = try mount(kind) { [unowned self] page, row, _ in
        self.host.insertChild(parent: page, child: row, index: 1)
      }
      host.insertChild(parent: page, child: BakeView(frame: .zero), index: 1)
      XCTAssertTrue(editor.becomeFirstResponder())
      await turns()
      XCTAssertTrue(editor.isFirstResponder, "\(kind): \(log)")
      XCTAssertEqual(log, ["focus"], "\(kind)")
      leave(editor)
    }
  }

  /// The whole way: Hermes, the core and the host. The focus event hides the row and commits.
  /// The page talks to the core below `commit-reports.js`, so this shows the order of the host: its blur comes inside
  /// the commit. The app hears it after the commit (`tests/e2e/scenarios/keyed-move/tap.e2e.ts`).
  func testARowHiddenByTheAppInTheFocusEventReportsTheBlurToJs() async throws {
    let js = """
      var root = __bn.root();
      var row = __bn.create(0);
      __bn.style(row, 3, 200, 0);
      __bn.style(row, 4, 60, 0);
      var field = __bn.create(5); // TextInput
      __bn.style(field, 3, 200, 0);
      __bn.style(field, 4, 40, 0);
      __bn.handlers(field, \(BAKE_HANDLER_FOCUS | BAKE_HANDLER_BLUR));
      __bn.insert(row, field, null);
      __bn.insert(root, row, null);
      var fieldKey = __bn.key(field);
      globalThis.__bnDispatch = function(key, type) {
        if (key !== fieldKey || (type !== "focus" && type !== "blur")) return 0;
        console.log("event:" + type);
        __bn.focusReport(field, type === "focus");
        if (type === "focus") {
          __bn.style(row, 0, 3, 0); // display: none
          __bn.commit();
          console.log("committed");
        }
        return 0;
      };
      __bn.commit();
    """
    let root = BakeNativeRootView(frame: CGRect(x: 30, y: 40, width: 200, height: 300))
    try XCTUnwrap(window.rootViewController?.view).addSubview(root)
    defer { root.destroy() }
    var logs: [String] = []
    root.onJsLog = { _, message in logs.append(message) }
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    root.layoutIfNeeded()
    let field = try XCTUnwrap(editor(in: root), "no field in the root, log: \(logs)")
    _ = field.becomeFirstResponder()
    await turns()
    XCTAssertNil(field.window, "the row stays in the window: \(logs)")
    XCTAssertEqual(logs.filter { $0.hasPrefix("event:") }, ["event:focus", "event:blur"], "\(logs)")
    XCTAssertFalse(field.isFirstResponder, "\(logs)")
  }

  private func editor(in view: UIView) -> UIView? {
    if view is BakeTextInput { return view }
    for child in view.subviews { if let found = editor(in: child) { return found } }
    return nil
  }
}
#endif
