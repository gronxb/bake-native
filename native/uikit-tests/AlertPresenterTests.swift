#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

@MainActor
final class AlertPresenterTests: XCTestCase {
  // Observe the actual transition, including the host's completion handler.
  private final class Presenter: UIViewController {
    let presented = XCTestExpectation(description: "Alert presentation completed")
    private(set) var presentingAlert = false

    override func present(
      _ controller: UIViewController,
      animated: Bool,
      completion: (() -> Void)? = nil
    ) {
      presentingAlert = true
      super.present(controller, animated: animated) { [self] in
        presentingAlert = false
        completion?()
        presented.fulfill()
      }
    }
  }

  private func visibleWindow(_ controller: UIViewController) -> UIWindow {
    let window: UIWindow
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    if let scene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first {
      window = UIWindow(windowScene: scene)
    } else {
      // A SwiftPM test runner can host UIKit without a scene delegate.
      window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    }
    window.rootViewController = controller
    window.makeKeyAndVisible()
    window.layoutIfNeeded()
    return window
  }

  private func waitForDismissal(
    _ alert: UIAlertController, from owner: UIViewController,
    file: StaticString = #filePath, line: UInt = #line
  ) {
    let deadline = Date().addingTimeInterval(3)
    while (owner.presentedViewController != nil || alert.viewIfLoaded?.window != nil) && Date() < deadline {
      RunLoop.main.run(until: min(deadline, Date().addingTimeInterval(0.01)))
    }
    XCTAssertNil(owner.presentedViewController, file: file, line: line)
    XCTAssertNil(alert.viewIfLoaded?.window, file: file, line: line)
  }

  func testRootInsidePresentedControllerPresentsFromThatController() throws {
    let base = UIViewController()
    let window = visibleWindow(base)
    let sheet = Presenter()
    sheet.modalPresentationStyle = .pageSheet
    let root = BakeNativeRootView(frame: window.bounds)
    defer {
      root.destroy()
      base.dismiss(animated: false)
      window.isHidden = true
    }

    sheet.view.addSubview(root)
    let ready = expectation(description: "Sheet presentation completed")
    base.present(sheet, animated: false) { ready.fulfill() }
    wait(for: [ready], timeout: 3)
    XCTAssertTrue(root.window === window)
    XCTAssertTrue(BakeResourceLoader.topViewController(from: root) === sheet)
    XCTAssertTrue(root.host.alertPresenter === sheet)
    guard case .sync(let available) = root.host.invokeModule(reqId: 0, module: "BakeDialogs", method: "canPresentAlert") else {
      return XCTFail("Expected a synchronous availability check")
    }
    XCTAssertEqual(available as? Bool, true)

    _ = root.host.invokeModule(reqId: 1, module: "BakeDialogs", method: "showAlert", args: ["{}", "nested"])
    wait(for: [sheet.presented], timeout: 3)
    let alert = try XCTUnwrap(sheet.presentedViewController as? UIAlertController)
    XCTAssertTrue(alert.presentingViewController === sheet)
    XCTAssertTrue(base.presentedViewController === sheet)
    root.destroy()
    waitForDismissal(alert, from: sheet)
    XCTAssertTrue(base.presentedViewController === sheet)
  }

  func testBackgroundWindowOwnsItsAlertAndDismissal() throws {
    let first = Presenter()
    let second = Presenter()
    let a = visibleWindow(first)
    let b = visibleWindow(second)
    let left = BakeNativeRootView(frame: a.bounds)
    let right = BakeNativeRootView(frame: b.bounds)
    defer { left.destroy(); right.destroy(); a.isHidden = true; b.isHidden = true }
    first.view.addSubview(left)
    second.view.addSubview(right)
    XCTAssertTrue(left.host.alertPresenter === first)
    XCTAssertTrue(right.host.alertPresenter === second)
    XCTAssertNil(BakeResourceLoader.topViewController(from: UIView()))

    _ = left.host.invokeModule(reqId: 1, module: "BakeDialogs", method: "showAlert", args: ["{}", "left"])
    let cancelled = try XCTUnwrap(first.presentedViewController as? UIAlertController)
    XCTAssertNil(second.presentedViewController)
    _ = right.host.invokeModule(reqId: 1, module: "BakeDialogs", method: "showAlert", args: ["{}", "right"])

    // Destroy A before UIKit calls its completion. B uses the same request ID.
    XCTAssertTrue(first.presentingAlert)
    left.destroy()
    XCTAssertTrue(left.host.dialogs.isEmpty)
    wait(for: [first.presented, second.presented], timeout: 3)
    waitForDismissal(cancelled, from: first)
    let settled = try XCTUnwrap(second.presentedViewController as? UIAlertController)
    XCTAssertTrue(settled.viewIfLoaded?.window === b)
    XCTAssertFalse(settled.isBeingPresented)
    right.releaseDocument()
    waitForDismissal(settled, from: second)
  }
}
#endif
