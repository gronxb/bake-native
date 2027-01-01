#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// How far the page scrolls when the core says that it is 0 high: before it has content, while it is not displayed, and
/// when it is fixed to the window. In a root that is smaller than the window and not at its corner.
@MainActor
final class PageWithoutHeightTests: XCTestCase {
  private let size = CGSize(width: 390, height: 460)
  private var window: UIWindow!
  private var root: BakeNativeRootView!
  private var heights: [CGFloat] = []

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 430, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
  }

  override func tearDown() async throws {
    root?.destroy()
    root = nil
    window.isHidden = true
    window = nil
  }

  private func settle() async {
    window.layoutIfNeeded()
    for _ in 0..<3 { await drainMainQueue() }
    window.layoutIfNeeded()
    await drainMainQueue()
  }

  /// A page with one box of `box` in it, from the start or when the host says so.
  private func show(_ css: String, box: String, later: Bool = false, fits: Bool = false) async throws {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
    let js = """
      function add() {
        var box = __bn.create(0);
        __bn.attr(box, "style", "flex-shrink: 0; \(box)");
        __bn.insert(__bn.root(), box, null);
        __bn.commit();
      }
      globalThis.__bnHostEvent = function (name) { if (name === "add") add(); };
      \(later ? "__bn.commit();" : "add();")
      """
    try "body { margin: 0 } \(css)".write(to: folder.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try js.write(to: folder.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
    root = BakeNativeRootView(frame: CGRect(origin: CGPoint(x: 20, y: 100), size: size))
    root.fitsContent = fits
    root.onContentHeight = { [weak self] in self?.heights.append($0) }
    try XCTUnwrap(window.rootViewController).view.addSubview(root)
    root.loadBundle(at: folder, initialSize: size, deferHermes: false)
    await settle()
  }

  /// What the page scrolls over, whether a finger moves it, and that its views have a box to be touched in.
  private func check(
    _ width: CGFloat, _ height: CGFloat, scrolls: Bool, _ what: String, file: StaticString = #filePath, line: UInt = #line
  ) {
    let scroll = root.pageScrollView
    XCTAssertEqual(scroll.contentSize.width, width, accuracy: 0.5, "\(what): width", file: file, line: line)
    XCTAssertEqual(scroll.contentSize.height, height, accuracy: 0.5, "\(what): height", file: file, line: line)
    XCTAssertEqual(scroll.isScrollEnabled, scrolls, "\(what): scrolls", file: file, line: line)
    let frame = root.pageContentView.frame
    XCTAssertGreaterThanOrEqual(frame.width, root.bounds.width - 0.5, "\(what): box", file: file, line: line)
    XCTAssertGreaterThanOrEqual(frame.height, root.bounds.height - 0.5, "\(what): box", file: file, line: line)
  }

  func testAPageWithoutContentFillsTheRootUntilContentComes() async throws {
    try await show("", box: "height: 900px", later: true)
    check(390, 460, scrolls: false, "empty")
    root.sendEvent("add")
    await settle()
    check(390, 900, scrolls: true, "with content")
  }

  func testAPageThatIsNotDisplayedHasNothingToScroll() async throws {
    try await show("@media (max-width: 300px) { body { display: none } }", box: "height: 900px")
    check(390, 900, scrolls: true, "displayed")
    root.pageScrollView.contentOffset.y = 200
    await settle()
    root.frame.size.width = 250
    await settle()
    check(250, 460, scrolls: false, "not displayed")
    XCTAssertEqual(root.pageScrollView.contentOffset.y, 0, accuracy: 0.5, "not displayed: offset")
    root.frame.size.width = 390
    await settle()
    check(390, 900, scrolls: true, "displayed again")
    XCTAssertEqual(root.pageScrollView.contentOffset.y, 0, accuracy: 0.5, "displayed again: offset")
  }

  func testAPageThatIsFixedToTheWindowDoesNotScroll() async throws {
    for fixed in ["html", "body", "#root"] {
      try await show("html { overflow: auto } \(fixed) { position: fixed; width: 100% }", box: "height: 900px")
      check(390, 460, scrolls: false, fixed)
      let box = try XCTUnwrap(root.pageContentView.subviews.first { $0.frame.height > 800 }, fixed)
      XCTAssertNotNil(root.hitTest(CGPoint(x: 10, y: 400), with: nil), "\(fixed): a touch")
      XCTAssertEqual(box.frame.height, 900, accuracy: 0.5, fixed)
      XCTAssertFalse(root.pageScrollView.isScrollEnabled, "\(fixed): after a touch")
      root.destroy()
      root.removeFromSuperview()
    }
  }

  func testAPageThatBodyCutsScrollsDownOnly() async throws {
    for (css, width) in [
      ("html { overflow: auto }", 600), ("html { overflow: auto } body { overflow: hidden }", 390), ("body { overflow-x: hidden }", 600),
    ] as [(String, CGFloat)] {
      try await show(css, box: "width: 600px; height: 900px")
      check(width, 900, scrolls: true, css)
      _ = root.hitTest(CGPoint(x: 10, y: 400), with: nil)
      XCTAssertTrue(root.pageScrollView.isScrollEnabled, "\(css): after a touch")
      root.destroy()
      root.removeFromSuperview()
    }
  }

  /// The host makes this root as high as its content. A height of 0 is never told, as before.
  func testARootThatWrapsItsContentKeepsItsLastHeight() async throws {
    try await show("@media (max-width: 300px) { body { display: none } }", box: "height: 120px", later: true, fits: true)
    XCTAssertEqual(heights, [], "empty")
    XCTAssertEqual(root.intrinsicContentSize.height, 1, accuracy: 0.5, "empty")
    root.sendEvent("add")
    await settle()
    XCTAssertEqual(heights, [120], "with content")
    XCTAssertEqual(root.intrinsicContentSize.height, 120, accuracy: 0.5, "with content")
    root.frame.size.width = 250
    await settle()
    XCTAssertEqual(heights, [120], "not displayed")
    XCTAssertEqual(root.intrinsicContentSize.height, 120, accuracy: 0.5, "not displayed")
    XCTAssertFalse(root.pageScrollView.isScrollEnabled, "the host scrolls")
  }

  /// Also a page that is fixed to the window gives such a root its height.
  func testARootThatWrapsAFixedPageIsAsHighAsIt() async throws {
    try await show("body { position: fixed; width: 100% }", box: "height: 120px", fits: true)
    XCTAssertEqual(root.intrinsicContentSize.height, 120, accuracy: 0.5)
  }
}
#endif
