#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// After a commit or a window change a scroll offset lies between 0 and content minus box, and the app hears of a new one
/// once. In a root that is smaller than the window and not at its corner. The numbers are those of `scroll_limit.rs` in
/// bake-core and of `ScrollLimitDeviceTest` on Android.
///
/// UIKit moves a scroll view at rest by itself. So most of this passes without the core's rule too, and shows that the two
/// together still send one event. A test has no finger, so an overscroll that a finger holds is not in here.
@MainActor
final class ScrollLimitTests: XCTestCase {
  private let width: CGFloat = 240
  private var window: UIWindow!
  private var root: BakeNativeRootView!
  /// The offsets that the page heard of.
  private var heard: [Int] = []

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

  private func show(_ page: String, change: String, height: CGFloat = 460) async throws {
    root?.destroy()
    root?.removeFromSuperview()
    root = BakeNativeRootView(frame: CGRect(x: 24, y: 100, width: width, height: height))
    try XCTUnwrap(window.rootViewController).view.addSubview(root)
    root.registerModule("Heard") { [weak self] _, args in
      if let offset = (args.first as? NSNumber)?.intValue { self?.heard.append(offset) }
      return ""
    }
    let start = """
      var VIEW = 0, SCROLL = 3, PRESS = 1, ON_SCROLL = 2, lines = [];
      // The hosts send this event for a scroll view inside the page too.
      var ofThePage = false;
      function node(parent, kind, style) {
        var made = __bn.create(kind);
        __bn.attr(made, "style", style);
        __bn.insert(parent, made, null);
        return made;
      }
      __bnDispatch = function (key, type, payload, extra) {
        if (type === "scroll") __bn.invokeModule("Heard", "save", [Math.round(extra.y)]);
        return 0;
      };

      """
    // The page changes when the host says so.
    let end = """

      globalThis.__bnHostEvent = function (name, value) {
        if (name === "scroll" && ofThePage) __bn.invokeModule("Heard", "save", [Math.round(value.y)]);
        if (name === "change") { \(change) }
      };
      __bn.commit();
      """
    root.loadBundle(
      baked: nil, bundle: Data((start + page + end).utf8), initialSize: CGSize(width: width, height: height), deferHermes: false
    )
    await settle()
  }

  private func settle() async {
    window.layoutIfNeeded()
    for _ in 0..<3 { await drainMainQueue() }
    window.layoutIfNeeded()
    await drainMainQueue()
  }

  /// A scroll view of 150 with six lines of 50, the first one sticky.
  private let lines = """
    var scroll = node(__bn.root(), SCROLL, "");
    __bn.handlers(scroll, ON_SCROLL);
    function box(height) { __bn.attr(scroll, "style", "position: relative; width: 200px; flex-shrink: 0; height: " + height + "px"); }
    box(150);
    for (var i = 0; i < 6; i++)
      lines.push(node(scroll, VIEW, (i ? "" : "position: sticky; top: 0; width: 130px; ") + "flex-shrink: 0; height: 50px"));
    """

  private func find<T: UIView>(_ view: UIView, _ type: T.Type, where matches: (T) -> Bool = { _ in true }) -> T? {
    if let found = view as? T, matches(found) { return found }
    for child in view.subviews {
      if let found = find(child, type, where: matches) { return found }
    }
    return nil
  }

  private func scrollView() throws -> BakeScrollView {
    try XCTUnwrap(find(root, BakeScrollView.self) { $0 !== root.pageScrollView }, "no scroll view")
  }

  /// Puts the content at `offset`, forgets what the page heard of it, and changes the page.
  private func change(_ scroll: UIScrollView, from offset: CGFloat) async {
    scroll.contentOffset.y = offset
    XCTAssertEqual(scroll.contentOffset.y, offset, "SETUP: the offset")
    await settle()
    heard = []
    root.sendEvent("change")
    await settle()
  }

  func testATallerBoxAndShorterContentMoveTheOffsetToTheNewEnd() async throws {
    for (what, js, end) in [
      ("the box from 150 to 450", "box(450)", 0),
      ("the box from 150 to 250", "box(250)", 50),
      ("two of six lines leave", "__bn.remove(scroll, lines[4]); __bn.remove(scroll, lines[5])", 50),
    ] {
      try await show(lines, change: "\(js); __bn.commit();")
      let scroll = try scrollView()
      await change(scroll, from: 150)
      XCTAssertEqual(scroll.contentOffset.y, CGFloat(end), accuracy: 0.5, what)
      XCTAssertEqual(heard, [end], "\(what): the app hears it once")
      let sticky = try XCTUnwrap(find(scroll, UIView.self) { abs($0.bounds.width - 130) < 0.5 })
      let place = sticky.convert(sticky.bounds, to: root).minY - scroll.convert(scroll.bounds, to: root).minY
      XCTAssertEqual(place, 0, accuracy: 0.5, "\(what): the sticky line is at the start of the box")
    }
  }

  func testAnOffsetThatIsStillInsideStays() async throws {
    try await show(lines, change: "box(100); __bn.commit();")
    let scroll = try scrollView()
    await change(scroll, from: 150)
    XCTAssertEqual(scroll.contentOffset.y, 150, accuracy: 0.5)
    XCTAssertEqual(heard, [])
  }

  /// The core leaves the overscroll past the end alone, and UIKit ends it at the new end.
  func testAnOverscrollPastTheEndEndsAtTheNewEnd() async throws {
    try await show(lines, change: "box(250); __bn.commit();")
    let scroll = try scrollView()
    await change(scroll, from: 190)
    for _ in 0..<20 where abs(scroll.contentOffset.y - 50) > 0.5 { try await Task.sleep(nanoseconds: 50_000_000) }
    XCTAssertEqual(scroll.contentOffset.y, 50, accuracy: 0.5)
  }

  /// UIKit moves the content to a new end by itself, so the core's command for that end names the place where the content
  /// already is. A call of `setContentOffset` for it could still stop a scroll that runs.
  func testACommandToThePlaceOfTheContentDoesNotReachUIKit() {
    let scroll = RecordingScrollView(frame: CGRect(x: 0, y: 0, width: 200, height: 150))
    scroll.contentInsetAdjustmentBehavior = .never
    scroll.showsVerticalScrollIndicator = false
    scroll.showsHorizontalScrollIndicator = false
    scroll.contentSize = CGSize(width: 200, height: 300)
    scroll.contentOffset.y = 50
    XCTAssertEqual(scroll.contentOffset.y, 50, "SETUP: the offset")
    scroll.commands = []
    let host = BakeUIKitHost()
    host.scroll(scroll, x: 0, y: 50, animated: 0)
    XCTAssertEqual(scroll.commands, [], "the content is there already")
    scroll.commands = []
    host.scroll(scroll, x: 0, y: 100, animated: 0)
    XCTAssertEqual(scroll.commands, [CGPoint(x: 0, y: 100)], "another place")
    XCTAssertEqual(scroll.contentOffset.y, 100, "another place")
  }

  func testAPageInATallerRootAndAShorterPageEndAtTheNewEnd() async throws {
    let page = """
      ofThePage = true;
      var page = node(__bn.root(), VIEW, "flex-shrink: 0");
      for (var i = 0; i < 6; i++) lines.push(node(page, VIEW, "flex-shrink: 0; height: 50px"));
      """
    for taller in [true, false] {
      let what = taller ? "the root from 150 to 250" : "two of six lines leave"
      let js = taller ? "" : "__bn.remove(page, lines[4]); __bn.remove(page, lines[5]); __bn.commit();"
      try await show(page, change: js, height: 150)
      let scroll: UIScrollView = root.pageScrollView
      if taller {
        scroll.contentOffset.y = 150
        XCTAssertEqual(scroll.contentOffset.y, 150, "SETUP: the offset")
        heard = []
        root.frame.size.height = 250
        await settle()
      } else {
        await change(scroll, from: 150)
      }
      XCTAssertEqual(scroll.contentOffset.y, 50, accuracy: 0.5, what)
      // The event of the page has its height too, so a new height can send one more.
      XCTAssertEqual(heard.last, 50, "\(what): the app hears it")
    }
  }
}

/// Notes each `setContentOffset(_:animated:)`.
private final class RecordingScrollView: UIScrollView {
  var commands: [CGPoint] = []

  override func setContentOffset(_ contentOffset: CGPoint, animated: Bool) {
    commands.append(contentOffset)
    super.setContentOffset(contentOffset, animated: animated)
  }
}
#endif
