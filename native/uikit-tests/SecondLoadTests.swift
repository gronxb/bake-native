#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// A root view takes one bundle. A second load must not reach the screen of the first.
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

  /// A root smaller than the window and not at its corner, and what its JavaScript logs.
  private func withRoot(_ body: (_ root: BakeNativeRootView, _ logs: () -> [String]) throws -> Void) rethrows {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: CGRect(x: 24, y: 140, width: 300, height: 260))
    window.rootViewController!.view.addSubview(root)
    defer {
      root.destroy()
      window.isHidden = true
    }
    var logs: [String] = []
    root.onJsLog = { _, text in logs.append(text) }
    try body(root) { logs }
  }

  /// A folder with the other app, its sheet, a font list and one prefetch.
  private func otherFolder() throws -> URL {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("second-load-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
    try Self.other.write(to: folder.appendingPathComponent("app.hbc"))
    try Self.otherScreen().write(to: folder.appendingPathComponent("app.baked"))
    try Data("{}".utf8).write(to: folder.appendingPathComponent("manifest.json"))
    try Data(".box { width: 10px }".utf8).write(to: folder.appendingPathComponent("app.css"))
    return folder
  }

  private func rest() { RunLoop.main.run(until: Date().addingTimeInterval(0.4)) }

  /// Every public way to load, with the other app.
  private func ways() throws -> [(name: String, load: (BakeNativeRootView) -> Void)] {
    let (folder, size) = (try otherFolder(), CGSize(width: 200, height: 100))
    let hbc = folder.appendingPathComponent("app.hbc")
    return [
      ("folder", { $0.loadBundle(at: folder, initialSize: size, deferHermes: false) }),
      ("folder and screen", { $0.loadBundle(at: folder, screen: "/b", params: ["a": "b"], initialSize: size) }),
      ("files", { $0.loadBundle(hbcURL: hbc, bakedURL: folder.appendingPathComponent("app.baked"), initialSize: size) }),
      ("files without a first screen", { $0.loadBundle(hbcURL: hbc, initialSize: size) }),
      ("bytes", { $0.loadBundle(baked: Self.otherScreen(), bundle: Self.other, initialSize: size) }),
      ("bytes without a first screen", { $0.loadBundle(baked: nil, bundle: Self.other, initialSize: size) }),
    ]
  }

  func testASecondLoadLeavesTheRunningAppAlone() throws {
    for (name, load) in try ways() {
      withRoot { root, logs in
        root.loadBundle(baked: nil, bundle: Self.app, initialSize: root.bounds.size, deferHermes: false)
        let (screen, viewport, made, fonts) = (boxes(root), root.viewportSize, root.host.viewsCreated, BakeBundleFonts.current)
        XCTAssertEqual(screen.count, 1, "SETUP: \(name)")
        XCTAssertEqual(pressEach(root), 1, "SETUP: \(name)")
        XCTAssertEqual(logs(), ["press 1"], "SETUP: \(name)")

        // Also a third call.
        for _ in 0..<2 {
          load(root)
          // At once: the next layout sets the viewport to the size of the root again.
          XCTAssertEqual(root.viewportSize, viewport, "the viewport, \(name)")
          rest()
        }
        XCTAssertEqual(boxes(root), screen, "the screen, \(name)")
        XCTAssertEqual(root.host.viewsCreated, made, "the views, \(name)")
        XCTAssertTrue(BakeBundleFonts.current === fonts, "the fonts, \(name)")
        XCTAssertFalse(root.cssAutoLoaded, "the sheet, \(name)")
        XCTAssertNil(root.bundleDirectory, "the folder, \(name)")
        XCTAssertNil(root.bundleScreen, "the screen of a reload, \(name)")
        XCTAssertEqual(pressEach(root), 1, "the boxes that take a press, \(name)")
        XCTAssertEqual(logs(), ["press 1", "press 2"], "the press, \(name)")
      }
    }
  }

  /// Without a first screen nothing of the second bundle ever came into the page: right before the rule, and after it.
  func testASecondLoadWithoutAFirstScreenLeavesThePageAlone() {
    withRoot { root, logs in
      root.loadBundle(baked: nil, bundle: Self.app, initialSize: root.bounds.size, deferHermes: false)
      let (screen, viewport, made) = (boxes(root), root.viewportSize, root.host.viewsCreated)
      XCTAssertEqual(screen.count, 1, "SETUP")
      root.loadBundle(baked: nil, bundle: Self.other, initialSize: CGSize(width: 200, height: 100), deferHermes: false)
      rest()
      XCTAssertEqual(boxes(root), screen)
      XCTAssertEqual(root.host.viewsCreated, made)
      XCTAssertEqual(root.viewportSize, viewport)
      XCTAssertEqual(pressEach(root), 1)
      XCTAssertEqual(logs(), ["press 1"])
    }
  }

  /// The first screen shows, and JavaScript starts with the next frame. That is too late for another bundle.
  func testAStartThatWaitsForTheNextFrameCounts() throws {
    for (name, load) in try ways() {
      withRoot { root, logs in
        let first = Data("console.log('the first app runs'); __bn.commit();".utf8)
        let box = UIKitBakedFixture.BakedNodeSpec(kind: 0, styles: [(3, 0, 300), (4, 0, 240)])
        let screen = UIKitBakedFixture.encodeBaked(roots: [box], bundleBytes: first, w: 300, h: 260)
        root.loadBundle(baked: screen, bundle: first, initialSize: root.bounds.size, deferHermes: true)
        XCTAssertFalse(root.isHydrated, "SETUP: \(name)")
        let shown = boxes(root)
        XCTAssertEqual(shown.count, 1, "SETUP: \(name)")
        load(root)
        rest()
        XCTAssertEqual(logs(), ["the first app runs"], name)
        XCTAssertEqual(boxes(root), shown, name)
      }
    }
  }

  private func holdFirstScreen(_ root: BakeNativeRootView) {
    root.holdHydration = true
    let first = Data("console.log('the first app runs'); __bn.commit();".utf8)
    let box = UIKitBakedFixture.BakedNodeSpec(kind: 0, styles: [(3, 0, 300), (4, 0, 240)])
    let screen = UIKitBakedFixture.encodeBaked(roots: [box], bundleBytes: first, w: 300, h: 260)
    root.loadBundle(baked: screen, bundle: first, initialSize: root.bounds.size)
    XCTAssertTrue(root.isSnapshotHeld, "SETUP")
    XCTAssertEqual(boxes(root).count, 1, "SETUP")
  }

  /// The first screen is in the page and JavaScript waits for the host. Another first screen would stand below it.
  func testAHeldFirstScreenKeepsItsBundle() throws {
    for (name, load) in try ways() {
      withRoot { root, logs in
        holdFirstScreen(root)
        let (screen, viewport, made) = (boxes(root), root.viewportSize, root.host.viewsCreated)
        load(root)
        XCTAssertEqual(boxes(root), screen, "the screen, \(name)")
        XCTAssertEqual(root.host.viewsCreated, made, "the views, \(name)")
        XCTAssertEqual(root.viewportSize, viewport, "the viewport, \(name)")
        root.startHermesIfNeeded()
        XCTAssertEqual(logs(), ["the first app runs"], name)
      }
    }
  }

  /// What the dev server does with a new build: it empties the root first.
  func testAnEmptiedRootTakesTheNextBundle() {
    withRoot { root, logs in
      holdFirstScreen(root)
      root.resetDocument()
      root.loadBundle(baked: Self.otherScreen(), bundle: Self.other, initialSize: root.bounds.size)
      XCTAssertEqual(boxes(root).count, 2)
      root.startHermesIfNeeded()
      XCTAssertEqual(logs(), ["the other app runs"])
    }
  }

  func testTheHostHearsItOnce() throws {
    for (name, load) in try ways() {
      withRoot { root, _ in
        var warnings: [String] = []
        root.warn = { warnings.append($0) }
        root.loadBundle(baked: nil, bundle: Self.app, initialSize: root.bounds.size, deferHermes: false)
        XCTAssertEqual(warnings, [], name)
        load(root)
        load(root)
        XCTAssertEqual(
          warnings, ["This root view already has a bundle. Create a new root view to load another one."], name)
        root.destroy()
        root.saidOneBundle = false
        load(root)
        XCTAssertEqual(warnings.count, 1, "after destroy, \(name)")
      }
    }
  }

  /// A closed root reads nothing, whichever way the host loads.
  func testALoadAfterDestroyReadsNothing() throws {
    for (name, load) in try ways() {
      withRoot { root, logs in
        root.loadBundle(baked: nil, bundle: Self.app, initialSize: root.bounds.size, deferHermes: false)
        root.destroy()
        load(root)
        XCTAssertNil(root.bundleDirectory, "the folder, \(name)")
        XCTAssertEqual(logs(), [], name)
      }
    }
  }

  func testAnotherRootLoadsAsBefore() {
    withRoot { running, _ in
      running.loadBundle(baked: nil, bundle: Self.app, initialSize: running.bounds.size, deferHermes: false)
      running.loadBundle(baked: nil, bundle: Self.other, initialSize: running.bounds.size, deferHermes: false)
      withRoot { root, logs in
        root.loadBundle(baked: Self.otherScreen(), bundle: Self.other, initialSize: root.bounds.size, deferHermes: false)
        XCTAssertEqual(logs(), ["the other app runs"])
        XCTAssertEqual(boxes(root).count, 2)
      }
    }
  }
}
#endif
