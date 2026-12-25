#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// An image of the first screen can load before Hermes starts. `onLoad` and `onError` still hear it, once.
@MainActor
final class EarlyImageLoadTests: XCTestCase {
  private static let pixel =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="

  /// What the app hears of an image with `source`. `wait` is the time between the first screen and Hermes,
  /// and `takeOver` is what the bundle does with the image when it takes the screen over.
  private func heard(_ source: String, wait: TimeInterval, takeOver: String = "") -> [String] {
    let bundle = Data("""
      var image = __bn.takeHydrationTree().children[0].h;
      globalThis.__bnDispatch = function(key, type) {
        if (key === __bn.key(image)) console.log("heard:" + type);
      };
      \(takeOver)
      __bn.commit();
      """.utf8)
    let baked = UIKitBakedFixture.encodeBaked(
      roots: [.init(kind: 2, handlers: UInt16(BAKE_HANDLER_LOAD), styles: [(3, 0, 40), (4, 0, 40)], payload: source)],
      bundleBytes: bundle, w: 390, h: 844
    )
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    var logs: [String] = []
    root.onJsLog = { _, message in logs.append(message) }
    root.loadBundle(baked: baked, bundle: bundle, initialSize: root.bounds.size, deferHermes: true)
    XCTAssertTrue(root.metrics.bakedLoaded)
    if wait > 0 { RunLoop.main.run(until: Date().addingTimeInterval(wait)) }
    XCTAssertEqual(logs, [], "Hermes has not started")
    root.startHermesIfNeeded()
    RunLoop.main.run(until: Date().addingTimeInterval(0.3))
    return logs.filter { $0.hasPrefix("heard:") }
  }

  /// The control: the same page hears a load that comes after Hermes.
  func testLoadAfterHermesStarts() {
    XCTAssertEqual(heard(Self.pixel, wait: 0), ["heard:load"])
  }

  func testLoadBeforeHermesStarts() {
    XCTAssertEqual(heard(Self.pixel, wait: 0.3), ["heard:load"])
  }

  func testErrorBeforeHermesStarts() {
    XCTAssertEqual(heard("data:image/png;base64,AAAA", wait: 0.3), ["heard:error"])
  }

  func testAnEarlyLoadIsHeardOnceWhenTheBundleBindsItAgain() {
    let bind = "__bn.handlers(image, 0); __bn.commit(); __bn.handlers(image, \(BAKE_HANDLER_LOAD));"
    XCTAssertEqual(heard(Self.pixel, wait: 0.3, takeOver: bind), ["heard:load"])
  }

  func testAnImageThatIsGoneByThenIsNotHeard() {
    XCTAssertEqual(heard(Self.pixel, wait: 0.3, takeOver: "__bn.remove(__bn.root(), image);"), [])
  }
}
#endif
