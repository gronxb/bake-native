#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// Answers no request for a picture before `answer`.
private final class HeldPicture: URLProtocol, @unchecked Sendable {
  static let host = "removed-page.test"
  private static let lock = NSLock()
  nonisolated(unsafe) private static var waiting: [HeldPicture] = []
  nonisolated(unsafe) private static var png: Data?

  static var count: Int {
    lock.lock()
    defer { lock.unlock() }
    return waiting.count
  }

  /// From now on each request gets the picture at once. Nil: new ones wait again, and old ones are forgotten.
  static func answer(with data: Data?) {
    lock.lock()
    png = data
    let held = waiting
    waiting = []
    lock.unlock()
    if let data { for request in held { request.finish(data) } }
  }

  override class func canInit(with request: URLRequest) -> Bool { request.url?.host == host }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

  override func startLoading() {
    Self.lock.lock()
    let data = Self.png
    if data == nil { Self.waiting.append(self) }
    Self.lock.unlock()
    if let data { finish(data) }
  }

  override func stopLoading() {
    Self.lock.lock()
    Self.waiting.removeAll { $0 === self }
    Self.lock.unlock()
  }

  private func finish(_ data: Data) {
    let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
    client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
    client?.urlProtocol(self, didLoad: data)
    client?.urlProtocolDidFinishLoading(self)
  }
}

/// A page goes away while its pictures still load, its Modal is open and an exit runs. JavaScript keeps all handles, and
/// the memory is trimmed (#547). The root is smaller than the window and not at its corner.
@MainActor
final class RemovedPageTests: XCTestCase {
  private var window: UIWindow!
  private var root: BakeNativeRootView!

  override func setUp() async throws {
    URLProtocol.registerClass(HeldPicture.self)
    HeldPicture.answer(with: nil)
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    root = BakeNativeRootView(frame: CGRect(x: 24, y: 120, width: 280, height: 300))
    window.rootViewController!.view.addSubview(root)
  }

  override func tearDown() async throws {
    root.destroy()
    root = nil
    window.isHidden = true
    window = nil
    URLProtocol.unregisterClass(HeldPicture.self)
  }

  private func rest(_ seconds: TimeInterval = 0.3) {
    RunLoop.main.run(until: Date().addingTimeInterval(seconds))
  }

  private func wait(for what: String, line: UInt = #line, until done: () -> Bool) {
    let end = Date().addingTimeInterval(10)
    while !done() {
      guard Date() < end else { return XCTFail("not within 10 seconds: \(what)", line: line) }
      rest(0.01)
    }
  }

  private func views(_ view: UIView) -> [UIView] { [view] + view.subviews.flatMap(views) }

  /// What the root shows. A Modal has a view controller of its own.
  private func picture() -> Data {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    return UIGraphicsImageRenderer(size: root.bounds.size, format: format).pngData { root.layer.render(in: $0.cgContext) }
  }

  private func nodes() -> UInt32 {
    root.doc.map { $0.use { core in bake_native_doc_live_node_count(core) } } ?? 0
  }

  func testAPageThatIsRemovedInTheMiddleOfItAllLeavesNothing() throws {
    let png = UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8)).pngData {
      UIColor.red.setFill()
      $0.fill(CGRect(x: 0, y: 0, width: 8, height: 8))
    }
    var told: [String] = []
    root.onJsLog = { _, message in if message.hasPrefix("size ") { told.append(message) } }
    root.loadBundle(baked: nil, bundle: Data(Self.app.utf8), initialSize: root.bounds.size, deferHermes: false)
    rest()
    let empty = picture(), before = nodes()

    // The second time the handles of the first page are gone, and other pictures load.
    for round in 1...2 {
      root.sendEvent("open")
      wait(for: "four pictures that load") { HeldPicture.count >= 4 }
      rest(0.6)
      XCTAssertNotNil(root.presentedModalVC?.presentingViewController, "SETUP: the Modal is open")
      XCTAssertGreaterThanOrEqual(views(root).filter { $0 is BakeImageView }.count, 4, "SETUP: rows with pictures")
      XCTAssertNotEqual(picture(), empty, "SETUP: the page is seen")
      let open = nodes()
      XCTAssertGreaterThan(open, before + 20, "SETUP")

      root.sendEvent("leave")
      rest(0.1)
      root.sendEvent("remove")
      root.trimMemory()
      HeldPicture.answer(with: png)
      rest(0.6)
      HeldPicture.answer(with: nil)
      root.trimMemory()
      rest()
      XCTAssertEqual(picture(), empty, "round \(round): nothing of the page is drawn")
      XCTAssertFalse(views(root).contains { $0 is BakeImageView || $0 is BakeCollectionList })
      XCTAssertNil(root.presentedModalVC)
      XCTAssertNil(window.rootViewController?.presentedViewController)
      XCTAssertEqual(nodes(), open, "JavaScript still holds them")

      root.sendEvent("use")
      rest()
      XCTAssertEqual(told, Array(repeating: "size 0 0", count: round))
      XCTAssertEqual(picture(), empty, "round \(round): a write shows nothing")

      root.sendEvent("forget")
      root.trimMemory()
      wait(for: "the nodes of round \(round)") { nodes() == before }
    }
  }

  /// A `List` (4) with a picture (2) in each row, and a `Modal` (9) with one.
  private static let app = """
    var b = __bn, root = b.root(), page = null, held = [], slots = [], images = [], modal, times = 0;
    function make(tag, parent, style) {
      var node = b.create(tag);
      b.attr(node, "style", style);
      if (parent) b.insert(parent, node, null);
      held.push(node);
      return node;
    }
    function picture(name) { return "https://\(HeldPicture.host)/" + times + "-" + name + ".png"; }
    function open() {
      times++;
      slots = [];
      images = [];
      page = make(0, null, "width: 280px; height: 300px; background-color: #0a84ff");
      var list = make(4, page, "width: 200px; height: 200px; background-color: #ffcc00");
      b.style(list, 110, 40, 0);
      b.style(list, 111, 48, 0);
      b.handlers(list, 2);
      for (var i = 0; i < 10; i++) {
        slots.push(make(0, list, "width: 200px; height: 48px"));
        images.push(make(2, slots[i], "width: 40px; height: 40px"));
      }
      modal = make(9, page, "opacity: 1; transition: opacity 2s linear");
      b.attr(modal, "open", "true");
      b.image(make(2, modal, "width: 60px; height: 60px"), picture("modal"));
      b.insert(root, page, null);
      b.showModal(modal);
      b.commit();
    }
    function leave() {
      b.attr(modal, "style", "opacity: 0; transition: opacity 2s linear");
      b.attr(page, "style", "width: 280px; height: 300px; background-color: #0a84ff; opacity: 0; transition: opacity 2s linear");
      b.commit();
    }
    function use() {
      var width = 0, height = 0;
      held.forEach(function (node, i) {
        b.attr(node, "style", "width: 90px; height: 90px; background-color: #ff0000");
        b.image(node, picture("late" + i));
        b.insert(root, node, null);
        var box = b.rect(node);
        width += box.width;
        height += box.height;
      });
      b.commit();
      console.log("size " + width + " " + height);
    }
    globalThis.__bnDispatch = function (key, type, payload) {
      if (type !== "bind") return 0;
      var slot = Math.floor(payload / 16777216);
      b.image(images[slot], picture(payload - slot * 16777216));
      b.commit();
      return 0;
    };
    globalThis.__bnHostEvent = function (name) {
      if (name === "open") open();
      else if (name === "leave") leave();
      else if (name === "remove") { b.remove(root, page); b.commit(); }
      else if (name === "use") use();
      else if (name === "forget") { held = []; slots = []; images = []; page = modal = null; b.commit(); }
    };
    b.commit();
    """
}
#endif
