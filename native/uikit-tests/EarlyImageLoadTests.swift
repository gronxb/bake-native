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

  /// A root that shows its first screen, and what its page wrote to the console.
  @MainActor private final class Page {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    var logs: [String] = []
  }

  /// The first screen with an image of `source`. `takeOver` is what the bundle does with the image when it
  /// takes the screen over. Hermes starts only in `startHermes`.
  private func firstScreen(_ source: String, takeOver: String = "") -> Page {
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
    let page = Page()
    page.root.onJsLog = { [weak page] _, message in page?.logs.append(message) }
    // Without this, a root that has no window starts Hermes by itself after 0.25 s.
    page.root.holdHydration = true
    page.root.loadBundle(baked: baked, bundle: bundle, initialSize: page.root.bounds.size, deferHermes: true)
    XCTAssertTrue(page.root.metrics.bakedLoaded)
    return page
  }

  private func startHermes(_ page: Page) {
    XCTAssertFalse(page.root.isHydrated, "Hermes has not started")
    XCTAssertEqual(page.logs, [], "nothing is heard before Hermes")
    page.root.startHermesIfNeeded()
    XCTAssertTrue(page.root.isHydrated)
    wait(0.3)
  }

  private func wait(_ seconds: TimeInterval) {
    RunLoop.main.run(until: Date().addingTimeInterval(seconds))
  }

  /// What the app hears of an image. `early` is the time between the first screen and Hermes.
  private func heard(_ source: String, early: TimeInterval, takeOver: String = "") -> [String] {
    let page = firstScreen(source, takeOver: takeOver)
    defer { page.root.destroy() }
    if early > 0 { wait(early) }
    startHermes(page)
    return page.logs.filter { $0.hasPrefix("heard:") }
  }

  /// The control: the same page hears a load that comes after Hermes.
  func testLoadAfterHermesStarts() {
    XCTAssertEqual(heard(Self.pixel, early: 0), ["heard:load"])
  }

  func testLoadBeforeHermesStarts() {
    XCTAssertEqual(heard(Self.pixel, early: 0.3), ["heard:load"])
  }

  func testErrorBeforeHermesStarts() {
    XCTAssertEqual(heard("data:image/png;base64,AAAA", early: 0.3), ["heard:error"])
  }

  func testAnEarlyLoadIsHeardOnceWhenTheBundleBindsItAgain() {
    let bind = "__bn.handlers(image, 0); __bn.commit(); __bn.handlers(image, \(BAKE_HANDLER_LOAD));"
    XCTAssertEqual(heard(Self.pixel, early: 0.3, takeOver: bind), ["heard:load"])
  }

  /// As on the web, where an `img` outside the document still gets its `load` while a script holds it.
  /// In a real app the JavaScript driver lets go of an image that it removes, so no handler hears it.
  func testARemovedImageThatTheAppStillHoldsIsHeardOnce() {
    let remove = "__bn.remove(__bn.root(), image);"
    XCTAssertEqual(heard(Self.pixel, early: 0.3, takeOver: remove), ["heard:load"])
  }

  /// An app with two screens: the runtime of the first one does not count for the second.
  func testASecondRootHearsItsOwnEarlyLoadOnce() {
    let first = firstScreen(Self.pixel)
    defer { first.root.destroy() }
    startHermes(first)
    let logsOfFirst = first.logs

    let second = firstScreen(Self.pixel)
    defer { second.root.destroy() }
    wait(0.3)
    startHermes(second)
    XCTAssertEqual(second.logs.filter { $0.hasPrefix("heard:") }, ["heard:load"])
    XCTAssertEqual(first.logs, logsOfFirst, "the first root hears nothing of the second")
  }
}
#endif
