#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A scroll view reaches as far as its content does, also when a change makes the content of a child larger than the
/// child: then no child of the scroll view gets another frame. In a root that is smaller than the window and not at its
/// corner. The page is written through the engine of the app, as an app does it. `scroll_range.rs` in bake-core has the
/// rule for the calls.
@MainActor
final class ScrollRangeTests: XCTestCase {
  private var window: UIWindow!
  private var root: BakeNativeRootView!

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
  }

  override func tearDown() async throws {
    root?.destroy()
    root = nil
    window.isHidden = true
    window = nil
  }

  /// A scroll view of 200 x 100 with one child of 160 x 20. `change` runs when the test says so.
  private func show(_ page: String, change: String = "") async throws -> UIScrollView {
    let size = CGSize(width: 240, height: 300)
    root = BakeNativeRootView(frame: CGRect(origin: CGPoint(x: 24, y: 100), size: size))
    try XCTUnwrap(window.rootViewController).view.addSubview(root)
    let script = """
      var VIEW = 0, TEXT = 1, SCROLL = 3;
      var CHILD = "flex-shrink: 0; width: 160px; height: 20px; font-size: 16px; white-space: pre; line-height: ";
      function node(parent, kind, style) {
        var made = __bn.create(kind);
        __bn.attr(made, "style", style);
        __bn.insert(parent, made, null);
        return made;
      }
      function lines(count) {
        var words = [];
        for (var i = 0; i < count; i++) words.push("line " + i);
        return words.join("\\n");
      }
      var scroll = node(__bn.root(), SCROLL, "overflow: scroll; flex-shrink: 0; width: 200px; height: 100px");
      \(page)
      globalThis.__bnHostEvent = function (name) {
        if (name === "change") { \(change); __bn.commit(); }
      };
      __bn.commit();
      """
    root.loadBundle(baked: nil, bundle: Data(script.utf8), initialSize: size, deferHermes: false)
    await settle()
    return try XCTUnwrap(scrollView(in: root), "no scroll view")
  }

  private func scrollView(in view: UIView) -> UIScrollView? {
    if let found = view as? BakeScrollView, found !== root.pageScrollView { return found }
    return view.subviews.lazy.compactMap { self.scrollView(in: $0) }.first
  }

  private func settle() async {
    window.layoutIfNeeded()
    for _ in 0..<3 { await drainMainQueue() }
    window.layoutIfNeeded()
    await drainMainQueue()
  }

  private func change() async {
    root.sendEvent("change")
    await settle()
  }

  private func range(_ scroll: UIScrollView) -> CGSize {
    CGSize(width: scroll.contentSize.width - scroll.bounds.width, height: scroll.contentSize.height - scroll.bounds.height)
  }

  private func text(_ lines: Int) -> String {
    "var text = node(scroll, TEXT, CHILD + '20px'); __bn.text(text, lines(\(lines)));"
  }

  func testATextThatIsWrittenLaterCanBeScrolledTo() async throws {
    let scroll = try await show(text(1), change: "__bn.text(text, lines(7))")
    XCTAssertEqual(range(scroll), .zero, "SETUP: one line")
    await change()
    XCTAssertEqual(range(scroll), CGSize(width: 0, height: 40), "seven lines of 20 in 100")
  }

  func testANewPageHasItsRange() async throws {
    let scroll = try await show(text(7))
    XCTAssertEqual(range(scroll), CGSize(width: 0, height: 40), "seven lines of 20 in 100")
  }

  func testAStyleAloneMakesTheContentLarger() async throws {
    let scroll = try await show(text(2), change: "__bn.attr(text, 'style', CHILD + '60px')")
    XCTAssertEqual(range(scroll), .zero, "SETUP: two lines of 20")
    await change()
    XCTAssertEqual(range(scroll), CGSize(width: 0, height: 20), "two lines of 60 in 100")
  }

  func testAShorterTextAtTheEndOfTheScroll() async throws {
    let scroll = try await show(text(7), change: "__bn.text(text, lines(1))")
    scroll.contentOffset.y = 40
    await settle()
    XCTAssertEqual(scroll.contentOffset.y, 40, "SETUP: the end")
    await change()
    XCTAssertEqual(range(scroll), .zero, "one line")
    XCTAssertEqual(scroll.contentOffset, .zero, "one line")
  }

  func testAWiderGrandchildCanBeScrolledToSideways() async throws {
    let scroll = try await show(
      """
      var child = node(scroll, VIEW, "flex-shrink: 0; width: 160px; height: 20px");
      var inside = node(child, VIEW, "width: 160px; height: 20px");
      """,
      change: "__bn.attr(inside, 'style', 'width: 300px; height: 20px')"
    )
    XCTAssertEqual(range(scroll), .zero, "SETUP: as wide as its parent")
    await change()
    XCTAssertEqual(range(scroll), CGSize(width: 100, height: 0), "300 in 200")
  }
}
#endif
