#if canImport(UIKit)
import UIKit
import XCTest
@testable import BakeNativeKit

/// `viewportFit` of bake.config.ts, from manifest.json to the first box of the page. The window has a
/// status bar of `Self.top` points at least, so no test depends on the phone it runs on.
@MainActor
final class ViewportFitTests: XCTestCase {
  private static let screen = CGRect(x: 0, y: 0, width: 390, height: 844)

  /// The page's first box at the top edge, and a second one that keeps its text clear of the bar.
  private static let page = """
    var bar = __bn.create(0), text = __bn.create(0);
    __bn.className(bar, "bar");
    __bn.className(text, "text");
    __bn.insert(bar, text, null);
    __bn.insert(__bn.root(), bar, null);
    __bn.commit();
  """
  private static let css = """
    body { margin: 0 }
    .bar { width: 100%; padding-top: env(safe-area-inset-top); background-color: #2563eb }
    .text { width: 100px; height: 40px; margin-bottom: env(safe-area-inset-bottom); background-color: #ffffff }
  """

  private struct Page: Equatable {
    var bar: CGRect
    var text: CGRect
  }

  @MainActor
  private final class Screen {
    let window = UIWindow(frame: ViewportFitTests.screen)
    let controller = UIViewController()
    let root: BakeNativeRootView

    init(_ frame: CGRect = ViewportFitTests.screen) {
      root = BakeNativeRootView(frame: frame)
      controller.additionalSafeAreaInsets = UIEdgeInsets(top: 40, left: 0, bottom: 20, right: 0)
      window.rootViewController = controller
      controller.view.addSubview(root)
    }

    func show() {
      window.makeKeyAndVisible()
      layout()
    }

    func layout() {
      window.layoutIfNeeded()
      controller.view.layoutIfNeeded()
      root.layoutIfNeeded()
    }

    /// In the window, as the user sees it.
    func page() throws -> Page {
      let bar = try XCTUnwrap(root.pageContentView.subviews.first)
      let text = try XCTUnwrap(bar.subviews.first)
      return Page(bar: bar.convert(bar.bounds, to: window), text: text.convert(text.bounds, to: window))
    }

    func close() {
      root.destroy()
      window.isHidden = true
    }
  }

  /// As `bake build` writes the bundle, with `fit` in its manifest.
  private func load(_ root: BakeNativeRootView, fit: String?) throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("bn-fit-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    try Self.css.write(to: directory.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try Self.page.write(to: directory.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
    try (fit.map { #"{"viewportFit":"\#($0)"}"# } ?? "{}")
      .write(to: directory.appendingPathComponent("manifest.json"), atomically: true, encoding: .utf8)
    root.loadBundle(at: directory, initialSize: root.bounds.size, deferHermes: false)
  }

  private func appScreen(fit: String?, host: Bool? = nil) throws -> Screen {
    let screen = Screen()
    screen.root.isAppRoot = true
    if let host { screen.root.ignoresSafeArea = host }
    try load(screen.root, fit: fit)
    screen.show()
    return screen
  }

  private func assertCovers(_ screen: Screen, line: UInt = #line) throws {
    let safe = screen.controller.view.safeAreaInsets
    XCTAssertGreaterThanOrEqual(safe.top, 40, line: line)
    let page = try screen.page()
    XCTAssertEqual(page.bar.minY, 0, accuracy: 0.5, "the page starts at the edge", line: line)
    XCTAssertEqual(page.text.minY, safe.top, accuracy: 0.5, "env(safe-area-inset-top)", line: line)
    XCTAssertEqual(page.bar.maxY, safe.top + 40 + safe.bottom, accuracy: 0.5, "env(safe-area-inset-bottom)", line: line)
    XCTAssertEqual(screen.root.viewportSize, screen.root.bounds.size, line: line)
  }

  private func assertInsideTheSafeArea(_ screen: Screen, line: UInt = #line) throws {
    let safe = screen.controller.view.safeAreaInsets
    let page = try screen.page()
    XCTAssertEqual(page.bar.minY, safe.top, accuracy: 0.5, "the page starts below the bar", line: line)
    XCTAssertEqual(page.text.minY, safe.top, accuracy: 0.5, "env(safe-area-inset-top) is 0", line: line)
    XCTAssertEqual(page.bar.maxY, safe.top + 40 + safe.bottom, accuracy: 0.5, "env(safe-area-inset-bottom)", line: line)
  }

  func testOnlyAnAppRootWithoutAValueOfItsHostReadsTheKey() {
    func covers(_ json: String?, app: Bool = true, host: Bool = false) -> Bool? {
      BakeViewportFit.ignoresSafeArea(manifest: json.map { Data($0.utf8) }, isAppRoot: app, setByHost: host)
    }
    let cover = #"{"app":"shop","viewportFit":"cover"}"#
    XCTAssertEqual(covers(cover), true)
    for none in [nil, "", "{}", #"{"viewportFit":"auto"}"#, #"{"viewportFit":true}"#, #"{"viewportFit":"cover""#,
                 #"{"screens":{"viewportFit":"cover"}}"#] as [String?] {
      XCTAssertEqual(covers(none), false, "manifest \(none ?? "none")")
    }
    XCTAssertNil(covers(cover, app: false))
    XCTAssertNil(covers(cover, host: true))
  }

  /// The first layout in a window is the first one that can be seen: the bundle was loaded before,
  /// without any insets, as `viewDidLoad` of the app does.
  func testThePageOfAnAppThatCoversStartsAtTheTopOfTheScreen() throws {
    let screen = try appScreen(fit: "cover")
    defer { screen.close() }
    try assertCovers(screen)
  }

  func testWithoutTheKeyThePageStaysInsideTheSafeArea() throws {
    let screen = try appScreen(fit: nil)
    defer { screen.close() }
    try assertInsideTheSafeArea(screen)
  }

  func testTheHostsOwnValueWins() throws {
    let kept = try appScreen(fit: "cover", host: false)
    defer { kept.close() }
    try assertInsideTheSafeArea(kept)
    let covers = try appScreen(fit: nil, host: true)
    defer { covers.close() }
    try assertCovers(covers)
  }

  /// A card at (30, 0) under the bar and one in the middle of the screen: the app in it may say what
  /// it wants.
  func testACardOfAnotherAppDoesNotMove() throws {
    for frame in [CGRect(x: 30, y: 0, width: 300, height: 300), CGRect(x: 30, y: 400, width: 300, height: 300)] {
      let pages = try [nil, "cover"].map { fit -> Page in
        let screen = Screen(frame)
        defer { screen.close() }
        try load(screen.root, fit: fit)
        screen.show()
        XCTAssertFalse(screen.root.ignoresSafeArea)
        return try screen.page()
      }
      XCTAssertEqual(pages[0], pages[1])
      XCTAssertEqual(pages[0].bar.minX, 30, accuracy: 0.5)
    }
  }

  /// A call bar makes the top inset higher and the turned phone moves it away.
  func testEnvFollowsTheInsetsWhileTheAppRuns() throws {
    let screen = try appScreen(fit: "cover")
    defer { screen.close() }
    for (top, bottom) in [(60, 20), (0, 0), (40, 20)] as [(CGFloat, CGFloat)] {
      screen.controller.additionalSafeAreaInsets = UIEdgeInsets(top: top, left: 0, bottom: bottom, right: 0)
      screen.layout()
      let safe = screen.controller.view.safeAreaInsets
      let page = try screen.page()
      XCTAssertEqual(page.bar.minY, 0, accuracy: 0.5)
      XCTAssertEqual(page.text.minY, safe.top, accuracy: 0.5)
      XCTAssertEqual(page.bar.maxY, safe.top + 40 + safe.bottom, accuracy: 0.5)
    }
  }
}
#endif
