#if canImport(UIKit)
@testable import BakeNativeKit
import Foundation
import UIKit
import XCTest

/// An error no JS code catches is reported, as Chromium's console reports "Uncaught Error: ...",
/// and a debug build shows it over the page. The Brownfield Registry modules screen threw from an
/// effect (a module the app does not link); React unmounted the page and the error went nowhere,
/// so the screen was blank with no message.
final class UncaughtErrorTests: XCTestCase {
  @MainActor
  private func load(_ js: String, panel: Bool? = nil, errors: @escaping (String) -> Void) -> BakeNativeRootView {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
    if let panel { root.showsUncaughtErrors = panel }
    root.onUncaughtError = errors
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: CGSize(width: 393, height: 852), deferHermes: false)
    return root
  }

  @MainActor
  private func spin(until done: () -> Bool) {
    let deadline = Date().addingTimeInterval(2)
    while !done() && Date() < deadline {
      RunLoop.main.run(until: Date().addingTimeInterval(0.02))
    }
  }

  @MainActor
  private func panel(in view: UIView) -> UIView? {
    if view.accessibilityIdentifier == "bake-uncaught-error" { return view }
    for sub in view.subviews {
      if let p = panel(in: sub) { return p }
    }
    return nil
  }

  @MainActor
  func testAnErrorThrownFromATimerIsReportedAndShown() {
    var errors: [String] = []
    let root = load(
      """
        var root = __bn.root();
        var box = __bn.create(1);
        __bn.insert(root, box, null);
        __bn.commit();
        setTimeout(function () { throw new Error('native.AppInfo is not registered on this host'); }, 0);
      """,
      errors: { errors.append($0) }
    )
    defer { root.destroy() }
    spin { !errors.isEmpty }
    XCTAssertEqual(errors.count, 1)
    XCTAssertTrue(errors.first?.hasPrefix("Uncaught ") == true, "\(errors)")
    XCTAssertTrue(errors.first?.contains("native.AppInfo is not registered on this host") == true, "\(errors)")
    #if DEBUG
    root.layoutIfNeeded()
    let shown = panel(in: root)
    XCTAssertNotNil(shown, "a debug build shows the error over the page")
    XCTAssertTrue(shown.map { root.bounds.intersects($0.convert($0.bounds, to: root)) } ?? false)
    #endif
  }

  @MainActor
  func testAnErrorThrownWhileTheBundleRunsIsReported() {
    var errors: [String] = []
    let root = load("throw new Error('the bundle failed at its first line');", errors: { errors.append($0) })
    defer { root.destroy() }
    spin { !errors.isEmpty }
    XCTAssertEqual(errors.count, 1)
    XCTAssertTrue(errors.first?.contains("the bundle failed at its first line") == true, "\(errors)")
  }

  /// What a release app has: the hook hears of the error, the user sees nothing of it.
  @MainActor
  func testTheAppDecidesWhetherTheErrorIsShown() {
    for shows in [true, false] {
      var errors: [String] = []
      let root = load("throw new Error('at the start');", panel: shows, errors: { errors.append($0) })
      defer { root.destroy() }
      spin { !errors.isEmpty }
      XCTAssertEqual(errors.count, 1, "shows: \(shows)")
      XCTAssertEqual(panel(in: root) != nil, shows)
    }
  }
}
#endif
