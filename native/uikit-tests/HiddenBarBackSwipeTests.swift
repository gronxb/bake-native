#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// A page whose navigation bar is hidden goes back with a swipe, as a page with a bar does.
/// The root is smaller than the window and offset in it, inside a card of the host's screen.
///
/// These tests check the installed delegates and their public answers. The iOS edge-swipe scenario checks the
/// actual gesture, including UIKit's private decision about a hidden bar.
@MainActor
final class HiddenBarBackSwipeTests: XCTestCase {
  private final class Touch: UITouch {
    let hit: UIView
    init(_ hit: UIView) { self.hit = hit }
    override var view: UIView? { hit }
    override var type: UITouch.TouchType { .direct }
    override var phase: UITouch.Phase { .began }
    override func location(in view: UIView?) -> CGPoint { CGPoint(x: 4, y: 300) }
    override func previousLocation(in view: UIView?) -> CGPoint { CGPoint(x: 4, y: 300) }
  }
  private final class Event: UIEvent {
    let touch: Touch
    init(_ touch: Touch) { self.touch = touch }
    override var timestamp: TimeInterval { 1 }
    override var type: UIEvent.EventType { .touches }
    override var allTouches: Set<UITouch>? { [touch] }
    override func touches(for gesture: UIGestureRecognizer) -> Set<UITouch>? { [touch] }
  }
  private final class Swipe: UIPanGestureRecognizer {
    override var state: UIGestureRecognizer.State {
      get { .began }
      set {}
    }
  }
  /// Hears from the page around it that the page left the screen.
  private final class Witness: UIViewController {
    var left = false
    override func viewDidDisappear(_ animated: Bool) {
      super.viewDidDisappear(animated)
      left = true
    }
  }
  /// A host that answers for itself.
  private final class Host: UIViewController, UIGestureRecognizerDelegate {
    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool { false }
  }

  /// Who owns the navigation controller, and why its bar is hidden.
  private enum Place: CaseIterable {
    /// The host's own controller, with the bar hidden by the host.
    case hiddenByTheHost
    /// The host's own controller, with `<Header hidden>` in the page.
    case hiddenHeader
    /// The controller that BakeNative makes for a stack, with `<Header hidden>` in the page.
    case hiddenHeaderInOurStack
    /// The same controller, with no `<Header>` in any page.
    case noHeaderInOurStack
  }

  @MainActor private final class Stage {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let root = BakeNativeRootView(frame: CGRect(x: 24, y: 180, width: 300, height: 400))
    let owner = UIViewController()
    let hosts: UINavigationController
    let ours: Bool
    var heard: [String] = []

    init(_ place: Place, barOfTheHostHidden: Bool? = nil,
         beforeInstall: ((UINavigationController) -> Void)? = nil) {
      ours = place == .hiddenHeaderInOurStack || place == .noHeaderInOurStack
      hosts = UINavigationController(rootViewController: owner)
      hosts.isNavigationBarHidden = barOfTheHostHidden ?? (place == .hiddenByTheHost)
      owner.view.addSubview(root)
      window.rootViewController = hosts
      window.isHidden = false
      window.layoutIfNeeded()
      beforeInstall?(hosts)
      root.installScreenStack(in: owner)
      root.onJsLog = { [weak self] _, message in self?.heard.append(message) }
      let js = """
        const OURS = \(ours);
        const headers = {};
        const page = (key) => {
          const view = __bn.create(0);
          __bn.attr(view, "id", key);
          __bn.style(view, 3, 300, 0);
          __bn.style(view, 4, 400, 0);
          return view;
        };
        const header = (view, key, hidden) => {
          headers[key] = __bn.createCustom(8);
          __bn.customPayload(headers[key], JSON.stringify({ title: key, hidden }));
          __bn.insert(view, headers[key], null);
        };
        const ask = (method, key, value) => OURS
          ? __bn.invokeModule("BakeNativeScreen", "stack", ["home", method, value])
          : __bn.invokeModule("BakeNativeScreen", method, [key, method === "push" ? value.template : value.on, {}]);
        globalThis.__bakeHostEvent = (name, payload) => {
          const [key, look, template = "none"] = String(payload).split(" ");
          if (name === "protect" || name === "free") ask("preventDismiss", key, { key, on: name === "protect" });
          else if (name === "reset") __bn.invokeModule("BakeNativeScreen", "reset", []);
          else if (name === "bar") __bn.customPayload(headers[key], JSON.stringify({ title: key, hidden: look === "hidden" }));
          else if (name === "push") {
            ask("push", key, { key, template });
            const holder = __bn.create(0);
            const view = page(key);
            if (look && look !== "-") header(view, key, look === "hidden");
            __bn.insert(holder, view, null);
            __bn.insert(__bn.root(), holder, null);
          } else {
            if (name.startsWith("BakeNativeScreen.")) console.log(name.slice(17) + " " + payload);
            return;
          }
          __bn.commit();
        };
        if (OURS) {
          const tab = page("bn-tab-home");
          const first = page("bn-root-home");
          if (\(place == .hiddenHeaderInOurStack)) header(first, "first", true);
          __bn.insert(tab, first, null);
          __bn.insert(__bn.root(), tab, null);
          __bn.commit();
          __bn.invokeModule("BakeNativeScreen", "stack", ["home", "activate", {}]);
          __bn.commit();
        }
      """
      root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
      settle()
    }

    var nav: UINavigationController {
      ours ? owner.children.lazy.compactMap { $0 as? UINavigationController }.first ?? hosts : hosts
    }
    /// The delegates of UIKit's back gestures, as they are now.
    var delegates: [ObjectIdentifier?] { nav.backGestures.map { $0.delegate.map(ObjectIdentifier.init) } }
    /// Whether each of them is UIKit's own object.
    var areUIKits: [Bool] {
      nav.backGestures.map { $0.delegate.map { Bundle(for: type(of: $0)) == Bundle(for: UINavigationController.self) } ?? false }
    }
    var events: [String] {
      settle()
      return heard.filter { !$0.hasPrefix("entered") }
    }

    func settle(pages: Int? = nil) {
      let end = Date().addingTimeInterval(5)
      repeat { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
      while Date() < end && ((pages.map { nav.viewControllers.count != $0 } ?? false) || nav.transitionCoordinator != nil)
      window.layoutIfNeeded()
    }
    func push(_ page: String) {
      let count = nav.viewControllers.count + 1
      root.sendEvent("push", payload: page)
      settle(pages: count)
      XCTAssertEqual(nav.viewControllers.count, count, "SETUP: \(page) is not pushed")
    }
    /// Starts to move a page, and comes back while it is on its way.
    func start(pages: Int, _ what: String, _ move: () -> Void) {
      move()
      let end = Date().addingTimeInterval(5)
      while Date() < end && !(nav.viewControllers.count == pages && nav.transitionCoordinator != nil) {
        RunLoop.main.run(until: Date().addingTimeInterval(0.005))
      }
      RunLoop.main.run(until: Date().addingTimeInterval(0.05))
      XCTAssertEqual(nav.viewControllers.count, pages, "SETUP: \(what)")
      XCTAssertNotNil(nav.transitionCoordinator, "SETUP: \(what) does not move")
    }
    /// A page of ours whose bar is hidden, in the way of `place`.
    func pushHidden(_ key: String, _ place: Place) {
      push(place == .hiddenByTheHost || place == .noHeaderInOurStack ? key : key + " hidden")
      XCTAssertTrue(nav.isNavigationBarHidden, "SETUP: \(place) has a bar")
    }
    func pop() {
      let count = nav.viewControllers.count - 1
      _ = nav.popViewController(animated: false)
      settle(pages: count)
    }

    /// What keeps each gesture from a finger at the edge of the page, or `none`: the gesture is off, its delegate is
    /// gone, or the question that got a no. In UIKit's order.
    func refusals() -> [String] {
      guard let page = nav.topViewController?.view else { return [] }
      let touch = Touch(page)
      let event = Event(touch)
      return nav.backGestures.map { gesture in
        guard gesture.isEnabled else { return "disabled" }
        guard let delegate = gesture.delegate else { return "no delegate" }
        if delegate.gestureRecognizer?(gesture, shouldReceive: event) == false { return "event" }
        if delegate.gestureRecognizer?(gesture, shouldReceive: touch) == false { return "touch" }
        return delegate.gestureRecognizerShouldBegin?(gesture) == false ? "begin" : "none"
      }
    }

    func close() {
      root.destroy()
      window.isHidden = true
      window.rootViewController = nil
    }
  }

  private func all<T>(_ stage: Stage, _ answer: T) -> [T] { stage.nav.backGestures.map { _ in answer } }

  /// Only the host's own delegate answers for a host page, even when its bar is hidden.
  func testUIKitsOwnAnswers() {
    let stage = Stage(.hiddenHeader)
    defer { stage.close() }
    stage.nav.pushViewController(UIViewController(), animated: false)
    stage.settle()
    XCTAssertFalse(stage.nav.backGestures.isEmpty, "SETUP: UIKit has no gesture")
    XCTAssertEqual(stage.areUIKits, all(stage, true), "SETUP: not UIKit's delegate")
    XCTAssertFalse(stage.nav.backGestures.contains { $0.delegate is UIResponder }, "UIKit's delegate looks like a host's")
    XCTAssertEqual(stage.refusals(), all(stage, "none"), "with a bar")
    let before = stage.delegates
    stage.nav.setNavigationBarHidden(true, animated: false)
    stage.settle()
    XCTAssertEqual(stage.delegates, before, "the host keeps its own delegates without a bar")
  }

  func testAPageWithAHiddenBarGoesBackWithASwipe() {
    for place in Place.allCases {
      let stage = Stage(place)
      defer { stage.close() }
      stage.pushHidden("note", place)
      let note = stage.nav.topViewController
      XCTAssertFalse(stage.nav.backGestures.isEmpty)
      for gesture in stage.nav.backGestures { XCTAssertTrue(gesture.delegate === note) }
      XCTAssertEqual(stage.refusals(), all(stage, "none"), "\(place)")
      stage.pushHidden("photo", place)
      for gesture in stage.nav.backGestures { XCTAssertTrue(gesture.delegate === stage.nav.topViewController) }
      stage.pop()
      for gesture in stage.nav.backGestures { XCTAssertTrue(gesture.delegate === note) }
      XCTAssertEqual(stage.refusals(), all(stage, "none"), "\(place): after a back to it")
    }
  }

  /// UIKit can keep a root in place without answering every optional delegate question.
  /// Preserve the distinction between an absent method, an explicit yes and an explicit no.
  private struct RootAnswer: Equatable {
    let enabled: Bool
    let event: Bool?
    let touch: Bool?
    let begin: Bool?
  }

  private func rootAnswers(_ nav: UINavigationController, root: UIViewController) throws -> [RootAnswer] {
    XCTAssertTrue(nav.isNavigationBarHidden)
    XCTAssertEqual(nav.viewControllers.count, 1)
    XCTAssertTrue(nav.topViewController === root)
    XCTAssertNil(nav.transitionCoordinator)
    let gestures = nav.backGestures
    XCTAssertFalse(gestures.isEmpty)
    XCTAssertNotNil(nav.interactivePopGestureRecognizer)
    if #available(iOS 26.0, *) { XCTAssertNotNil(nav.interactiveContentPopGestureRecognizer) }
    let touch = Touch(root.view)
    let event = Event(touch)
    let answers = try gestures.map { gesture in
      let delegate = try XCTUnwrap(gesture.delegate)
      return RootAnswer(
        enabled: gesture.isEnabled,
        event: delegate.gestureRecognizer?(gesture, shouldReceive: event),
        touch: delegate.gestureRecognizer?(gesture, shouldReceive: touch),
        begin: delegate.gestureRecognizerShouldBegin?(gesture))
    }
    XCTAssertNil(nav.popViewController(animated: false))
    XCTAssertEqual(nav.viewControllers.count, 1)
    XCTAssertTrue(nav.topViewController === root)
    return answers
  }

  /// An independent host with the same card and bar history, without installing a BakeNative stack.
  private func uikitRoots(_ place: Place) throws -> (before: [RootAnswer], after: [RootAnswer]) {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    let nav = UINavigationController(rootViewController: owner)
    nav.isNavigationBarHidden = place == .hiddenByTheHost
    owner.view.addSubview(UIView(frame: CGRect(x: 24, y: 180, width: 300, height: 400)))
    window.rootViewController = nav
    window.isHidden = false
    defer {
      window.isHidden = true
      window.rootViewController = nil
    }
    func settle() {
      RunLoop.main.run(until: Date().addingTimeInterval(0.05))
      window.layoutIfNeeded()
    }
    window.layoutIfNeeded()
    settle()
    nav.setNavigationBarHidden(true, animated: false)
    settle()
    let before = try rootAnswers(nav, root: owner)
    let note = UIViewController()
    nav.pushViewController(note, animated: false)
    settle()
    XCTAssertTrue(nav.topViewController === note)
    XCTAssertTrue(nav.popViewController(animated: false) === note)
    settle()
    nav.setNavigationBarHidden(true, animated: false)
    settle()
    return (before, try rootAnswers(nav, root: owner))
  }

  func testTheFirstPageDoesNotGo() throws {
    for place in Place.allCases {
      let ours = place == .hiddenHeaderInOurStack || place == .noHeaderInOurStack
      let reference = ours ? nil : try uikitRoots(place)
      var original: [ObjectIdentifier?] = []
      let stage = Stage(place) { nav in
        original = nav.backGestures.map { $0.delegate.map(ObjectIdentifier.init) }
      }
      defer { stage.close() }
      let nav = stage.nav
      let first = try XCTUnwrap(nav.topViewController)
      if ours {
        XCTAssertTrue(first is BakePageController)
      } else {
        XCTAssertTrue(first === stage.owner)
      }
      func checkRoot(_ expected: [RootAnswer]?, _ when: String) throws {
        XCTAssertTrue(stage.nav === nav)
        nav.setNavigationBarHidden(true, animated: false)
        stage.settle()
        let answers = try rootAnswers(nav, root: first)
        if let expected {
          XCTAssertEqual(stage.delegates, original, "\(place): \(when)")
          XCTAssertEqual(stage.areUIKits, all(stage, true), "\(place): \(when)")
          XCTAssertEqual(answers, expected, "\(place): \(when)")
        } else {
          for gesture in nav.backGestures { XCTAssertTrue(gesture.delegate === first) }
          for answer in answers { XCTAssertEqual(answer.begin, false, "\(place): \(when)") }
          XCTAssertFalse(stage.refusals().contains("none"), "\(place): \(when)")
        }
      }
      try checkRoot(reference?.before, "before the first push")
      let enabled = nav.backGestures.map(\.isEnabled)
      stage.pushHidden("note", place)
      XCTAssertFalse(nav.backGestures.isEmpty)
      for gesture in nav.backGestures { XCTAssertTrue(gesture.delegate === nav.topViewController) }
      XCTAssertEqual(stage.refusals(), all(stage, "none"), "\(place): pushed page")
      stage.pop()
      try checkRoot(reference?.after, "after a back")
      XCTAssertEqual(nav.backGestures.map(\.isEnabled), enabled, "\(place): after a back")
    }
  }

  /// Whether a swipe may begin while a page still slides in, or slides out by a button. UIKit decides that, and its own
  /// answer for pages of the host with a bar is the reference: a page without a bar gets the same one. Since iOS 26 a
  /// swipe can turn a push around ("What's new in UIKit", WWDC25; "Enhance your UI animations and transitions", WWDC24).
  func testAMovingPageAnswersAsOneWithABar() {
    let host = Stage(.hiddenHeader)
    defer { host.close() }
    host.nav.pushViewController(UIViewController(), animated: false)
    host.settle()
    host.start(pages: 3, "the host's push") { host.nav.pushViewController(UIViewController(), animated: true) }
    let pushing = host.refusals()
    let turns = host.nav.transitionCoordinator?.isInterruptible == true
    host.settle()
    host.start(pages: 2, "the host's pop") { _ = host.nav.popViewController(animated: true) }
    let popping = host.refusals()
    print("BACK-SWIPE \(ProcessInfo.processInfo.operatingSystemVersionString), with a bar, "
      + "push (interruptible \(turns)): \(pushing), pop: \(popping)")

    for place in Place.allCases {
      let stage = Stage(place)
      defer { stage.close() }
      let look = place == .hiddenByTheHost || place == .noHeaderInOurStack ? "-" : "hidden"
      stage.pushHidden("note", place)
      stage.start(pages: 3, "\(place): push") { stage.root.sendEvent("push", payload: "photo \(look) default") }
      XCTAssertTrue(stage.nav.isNavigationBarHidden, "SETUP: \(place) has a bar")
      XCTAssertEqual(stage.refusals(), pushing, "\(place): slides in over a page without a bar")
      stage.settle()
      XCTAssertEqual(stage.refusals(), all(stage, "none"), "\(place): is at rest")
      stage.start(pages: 2, "\(place): pop") { _ = stage.nav.popViewController(animated: true) }
      XCTAssertEqual(stage.refusals(), popping, "\(place): the page above slides out")
      stage.settle()
      XCTAssertEqual(stage.refusals(), all(stage, "none"), "\(place): is at rest again")
    }
  }

  /// The first page without a bar slides in over a page of the host with one, and the other way round.
  func testAPageThatSlidesInBringsItsOwnAnswer() {
    let host = Stage(.hiddenHeader)
    defer { host.close() }
    host.start(pages: 2, "the host's push") { host.nav.pushViewController(UIViewController(), animated: true) }
    let pushing = host.refusals()
    host.settle()
    let stage = Stage(.hiddenHeader)
    defer { stage.close() }
    XCTAssertFalse(stage.nav.isNavigationBarHidden, "SETUP: the host has no bar")
    stage.start(pages: 2, "without a bar") { stage.root.sendEvent("push", payload: "note hidden default") }
    XCTAssertTrue(stage.nav.isNavigationBarHidden, "SETUP: the page has a bar")
    XCTAssertEqual(stage.refusals(), pushing, "without a bar, over one with a bar")
    stage.settle()
    stage.start(pages: 3, "with a bar") { stage.root.sendEvent("push", payload: "photo shown default") }
    XCTAssertFalse(stage.nav.isNavigationBarHidden, "SETUP: the page has no bar")
    XCTAssertEqual(stage.refusals(), pushing, "with a bar, over one without")
    stage.settle()
    XCTAssertEqual(stage.areUIKits, all(stage, true), "with a bar, at rest")
  }

  func testAPageWithABarIsLeftToUIKit() {
    for place in [Place.hiddenHeader, .hiddenHeaderInOurStack] {
      let stage = Stage(place)
      defer { stage.close() }
      stage.push("note shown")
      XCTAssertEqual(stage.areUIKits, all(stage, true), "\(place)")
      XCTAssertEqual(stage.refusals(), all(stage, "none"), "\(place)")
    }
  }

  func testTheBarCanComeAndGoWhileThePageIsOpen() {
    for place in [Place.hiddenHeader, .hiddenHeaderInOurStack] {
      let stage = Stage(place)
      defer { stage.close() }
      stage.push("note shown")
      stage.root.sendEvent("bar", payload: "note hidden")
      stage.settle()
      XCTAssertTrue(stage.nav.isNavigationBarHidden, "SETUP: \(place) has a bar")
      XCTAssertEqual(stage.refusals(), all(stage, "none"), "\(place): the bar went")
      stage.root.sendEvent("bar", payload: "note shown")
      stage.settle()
      XCTAssertFalse(stage.nav.isNavigationBarHidden, "SETUP: \(place) has no bar")
      XCTAssertEqual(stage.areUIKits, all(stage, true), "\(place): the bar came")
      XCTAssertEqual(stage.refusals(), all(stage, "none"), "\(place): the bar came")
    }
  }

  func testThePagesOfTheHostKeepTheirOwnDelegate() {
    let ways: [(String, (Stage) -> Void)] = [
      ("back", { $0.pop() }),
      ("reset", { stage in
        stage.root.sendEvent("reset")
        stage.settle(pages: 1)
      }),
      ("a page of the host above", { stage in
        stage.nav.pushViewController(UIViewController(), animated: false)
        stage.settle(pages: 3)
      }),
      ("the host takes the page away", { stage in
        stage.nav.setViewControllers([stage.owner, UIViewController()], animated: false)
        stage.settle(pages: 2)
      }),
    ]
    for (name, leave) in ways {
      let stage = Stage(.hiddenByTheHost)
      defer { stage.close() }
      let before = stage.delegates
      stage.push("note")
      leave(stage)
      XCTAssertEqual(stage.delegates, before, name)
    }
  }

  func testAPageUnderAPageOfTheHostGoesBackAgain() {
    let stage = Stage(.hiddenByTheHost)
    defer { stage.close() }
    stage.push("note")
    stage.nav.pushViewController(UIViewController(), animated: false)
    stage.settle(pages: 3)
    stage.pop()
    XCTAssertEqual(stage.refusals(), all(stage, "none"))
  }

  /// A page that is off the screen can still be on top, as under a full-screen modal. It hears nothing when it goes then.
  /// The test runner has no scene, so UIKit never ends a presentation there. The host shows another screen instead.
  /// This is about the delegate only: the test shows the bar itself, so it says nothing about who gives the bar back.
  func testTheHostReplacesACoveredPage() throws {
    for place in [Place.hiddenByTheHost, .hiddenHeader] {
      let stage = Stage(place)
      defer { stage.close() }
      let before = stage.delegates
      stage.pushHidden("note", place)
      let page = try XCTUnwrap(stage.nav.topViewController), witness = Witness()
      page.addChild(witness)
      page.view.addSubview(witness.view)
      witness.didMove(toParent: page)
      stage.settle()
      stage.window.rootViewController = UIViewController()
      let end = Date().addingTimeInterval(5)
      while !witness.left && Date() < end { stage.settle() }
      XCTAssertTrue(witness.left, "SETUP: \(place): the page did not disappear")
      XCTAssertNil(stage.hosts.view.window, "SETUP: \(place): the page is not covered")
      XCTAssertEqual(stage.areUIKits, all(stage, false), "SETUP: \(place): our object is gone too early")
      stage.nav.setViewControllers([stage.owner, UIViewController()], animated: false)
      stage.nav.setNavigationBarHidden(false, animated: false)
      stage.window.rootViewController = stage.hosts
      stage.settle(pages: 2)
      XCTAssertNotNil(stage.hosts.view.window, "SETUP: \(place): the page of the host is covered")
      XCTAssertNil(stage.nav.transitionCoordinator, "SETUP: \(place): something still moves")
      XCTAssertFalse(stage.nav.isNavigationBarHidden, "SETUP: \(place): the bar is hidden")
      XCTAssertEqual(stage.delegates, before, "\(place)")
      XCTAssertEqual(stage.refusals(), all(stage, "none"), "\(place): a page of the host with a bar")
    }
  }

  /// The host hides and shows its bar itself while our page is open.
  func testTheHostChangesItsBarWhileOurPageIsOpen() {
    for hidden in [false, true] {
      let stage = Stage(hidden ? .hiddenByTheHost : .hiddenHeader)
      defer { stage.close() }
      stage.push("note")
      XCTAssertEqual(stage.nav.isNavigationBarHidden, hidden, "SETUP: the bar")
      for hide in [!hidden, hidden] {
        stage.nav.setNavigationBarHidden(hide, animated: false)
        stage.settle()
        XCTAssertEqual(stage.nav.isNavigationBarHidden, hide, "SETUP: the page changed the bar")
        XCTAssertEqual(stage.areUIKits, all(stage, !hide), "first hidden \(hidden), now \(hide)")
        XCTAssertEqual(stage.refusals(), all(stage, "none"), "first hidden \(hidden), now \(hide)")
      }
    }
  }

  /// A host can take an object of its own, or one of a UIKit class, such as its navigation controller.
  func testADelegateOfTheHostStays() throws {
    // It is a delegate at run time, but its header does not say so.
    let scroller = try XCTUnwrap(UIScrollView() as AnyObject as? any UIGestureRecognizerDelegate)
    for (name, host) in [("its own class", Host() as any UIGestureRecognizerDelegate), ("a class of UIKit", scroller)] {
      for early in [true, false] {
        let stage = Stage(.hiddenByTheHost)
        defer { stage.close() }
        if early { for gesture in stage.nav.backGestures { gesture.delegate = host } }
        stage.push("note")
        if !early { for gesture in stage.nav.backGestures { gesture.delegate = host } }
        let expected = stage.nav.backGestures.map { _ in Optional(ObjectIdentifier(host)) }
        stage.push("photo")
        XCTAssertEqual(stage.delegates, expected, "\(name), early \(early): over our page")
        stage.pop()
        stage.pop()
        XCTAssertEqual(stage.delegates, expected, "\(name), early \(early): after ours are gone")
      }
    }
  }

  /// The host keeps the view and page after releasing the controller. Cached delegate calls must stay safe.
  func testTheGesturesOutliveTheController() throws {
    var view: UIView?
    var gestures: [UIGestureRecognizer] = []
    let page = BakePageController()
    weak var gone: UINavigationController?
    autoreleasepool {
      let nav = UINavigationController(rootViewController: UIViewController())
      nav.loadViewIfNeeded()
      nav.pushViewController(page, animated: false)
      nav.setNavigationBarHidden(true, animated: false)
      page.viewDidAppear(false)
      (view, gestures, gone) = (nav.view, nav.backGestures, nav)
      XCTAssertFalse(gestures.isEmpty)
      for gesture in gestures { XCTAssertTrue(gesture.delegate === page) }
    }
    XCTAssertNil(gone, "SETUP: the controller still lives")
    let touch = Touch(try XCTUnwrap(view))
    let pan = UIPanGestureRecognizer()
    let delegate: any UIGestureRecognizerDelegate = page
    for gesture in gestures {
      XCTAssertEqual(delegate.gestureRecognizerShouldBegin?(gesture), false, "nowhere to go")
      XCTAssertEqual(delegate.gestureRecognizer?(gesture, shouldReceive: Event(touch)), true)
      XCTAssertEqual(delegate.gestureRecognizer?(gesture, shouldReceive: touch), true)
      XCTAssertEqual(delegate.gestureRecognizer?(gesture, shouldReceive: UIPress()), true)
      XCTAssertEqual(delegate.gestureRecognizer?(gesture, shouldRecognizeSimultaneouslyWith: pan), false)
      XCTAssertEqual(delegate.gestureRecognizer?(gesture, shouldRequireFailureOf: pan), false)
      XCTAssertEqual(delegate.gestureRecognizer?(gesture, shouldBeRequiredToFailBy: pan), false)
    }
  }

  func testAGestureThatTheHostTurnedOffStaysOff() {
    let stage = Stage(.hiddenByTheHost)
    defer { stage.close() }
    for gesture in stage.nav.backGestures { gesture.isEnabled = false }
    stage.push("note")
    XCTAssertFalse(stage.nav.backGestures.contains(where: \.isEnabled), "over our page")
    stage.pop()
    XCTAssertFalse(stage.nav.backGestures.contains(where: \.isEnabled), "after our page")
  }

  /// UIKit's rules between a back swipe and a scroller stay UIKit's.
  func testTheAnswersAboutAScrollerStayUIKits() throws {
    let stage = Stage(.hiddenByTheHost)
    defer { stage.close() }
    let theirs = try stage.nav.backGestures.map { try XCTUnwrap($0.delegate) }
    stage.push("note")
    let scroller = UIScrollView(frame: CGRect(x: 0, y: 0, width: 300, height: 100))
    scroller.contentSize = CGSize(width: 900, height: 100)
    stage.nav.topViewController?.view.addSubview(scroller)
    let pan = scroller.panGestureRecognizer
    for (gesture, uikit) in zip(stage.nav.backGestures, theirs) {
      let now = try XCTUnwrap(gesture.delegate)
      // A question that a delegate does not answer has UIKit's default.
      func answers(_ delegate: any UIGestureRecognizerDelegate) -> [Bool] {
        [
          delegate.gestureRecognizer?(gesture, shouldRecognizeSimultaneouslyWith: pan) ?? false,
          delegate.gestureRecognizer?(gesture, shouldRequireFailureOf: pan) ?? false,
          delegate.gestureRecognizer?(gesture, shouldBeRequiredToFailBy: pan) ?? false,
          delegate.gestureRecognizer?(gesture, shouldReceive: Touch(scroller)) ?? true,
          delegate.gestureRecognizer?(gesture, shouldReceive: Event(Touch(scroller))) ?? true,
        ]
      }
      XCTAssertEqual(answers(now), answers(uikit))
    }
  }

  func testAProtectedPageStaysAndTellsOnce() throws {
    let stage = Stage(.hiddenByTheHost)
    defer { stage.close() }
    stage.push("note")
    let page = try XCTUnwrap(stage.nav.topViewController)
    stage.root.sendEvent("protect", payload: "note")
    let enabled = stage.nav.backGestures.map(\.isEnabled)
    XCTAssertTrue(enabled.contains(true), "SETUP: no gesture is on")
    let ours = try XCTUnwrap(stage.nav.view.gestureRecognizers?.lazy.compactMap { $0 as? BakeScreenInteractivePop }.first)
    let touch = Touch(page.view)
    ours.touchesBegan([touch], with: Event(touch))
    XCTAssertFalse(stage.nav.backGestures.contains(where: \.isEnabled), "UIKit's gesture takes the page away")
    ours.handleEdgePan(Swipe())
    ours.reset()
    XCTAssertEqual(stage.events, ["prevented note"])
    XCTAssertTrue(stage.nav.topViewController === page)
    XCTAssertEqual(stage.nav.backGestures.map(\.isEnabled), enabled, "a gesture stays off")
    stage.root.sendEvent("free", payload: "note")
    XCTAssertEqual(stage.refusals(), all(stage, "none"), "free again")
  }
}
#endif
