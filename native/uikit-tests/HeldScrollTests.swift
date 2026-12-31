#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A view that was scrolled and then gets `overflow: hidden` stays where it is, in a root that is smaller than the window
/// and not at its corner: the same rows show and take the touches, no finger moves it, and it goes on from there when it
/// scrolls again. The rule is in bake-core, see `held_scroll.rs`.
@MainActor
final class HeldScrollTests: XCTestCase {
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

  /// A box of 200 x 150 with rows of 50. Row n is 100 + n wide. The event `overflow` changes the box.
  private func show() async throws {
    root = BakeNativeRootView(frame: CGRect(x: 24, y: 100, width: 240, height: 460))
    try XCTUnwrap(window.rootViewController).view.addSubview(root)
    let page = """
      var VIEW = 0, PRESS = 1;
      function node(parent, style) {
        var made = __bn.create(VIEW);
        __bn.attr(made, "style", style);
        __bn.insert(parent, made, null);
        return made;
      }
      function overflow(value) { __bn.attr(box, "style", "flex-shrink: 0; width: 200px; height: 150px; overflow: " + value); }
      var box = node(__bn.root(), "");
      overflow("auto");
      __bn.handlers(box, PRESS);
      for (var i = 0; i < 10; i++) node(box, "flex-shrink: 0; height: 50px; width: " + (100 + i) + "px");
      __bnDispatch = function () { return 0; };
      globalThis.__bnHostEvent = function (name) {
        if (name === "hidden" || name === "auto") { overflow(name); __bn.commit(); }
      };
      __bn.commit();
      """
    root.loadBundle(
      baked: nil, bundle: Data(page.utf8), initialSize: CGSize(width: 240, height: 460), deferHermes: false
    )
    await settle()
  }

  private func settle() async {
    window.layoutIfNeeded()
    for _ in 0..<3 { await drainMainQueue() }
    window.layoutIfNeeded()
    await drainMainQueue()
  }

  private func change(_ overflow: String) async {
    root.sendEvent(overflow)
    await settle()
  }

  private func row(_ n: Int, in view: UIView? = nil) -> UIView? {
    let view: UIView = view ?? root
    if abs(view.bounds.width - CGFloat(100 + n)) < 0.25, abs(view.bounds.height - 50) < 0.25 { return view }
    for child in view.subviews {
      if let found = row(n, in: child) { return found }
    }
    return nil
  }

  private func scrollView() throws -> BakeScrollView {
    var at = try XCTUnwrap(row(4), "no row").superview
    while let view = at, !(view is BakeScrollView) { at = view.superview }
    let found = try XCTUnwrap(at as? BakeScrollView, "no scroll view")
    XCTAssertFalse(found === root.pageScrollView, "the box is no scroll view")
    return found
  }

  /// Where row 4 starts in the root, and whether a touch in its middle reaches it.
  private func rowFour() throws -> (y: CGFloat, touched: Bool) {
    let row = try XCTUnwrap(row(4), "no row")
    let frame = row.convert(row.bounds, to: root)
    return (frame.minY, root.hitTest(CGPoint(x: frame.midX, y: frame.midY), with: nil) === row)
  }

  func testAScrolledViewStaysWhereItIsWhileItIsHidden() async throws {
    try await show()
    let start = try rowFour().y
    let scroll = try scrollView()
    scroll.contentOffset.y = 180
    await settle()
    let before = try rowFour()
    XCTAssertEqual(before.y, start - 180, accuracy: 0.5, "SETUP: scrolled")
    XCTAssertTrue(before.touched, "SETUP: a touch reaches the row")

    for (overflow, scrolls) in [("hidden", false), ("auto", true), ("hidden", false), ("auto", true)] {
      await change(overflow)
      let now = try rowFour()
      XCTAssertEqual(now.y, before.y, accuracy: 0.5, "\(overflow): the row is where it was")
      XCTAssertTrue(now.touched, "\(overflow): a touch there reaches it")
      XCTAssertTrue(try scrollView() === scroll, "\(overflow): the same view")
      XCTAssertEqual(scroll.isScrollEnabled, scrolls, "\(overflow): a finger scrolls it")
    }
  }

  /// A plain view takes the presses of its box. The scroll view that stands for it has to do so as well.
  func testAHeldViewStillTakesItsOwnPress() async throws {
    try await show()
    let scroll = try scrollView()
    scroll.contentOffset.y = 180
    await settle()
    await change("hidden")
    let presses = (try scrollView().gestureRecognizers ?? []).filter { $0 is BakeNativeTapGesture }
    XCTAssertEqual(presses.count, 1)
  }
}
#endif
