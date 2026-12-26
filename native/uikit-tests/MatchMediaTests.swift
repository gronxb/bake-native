#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// `matchMedia` and `@media` follow the color scheme of the window that shows the root. The page talks to the engine
/// as `packages/core/src/media-query.js` does. The root is smaller than the window and not at its corner.
@MainActor
final class MatchMediaTests: XCTestCase {
  /// The answer of the query when the page starts, and each `change` after it.
  private static let page = """
    var dark = "(prefers-color-scheme: dark)";
    function answer() { return __bn.mediaMatches ? __bn.mediaMatches(dark) : "no matchMedia"; }
    var last = answer();
    globalThis.__bnHostEvent = function (name) {
      if (name === "__bakeMedia" && answer() !== last) console.log("change " + (last = answer()));
    };
    if (__bn.watchMedia) __bn.watchMedia(true);
    var box = __bn.create(0);
    __bn.className(box, "box");
    __bn.insert(__bn.root(), box, null);
    __bn.commit();
    console.log("start " + last);
    """
  private static let css = """
    body { margin: 0 }
    .box { width: 100px; height: 40px }
    @media (prefers-color-scheme: dark) { .box { width: 200px } }
    """

  private var window: UIWindow!
  private var root: BakeNativeRootView!
  /// What the page said, and how wide the box was at that moment.
  private var said: [String] = []

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.overrideUserInterfaceStyle = .light
    window.makeKeyAndVisible()
    root = BakeNativeRootView(frame: CGRect(x: 24, y: 140, width: 300, height: 260))
    said = []
  }

  override func tearDown() async throws {
    root.destroy()
    root = nil
    window.isHidden = true
    window = nil
  }

  private var boxWidth: CGFloat { root.pageContentView.subviews.first?.frame.width ?? 0 }

  private func load() throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("bn-media-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    try Data(Self.page.utf8).write(to: directory.appendingPathComponent("app.js"))
    try Data(Self.css.utf8).write(to: directory.appendingPathComponent("app.css"))
    root.onJsLog = { [unowned self] _, text in said.append("\(text), \(Int(boxWidth))") }
    root.loadBundle(at: directory, initialSize: root.bounds.size, deferHermes: false)
  }

  /// Waits until the CSS of the page has the scheme, and then a little for a second event that must not come.
  private func waitForBox(_ width: CGFloat, line: UInt = #line) {
    let end = Date().addingTimeInterval(5)
    while boxWidth != width, Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) }
    XCTAssertEqual(boxWidth, width, "SETUP: @media follows the scheme", line: line)
    RunLoop.main.run(until: Date().addingTimeInterval(0.2))
  }

  func testAnOpenRootHearsEachChangeOfTheSchemeOnce() throws {
    window.rootViewController!.view.addSubview(root)
    window.layoutIfNeeded()
    try load()
    waitForBox(100)
    XCTAssertEqual(said, ["start false, 100"])

    window.overrideUserInterfaceStyle = .dark
    waitForBox(200)
    XCTAssertEqual(said, ["start false, 100", "change true, 200"])

    window.overrideUserInterfaceStyle = .light
    waitForBox(100)
    XCTAssertEqual(said, ["start false, 100", "change true, 200", "change false, 100"])
  }

  /// An app can load a root before it adds it. The window then has the other scheme than the root had alone.
  func testARootMadeBeforeItsWindowTakesTheSchemeOfTheWindow() throws {
    let alone = root.traitCollection.userInterfaceStyle == .dark
    try load()
    waitForBox(alone ? 200 : 100)
    let start = "start \(alone), \(alone ? 200 : 100)"
    XCTAssertEqual(said, [start])

    window.overrideUserInterfaceStyle = alone ? .light : .dark
    window.rootViewController!.view.addSubview(root)
    window.layoutIfNeeded()
    waitForBox(alone ? 100 : 200)
    XCTAssertEqual(said, [start, "change \(!alone), \(alone ? 100 : 200)"])
  }
}
#endif
