#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// `matchMedia` and `@media` follow the color scheme of the window that shows the root, and always say that the main
/// pointer is a finger. The page talks to the engine as `packages/core/src/media-query.js` does. The root is smaller
/// than the window and not at its corner.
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

  private func load(page: String = MatchMediaTests.page, css: String = MatchMediaTests.css) throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("bn-media-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    try Data(page.utf8).write(to: directory.appendingPathComponent("app.js"))
    try Data(css.utf8).write(to: directory.appendingPathComponent("app.css"))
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

  /// As Chromium on a phone, in the page and in a Modal, which fills the window. Another color scheme asks every query
  /// again and leaves the answer as it is.
  func testTheMainPointerIsAFinger() throws {
    window.rootViewController!.view.addSubview(root)
    window.layoutIfNeeded()
    try load(
      page: """
        var queries = ["(pointer: coarse)", "(hover: none)", "(any-pointer: coarse)", "(any-hover: none)",
          "(pointer: fine)", "(hover: hover)", "(any-pointer: fine)", "(any-hover: hover)"];
        function answers() { return queries.map(function (query) { return __bn.mediaMatches(query) ? 1 : 0; }).join(""); }
        globalThis.__bnHostEvent = function (name) { if (name === "__bakeMedia") console.log("dark " + answers()); };
        __bn.watchMedia(true);
        function box(parent, name) {
          var node = __bn.create(0);
          __bn.className(node, "box");
          __bn.attr(node, "data-testid", name);
          __bn.insert(parent, node, null);
        }
        box(__bn.root(), "in the page");
        var modal = __bn.create(9);
        __bn.attr(modal, "data-bake-level", "1");
        __bn.attr(modal, "aria-modal", "true");
        __bn.attr(modal, "open", "true");
        box(modal, "in the Modal");
        __bn.insert(__bn.root(), modal, null);
        __bn.showModal(modal);
        __bn.commit();
        console.log("light " + answers());
        """,
      css: """
        body { margin: 0 }
        bake-modal { position: fixed; inset: 0; width: 100vw; height: 100dvh }
        .box { width: 100px; height: 40px }
        @media (pointer: coarse) and (hover: none) { .box { width: 200px } }
        @media (pointer: coarse) and (hover: none) and (prefers-color-scheme: dark) { .box { width: 250px } }
        @media (pointer: fine), (hover: hover) { .box { width: 50px } }
        """)
    root.syncOverlayBackdrop()
    waitForBox(200)
    let modal = try XCTUnwrap(root.hoistedModalView)
    let inside = try XCTUnwrap(modal.subviews.first { $0.accessibilityIdentifier == "in the Modal" })
    XCTAssertEqual(inside.frame.width, 200)
    XCTAssertEqual(said, ["light 11110000, 200"])

    window.overrideUserInterfaceStyle = .dark
    waitForBox(250)
    XCTAssertEqual(inside.frame.width, 250)
    XCTAssertEqual(said, ["light 11110000, 200", "dark 11110000, 250"])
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
