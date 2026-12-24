#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import XCTest
@testable import BakeNativeKit

/// The keyboard height that a page reads while a `<Modal>` is open and closed. The keyboard covers the last
/// 336 points of an 844-point window. The Modal always has the window, the root often has a part of it.
@MainActor
final class KeyboardOverModalTests: XCTestCase {
  private var window: UIWindow!
  private var root: BakeNativeRootView!
  private var presenter: ModalPresenter!
  private let keyboard = CGRect(x: 0, y: 508, width: 390, height: 336)
  private var events: [String] = []

  private let filling = CGRect(x: 0, y: 0, width: 390, height: 844)
  private let endsAbove = CGRect(x: 45, y: 300, width: 300, height: 300)
  private let startsLower = CGRect(x: 45, y: 300, width: 300, height: 544)

  override func tearDown() async throws { unmount() }

  private func unmount() {
    root?.destroy()
    root = nil
    window?.isHidden = true
    window = nil
    presenter = nil
  }

  private func mount(_ frame: CGRect) {
    unmount()
    events = []
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = ModalPresenter()
    presenter = owner
    window.rootViewController = owner
    window.makeKeyAndVisible()
    root = BakeNativeRootView(frame: frame)
    root.ignoresSafeArea = true
    owner.serve(root)
    owner.view.addSubview(root)
    root.onJsLog = { [weak self] _, message in
      if message.hasPrefix("keyboard ") { self?.events.append(String(message.dropFirst("keyboard ".count))) }
    }
    let js = """
      const modal = __bn.create(9);
      __bn.attr(modal, 'data-bake-level', '1');
      __bn.attr(modal, 'aria-modal', 'true');
      __bn.insert(__bn.root(), modal, null);
      globalThis.open = () => { __bn.attr(modal, 'open', 'true'); __bn.showModal(modal); };
      globalThis.close = () => { __bn.attr(modal, 'open', null); __bn.hideOverlay(modal); };
      __bn.observeKeyboard(1, true);
      globalThis.__bnHostListeners['__bakeKeyboard'] = [() => {
        const keyboard = __bn.keyboardState();
        console.log('keyboard ' + keyboard.state + ' ' + Math.round(keyboard.height));
      }];
      __bn.commit();
    """
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: frame.size, deferHermes: false)
    window.layoutIfNeeded()
  }

  private func runUntil(_ done: () -> Bool) {
    let deadline = Date().addingTimeInterval(2)
    while !done() && Date() < deadline { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) }
  }

  /// One commit, then what the host does after each commit.
  private func commit(_ js: String, line: UInt = #line) throws {
    let runtime = try XCTUnwrap(root.runtime, line: line)
    let bytes = Array((js + "; __bn.commit();").utf8)
    bytes.withUnsafeBufferPointer { code in
      "test.js".withCString { url in
        _ = runtime.use { js in bake_jsi_eval_bundle(js, code.baseAddress, code.count, url, nil, 0) }
      }
    }
    root.syncOverlayBackdrop()
  }

  private func openModal(line: UInt = #line) throws {
    try commit("open()", line: line)
    runUntil { root.presentedModalVC?.viewIfLoaded?.window != nil }
    XCTAssertEqual(root.presentedModalVC?.view.bounds.size, window.bounds.size, "the Modal has the window", line: line)
  }

  private func height(line: UInt = #line) throws -> Double {
    try XCTUnwrap(root.invokeKeyboardModuleForTesting("getHeight") as? NSNumber, line: line).doubleValue
  }

  func testWithoutAModalTheHeightIsTheCoveredPartOfTheRoot() throws {
    for (frame, covered) in [(filling, 336.0), (endsAbove, 92), (startsLower, 336)] {
      mount(frame)
      root.handleKeyboardFrameChange(kbScreenRect: keyboard, duration: 0)
      XCTAssertEqual(try height(), covered, accuracy: 0.5, "\(frame)")
    }
  }

  func testWithAModalTheHeightIsTheCoveredPartOfTheWindow() throws {
    for frame in [filling, endsAbove, startsLower] {
      mount(frame)
      try openModal()
      root.handleKeyboardFrameChange(kbScreenRect: keyboard, duration: 0)
      XCTAssertEqual(try height(), 336, accuracy: 0.5, "\(frame)")
    }
  }

  func testAModalThatOpensAndClosesUnderTheKeyboardReportsTheNewHeightOnce() throws {
    mount(endsAbove)
    root.handleKeyboardFrameChange(kbScreenRect: keyboard, duration: 0)
    runUntil { events.last == "didShow 92" }
    events = []
    try openModal()
    runUntil { !events.isEmpty }
    XCTAssertEqual(events, ["didShow 336"], "opened")
    XCTAssertEqual(try height(), 336, accuracy: 0.5)
    events = []
    try commit("close()")
    runUntil { !events.isEmpty }
    XCTAssertEqual(events, ["didShow 92"], "closed")
    XCTAssertEqual(try height(), 92, accuracy: 0.5)
  }

  func testAModalThatTheHostAppDismissesFirstReportsTheNewHeightWhenItCloses() throws {
    mount(endsAbove)
    try openModal()
    root.handleKeyboardFrameChange(kbScreenRect: keyboard, duration: 0)
    runUntil { events.last == "didShow 336" }
    events = []
    let presented = try XCTUnwrap(root.presentedModalVC)
    presenter.finishesTransitions = false
    presented.dismiss(animated: true)
    XCTAssertTrue(presented.isBeingDismissed, "the page closes it while UIKit still does")
    try commit("close()")
    XCTAssertNil(root.presentedModalVC)
    runUntil { !events.isEmpty }
    XCTAssertEqual(events, ["didShow 92"])
    XCTAssertEqual(try height(), 92, accuracy: 0.5)
    presenter.finishTransition()
    RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    XCTAssertEqual(events, ["didShow 92"], "the end of the dismissal adds nothing")
  }

  func testAModalOverARootWithTheSameCoveredPartReportsNothing() throws {
    mount(startsLower)
    root.handleKeyboardFrameChange(kbScreenRect: keyboard, duration: 0)
    runUntil { events.last == "didShow 336" }
    events = []
    try openModal()
    try commit("close()")
    runUntil { root.presentedModalVC == nil && window.rootViewController?.presentedViewController == nil }
    RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    XCTAssertEqual(events, [])
  }

  func testAModalThatOpensAfterTheKeyboardWentReportsNothing() throws {
    mount(endsAbove)
    root.handleKeyboardFrameChange(kbScreenRect: keyboard, duration: 0)
    root.handleKeyboardWillHide()
    runUntil { events.last == "didHide 0" }
    events = []
    try openModal()
    RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    XCTAssertEqual(events, [])
    XCTAssertEqual(try height(), 0)
  }
}
#endif
