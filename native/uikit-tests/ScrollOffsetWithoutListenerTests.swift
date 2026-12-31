import XCTest
@testable import BakeNativeKit
#if canImport(UIKit)
import UIKit

/// JavaScript reads the offset of the core. So a scroll reaches the core also when nobody listens to `scroll`, and a list
/// sends no event then.
final class ScrollOffsetWithoutListenerTests: XCTestCase {
  /// A list of 40 rows of 50 and a scroll view with 2000 of content, both 200 x 100 and without a listener. The event
  /// `read` gives the two probes, 37 and 39 wide, the `scrollTop` of the list and of the scroll view as their height.
  private let js = """
    var page = __bn.create(0), list = __bn.create(4), scroll = __bn.create(3), content = __bn.create(0);
    __bn.attr(page, "style", "width:280px;height:300px");
    __bn.style(list, 3, 200, 0);
    __bn.style(list, 4, 100, 0);
    __bn.style(list, 110, 40, 0);
    __bn.style(list, 111, 50, 0);
    for (var i = 0; i < 6; i++) {
      var slot = __bn.create(0);
      __bn.attr(slot, "style", "width:200px;height:50px");
      __bn.insert(list, slot, null);
    }
    __bn.attr(scroll, "style", "width:200px;height:100px;flex-shrink:0;overflow:scroll");
    __bn.attr(content, "style", "width:200px;height:2000px;flex-shrink:0");
    __bn.insert(scroll, content, null);
    __bn.insert(page, list, null);
    __bn.insert(page, scroll, null);
    var probes = [37, 39].map(function (width) {
      var probe = __bn.create(0);
      __bn.attr(probe, "style", "position:absolute;left:0;top:0;height:1px;width:" + width + "px");
      __bn.insert(page, probe, null);
      return probe;
    });
    __bn.insert(__bn.root(), page, null);
    globalThis.__bnDispatch = function () {};
    globalThis.__bnHostEvent = function (name) {
      if (name !== "read") return;
      [list, scroll].forEach(function (node, i) {
        var style = "position:absolute;left:0;top:0;width:" + [37, 39][i] + "px;height:" + __bn.scrollSize(node).y + "px";
        __bn.attr(probes[i], "style", style);
      });
      __bn.commit();
    };
    __bn.commit();
    """

  @MainActor
  private func first<V: UIView>(_ type: V.Type, in view: UIView, where fits: (V) -> Bool = { _ in true }) -> V? {
    if let view = view as? V, fits(view) { return view }
    for child in view.subviews {
      if let found = first(type, in: child, where: fits) { return found }
    }
    return nil
  }

  @MainActor
  func testTheCoreHasTheOffsetOfAListAndAScrollViewWithoutAListener() throws {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("bn-scroll-offset-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    try "body { margin: 0 }".write(to: folder.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try js.write(to: folder.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
    // Offset and smaller than its window.
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 800))
    let controller = UIViewController()
    let root = BakeNativeRootView(frame: CGRect(x: 40, y: 120, width: 280, height: 300))
    controller.view.addSubview(root)
    window.rootViewController = controller
    window.makeKeyAndVisible()
    defer {
      root.destroy()
      window.isHidden = true
    }
    root.loadBundle(at: folder, initialSize: root.bounds.size, deferHermes: false)

    func read() throws -> [CGFloat] {
      root.sendEvent("read")
      return try [37, 39].map { (width: CGFloat) in
        try XCTUnwrap(first(UIView.self, in: root) { $0.bounds.width == width }).bounds.height
      }
    }
    XCTAssertEqual(try read(), [0, 0], "SETUP: both at their start")
    let list = try XCTUnwrap(first(BakeCollectionList.self, in: root))
    let scroll = try XCTUnwrap(first(BakeScrollView.self, in: root) { $0 !== root.pageScrollView }, "no scroll view")
    // A scroll view takes the range of the core as its content size in its own layout pass, which nothing has run so far.
    window.layoutIfNeeded()
    XCTAssertEqual(scroll.bounds.size, CGSize(width: 200, height: 100), "SETUP: the box")
    XCTAssertEqual(scroll.contentSize, CGSize(width: 200, height: 2000), "SETUP: the content")
    list.layoutIfNeeded()
    list.setContentOffset(CGPoint(x: 0, y: 265), animated: false)
    list.layoutIfNeeded()
    scroll.setContentOffset(CGPoint(x: 0, y: 130), animated: false)
    XCTAssertEqual(try read(), [265, 130])
  }
}
#endif
