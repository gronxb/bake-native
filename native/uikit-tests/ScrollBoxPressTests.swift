#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A `View` with `overflow: auto` or `scroll` and an `onPress` is pressed as any other view: on itself and on content
/// without a press of its own. The root is smaller than the window and not at its corner. That a drag is no press is the
/// rule of `BakeNativeTapGesture`, see `BakePressTrackerTests`.
@MainActor
final class ScrollBoxPressTests: XCTestCase {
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

  /// A box of 200 x 150 at the top left with rows of 100 x 50. The second row takes presses itself, as does the page.
  /// A line of text below the box names what was pressed.
  private func show(_ overflow: String) async throws {
    root = BakeNativeRootView(frame: CGRect(x: 24, y: 100, width: 240, height: 460))
    try XCTUnwrap(window.rootViewController).view.addSubview(root)
    let page = """
      var VIEW = 0, TEXT = 1, PRESS = 1;
      var names = {}, pressed = [];
      function node(parent, style) {
        var made = __bn.create(VIEW);
        __bn.attr(made, "style", style);
        __bn.insert(parent, made, null);
        return made;
      }
      function pressable(made, name) { names[__bn.key(made)] = name; __bn.handlers(made, PRESS); }
      pressable(__bn.root(), "page");
      var box = node(__bn.root(), "flex-shrink: 0; width: 200px; height: 150px; overflow: \(overflow)");
      pressable(box, "box");
      for (var i = 0; i < 10; i++) {
        var row = node(box, "flex-shrink: 0; height: 50px; width: 100px");
        if (i === 1) pressable(row, "row");
      }
      var line = __bn.create(TEXT);
      __bn.insert(__bn.root(), line, null);
      function show() { __bn.text(line, "pressed " + pressed.join(" ")); __bn.commit(); }
      globalThis.__bnDispatch = function (key, type) {
        if (type === "press") { pressed.push(names[key]); show(); }
        return 0;
      };
      show();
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

  private func pressed() throws -> [String] {
    let nodes = try XCTUnwrap(root.e2eLayoutDump()?["nodes"] as? [[String: Any]])
    let line = try XCTUnwrap(nodes.compactMap { $0["text"] as? String }.first { $0.hasPrefix("pressed") }, "no line")
    return line.split(separator: " ").dropFirst().map(String.init)
  }

  private func presses(of view: UIView) -> [BakeNativeTapGesture] {
    (view.gestureRecognizers ?? []).filter { type(of: $0) == BakeNativeTapGesture.self }.compactMap {
      $0 as? BakeNativeTapGesture
    }
  }

  /// UIKit gives a lift to the recognizer nearest to the touched view. A test cannot send it a real touch.
  private func tap(_ point: CGPoint) async {
    var at = root.hitTest(point, with: nil)
    while let view = at {
      if let press = presses(of: view).first {
        press.invoke()
        break
      }
      at = view.superview
    }
    await settle()
  }

  func testATapPressesTheBoxAndNotTheChildThatTakesPressesItself() async throws {
    for overflow in ["auto", "scroll"] {
      try await show(overflow)
      XCTAssertEqual(try pressed(), [], "SETUP")
      await tap(CGPoint(x: 150, y: 25))
      XCTAssertEqual(try pressed(), ["box"], "\(overflow): beside the rows")
      await tap(CGPoint(x: 50, y: 25))
      XCTAssertEqual(try pressed(), ["box", "box"], "\(overflow): on a row without a press")
      await tap(CGPoint(x: 50, y: 75))
      XCTAssertEqual(try pressed(), ["box", "box", "row"], "\(overflow): on a row with a press")
      root.destroy()
      root.removeFromSuperview()
    }
  }

  func testAScreenReaderActivatesTheBox() async throws {
    try await show("auto")
    var at = root.hitTest(CGPoint(x: 150, y: 25), with: nil)
    while let view = at, !(view is BakeScrollView) { at = view.superview }
    let box = try XCTUnwrap(at as? BakeScrollView, "no scroll view")
    XCTAssertFalse(box === root.pageScrollView, "SETUP: the box and not the page")
    XCTAssertTrue(box.accessibilityActivate())
    await settle()
    XCTAssertEqual(try pressed(), ["box"])
  }

  /// The view of the page's root is the content inside its scroll view, and that one takes the press of the page.
  func testAPressOfThePageIsHeardOnce() async throws {
    try await show("auto")
    XCTAssertEqual(presses(of: root.pageScrollView).count, 0)
    let empty = CGPoint(x: 220, y: 400)
    var recognizers = 0
    var at = root.hitTest(empty, with: nil)
    while let view = at {
      recognizers += presses(of: view).count
      at = view.superview
    }
    XCTAssertEqual(recognizers, 1, "from the touched view up")
    await tap(empty)
    XCTAssertEqual(try pressed(), ["page"])
  }
}
#endif
