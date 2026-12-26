#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

@MainActor
final class KeyboardAvoidanceTests: XCTestCase {
  private let screen = CGRect(x: 0, y: 0, width: 390, height: 844)
  private let keyboard = CGRect(x: 0, y: 844 - 336, width: 390, height: 336)

  private func makeRoot(contentHeight: CGFloat) -> (UIWindow, BakeNativeRootView) {
    let window = UIWindow(frame: screen)
    let vc = UIViewController()
    let root = BakeNativeRootView(frame: screen)
    root.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    vc.view.addSubview(root)
    window.rootViewController = vc
    window.makeKeyAndVisible()
    vc.view.layoutIfNeeded()
    root.frame = vc.view.bounds
    root.layoutIfNeeded()
    XCTAssertEqual(root.frame, screen)
    let sv = root.pageScrollView
    root.pageContentView.frame = CGRect(x: 0, y: 0, width: sv.bounds.width, height: contentHeight)
    sv.contentSize = CGSize(width: sv.bounds.width, height: contentHeight)
    return (window, root)
  }

  private func field(_ root: BakeNativeRootView, y: CGFloat, in parent: UIView? = nil) -> BakeTextInput {
    let tf = BakeTextInput(frame: CGRect(x: 16, y: y, width: 358, height: 40))
    (parent ?? root.pageContentView).addSubview(tf)
    return tf
  }

  private func postKeyboard(_ frame: CGRect) {
    NotificationCenter.default.post(
      name: UIResponder.keyboardWillChangeFrameNotification,
      object: nil,
      userInfo: [
        UIResponder.keyboardFrameEndUserInfoKey: NSValue(cgRect: frame),
        UIResponder.keyboardAnimationDurationUserInfoKey: 0.0,
      ]
    )
  }

  func testDraggingAnOverlayFormKeepsEditingButDraggingThePageDismisses() {
    let (window, root) = makeRoot(contentHeight: 1200)
    defer { window.isHidden = true }
    let overlay = UIView(frame: screen)
    overlay.bakeIsHoistedOverlay = true
    let form = BakeScrollView(frame: screen)
    overlay.addSubview(form)
    window.addSubview(overlay)
    let input = field(root, y: 40, in: form)
    XCTAssertTrue(input.becomeFirstResponder())
    _ = form.gestureRecognizerShouldBegin(form.panGestureRecognizer)
    form.scrollViewWillBeginDragging(form)
    XCTAssertTrue(input.isFirstResponder)

    root.pageContentView.addSubview(form)
    XCTAssertTrue(input.becomeFirstResponder())
    _ = form.gestureRecognizerShouldBegin(form.panGestureRecognizer)
    form.scrollViewWillBeginDragging(form)
    XCTAssertFalse(input.isFirstResponder)
  }

  func testFocusedRemovalDefersKeyboardNotificationsAndHostEventsUntilAfterPatch() {
    final class Field: UITextField {
      var onRemoval: (() -> Void)?
      override func willMove(toSuperview newSuperview: UIView?) {
        if newSuperview == nil { onRemoval?() }
        super.willMove(toSuperview: newSuperview)
      }
    }
    let (window, root) = makeRoot(contentHeight: 900)
    defer { window.isHidden = true }
    let parent = root.pageContentView
    let field = Field(frame: CGRect(x: 0, y: 0, width: 150, height: 44))
    parent.addSubview(field)
    XCTAssertTrue(field.becomeFirstResponder())
    postKeyboard(keyboard)
    let initial = root.keyboardOverlap
    XCTAssertGreaterThan(initial, 0)
    let pending = root.pendingHostEvents.map { $0.0 }
    var depth = 0
    var deliveredAt: [Int] = []
    field.onRemoval = { [weak root] in
      guard let root else { return }
      XCTAssertTrue(root.host.applyingPatch)
      NotificationCenter.default.post(name: UIResponder.keyboardWillHideNotification, object: nil)
      root.sendEvent("removal")
      root.host.afterPatch { deliveredAt.append(depth) }
      XCTAssertEqual(root.keyboardOverlap, initial)
      XCTAssertEqual(root.pendingHostEvents.map { $0.0 }, pending)
    }
    let table = root.host.nativeHost.makeVTable()
    depth += 1
    table.remove_child?(table.ctx, Unmanaged.passUnretained(parent).toOpaque(),
                        Unmanaged.passUnretained(field).toOpaque())
    depth -= 1
    field.onRemoval = nil
    root.host.flushPendingListUpdates()
    XCTAssertEqual(deliveredAt, [0])
    XCTAssertEqual(root.keyboardOverlap, 0)
    XCTAssertTrue(root.pendingHostEvents.contains { $0.0 == "removal" })
  }

  private func screenMaxY(_ v: UIView) -> CGFloat {
    v.convert(v.bounds, to: nil).maxY
  }

  func testFieldTransferKeepsFirstResponderUntilTheNextFieldTakesIt() async throws {
    let (window, root) = makeRoot(contentHeight: 900)
    defer { window.isHidden = true }
    let zip = field(root, y: 400)
    let notes = field(root, y: 480)
    let host = BakeUIKitHost()
    let callbacks = host.nativeHost.makeVTable()
    defer { withExtendedLifetime(host) {} }
    let focus = try XCTUnwrap(callbacks.set_focus)
    let zipPtr = Unmanaged.passUnretained(zip).toOpaque()
    let notesPtr = Unmanaged.passUnretained(notes).toOpaque()
    XCTAssertTrue(zip.becomeFirstResponder())
    focus(callbacks.ctx, zipPtr, 0)
    XCTAssertTrue(zip.isFirstResponder, "a synchronous blur would start dismissing the keyboard")
    focus(callbacks.ctx, notesPtr, 1)
    await drainMainQueue()
    XCTAssertTrue(notes.isFirstResponder)
    focus(callbacks.ctx, notesPtr, 0)
    await drainMainQueue()
    XCTAssertFalse(notes.isFirstResponder, "a blur without a replacement still dismisses")
  }

  /// The core asks for the focus without the keyboard (2) when a layer gives it back. A field takes it like any other.
  func testAFocusWithoutTheKeyboardIsAFocus() async throws {
    let (window, root) = makeRoot(contentHeight: 900)
    defer { window.isHidden = true }
    let notes = field(root, y: 480)
    let host = BakeUIKitHost()
    let callbacks = host.nativeHost.makeVTable()
    defer { withExtendedLifetime(host) {} }
    let focus = try XCTUnwrap(callbacks.set_focus)
    let ptr = Unmanaged.passUnretained(notes).toOpaque()
    XCTAssertFalse(notes.isFirstResponder, "SETUP")
    focus(callbacks.ctx, ptr, 2)
    await drainMainQueue()
    XCTAssertTrue(notes.isFirstResponder)
    // The app calls `focus()` again (3). The field has the focus already, so the app hears nothing new.
    var events: [String] = []
    notes.setHandlers(onChange: nil, onFocus: { events.append("focus") }, onBlur: { events.append("blur") }, onSubmit: nil)
    focus(callbacks.ctx, ptr, 3)
    await drainMainQueue()
    XCTAssertTrue(notes.isFirstResponder)
    XCTAssertEqual(events, [])
  }

  func testReopeningKeyboardScrollsIntoNewPaddingBeforeTheNextLayoutPass() throws {
    let host = BakeUIKitHost()
    let callbacks = host.nativeHost.makeVTable()
    defer { withExtendedLifetime(host) {} }
    let scrollTo = try XCTUnwrap(callbacks.set_scroll_to)
    let scroll = BakeScrollView(frame: screen)
    let content = UIView(frame: CGRect(x: 0, y: 0, width: 390, height: 990))
    scroll.addSubview(content)
    let ptr = Unmanaged.passUnretained(scroll).toOpaque()
    for _ in 0..<2 {
      scroll.markContentSizeDirty()
      scroll.layoutIfNeeded()
      XCTAssertEqual(scroll.contentSize.height, 990)
      content.frame.size.height += keyboard.height
      scroll.markContentSizeDirty()
      scrollTo(callbacks.ctx, ptr, 0, 336, 0)
      XCTAssertEqual(scroll.contentOffset.y, 336, "the old content size would clamp the offset to 146")
      scrollTo(callbacks.ctx, ptr, 0, 0, 0)
      content.frame.size.height -= keyboard.height
    }
  }

  func testKeyboardLeavesPageScrollAndInsetsUnchanged() throws {
    let (window, root) = makeRoot(contentHeight: 1400)
    defer { window.isHidden = true }
    let tf = field(root, y: 760)
    let offset = root.pageScrollView.contentOffset
    let inset = root.pageScrollView.contentInset
    XCTAssertTrue(tf.becomeFirstResponder())
    postKeyboard(keyboard)
    window.layoutIfNeeded()
    XCTAssertEqual(root.keyboardOverlap, keyboard.height)
    XCTAssertEqual(root.pageScrollView.contentOffset, offset)
    XCTAssertEqual(root.pageScrollView.contentInset, inset)
    root.destroy()
  }

  func testFocusTransferWithKeyboardOpenDoesNotScroll() throws {
    let (window, root) = makeRoot(contentHeight: 2000)
    defer { window.isHidden = true }
    let first = field(root, y: 200)
    let second = field(root, y: 1300)
    XCTAssertTrue(first.becomeFirstResponder())
    postKeyboard(keyboard)
    window.layoutIfNeeded()
    XCTAssertEqual(root.keyboardOverlap, keyboard.height)
    let offset = root.pageScrollView.contentOffset
    XCTAssertTrue(second.becomeFirstResponder())
    window.layoutIfNeeded()
    XCTAssertTrue(second.isFirstResponder)
    XCTAssertEqual(root.pageScrollView.contentOffset, offset)
    root.destroy()
  }

  func testFixedComposerStaysAtTheBottom() throws {
    let (window, root) = makeRoot(contentHeight: 844)
    defer { window.isHidden = true }
    let viewportH = root.pageScrollView.bounds.height
    root.pageContentView.frame.size.height = viewportH
    root.pageScrollView.contentSize.height = viewportH
    let composer = UIView(frame: CGRect(x: 0, y: viewportH - 90, width: 390, height: 90))
    composer.bakeIsFixedPosition = true
    root.pageContentView.addSubview(composer)
    let tf = field(root, y: 12, in: composer)
    XCTAssertTrue(tf.becomeFirstResponder())
    // Zero-duration notifications finish synchronously. Flush layout before measuring each state.
    postKeyboard(keyboard)
    window.layoutIfNeeded()
    XCTAssertEqual(root.keyboardOverlap, keyboard.height)
    XCTAssertEqual(screenMaxY(composer), 844, accuracy: 0.5)

    NotificationCenter.default.post(name: UIResponder.keyboardWillHideNotification, object: nil)
    window.layoutIfNeeded()
    XCTAssertEqual(root.keyboardOverlap, 0)
    XCTAssertEqual(screenMaxY(composer), 844, accuracy: 0.5, "the box is back at the bottom once the keyboard is down")
    root.destroy()
  }

  private func observeKeyboard(_ root: BakeNativeRootView) -> () -> [String] {
    let js = """
      __bn.observeKeyboard(1, true);
      __bn.observeKeyboard(2, true);
      globalThis.__bnHostListeners["__bakeKeyboard"] = [function() {
        console.log("phase=" + __bn.keyboardState().state);
      }];
    """
    var phases: [String] = []
    root.onJsLog = { _, message in
      if message.hasPrefix("phase=") { phases.append(String(message.dropFirst("phase=".count))) }
    }
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: screen.size, deferHermes: false)
    return { phases }
  }

  private func waitForPhase(_ phase: String, in phases: () -> [String], file: StaticString = #filePath, line: UInt = #line) {
    let deadline = Date().addingTimeInterval(2)
    while phases().last != phase && Date() < deadline {
      RunLoop.main.run(until: min(deadline, Date().addingTimeInterval(0.01)))
    }
    XCTAssertEqual(phases().last, phase, "keyboard phases: \(phases())", file: file, line: line)
  }

  /// One keyboard show or hide is one start/end pair for JS (`useKeyboardHandler`'s onStart /
  /// onEnd), as on Android and the web: iOS posts keyboardWillChangeFrame and keyboardWillShow
  /// (or keyboardWillHide) for the same transition, and reposts an unchanged frame when focus
  /// moves between fields; neither may restart the transition or report another phase.
  func testOneShowAndOneHideReportOnePhasePairEach() throws {
    let (window, root) = makeRoot(contentHeight: 844)
    defer { window.isHidden = true }
    let phases = observeKeyboard(root)
    var tick: ((TimeInterval) -> Void)?
    root.keyboardFrameDriver = { tick = $0 }
    let animated = 0.25
    let info: (CGRect) -> [AnyHashable: Any] = { frame in
      [
        UIResponder.keyboardFrameEndUserInfoKey: NSValue(cgRect: frame),
        UIResponder.keyboardAnimationDurationUserInfoKey: animated,
      ]
    }
    let count = { (state: String) in phases().filter { $0 == state }.count }

    NotificationCenter.default.post(name: UIResponder.keyboardWillChangeFrameNotification, object: nil, userInfo: info(keyboard))
    NotificationCenter.default.post(name: UIResponder.keyboardWillShowNotification, object: nil, userInfo: info(keyboard))
    try XCTUnwrap(tick)(animated / 2)
    try XCTUnwrap(tick)(animated)
    waitForPhase("didShow", in: phases)
    XCTAssertEqual(count("willShow"), 1, "one show starts once: \(phases())")
    XCTAssertEqual(count("didShow"), 1, "one show ends once: \(phases())")
    XCTAssertGreaterThan(count("move"), 0, "the show is animated")
    XCTAssertEqual(phases().last, "didShow")

    // Focus moves to another field with the same keyboard: iOS reposts the frame it already has.
    let before = phases().count
    NotificationCenter.default.post(name: UIResponder.keyboardWillChangeFrameNotification, object: nil, userInfo: info(keyboard))
    NotificationCenter.default.post(name: UIResponder.keyboardWillShowNotification, object: nil, userInfo: info(keyboard))
    XCTAssertNil(root.keyboardLink, "an unchanged frame must not start an animation")
    XCTAssertEqual(phases().count, before, "an unchanged keyboard reports no phase")

    let offscreen = keyboard.offsetBy(dx: 0, dy: keyboard.height)
    NotificationCenter.default.post(name: UIResponder.keyboardWillChangeFrameNotification, object: nil, userInfo: info(offscreen))
    NotificationCenter.default.post(name: UIResponder.keyboardWillHideNotification, object: nil, userInfo: info(offscreen))
    try XCTUnwrap(tick)(animated / 2)
    try XCTUnwrap(tick)(animated)
    waitForPhase("didHide", in: phases)
    XCTAssertEqual(count("willHide"), 1, "one hide starts once: \(phases())")
    XCTAssertEqual(count("didHide"), 1, "one hide ends once: \(phases())")
    XCTAssertEqual(phases().last, "didHide")
    root.destroy()
  }

  /// A keyboard that changes height while it is still moving (the numeric keypad swapped for the
  /// text keyboard as focus moves) carries its transition on to the new height: one start, one
  /// end. Reversing mid-way (hidden while still showing) ends the show before the hide starts,
  /// so every start has its end.
  func testKeyboardRetargetedMidTransitionKeepsStartsAndEndsPaired() throws {
    let (window, root) = makeRoot(contentHeight: 844)
    defer { window.isHidden = true }
    let phases = observeKeyboard(root)
    var tick: ((TimeInterval) -> Void)?
    root.keyboardFrameDriver = { tick = $0 }
    let animated = 0.3
    let post = { (name: Notification.Name, frame: CGRect) in
      NotificationCenter.default.post(name: name, object: nil, userInfo: [
        UIResponder.keyboardFrameEndUserInfoKey: NSValue(cgRect: frame),
        UIResponder.keyboardAnimationDurationUserInfoKey: animated,
      ])
    }
    let states = { phases().filter { $0 != "move" } }
    let numeric = CGRect(x: 0, y: 844 - 302, width: 390, height: 302)

    post(UIResponder.keyboardWillShowNotification, numeric)
    try XCTUnwrap(tick)(animated / 2)
    waitForPhase("move", in: phases)
    post(UIResponder.keyboardWillChangeFrameNotification, keyboard)
    try XCTUnwrap(tick)(animated)
    waitForPhase("didShow", in: phases)
    XCTAssertEqual(states(), ["willShow", "didShow"], "a show retargeted while moving is one pair")
    let height = (root.invokeKeyboardModuleForTesting("getHeight") as? NSNumber)?.doubleValue ?? 0
    XCTAssertEqual(height, 336, accuracy: 1.0, "the keyboard ends at the height it moved on to")

    post(UIResponder.keyboardWillChangeFrameNotification, numeric)
    try XCTUnwrap(tick)(animated / 2)
    waitForPhase("move", in: phases)
    post(UIResponder.keyboardWillHideNotification, keyboard.offsetBy(dx: 0, dy: keyboard.height))
    try XCTUnwrap(tick)(animated)
    waitForPhase("didHide", in: phases)
    XCTAssertEqual(
      states(), ["willShow", "didShow", "willShow", "didShow", "willHide", "didHide"],
      "a resize reversed into a hide ends before the hide starts"
    )
    root.destroy()
  }

  func testKeyboardModuleReportsOverlapAndDismissesWithoutPanning() throws {
    let (window, root) = makeRoot(contentHeight: 844)
    defer { window.isHidden = true }
    let viewportH = root.pageScrollView.bounds.height
    root.pageContentView.frame.size.height = viewportH
    root.pageScrollView.contentSize.height = viewportH
    let composer = UIView(frame: CGRect(x: 0, y: viewportH - 90, width: 390, height: 90))
    composer.bakeIsFixedPosition = true
    root.pageContentView.addSubview(composer)
    let tf = field(root, y: 12, in: composer)

    XCTAssertEqual(root.invokeKeyboardModuleForTesting("isVisible") as? Bool, false)

    XCTAssertTrue(tf.becomeFirstResponder())
    postKeyboard(keyboard)
    window.layoutIfNeeded()
    XCTAssertEqual(root.keyboardOverlap, keyboard.height)

    XCTAssertEqual(root.invokeKeyboardModuleForTesting("isVisible") as? Bool, true)
    let heightVal = (root.invokeKeyboardModuleForTesting("getHeight") as? NSNumber)?.doubleValue ?? 0
    XCTAssertEqual(heightVal, 336, accuracy: 1.0)
    XCTAssertEqual(root.bounds.origin.y, 0, accuracy: 0.5)

    XCTAssertEqual(root.invokeKeyboardModuleForTesting("dismiss") as? Bool, true)
    XCTAssertFalse(tf.isFirstResponder)
    root.destroy()
  }
}
#endif
