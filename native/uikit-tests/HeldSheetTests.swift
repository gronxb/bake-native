#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// `preventDismiss` of the Universal `<BottomSheet>`: SwiftUI has to pass the modifier on to the controller UIKit
/// asks before a pull closes the sheet.
@MainActor
final class HeldSheetTests: XCTestCase {
  /// What the renderers send (`sheetModifiers` in packages/core/src/ui/swift.js). `held` nil: no `preventDismiss`.
  private func payload(held: Bool?) -> String {
    let hold = held.map { #", {"$type": "interactiveDismissDisabled", "value": \#($0)}"# } ?? ""
    return """
    {"id": 1, "kind": "host", "props": {}, "text": "", "children": [
      {"id": 2, "kind": "bottomsheet", "props": {"isPresented": true, "fitToContents": true}, "text": "", "children": [
        {"id": 3, "kind": "vstack", "props": {"modifiers": [{"$type": "padding", "all": 20}\(hold)]}, "text": "", "children": [
          {"id": 4, "kind": "textfield", "props": {"text": "draft"}, "text": "", "children": []}
        ]}
      ]}
    ]}
    """
  }

  /// The controller of the sheet, on the screen. The host is smaller than the window and not at its corner.
  private func open(held: Bool?) throws -> (host: BakeSwiftUIHostView, sheet: UIViewController) {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let controller = UIViewController()
    window.rootViewController = controller
    window.makeKeyAndVisible()
    let host = BakeSwiftUIHostView(frame: CGRect(x: 20, y: 120, width: 300, height: 400))
    controller.view.addSubview(host)
    addTeardownBlock { @MainActor in
      controller.dismiss(animated: false)
      window.isHidden = true
    }
    host.applyPayload(payload(held: held))
    let sheet = try XCTUnwrap(eventually { controller.presentedViewController }, "SwiftUI presents the sheet")
    // The test runner has no scene, so UIKit does not put a presented view on the screen there.
    if sheet.view.window == nil { window.addSubview(sheet.view) }
    return (host, sheet)
  }

  private func eventually<T>(_ value: () -> T?) -> T? {
    for _ in 0..<50 {
      if let found = value() { return found }
      RunLoop.main.run(until: Date().addingTimeInterval(0.1))
    }
    return nil
  }

  private func reaches(_ held: Bool, _ sheet: UIViewController) -> Bool {
    eventually { sheet.isModalInPresentation == held ? true : nil } ?? false
  }

  private func field(in view: UIView) -> UITextField? {
    (view as? UITextField) ?? view.subviews.lazy.compactMap { self.field(in: $0) }.first
  }

  func testAHeldSheetIsModalInPresentationUntilThePropGoes() throws {
    let (host, sheet) = try open(held: false)
    let field = try XCTUnwrap(eventually { self.field(in: sheet.view) }, "the field is in the sheet")
    XCTAssertFalse(sheet.isModalInPresentation, "false lets the pull close it")
    host.applyPayload(payload(held: true))
    XCTAssertTrue(reaches(true, sheet), "UIKit holds the sheet")
    XCTAssertTrue(self.field(in: sheet.view) === field, "typing the first letter does not build the field anew")
    host.applyPayload(payload(held: false))
    XCTAssertTrue(reaches(false, sheet), "UIKit lets the sheet go again")
    XCTAssertTrue(self.field(in: sheet.view) === field)
  }

  func testASheetWithoutThePropIsNotHeld() throws {
    let (_, sheet) = try open(held: nil)
    XCTAssertNotNil(eventually { self.field(in: sheet.view) }, "the sheet has its content")
    XCTAssertFalse(sheet.isModalInPresentation)
  }
}
#endif
