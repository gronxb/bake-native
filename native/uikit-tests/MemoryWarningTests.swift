#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// iOS warns the app of short memory, and every open root gives back the nodes of its removed pages. The app calls
/// nothing (#547). The roots are smaller than the window and not at its corner.
@MainActor
final class MemoryWarningTests: XCTestCase {
  private var window: UIWindow!
  private var roots: [BakeNativeRootView] = []

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
  }

  override func tearDown() async throws {
    for root in roots { root.destroy() }
    roots = []
    window.isHidden = true
    window = nil
  }

  private static let page = """
    var b = __bn, root = b.root(), page = [];
    function open() {
      var top = b.create(0);
      b.insert(root, top, null);
      page = [top];
      for (var i = 1; i < 1000; i++) {
        var row = b.create(0);
        b.insert(top, row, null);
        page.push(row);
      }
      b.commit();
    }
    function close() { b.remove(root, page[0]); page = []; b.commit(); }
    globalThis.__bnHostListeners["page"] = [function (what) { what === "open" ? open() : close(); }];
    """

  private func open(y: CGFloat) -> BakeNativeRootView {
    let root = BakeNativeRootView(frame: CGRect(x: 24, y: y, width: 300, height: 200))
    roots.append(root)
    window.rootViewController!.view.addSubview(root)
    root.loadBundle(baked: nil, bundle: Data(Self.page.utf8), initialSize: root.bounds.size, deferHermes: false)
    return root
  }

  private func nodes(_ root: BakeNativeRootView) -> UInt32 {
    root.doc.map { $0.use { core in bake_native_doc_live_node_count(core) } } ?? 0
  }

  private func wait(for what: String, line: UInt = #line, until done: () -> Bool) {
    let end = Date().addingTimeInterval(10)
    while !done() {
      guard Date() < end else { return XCTFail("not within 10 seconds: \(what)", line: line) }
      RunLoop.main.run(until: Date().addingTimeInterval(0.01))
    }
  }

  func testAWarningGivesBackTheRemovedPagesOfEveryRoot() {
    let cards = [open(y: 120), open(y: 420)]
    let before = cards.map(nodes)
    for card in cards {
      card.sendEvent("page", payload: "open")
      card.sendEvent("page", payload: "close")
    }
    XCTAssertEqual(cards.map(nodes), before.map { $0 + 1000 }, "JavaScript still holds them")
    NotificationCenter.default.post(name: UIApplication.didReceiveMemoryWarningNotification, object: nil)
    XCTAssertEqual(cards.map(nodes), before.map { $0 + 1000 }, "never inside the warning")
    // Nothing commits here: the nodes come back by themselves.
    wait(for: "the nodes of both pages") { cards.map(nodes) == before }
  }

  func testTheBackgroundGivesThemBackToo() {
    let card = open(y: 120)
    let before = nodes(card)
    card.sendEvent("page", payload: "open")
    card.sendEvent("page", payload: "close")
    NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
    wait(for: "the nodes of the page") { nodes(card) == before }
    NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
  }
}
#endif
