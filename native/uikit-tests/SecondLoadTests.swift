#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// A root runs one bundle in its life. A second load after the app has started must not reach the app's screen.
@MainActor
final class SecondLoadTests: XCTestCase {
  /// One box as wide as the root, and nearly as high. It says which number of press it got.
  private static let app = Data("""
    var root = __bn.root(), box = __bn.create(0), presses = 0;
    __bn.style(box, 3, 300, 0);
    __bn.style(box, 4, 240, 0);
    __bn.handlers(box, 1);
    __bn.insert(root, box, null);
    globalThis.__bnDispatch = function (key, type) {
      if (type === "press") console.log("press " + (++presses));
      return 0;
    };
    __bn.commit();
    """.utf8)

  private static let other = Data("console.log('the other app runs'); __bn.commit();".utf8)

  /// The first screen of the other app: two boxes that take a press.
  private static func otherScreen() -> Data {
    let box = UIKitBakedFixture.BakedNodeSpec(kind: 0, handlers: 1, styles: [(3, 0, 200), (4, 0, 50)])
    return UIKitBakedFixture.encodeBaked(roots: [box, box], bundleBytes: other, w: 300, h: 260)
  }

  private func boxes(_ root: BakeNativeRootView) -> [CGRect] {
    root.pageContentView.subviews.map { $0.convert($0.bounds, to: root) }
  }

  private func pressEach(_ root: BakeNativeRootView) -> Int {
    func all(_ view: UIView) -> [UIView] {
      let own = view.gestureRecognizers?.contains { $0 is BakeNativeTapGesture } == true ? [view] : []
      return own + view.subviews.flatMap(all)
    }
    return all(root.pageContentView).filter { $0.accessibilityActivate() }.count
  }

  func testASecondLoadLeavesTheRunningAppAlone() {
    for baked in [true, false] {
      let name = baked ? "with a first screen" : "without a first screen"
      let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
      window.rootViewController = UIViewController()
      window.makeKeyAndVisible()
      // Smaller than the window, and not at its corner.
      let root = BakeNativeRootView(frame: CGRect(x: 24, y: 140, width: 300, height: 260))
      window.rootViewController!.view.addSubview(root)
      defer {
        root.destroy()
        window.isHidden = true
      }
      var logs: [String] = []
      root.onJsLog = { _, text in logs.append(text) }
      root.loadBundle(baked: nil, bundle: Self.app, initialSize: root.bounds.size, deferHermes: false)
      let (screen, viewport, made) = (boxes(root), root.viewportSize, root.host.viewsCreated)
      XCTAssertEqual(screen.count, 1, "SETUP: \(name)")
      XCTAssertEqual(pressEach(root), 1, "SETUP: \(name)")
      XCTAssertEqual(logs, ["press 1"], "SETUP: \(name)")

      root.loadBundle(
        baked: baked ? Self.otherScreen() : nil, bundle: Self.other, initialSize: CGSize(width: 200, height: 100),
        deferHermes: false
      )
      RunLoop.main.run(until: Date().addingTimeInterval(0.4))
      print("SECOND LOAD \(name): before \(screen) after \(boxes(root)), views \(made) -> \(root.host.viewsCreated)")
      XCTAssertEqual(boxes(root), screen, "the screen, \(name)")
      XCTAssertEqual(root.host.viewsCreated, made, "the views, \(name)")
      XCTAssertEqual(root.viewportSize, viewport, "the viewport, \(name)")
      logs = []
      let pressed = pressEach(root)
      print("SECOND LOAD \(name): \(pressed) boxes take a press, the app heard \(logs)")
      XCTAssertEqual(pressed, 1, "the boxes that take a press, \(name)")
      XCTAssertEqual(logs, ["press 2"], "the press, \(name)")
    }
  }
}
#endif
