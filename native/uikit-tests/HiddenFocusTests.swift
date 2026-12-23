#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import XCTest
@testable import BakeNativeKit

/// The focus event of a field takes the field's row out of the window (#638). UIKit is still inside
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
  /// both cases, and core's JavaScript keeps it from the app for a removed field, as Chromium does (FocusPageTests).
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

  /// UIKit alone, for the choice of a fix: does the editor blur when it is told to, at each of these times?
  func testProbeWhereAnExplicitResignBlurs() async throws {
    for kind in Editor.allCases {
      for when in ["before the removal", "after the removal", "one turn later"] {
        log = []
        let editor = try mount(kind) { [unowned self] page, row, editor in
          if when == "before the removal" { self.log.append("# resigned: \(editor.resignFirstResponder())") }
          self.host.removeChild(parent: page, child: row)
          if when == "after the removal" { self.log.append("# resigned: \(editor.resignFirstResponder())") }
          if when == "one turn later" {
            DispatchQueue.main.async {
              self.log.append("# first: \(editor.isFirstResponder), resigned: \(editor.resignFirstResponder())")
            }
          }
        }
        _ = editor.becomeFirstResponder()
        await turns()
        print("HiddenFocus probe | \(kind) | \(when) | \(log) | first at the end: \(editor.isFirstResponder)")
        leave(editor)
      }
    }
  }

  /// The whole way: Hermes, the core and the host. The focus event hides the row and commits.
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
        // Before #638 the page answered a report with a command.
        if (__bn.focusReport) __bn.focusReport(field, type === "focus");
        else if (type === "focus") __bn.focus(field);
        else __bn.blur(field);
        if (type === "focus") {
          __bn.style(row, 0, 3, 0); // display: none
          __bn.commit();
          console.log("committed");
        }
        return 0;
      };
      __bn.commit();
    """
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 40, width: 200, height: 300))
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

  /// As a press that hides the row of a field with the focus. A renderer takes no event in the middle of
  /// its commit, so the blur must come after `commit()` has returned to JavaScript.
  func testABlurThatACommitCausesArrivesAfterTheCommit() async throws {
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
        if (key === fieldKey && (type === "focus" || type === "blur")) console.log("event:" + type);
        return 0;
      };
      globalThis.__bnHostEvent = function(name) {
        if (name !== "hideRow") return;
        __bn.style(row, 0, 3, 0); // display: none
        console.log("event:commit starts");
        __bn.commit();
        console.log("event:commit ends");
      };
      __bn.commit();
    """
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 40, width: 200, height: 300))
    try XCTUnwrap(window.rootViewController?.view).addSubview(root)
    defer { root.destroy() }
    var logs: [String] = []
    root.onJsLog = { _, message in logs.append(message) }
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    root.layoutIfNeeded()
    let field = try XCTUnwrap(editor(in: root), "no field in the root, log: \(logs)")
    XCTAssertTrue(field.becomeFirstResponder())
    await turns()
    root.sendEvent("hideRow")
    await turns()
    XCTAssertEqual(
      logs.filter { $0.hasPrefix("event:") },
      ["event:focus", "event:commit starts", "event:commit ends", "event:blur"]
    )
    XCTAssertFalse(field.isFirstResponder)
  }

  private func editor(in view: UIView) -> UIView? {
    if view is BakeTextInput { return view }
    for child in view.subviews { if let found = editor(in: child) { return found } }
    return nil
  }
}
#endif
