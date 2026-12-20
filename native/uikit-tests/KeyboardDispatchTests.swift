#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

@MainActor
final class KeyboardDispatchTests: XCTestCase {
  func testFocusTransferCannotReenterTheRendererDuringCommit() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    let root = BakeNativeRootView(frame: window.bounds)
    owner.view = root
    window.rootViewController = owner
    window.makeKeyAndVisible()
    defer { root.destroy(); window.isHidden = true }
    let field = BakeTextInput(frame: CGRect(x: 0, y: 0, width: 200, height: 40))
    let notes = BakeTextArea(frame: CGRect(x: 0, y: 60, width: 200, height: 90))
    root.addSubview(field)
    root.addSubview(notes)
    XCTAssertTrue(field.becomeFirstResponder())
    root.handleKeyboardFrameChange(kbScreenRect: CGRect(x: 0, y: 508, width: 390, height: 336), duration: 0)
    let origin = root.bounds.origin
    let table = root.host.nativeHost.makeVTable()
    let focus = try XCTUnwrap(table.set_focus)
    focus(table.ctx, Unmanaged.passUnretained(field).toOpaque(), 0)
    focus(table.ctx, Unmanaged.passUnretained(notes).toOpaque(), 1)
    root.host.flushPendingListUpdates()
    XCTAssertTrue(field.isFirstResponder, "flushing layout still runs inside the renderer's commit")
    let settled = expectation(description: "UIKit transferred focus")
    DispatchQueue.main.async { settled.fulfill() }
    wait(for: [settled], timeout: 1)
    XCTAssertTrue(notes.isFirstResponder)
    XCTAssertEqual(root.bounds.origin, origin)
  }

  func testPointerListenerKeepsKeyboardOnlyWhenPointerDownIsCancelled() throws {
    final class Touch: UITouch {
      let button: UIView
      init(_ button: UIView) { self.button = button }
      override var view: UIView? { button }
      override var type: UITouch.TouchType { .direct }
      override func location(in view: UIView?) -> CGPoint { .zero }
    }
    for prevented in [false, true] {
      let host = BakeUIKitHost()
      let page = UIView()
      let button = BakeView()
      page.addSubview(button)
      let dismiss = BakeDismissKeyboardTapGesture { _ in }
      page.addGestureRecognizer(dismiss)
      host.onDispatchEventFlags = { _, name, _, _ in
        name == "pointerdown" && prevented ? BakeEventFlagDecoder.defaultPreventedBit : 0
      }
      host.setHandlers(view: button, node: try XCTUnwrap(OpaquePointer(bitPattern: 1)), mask: UInt32(BAKE_HANDLER_POINTER))
      let pointer = try XCTUnwrap(button.gestureRecognizers?.first { $0 is BakePointerRecognizer })
      let touch = Touch(button)
      XCTAssertTrue(dismiss.gestureRecognizer(dismiss, shouldReceive: touch))
      pointer.touchesBegan([touch], with: UIEvent())
      XCTAssertEqual(dismiss.gestureRecognizerShouldBegin(dismiss), !prevented)
      dismiss.reset()
      XCTAssertTrue(dismiss.gestureRecognizerShouldBegin(dismiss))
    }
  }
}
#endif
