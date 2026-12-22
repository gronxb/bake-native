#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

@MainActor
final class AlertPresenterTests: XCTestCase {
  // The SwiftPM test runner has no scene driving UIKit transitions. Keep
  // real windows and responder chains, but control when presentation ends.
  private final class RecordingViewController: UIViewController {
    var deferCompletion = false
    private var shown: UIViewController?
    private var pending: (() -> Void)?
    override var presentedViewController: UIViewController? { shown }

    override func present(
      _ controller: UIViewController,
      animated: Bool,
      completion: (() -> Void)? = nil
    ) {
      shown = controller
      if deferCompletion {
        pending = { completion?() }
      } else {
        completion?()
      }
    }

    func finishPresentation() {
      let completion = pending
      pending = nil
      completion?()
    }

    override func dismiss(animated: Bool, completion: (() -> Void)? = nil) {
      // Reproduce UIKit dropping a dismissal during presentation.
      guard pending == nil else { return }
      shown = nil
      completion?()
    }
  }

  private func visibleWindow(_ controller: UIViewController) -> UIWindow {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = controller
    window.makeKeyAndVisible()
    return window
  }

  func testRootInsidePresentedControllerPresentsFromThatController() throws {
    let base = RecordingViewController()
    let window = visibleWindow(base)
    let sheet = RecordingViewController()
    sheet.modalPresentationStyle = .pageSheet
    let root = BakeNativeRootView(frame: window.bounds)
    defer {
      root.destroy()
      base.dismiss(animated: false)
      window.isHidden = true
    }

    XCTAssertNil(BakeResourceLoader.topViewController(from: UIView()))
    XCTAssertNil(root.host.alertPresenter)
    base.view.addSubview(sheet.view)
    sheet.view.addSubview(root)
    XCTAssertTrue(root.window === window)
    // Even before base records the presentation, the nearest responder is the sheet.
    XCTAssertTrue(BakeResourceLoader.topViewController(from: root) === sheet)
    base.present(sheet, animated: false)
    XCTAssertTrue(root.host.alertPresenter === sheet)
    guard case .sync(let available) = root.host.invokeModule(reqId: 0, module: "BakeDialogs", method: "canPresentAlert") else {
      return XCTFail("Expected a synchronous availability check")
    }
    XCTAssertEqual(available as? Bool, true)

    _ = root.host.invokeModule(reqId: 1, module: "BakeDialogs", method: "showAlert", args: ["{}", "nested"])
    let alert = try XCTUnwrap(sheet.presentedViewController as? UIAlertController)
    XCTAssertTrue(root.host.dialogs[1]?.controller === alert)
    XCTAssertTrue(base.presentedViewController === sheet)
    root.destroy()
    XCTAssertNil(sheet.presentedViewController)
    XCTAssertTrue(base.presentedViewController === sheet)
  }

  func testBackgroundWindowOwnsItsAlertAndDismissal() throws {
    for deferred in [false, true] {
      let first = RecordingViewController()
      let second = RecordingViewController()
      let a = visibleWindow(first)
      let b = visibleWindow(second)
      let left = BakeNativeRootView(frame: a.bounds)
      let right = BakeNativeRootView(frame: b.bounds)
      defer { left.destroy(); right.destroy(); a.isHidden = true; b.isHidden = true }
      first.view.addSubview(left)
      second.view.addSubview(right)
      XCTAssertTrue(left.host.alertPresenter === first)
      XCTAssertTrue(right.host.alertPresenter === second)

      first.deferCompletion = deferred
      _ = left.host.invokeModule(reqId: 1, module: "BakeDialogs", method: "showAlert", args: ["{}", "left"])
      let cancelled = try XCTUnwrap(first.presentedViewController as? UIAlertController)
      XCTAssertNil(second.presentedViewController)
      _ = right.host.invokeModule(reqId: 1, module: "BakeDialogs", method: "showAlert", args: ["{}", "right"])
      let sibling = try XCTUnwrap(second.presentedViewController as? UIAlertController)

      left.destroy()
      XCTAssertTrue(left.host.dialogs.isEmpty)
      if deferred {
        XCTAssertTrue(first.presentedViewController === cancelled)
        first.finishPresentation()
      }
      XCTAssertNil(first.presentedViewController)
      XCTAssertTrue(second.presentedViewController === sibling)
      right.releaseDocument()
      XCTAssertNil(second.presentedViewController)
    }
  }
}
#endif
