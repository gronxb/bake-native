#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// The three places where `destroy()` used to free what still ran (#890): inside a module method, while the core makes
/// the views of the first screen, and while it gives them another size. In the last two no JavaScript is on the stack.
/// A read of freed memory often goes unnoticed, so the scheme sets `MallocScribble`, which overwrites it. Without the
/// fix each of these ends the process.
@MainActor
final class CloseCrashTests: XCTestCase {
  private enum Place: String { case module, firstScreen, resize }

  /// A view of the app that closes the screen when the core makes it, or gives it another width.
  private final class ClosingView: UIView {
    static let name = "CloseCrashView"
    static var made: (() -> Void)?
    static var resized: (() -> Void)?
    override var frame: CGRect {
      didSet { if oldValue.width > 0, oldValue.width != frame.width { Self.resized?() } }
    }
  }

  private static func app(_ place: Place?) -> Data {
    Data("""
      var root = __bn.root(), box = __bn.create(0);
      __bn.style(box, 3, 120, 0);
      __bn.style(box, 4, 80, 0);
      __bn.handlers(box, 1);
      __bn.insert(root, box, null);
      if ("\(place?.rawValue ?? "")" === "resize") {
        var own = __bn.createCustom(\(BakeNativeCustomViewRegistry.typeId(for: ClosingView.name)));
        __bn.style(own, 4, 20, 0);
        __bn.insert(root, own, null);
      }
      globalThis.__bnDispatch = function (key, type) {
        if (type === "press") {
          __bn.invokeModule("Screen", "press", []);
          console.log("after " + [1, 2, 3].map(function (n) { return { n: n }; }).length);
        }
        return 0;
      };
      __bn.commit();
      """.utf8)
  }

  /// The app's view and two boxes after it.
  private static func firstScreen(_ app: Data) -> Data {
    let own = UIKitBakedFixture.BakedNodeSpec(
      kind: 12, customTypeId: UInt16(BakeNativeCustomViewRegistry.typeId(for: ClosingView.name)), styles: [(4, 0, 20)])
    let after = UIKitBakedFixture.BakedNodeSpec(kind: 0, styles: [(3, 0, 40), (4, 0, 20)])
    return UIKitBakedFixture.encodeBaked(roots: [own, after, after], bundleBytes: app, w: 300, h: 260)
  }

  private func press(_ root: BakeNativeRootView) throws {
    func first(_ view: UIView) -> UIView? {
      if view.gestureRecognizers?.contains(where: { $0 is BakeNativeTapGesture }) == true { return view }
      return view.subviews.lazy.compactMap(first).first
    }
    XCTAssertTrue(try XCTUnwrap(first(root.pageContentView)).accessibilityActivate())
  }

  private func check(_ place: Place, second: Bool) throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    var logs: [String] = [], otherLogs: [String] = [], closes = 0
    func open(_ frame: CGRect, _ log: @escaping (String) -> Void) -> BakeNativeRootView {
      let root = BakeNativeRootView(frame: frame)
      root.onJsLog = { _, text in log(text) }
      window.rootViewController!.view.addSubview(root)
      return root
    }
    // Smaller than the window, and not at its corner.
    var root: BakeNativeRootView? = open(CGRect(x: 24, y: 140, width: 300, height: 260)) { logs.append($0) }
    let other = second ? open(CGRect(x: 40, y: 440, width: 280, height: 200)) { otherLogs.append($0) } : nil
    func close() {
      guard closes == 0 else { return }
      closes += 1
      root?.destroy()
      root?.removeFromSuperview()
      root = nil
    }
    BakeNativeCustomViewRegistry.shared.register(name: ClosingView.name) {
      ClosingView.made?()
      return ClosingView()
    }
    defer { (ClosingView.made, ClosingView.resized) = (nil, nil) }
    root?.registerModule("Screen") { _, _ in close(); return nil }
    other?.registerModule("Screen") { _, _ in nil }
    other?.loadBundle(baked: nil, bundle: Self.app(nil), initialSize: other!.bounds.size, deferHermes: false)

    if place == .firstScreen { ClosingView.made = close }
    try autoreleasepool {
      let app = Self.app(place)
      root?.loadBundle(
        baked: place == .firstScreen ? Self.firstScreen(app) : nil, bundle: app, initialSize: root!.bounds.size, deferHermes: false)
      if place == .module { try press(root!) }
      if place == .resize {
        ClosingView.resized = close
        root?.frame.size.width -= 40
        root?.layoutIfNeeded()
      }
    }
    RunLoop.main.run(until: Date().addingTimeInterval(0.2))
    XCTAssertEqual(closes, 1)
    XCTAssertNil(root)
    XCTAssertEqual(logs.filter { $0.hasPrefix("after") }, place == .module ? ["after 3"] : [])
    if let other {
      try press(other)
      XCTAssertEqual(otherLogs, ["after 3"], "the other root still answers")
      other.destroy()
    }
    print("CLOSE \(place) \(second ? "two roots" : "one root"): fine")
  }

  func testFreedMemoryIsOverwritten() {
    XCTAssertEqual(ProcessInfo.processInfo.environment["MallocScribble"], "1", "the tests below need it")
  }
  func testModule() throws { try check(.module, second: false) }
  func testModuleSecondRoot() throws { try check(.module, second: true) }
  func testFirstScreen() throws { try check(.firstScreen, second: false) }
  func testFirstScreenSecondRoot() throws { try check(.firstScreen, second: true) }
  /// The host does not go on with a closed root.
  func testACloseDuringTheFirstScreenStopsThere() {
    let root = BakeNativeRootView(frame: CGRect(x: 24, y: 140, width: 300, height: 260))
    BakeNativeCustomViewRegistry.shared.register(name: ClosingView.name) {
      root.destroy()
      return ClosingView()
    }
    let app = Self.app(nil)
    root.loadBundle(baked: Self.firstScreen(app), bundle: app, initialSize: root.bounds.size, deferHermes: true)
    XCTAssertEqual(root.host.viewsCreated, 3)
    XCTAssertEqual(root.metrics.firstCommitMs, 0)
    XCTAssertEqual(root.metrics.viewsBeforeHermes, 0)
    XCTAssertFalse(root.pendingDeferredHermes)
  }
  func testResize() throws { try check(.resize, second: false) }
  func testResizeSecondRoot() throws { try check(.resize, second: true) }
}
#endif
