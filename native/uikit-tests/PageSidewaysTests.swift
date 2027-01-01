#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// How a page moves sideways under a finger and by `scrollTo`, read from its scroll view. The numbers are those of Chromium
/// in `page_extent.rs` of bake-core. In a root that is smaller than the window and not at its corner.
@MainActor
final class PageSidewaysTests: XCTestCase {
  private static let cut = "html { overflow-y: auto } body { overflow-x: hidden }"
  /// The styles, the position of the child of 600, how far the app scrolls sideways, and whether a finger does.
  private let cases: [(css: String, position: String, range: CGFloat, finger: Bool)] = [
    ("", "static", 320, true),
    ("", "absolute", 320, true),
    ("", "fixed", 0, false),
    ("body { overflow-x: hidden }", "static", 320, false),
    ("body { overflow-x: hidden }", "absolute", 320, false),
    (cut, "static", 0, false),
    (cut, "absolute", 320, true),
    (cut, "fixed", 0, false),
    (cut + " body { position: relative }", "absolute", 0, false),
    (cut + " #root { position: relative }", "absolute", 0, false),
    (cut + " html { position: fixed; width: 100% }", "absolute", 0, false),
  ]
  private let size = CGSize(width: 280, height: 160)
  private var window: UIWindow!
  private var root: BakeNativeRootView!

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
  }

  override func tearDown() async throws {
    close()
    window.isHidden = true
    window = nil
  }

  private func close() {
    root?.destroy()
    root?.removeFromSuperview()
    root = nil
  }

  private func settle() async {
    window.layoutIfNeeded()
    for _ in 0..<3 { await drainMainQueue() }
    window.layoutIfNeeded()
    await drainMainQueue()
  }

  private func show(_ css: String, _ position: String, rightToLeft: Bool, height: Int = 400) async throws {
    close()
    root = BakeNativeRootView(frame: CGRect(origin: CGPoint(x: 24, y: 200), size: size))
    try XCTUnwrap(window.rootViewController).view.addSubview(root)
    let js = """
      __bn.stylesheet(`html { direction: \(rightToLeft ? "rtl" : "ltr") } body { margin: 0 } \(css)`, "page");
      function add(style) {
        var made = __bn.create(0);
        __bn.attr(made, "style", "flex-shrink: 0; " + style);
        __bn.insert(__bn.root(), made, null);
      }
      add("height: \(height)px");
      add("position: \(position); top: 0; \(rightToLeft ? "right" : "left"): 0; width: 600px; height: 30px");
      globalThis.__bnHostEvent = function (name, value) {
        if (name === "to") __bn.scrollTo(__bn.root(), Number(value), 0, 0);
      };
      __bn.commit();
      """
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: size, deferHermes: false)
    await settle()
  }

  /// Where the child as wide as the window is, from the left edge of the root.
  private func place(height: CGFloat = 400) throws -> CGFloat {
    let child = try XCTUnwrap(root.pageContentView.subviews.first { abs($0.frame.height - height) < 0.5 }, "no child")
    return child.convert(child.bounds, to: root).minX
  }

  private func check(
    _ what: String, range: CGFloat, finger: Bool, at offset: CGFloat, child: CGFloat, line: UInt = #line
  ) throws {
    let scroll = root.pageScrollView
    XCTAssertEqual(scroll.contentSize.width, 280 + range, accuracy: 0.5, "\(what): content", line: line)
    XCTAssertEqual(scroll.contentOffset.x, offset, accuracy: 0.5, "\(what): offset", line: line)
    XCTAssertEqual(try place(), child, accuracy: 0.5, "\(what): the other child", line: line)
    XCTAssertEqual(!scroll.holdsSideways && range > 0, finger, "\(what): finger", line: line)
  }

  /// A finger that wants `way` sideways. A test has none, so the scroll view is told that it is there.
  private func drag(by way: CGFloat) {
    let scroll = root.pageScrollView
    let activity = scroll.scrollActivity
    scroll.scrollActivity = { _ in true }
    scroll.contentOffset.x += way
    scroll.scrollActivity = activity
  }

  func testAPageMovesSidewaysAsInABrowser() async throws {
    for (css, position, range, finger) in cases {
      for rightToLeft in [false, true] {
        let name = "\(rightToLeft ? "rtl" : "ltr") \(css) | \(position)"
        try await show(css, position, rightToLeft: rightToLeft)
        let (start, sign): (CGFloat, CGFloat) = rightToLeft ? (range, -1) : (0, 1)
        try check("\(name), first", range: range, finger: finger, at: start, child: 0)
        _ = root.hitTest(CGPoint(x: 10, y: 100), with: nil)
        XCTAssertEqual(root.pageScrollView.isScrollEnabled, !css.contains("fixed"), "\(name): scrolls after a touch")
        try check("\(name), after a touch", range: range, finger: finger, at: start, child: 0)
        drag(by: sign * 50)
        // Without a range UIKit itself holds the page, which this does not show.
        if range > 0 { XCTAssertEqual(try place(), finger ? -sign * 50 : 0, accuracy: 0.5, "\(name): dragged") }
        let way = min(range, 100)
        root.sendEvent("to", payload: "\(Int(sign * 100))")
        // The command runs with the next turn of the main queue, before another update of the page.
        await drainMainQueue()
        try check("\(name), scrollTo", range: range, finger: finger, at: start + sign * way, child: -sign * way)
        await settle()
        try check("\(name), after scrollTo", range: range, finger: finger, at: start + sign * way, child: -sign * way)
        if range > 0, !finger {
          drag(by: sign * 50)
          XCTAssertEqual(try place(), -sign * way, accuracy: 0.5, "\(name): dragged after scrollTo")
        }
      }
    }
  }

  /// The page is as high as the window, so that it only moves sideways.
  func testATouchDoesNotStopAPageThatIsOnlyWide() async throws {
    for (css, scrolls) in [("", true), ("body { overflow-x: hidden }", false)] {
      try await show(css, "static", rightToLeft: false, height: 50)
      XCTAssertEqual(root.pageScrollView.isScrollEnabled, scrolls, "\(css): first")
      _ = root.hitTest(CGPoint(x: 10, y: 100), with: nil)
      XCTAssertEqual(root.pageScrollView.isScrollEnabled, scrolls, "\(css): after a touch")
    }
  }
}
#endif
