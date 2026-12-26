#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// iOS warns the app of short memory, and every open root gives back the nodes of its removed pages. The app calls
/// nothing (#547). The roots are smaller than the window and not at its corner.
@MainActor
final class MemoryWarningTests: XCTestCase {
  private var window: UIWindow!
  private var roots: [BakeNativeRootView] = []

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
  }

  override func tearDown() async throws {
    for root in roots { root.destroy() }
    roots = []
    window.isHidden = true
    window = nil
  }

  private static let page = """
    var b = __bn, root = b.root(), page = [];
    function open() {
      var top = b.create(0);
      b.insert(root, top, null);
      page = [top];
      for (var i = 1; i < 1000; i++) {
        var row = b.create(0);
        b.insert(top, row, null);
        page.push(row);
      }
      b.commit();
    }
    function close() { b.remove(root, page[0]); page = []; b.commit(); }
    globalThis.__bnHostListeners["page"] = [function (what) { what === "open" ? open() : close(); }];
    """

  private func open(y: CGFloat) -> BakeNativeRootView {
    let root = BakeNativeRootView(frame: CGRect(x: 24, y: y, width: 300, height: 200))
    roots.append(root)
    window.rootViewController!.view.addSubview(root)
    root.loadBundle(baked: nil, bundle: Data(Self.page.utf8), initialSize: root.bounds.size, deferHermes: false)
    return root
  }

  private func nodes(_ root: BakeNativeRootView) -> UInt32 {
    root.doc.map { $0.use { core in bake_native_doc_live_node_count(core) } } ?? 0
  }

  private func wait(for what: String, line: UInt = #line, until done: () -> Bool) {
    let end = Date().addingTimeInterval(10)
    while !done() {
      guard Date() < end else { return XCTFail("not within 10 seconds: \(what)", line: line) }
      RunLoop.main.run(until: Date().addingTimeInterval(0.01))
    }
  }

  func testAWarningGivesBackTheRemovedPagesOfEveryRoot() {
    let cards = [open(y: 120), open(y: 420)]
    let before = cards.map(nodes)
    for card in cards {
      card.sendEvent("page", payload: "open")
      card.sendEvent("page", payload: "close")
    }
    XCTAssertEqual(cards.map(nodes), before.map { $0 + 1000 }, "JavaScript still holds them")
    NotificationCenter.default.post(name: UIApplication.didReceiveMemoryWarningNotification, object: nil)
    XCTAssertEqual(cards.map(nodes), before.map { $0 + 1000 }, "never inside the warning")
    // Nothing commits here: the nodes come back by themselves.
    wait(for: "the nodes of both pages") { cards.map(nodes) == before }
  }

  func testTheBackgroundGivesThemBackToo() {
    let card = open(y: 120)
    let before = nodes(card)
    card.sendEvent("page", payload: "open")
    card.sendEvent("page", payload: "close")
    NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
    wait(for: "the nodes of the page") { nodes(card) == before }
    NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
  }

  // MARK: - When

  private func scripted() -> (BakeMemoryTrim, Script) {
    let memory = BakeMemoryTrim(), script = Script()
    memory.trim = { root in
      script.asked.append(ObjectIdentifier(root))
      return !script.held.contains(ObjectIdentifier(root))
    }
    memory.soon = { script.tasks.append($0) }
    memory.nextFrame = { script.frames.append($0) }
    return (memory, script)
  }

  @MainActor private final class Script {
    var asked: [ObjectIdentifier] = []
    var held: Set<ObjectIdentifier> = []
    var tasks: [@MainActor () -> Void] = []
    var frames: [@MainActor () -> Void] = []

    func runTasks() {
      let now = tasks
      tasks = []
      for step in now { step() }
    }

    func runFrames() {
      let now = frames
      frames = []
      for step in now { step() }
    }

    func take() -> [ObjectIdentifier] {
      defer { asked = [] }
      return asked
    }
  }

  func testTheSystemAndTheAppTogetherGiveOneTrim() {
    let (memory, script) = scripted()
    let card = open(y: 120)
    memory.want(card, onlyWhileHidden: true)
    memory.want(card, onlyWhileHidden: false)
    memory.shown(card)
    XCTAssertEqual(script.take(), [])
    script.runTasks()
    XCTAssertEqual(script.take(), [ObjectIdentifier(card)], "the warning was real")
    XCTAssertTrue(script.tasks.isEmpty && script.frames.isEmpty)

    memory.want(card, onlyWhileHidden: true)
    memory.shown(card)
    script.runTasks()
    XCTAssertEqual(script.take(), [], "the user is back")
  }

  func testAHeldRootWaitsForFramesAndTheOtherDoesNot() {
    let (memory, script) = scripted()
    let held = open(y: 120), free = open(y: 420)
    script.held = [ObjectIdentifier(held)]
    memory.want(held, onlyWhileHidden: false)
    memory.want(free, onlyWhileHidden: false)
    script.runTasks()
    XCTAssertEqual(script.take(), [ObjectIdentifier(held), ObjectIdentifier(free)])
    script.runTasks()
    XCTAssertEqual(script.take(), [ObjectIdentifier(held)])
    XCTAssertTrue(script.tasks.isEmpty, "no task in a loop")
    script.held = []
    script.runFrames()
    XCTAssertEqual(script.take(), [ObjectIdentifier(held)])
    XCTAssertTrue(script.tasks.isEmpty && script.frames.isEmpty)
  }

  /// The frame does not come any more: the app is in the background.
  func testANewRequestDoesNotWaitForTheFrame() {
    let (memory, script) = scripted()
    let root = open(y: 120), card = ObjectIdentifier(root)
    script.held = [card]
    memory.want(root, onlyWhileHidden: false)
    script.runTasks()
    XCTAssertEqual(script.take(), [card])
    XCTAssertEqual(script.frames.count, 1)

    script.held = []
    memory.want(root, onlyWhileHidden: true)
    memory.want(root, onlyWhileHidden: true)
    XCTAssertEqual(script.tasks.count, 1)
    script.runTasks()
    XCTAssertEqual(script.take(), [card], "without any frame")

    script.held = [card]
    memory.want(root, onlyWhileHidden: false)
    script.runFrames()
    XCTAssertEqual(script.take(), [], "the old frame does nothing")
    script.runTasks()
    XCTAssertEqual(script.take(), [card])
    XCTAssertEqual(script.frames.count, 1, "and the root waits for one frame, not two")
  }

  func testATrimWaitsForTheCallThatUsesTheDocument() {
    let card = open(y: 120)
    XCTAssertEqual(card.doc?.use { _ in card.trimNow() }, false)
    XCTAssertTrue(card.trimNow())
    card.destroy()
    XCTAssertTrue(card.trimNow(), "a closed root has nothing to wait for")
  }

  func testWhatTheUserDoesWithThePage() {
    let card = open(y: 120)
    XCTAssertEqual(card.trimScreen(scrolling: false), 1)
    XCTAssertEqual(card.trimScreen(scrolling: true), 2)
    card.touchStream.down(at: .zero, surface: .page, facts: [], place: nil)
    XCTAssertEqual(card.trimScreen(scrolling: false), 2)
    card.touchStream.cancel()
    XCTAssertEqual(card.trimScreen(scrolling: false), 1)
    card.touchStream.down(at: .zero, surface: .page, facts: [], place: nil)
    card.touchStream.lift(at: .zero)
    XCTAssertEqual(card.trimScreen(scrolling: false), 1)
    card.isHidden = true
    XCTAssertEqual(card.trimScreen(scrolling: true), 0)
  }

  func testARequestKeepsNoRootAlive() {
    let (memory, script) = scripted()
    weak var forgotten: BakeNativeRootView?
    autoreleasepool {
      let root = BakeNativeRootView(frame: .zero)
      forgotten = root
      memory.want(root, onlyWhileHidden: false)
    }
    XCTAssertNil(forgotten)
    script.runTasks()
    XCTAssertEqual(script.take(), [])
    XCTAssertTrue(script.frames.isEmpty)
  }
}
#endif
