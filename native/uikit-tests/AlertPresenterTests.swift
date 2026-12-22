#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

@MainActor
final class AlertPresenterTests: XCTestCase {
  func testBackgroundWindowOwnsItsAlertAndDismissal() {
    let a = UIWindow(frame: CGRect(x: 0, y: 0, width: 360, height: 640))
    let b = UIWindow(frame: a.bounds)
    let left = BakeNativeRootView(frame: a.bounds)
    let right = BakeNativeRootView(frame: b.bounds)
    defer { left.destroy(); right.destroy(); a.isHidden = true; b.isHidden = true }
    for (window, root) in [(a, left), (b, right)] {
      let controller = UIViewController()
      window.rootViewController = controller
      controller.view.addSubview(root)
      window.makeKeyAndVisible()
    }
    XCTAssertTrue(left.host.alertPresenter === a.rootViewController)
    XCTAssertTrue(right.host.alertPresenter === b.rootViewController)
    XCTAssertNil(BakeResourceLoader.topViewController(from: UIView()))
    UIView.performWithoutAnimation {
      _ = left.host.invokeModule(reqId: 1, module: "BakeDialogs", method: "showAlert", args: ["{}", "left"])
      XCTAssertTrue(a.rootViewController?.presentedViewController is UIAlertController)
      XCTAssertNil(b.rootViewController?.presentedViewController)
      _ = right.host.invokeModule(reqId: 1, module: "BakeDialogs", method: "showAlert", args: ["{}", "right"])
      left.destroy()
    }
    XCTAssertNil(a.rootViewController?.presentedViewController)
    XCTAssertTrue(b.rootViewController?.presentedViewController is UIAlertController)
    XCTAssertTrue(left.host.dialogs.isEmpty)
    right.releaseDocument()
    XCTAssertNil(b.rootViewController?.presentedViewController)
  }
}
#endif
