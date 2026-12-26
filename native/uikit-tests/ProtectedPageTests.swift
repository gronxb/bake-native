#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// `preventDismiss`: a native back leaves the page alone and tells the app, once for each try.
/// The root is smaller than the window and offset in it, inside a card of the host's screen.
@MainActor
final class ProtectedPageTests: XCTestCase {
  private final class Touch: UITouch {
    let hit: UIView
    let point: CGPoint
    init(_ hit: UIView, _ point: CGPoint) {
      self.hit = hit
      self.point = point
    }
    override var view: UIView? { hit }
    override var type: UITouch.TouchType { .direct }
    override func location(in view: UIView?) -> CGPoint { point }
    override func previousLocation(in view: UIView?) -> CGPoint { point }
  }
  private final class Event: UIEvent {
    override var timestamp: TimeInterval { 1 }
    override var type: UIEvent.EventType { .touches }
  }
  /// A swipe in one of its states, because UIKit does not drive a recognizer without a finger.
  private final class Swipe: UIPanGestureRecognizer {
    var now: UIGestureRecognizer.State = .began
    override var state: UIGestureRecognizer.State {
      get { now }
      set { now = newValue }
    }
    override func translation(in view: UIView?) -> CGPoint { CGPoint(x: 300, y: 0) }
    override func velocity(in view: UIView?) -> CGPoint { CGPoint(x: 900, y: 0) }
  }

  /// A host's screen in a navigation controller, with a root in a card and a page `note` over it.
  @MainActor private final class Stage {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let root = BakeNativeRootView(frame: CGRect(x: 24, y: 180, width: 300, height: 400))
    let owner = UIViewController()
    let nav: UINavigationController
    var heard: [String] = []

    init(template: String = "none", pages: [String] = ["note"]) {
      nav = UINavigationController(rootViewController: owner)
      owner.navigationItem.title = "Host"
      owner.view.addSubview(root)
      window.rootViewController = nav
      window.isHidden = false
      window.layoutIfNeeded()
      root.installScreenStack(in: owner)
      root.onJsLog = { [weak self] _, message in self?.heard.append(message) }
      let js = """
        globalThis.__bakeHostEvent = (name, payload) => {
          if (name === "protect") __bn.invokeModule("BakeNativeScreen", "preventDismiss", [payload, true]);
          else if (name === "free") __bn.invokeModule("BakeNativeScreen", "preventDismiss", [payload, false]);
          else if (name === "pop") __bn.invokeModule("BakeNativeScreen", "pop", []);
          else if (name === "push" || name === "replace") {
            __bn.invokeModule("BakeNativeScreen", name, [payload, "\(template)", {}]);
            const page = __bn.create(0);
            __bn.attr(page, "id", payload);
            __bn.style(page, 3, 300, 0);
            __bn.style(page, 4, 400, 0);
            __bn.insert(__bn.root(), page, null);
            __bn.commit();
          } else if (name.startsWith("BakeNativeScreen.")) console.log(name.slice(17) + " " + payload);
        };
      """
      root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
      for page in pages { push(page) }
    }

    func push(_ page: String) {
      let count = nav.viewControllers.count
      root.sendEvent("push", payload: page)
      settle { self.nav.viewControllers.count == count + 1 && self.nav.transitionCoordinator == nil }
      XCTAssertEqual(nav.viewControllers.count, count + 1, "SETUP: \(page) is not pushed")
    }

    func settle(_ done: () -> Bool = { false }, for seconds: TimeInterval = 2) {
      let end = Date().addingTimeInterval(seconds)
      while Date() < end, !done() { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }
      RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    }

    var events: [String] {
      settle(for: 0.2)
      return heard.filter { !$0.hasPrefix("entered") }
    }
    func page(_ key: String) -> BakePageController? {
      nav.viewControllers.compactMap { $0 as? BakePageController }.first { $0.key == key }
    }
    var swipe: BakeScreenInteractivePop? {
      nav.view.gestureRecognizers?.compactMap { $0 as? BakeScreenInteractivePop }.first
    }
    func close() {
      root.destroy()
      window.isHidden = true
      window.rootViewController = nil
    }
  }

  private func press(_ page: BakePageController?) throws {
    let action = try XCTUnwrap(page?.navigationItem.backAction, "the back button has UIKit's own action")
    UIButton(primaryAction: action).sendActions(for: .primaryActionTriggered)
  }

  func testTheBackButtonTellsOnceForEachPress() throws {
    let stage = Stage()
    defer { stage.close() }
    XCTAssertNil(stage.page("note")?.navigationItem.backAction, "a page without the flag has UIKit's own button")
    stage.root.sendEvent("protect", payload: "note")
    try press(stage.page("note"))
    XCTAssertEqual(stage.events, ["prevented note"])
    try press(stage.page("note"))
    XCTAssertEqual(stage.events, ["prevented note", "prevented note"])
    XCTAssertNotNil(stage.page("note"), "the page is gone")
    stage.root.sendEvent("free", payload: "note")
    XCTAssertNil(stage.page("note")?.navigationItem.backAction, "UIKit's own button does not come back")
  }

  func testAPageOverAProtectedOneGoesAloneAndItsButtonIsUIKitsAgainAfterwards() throws {
    let stage = Stage(pages: ["note", "photo"])
    defer { stage.close() }
    XCTAssertNil(stage.page("photo")?.navigationItem.backAction)
    stage.root.sendEvent("protect", payload: "note")
    XCTAssertNotNil(stage.page("photo")?.navigationItem.backAction, "a tap would go without a question")
    stage.root.sendEvent("free", payload: "note")
    XCTAssertNil(stage.page("photo")?.navigationItem.backAction, "UIKit's own button does not come back")
    stage.root.sendEvent("protect", payload: "note")
    try press(stage.page("photo"))
    stage.settle { stage.page("photo") == nil }
    XCTAssertEqual(stage.events, ["popped photo"])
    XCTAssertTrue(stage.nav.topViewController === stage.page("note"))
    try press(stage.page("note"))
    XCTAssertEqual(stage.events, ["popped photo", "prevented note"])
  }

  /// Whether the back button over this page shows the menu that UIKit makes. A page without an item of its own does.
  private func givesAMenu(_ page: UIViewController?) throws -> Bool {
    guard let item = try XCTUnwrap(page).navigationItem.backBarButtonItem else { return true }
    let before = item.menu
    defer { item.menu = before }
    item.menu = UIMenu(children: [UIAction(title: "Host") { _ in }])
    return item.menu != nil
  }

  /// The long-press menu lists each page below and goes to it without a question, whatever `backAction` is.
  func testNoLongPressMenuCanPassAProtectedPage() throws {
    let stage = Stage(pages: ["list", "note", "photo"])
    defer { stage.close() }
    let all: [UIViewController?] = [stage.owner, stage.page("list"), stage.page("note"), stage.page("photo")]
    XCTAssertEqual(try all.map(givesAMenu), [true, true, true, true], "nothing is protected")
    stage.root.sendEvent("protect", payload: "note")
    XCTAssertEqual(try all.prefix(3).map(givesAMenu), [true, false, false], "the buttons of list, note and photo")
    stage.root.sendEvent("free", payload: "note")
    XCTAssertEqual(try all.map(givesAMenu), [true, true, true, true], "free again")
  }

  func testAPageOverAProtectedOneHasNoMenuFromItsPush() throws {
    let stage = Stage()
    defer { stage.close() }
    stage.root.sendEvent("protect", payload: "note")
    stage.push("photo")
    XCTAssertEqual(try [stage.owner, stage.page("note")].map(givesAMenu), [false, false])
  }

  /// The page below can belong to the host app. It gets back the very item that it had.
  func testTheBackButtonOfTheHostComesBack() throws {
    let theirs = UIBarButtonItem(title: "Inbox", style: .plain, target: nil, action: nil)
    let ways: [(String, (Stage) -> Void)] = [
      ("free", { $0.root.sendEvent("free", payload: "note") }),
      ("pop", { stage in
        stage.root.sendEvent("pop")
        stage.settle { stage.page("note") == nil }
      }),
      ("replace", { stage in
        stage.root.sendEvent("replace", payload: "next")
        stage.settle { stage.page("next") != nil && stage.page("note") == nil }
      }),
      ("pop to the first", { stage in
        _ = stage.nav.popToRootViewController(animated: false)
        stage.settle { stage.page("note") == nil }
      }),
    ]
    for host in [theirs, nil] {
      for (name, leave) in ways {
        let stage = Stage()
        defer { stage.close() }
        stage.owner.navigationItem.backBarButtonItem = host
        stage.root.sendEvent("protect", payload: "note")
        XCTAssertFalse(try givesAMenu(stage.owner), "\(name): a menu")
        // With the design of iOS 26 UIKit writes no page title into the button, so ours does not either.
        let own: String? = if #available(iOS 26.0, *) { nil } else { "Host" }
        XCTAssertEqual(stage.owner.navigationItem.backBarButtonItem?.title, host?.title ?? own, name)
        leave(stage)
        stage.settle(for: 0.2)
        XCTAssertTrue(stage.owner.navigationItem.backBarButtonItem === host, "\(name): not the item of the host")
      }
    }
  }

  func testABackButtonThatTheHostSetsMeanwhileStays() {
    let stage = Stage()
    defer { stage.close() }
    stage.root.sendEvent("protect", payload: "note")
    let later = UIBarButtonItem(title: "Later", style: .plain, target: nil, action: nil)
    stage.owner.navigationItem.backBarButtonItem = later
    stage.root.sendEvent("free", payload: "note")
    XCTAssertTrue(stage.owner.navigationItem.backBarButtonItem === later)
  }

  /// A page of the host between two of ours, which the host takes away together with ours.
  func testAPageOfTheHostThatLeavesWithOursGetsItsButtonBack() throws {
    let stage = Stage()
    defer { stage.close() }
    stage.root.sendEvent("protect", payload: "note")
    let hosts = UIViewController()
    stage.nav.pushViewController(hosts, animated: false)
    stage.settle(for: 0.1)
    XCTAssertFalse(try givesAMenu(stage.page("note")), "the button of the host's page can pass the note")
    stage.push("photo")
    XCTAssertFalse(try givesAMenu(hosts))
    _ = stage.nav.popToRootViewController(animated: false)
    stage.settle(for: 0.2)
    XCTAssertNil(hosts.navigationItem.backBarButtonItem)
    XCTAssertNil(stage.owner.navigationItem.backBarButtonItem)
  }

  /// Without `preventDismiss` the stack writes to no back button, not even the same value.
  func testWithoutProtectionNoBackButtonChanges() {
    final class Item: UINavigationItem {
      var writes = 0
      override var backBarButtonItem: UIBarButtonItem? { didSet { writes += 1 } }
      override var backAction: UIAction? { didSet { writes += 1 } }
    }
    final class Host: UIViewController {
      let item = Item(title: "Between")
      override var navigationItem: UINavigationItem { item }
    }
    let stage = Stage()
    defer { stage.close() }
    let hosts = Host()
    stage.nav.pushViewController(hosts, animated: false)
    stage.settle(for: 0.1)
    stage.push("photo")
    stage.root.sendEvent("pop")
    stage.settle { stage.page("photo") == nil }
    XCTAssertEqual(hosts.item.writes, 0)
    XCTAssertNil(stage.page("note")?.navigationItem.backBarButtonItem)
  }

  func testTheEscapeOfVoiceOverTells() throws {
    let stage = Stage()
    defer { stage.close() }
    stage.root.sendEvent("protect", payload: "note")
    XCTAssertTrue(try XCTUnwrap(stage.page("note")).accessibilityPerformEscape())
    XCTAssertEqual(stage.events, ["prevented note"])
    XCTAssertNotNil(stage.page("note"))
  }

  func testTheSwipeTellsOnceAndPopsNothing() throws {
    for template in ["none", "default", "slideFromRight"] {
      let stage = Stage(template: template)
      defer { stage.close() }
      stage.root.sendEvent("protect", payload: "note")
      let swipe = try XCTUnwrap(stage.swipe, "\(template): no recognizer")
      let finger = Swipe()
      for state in [UIGestureRecognizer.State.began, .changed, .changed, .ended] {
        finger.now = state
        swipe.handleEdgePan(finger)
      }
      XCTAssertEqual(stage.events, ["prevented note"], template)
      XCTAssertNotNil(stage.page("note"), template)
      XCTAssertNil(stage.nav.transitionCoordinator, template)
    }
  }

  /// What UIKit asks before it drags a zoomed page away. It has no public way to make one.
  @available(iOS 18.0, *)
  private final class ZoomDrag: UIViewController.Transition.ZoomOptions.InteractionContext {
    let begins: Bool
    init(begins: Bool) { self.begins = begins }
    override var willBegin: Bool { begins }
  }

  /// `zoom` gives the page a swipe down, a pinch and an edge swipe that belong to UIKit.
  func testTheGesturesOfAZoomedPageTellOnceForEachTouch() throws {
    guard #available(iOS 18.0, *) else { return }
    let stage = Stage()
    defer { stage.close() }
    let page = try XCTUnwrap(stage.page("note"))
    let options = BakeScreenTemplate.zoomOptions(to: "note", on: page, in: stage.root)
    let asks = try XCTUnwrap(options.interactiveDismissShouldBegin, "UIKit takes the page away without a question")
    XCTAssertTrue(asks(ZoomDrag(begins: true)), "a free page goes")
    XCTAssertFalse(asks(ZoomDrag(begins: false)), "a scroll in the page is no drag")
    XCTAssertEqual(stage.events, [])

    stage.root.sendEvent("protect", payload: "note")
    let swipe = try XCTUnwrap(stage.swipe)
    func touch(_ point: CGPoint) { swipe.touchesBegan([Touch(page.view, point)], with: Event()) }
    touch(CGPoint(x: 200, y: 300))
    XCTAssertFalse(asks(ZoomDrag(begins: false)))
    XCTAssertEqual(stage.events, [], "a scroll in the page is no try to leave")
    XCTAssertFalse(asks(ZoomDrag(begins: true)))
    XCTAssertFalse(asks(ZoomDrag(begins: true)))
    XCTAssertEqual(stage.events, ["prevented note"], "two gestures asked about one touch")
    swipe.reset()

    // An edge swipe reaches our recognizer too.
    touch(CGPoint(x: 4, y: 300))
    swipe.handleEdgePan(Swipe())
    XCTAssertFalse(asks(ZoomDrag(begins: true)))
    XCTAssertEqual(stage.events, ["prevented note", "prevented note"], "a new touch tells again, once")
    swipe.reset()
    XCTAssertTrue(stage.nav.topViewController === page)
  }

  /// UIKit's own gestures must not take the touch that ours only tells of, and work for the next page.
  func testATouchOnAProtectedPageTurnsUIKitsGesturesOffUntilItEnds() throws {
    let stage = Stage()
    defer { stage.close() }
    let theirs = stage.nav.backGestures
    XCTAssertFalse(theirs.isEmpty, "SETUP: UIKit has no gesture")
    let before = theirs.map(\.isEnabled)
    stage.root.sendEvent("protect", payload: "note")
    XCTAssertEqual(theirs.map(\.isEnabled), before, "no touch, no change")
    let swipe = try XCTUnwrap(stage.swipe)
    let view = try XCTUnwrap(stage.page("note")?.view)
    swipe.touchesBegan([Touch(view, CGPoint(x: 4, y: 300))], with: Event())
    XCTAssertFalse(theirs.contains(where: \.isEnabled))
    swipe.reset()
    XCTAssertEqual(theirs.map(\.isEnabled), before)
    // Calibration: on a free page they stay as they are.
    stage.root.sendEvent("free", payload: "note")
    swipe.touchesBegan([Touch(view, CGPoint(x: 4, y: 300))], with: Event())
    XCTAssertEqual(theirs.map(\.isEnabled), before)
    swipe.reset()
  }

  func testAPageOfTheHostAboveIsNotAsked() throws {
    let stage = Stage()
    defer { stage.close() }
    stage.root.sendEvent("protect", payload: "note")
    let hosts = UIViewController()
    stage.nav.pushViewController(hosts, animated: false)
    stage.settle(for: 0.1)
    XCTAssertNil(hosts.navigationItem.backAction)
    let theirs = stage.nav.backGestures
    let before = theirs.map(\.isEnabled)
    let swipe = try XCTUnwrap(stage.swipe)
    swipe.touchesBegan([Touch(hosts.view, CGPoint(x: 4, y: 300))], with: Event())
    XCTAssertEqual(theirs.map(\.isEnabled), before, "the swipe of the host's page is taken")
    swipe.reset()
    _ = stage.nav.popViewController(animated: false)
    stage.settle(for: 0.1)
    XCTAssertEqual(stage.events, [])
    XCTAssertTrue(stage.nav.topViewController === stage.page("note"))
  }

  func testTheAppRemovesAProtectedPageOnce() {
    let stage = Stage()
    defer { stage.close() }
    stage.root.sendEvent("protect", payload: "note")
    stage.root.sendEvent("pop")
    stage.settle { stage.page("note") == nil }
    XCTAssertEqual(stage.events, ["popped note"])
    XCTAssertTrue(stage.nav.topViewController === stage.owner)
  }

  /// The user drags the page away, and the flag comes before the finger lifts.
  func testAFlagDuringADragBringsThePageBack() throws {
    let stage = Stage(template: "slideFromRight")
    defer { stage.close() }
    let swipe = try XCTUnwrap(stage.swipe)
    let page = try XCTUnwrap(stage.page("note"))
    let finger = Swipe()
    swipe.handleEdgePan(finger)
    stage.settle(for: 0.1)
    XCTAssertEqual(stage.nav.transitionCoordinator?.isInteractive, true, "SETUP: nothing is dragged")
    stage.root.sendEvent("protect", payload: "note")
    XCTAssertEqual(stage.events, ["prevented note"])
    // No finger is on this recognizer, so the test sends what UIKit sends for one that is turned off.
    finger.now = .cancelled
    swipe.handleEdgePan(finger)
    stage.settle { stage.nav.transitionCoordinator == nil }
    XCTAssertTrue(stage.nav.topViewController === page, "the page is gone")
    XCTAssertEqual(stage.events, ["prevented note"])
    try press(page)
    XCTAssertEqual(stage.events, ["prevented note", "prevented note"])
  }

  /// The app removes the page that the user is dragging away: it goes, and the one below stays.
  func testAPageThatTheAppRemovesDuringADragGoesOnce() throws {
    for lift in [UIGestureRecognizer.State.ended, .cancelled] {
      let stage = Stage(template: "slideFromRight", pages: ["list", "note"])
      defer { stage.close() }
      let swipe = try XCTUnwrap(stage.swipe)
      let finger = Swipe()
      swipe.handleEdgePan(finger)
      stage.settle(for: 0.1)
      stage.root.sendEvent("pop")
      finger.now = lift
      swipe.handleEdgePan(finger)
      stage.settle { stage.nav.transitionCoordinator == nil && stage.page("note") == nil }
      stage.settle(for: 1)
      XCTAssertEqual(stage.events, ["popped note"], "\(lift.rawValue)")
      XCTAssertTrue(stage.nav.topViewController === stage.page("list"), "\(lift.rawValue)")
    }
  }
}
#endif
