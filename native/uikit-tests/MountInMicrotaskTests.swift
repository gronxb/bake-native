#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// An app whose first screen comes from a loader takes over the baked frame in a microtask of the bundle. The host goes
/// on after the microtasks, so what waited for the app still reaches it. The same app after a timer does not hear it.
@MainActor
final class MountInMicrotaskTests: XCTestCase {
  private enum Mount: String {
    case microtask = "Promise.resolve().then(function() {}).then(mount);"
    case timer = "setTimeout(mount, 100);"
  }

  @MainActor private final class Page {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let root = BakeNativeRootView(frame: CGRect(x: 20, y: 60, width: 320, height: 500))
    var logs: [String] = []

    func close() {
      root.destroy()
      window.isHidden = true
    }
  }

  /// Shows a baked button and a list of 20 rows with 5 slots, 3 rows in view. Hermes waits.
  private func firstScreen(_ when: Mount) throws -> (page: Page, button: BakeView, list: BakeCollectionList) {
    let bundle = Data("""
      function mount() {
        var tree = __bn.takeHydrationTree().children, button = __bn.key(tree[0].h), list = __bn.key(tree[1].h);
        globalThis.__bnDispatch = function(key, type, payload) {
          if (key === button) console.log("button:" + type);
          if (key === list && type === "bind") console.log("row:" + payload % 16777216);
        };
        __bn.commit();
        console.log("mounted");
      }
      \(when.rawValue)
      """.utf8)
    let slots = (0..<5).map { _ in
      UIKitBakedFixture.BakedNodeSpec(kind: 0, styles: [(3, 0, 320), (4, 0, 100)])
    }
    let baked = UIKitBakedFixture.encodeBaked(
      roots: [
        .init(kind: 0, handlers: 1, styles: [(4, 0, 44)]),
        .init(kind: 4, handlers: 2, styles: [(3, 0, 320), (4, 0, 300), (110, 0, 20), (111, 0, 100)], children: slots),
      ],
      bundleBytes: bundle, w: 320, h: 500
    )
    let page = Page()
    let controller = UIViewController()
    controller.view.addSubview(page.root)
    page.window.rootViewController = controller
    page.window.makeKeyAndVisible()
    page.root.onJsLog = { [weak page] _, message in page?.logs.append(message) }
    page.root.holdHydration = true
    page.root.loadBundle(baked: baked, bundle: bundle, initialSize: page.root.bounds.size, deferHermes: true)
    XCTAssertTrue(page.root.metrics.bakedLoaded)
    wait(0.1)
    let views = page.root.pageContentView.subviews
    return (page, try XCTUnwrap(views.first as? BakeView), try XCTUnwrap(views.last as? BakeCollectionList))
  }

  private func wait(_ seconds: TimeInterval) {
    RunLoop.main.run(until: Date().addingTimeInterval(seconds))
  }

  private func start(_ page: Page) {
    XCTAssertEqual(page.logs, [], "Hermes has not started")
    page.root.holdHydration = false
    page.root.startHermesIfNeeded()
    wait(0.4)
    XCTAssertTrue(page.logs.contains("mounted"))
    XCTAssertEqual(page.root.metrics.viewsCreatedOnAdopt, 0)
  }

  /// The tap itself starts Hermes, and is played again after the bundle.
  private func heardOfTheTap(_ when: Mount) throws -> [String] {
    let (page, button, _) = try firstScreen(when)
    defer { page.close() }
    page.root.holdHydration = false
    XCTAssertTrue(button.accessibilityActivate())
    page.root.startHermesIfNeeded()
    wait(0.4)
    XCTAssertTrue(page.logs.contains("mounted"))
    return page.logs.filter { $0 == "button:press" }
  }

  func testATapOnTheBakedFrameReachesTheAppOnce() throws {
    XCTAssertEqual(try heardOfTheTap(.microtask), ["button:press"])
    XCTAssertEqual(try heardOfTheTap(.timer), [], "the control: an app that comes later does not hear it")
  }

  /// Rows 5 and 6 have no slot in the baked frame. The app has to be told of them.
  private func heardOfTheRows(_ when: Mount) throws -> Set<String> {
    let (page, _, list) = try firstScreen(when)
    defer { page.close() }
    list.setContentOffset(CGPoint(x: 0, y: 400), animated: false)
    list.layoutIfNeeded()
    wait(0.1)
    start(page)
    XCTAssertEqual(list.indexPathsForVisibleItems.map(\.item).sorted(), [4, 5, 6])
    return Set(page.logs.filter { ["row:5", "row:6"].contains($0) })
  }

  func testRowsOutsideTheBakedOnesReachTheApp() throws {
    XCTAssertEqual(try heardOfTheRows(.microtask), ["row:5", "row:6"])
    XCTAssertEqual(try heardOfTheRows(.timer), [], "the control: an app that comes later is not told")
  }

  /// Each root has a runtime of its own, so an app that waits holds back no other.
  func testASecondRootDoesNotWaitForTheFirst() throws {
    let (first, _, _) = try firstScreen(.timer)
    defer { first.close() }
    let (second, _, _) = try firstScreen(.microtask)
    defer { second.close() }
    for page in [first, second] {
      page.root.holdHydration = false
      page.root.startHermesIfNeeded()
    }
    XCTAssertEqual([first.logs, second.logs], [[], ["mounted"]])
    wait(0.4)
    XCTAssertEqual([first.logs, second.logs], [["mounted"], ["mounted"]])
  }
}
#endif
