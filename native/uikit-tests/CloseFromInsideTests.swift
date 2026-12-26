#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// `destroy()` from code that the root itself called: a module method, or a view of the app that the core resizes
/// (#890). The root is smaller than the window and not at its corner.
@MainActor
final class CloseFromInsideTests: XCTestCase {
  /// The app's module, used on the main thread. It counts how often it had to let go.
  private final class Notes: NativeModule, @unchecked Sendable {
    var saved: [String] = []
    var releases = 0
    var onRelease: (() -> Void)?
    func definition() -> ModuleDefinition {
      Name("Notes")
      Function("save") { (text: String) -> String in
        self.saved.append(text)
        return "saved " + text
      }
      AsyncFunction("send") { @MainActor (text: String) async -> String in
        self.saved.append(text)
        return text
      }
    }
    func releaseResources() {
      releases += 1
      onRelease?()
    }
  }

  private final class ResizedView: UIView {
    static let name = "CloseFromInsideResized"
    static var onResize: (() -> Void)?
    override var frame: CGRect {
      didSet { if oldValue.width > 0, oldValue.width != frame.width { Self.onResize?() } }
    }
  }

  /// One root in the window, and whether what it owned is gone.
  private final class Page {
    let root: BakeNativeRootView
    let notes = Notes()
    var logs: [String] = []
    /// What `Screen.close()` does.
    var close: () -> Void = {}
    weak var document: BakeDocument?
    weak var runtime: BakeRuntime?
    /// Seen right after `close`, while the caller still runs.
    var goneAtOnce = false
    /// The root's own code was still running, so the free had to wait.
    var stillInUse = false

    @MainActor init(_ window: UIWindow, _ frame: CGRect) {
      root = BakeNativeRootView(frame: frame)
      root.registerModule(notes)
      root.registerModule("Screen") { [unowned self] _, _ in
        close()
        return "closed"
      }
      root.onJsLog = { [unowned self] _, text in logs.append(text) }
      window.rootViewController!.view.addSubview(root)
    }

    /// Closed and freed: what the closing call leaves behind when the last code that used it has returned.
    var isFreed: Bool { document == nil && runtime == nil }

    /// Nothing can call this page any more. A root that is still open, or closed but still in use, can.
    @MainActor var isOver: Bool { isFreed && root.doc == nil && root.runtime == nil }

    @MainActor func destroy() {
      root.destroy()
      stillInUse = document != nil
      // In use: the page leaves the root with its views. Else the free has already emptied it, as always.
      let empty = stillInUse ? root.pageContentView.superview == nil : root.pageContentView.subviews.isEmpty
      goneAtOnce = root.doc == nil && root.runtime == nil && empty
    }

    @MainActor func load(_ js: String, css: String = "") throws {
      let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      defer { try? FileManager.default.removeItem(at: dir) }
      try Data(js.utf8).write(to: dir.appendingPathComponent("app.js"))
      try Data(css.utf8).write(to: dir.appendingPathComponent("app.css"))
      document = root.doc
      close = { [unowned self] in runtime = root.runtime; destroy() }
      root.loadBundle(at: dir, initialSize: root.bounds.size, deferHermes: false)
    }
  }

  private var window: UIWindow!
  /// The root calls its page `unowned`, so each page lives to the end of its test.
  private var pages: [Page] = []
  /// Pages that a failed test left open. A late call then finds its page, and the other tests still run.
  private static var unfinished: [Page] = []

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    BakeNativeCustomViewRegistry.shared.register(name: ResizedView.name) { ResizedView() }
  }

  override func tearDown() async throws {
    ResizedView.onResize = nil
    Self.unfinished += pages.filter { !$0.isOver }
    pages = []
    window.isHidden = true
    window = nil
  }

  private func page(y: CGFloat = 140) -> Page {
    let page = Page(window, CGRect(x: 24, y: y, width: 300, height: 260))
    pages.append(page)
    return page
  }

  /// For what has to happen. A slow machine gets more time, and what never happens is a failure.
  private func wait(for what: String, line: UInt = #line, until done: () -> Bool) {
    let end = Date().addingTimeInterval(5)
    while !done() {
      guard Date() < end else { return XCTFail("not within 5 seconds: \(what)", line: line) }
      RunLoop.main.run(until: Date().addingTimeInterval(0.01))
    }
  }

  /// A fixed time, only for what must not happen.
  private func spin(_ seconds: TimeInterval = 0.1) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }

  /// A box that calls `pressed()`.
  private static let box = """
    var root = __bn.root(), box = __bn.create(0);
    __bn.style(box, 3, 120, 0);
    __bn.style(box, 4, 80, 0);
    __bn.handlers(box, 1);
    __bn.insert(root, box, null);
    globalThis.__bnDispatch = function (key, type) { if (type === "press") pressed(); return 0; };
    function close() { return __bn.invokeModule("Screen", "close", []); }

    """

  private func press(in view: UIView) throws {
    func first(_ view: UIView) -> UIView? {
      if view.gestureRecognizers?.contains(where: { $0 is BakeNativeTapGesture }) == true { return view }
      return view.subviews.lazy.compactMap(first).first
    }
    XCTAssertTrue(try XCTUnwrap(first(view)).accessibilityActivate())
  }

  /// `inUse`: the root ran its own code when it was closed, so the free had to wait.
  private func assertAllGone(_ page: Page, _ message: String, inUse: Bool = true, line: UInt = #line) {
    XCTAssertEqual(page.stillInUse, inUse, "\(message): the root's own code still ran", line: line)
    XCTAssertTrue(page.goneAtOnce, "\(message): empty at once", line: line)
    XCTAssertNil(page.document, "\(message): the document is freed", line: line)
    XCTAssertNil(page.runtime, "\(message): the runtime is freed", line: line)
    XCTAssertTrue(page.root.pageContentView.subviews.isEmpty, "\(message): no view left", line: line)
    if inUse {
      XCTAssertNil(page.root.pageContentView.superview, "\(message): the page did not come back", line: line)
    }
  }

  // MARK: - JavaScript that still runs

  func testJavaScriptGoesOnToItsEndAndThenEverythingIsFreed() throws {
    let after = """
      function closeAndGoOn() {
        close();
        __bn.style(box, 3, 60, 0);
        __bn.insert(root, __bn.create(0), null);
        __bn.commit();
        setTimeout(function () { console.log("late timer"); }, 1);
        requestAnimationFrame(function () { console.log("late frame"); });
        __bn.invokeModule("Notes", "send", ["async"]).then(function () { console.log("late promise"); });
        console.log(__bn.invokeModule("Notes", "save", ["sync"]));
      }

      """
    let callers = [
      "press": "function pressed() { closeAndGoOn(); } __bn.commit();",
      "bundle": "__bn.commit(); closeAndGoOn();",
      "timer": "__bn.commit(); setTimeout(closeAndGoOn, 5);",
      "frame": "__bn.commit(); requestAnimationFrame(closeAndGoOn);",
      "promise": "__bn.commit(); __bn.invokeModule('Notes', 'send', ['first']).then(closeAndGoOn);",
    ]
    for (caller, start) in callers {
      let page = page()
      try autoreleasepool {
        try page.load(Self.box + after + start)
        if caller == "press" { try press(in: page.root.pageContentView) }
      }
      wait(for: "\(caller): the end of the page and both saves") {
        page.isFreed && page.notes.saved.contains("sync") && page.notes.saved.contains("async")
      }
      spin()
      assertAllGone(page, caller)
      XCTAssertEqual(page.logs.last, "saved sync", caller)
      XCTAssertEqual(page.logs.filter { $0.contains("closed by code that it still runs") }.count, 1, caller)
      XCTAssertFalse(page.logs.contains { $0.hasPrefix("late") }, caller)
      XCTAssertEqual(page.notes.saved.suffix(2).sorted(), ["async", "sync"], "\(caller): both saves arrive")
      page.root.removeFromSuperview()
    }
  }

  func testAThrowAfterDestroyFreesToo() throws {
    let page = page()
    try autoreleasepool {
      try page.load(Self.box + "function pressed() { close(); throw new Error('after'); } __bn.commit();")
      try press(in: page.root.pageContentView)
    }
    spin()
    assertAllGone(page, "throw")
  }

  func testAModuleIsReleasedAgainOnlyWhenItWasCalledAfterDestroy() throws {
    for (call, releases) in [("", 1), ("__bn.invokeModule('Notes', 'save', ['x']);", 2)] {
      let page = page()
      var duringTheCall = 0
      try autoreleasepool {
        try page.load(Self.box + "function pressed() { close(); \(call) } __bn.commit();")
        page.close = { [unowned page] in
          page.destroy()
          duringTheCall = page.notes.releases
        }
        try press(in: page.root.pageContentView)
      }
      XCTAssertEqual(duringTheCall, 1)
      XCTAssertEqual(page.notes.releases, releases)
      page.root.removeFromSuperview()
    }
  }

  func testDestroyTwiceInOneCall() throws {
    let page = page()
    try autoreleasepool {
      try page.load(Self.box + "function pressed() { close(); close(); console.log('end'); } __bn.commit();")
      try press(in: page.root.pageContentView)
    }
    XCTAssertEqual(page.logs.last, "end")
    assertAllGone(page, "twice")
  }

  /// What `destroy()` ends calls the app, and the app closes the root there too.
  func testDestroyInsideDestroyFreesOnce() throws {
    for fromInside in [false, true] {
      let page = page()
      var cancels = 0
      try autoreleasepool {
        try page.load(
          Self.box + "function pressed() { close(); __bn.invokeModule('Notes', 'save', ['x']); } __bn.commit();")
        let cancel = { [unowned page] in
          cancels += 1
          page.root.destroy()
        }
        nonisolated(unsafe) let unsafeCancel = cancel
        for name in ["changed", "moved"] {
          page.root.moduleSubscriptions[name] = BakeNativeSubscription { MainActor.assumeIsolated { unsafeCancel() } }
        }
        // Weak: the root's own `deinit` closes it once more.
        page.notes.onRelease = { [weak page] in if let page, page.notes.releases == 1 { page.root.destroy() } }
        if fromInside { try press(in: page.root.pageContentView) } else { page.close() }
      }
      spin()
      XCTAssertEqual(cancels, 2)
      XCTAssertEqual(page.notes.releases, fromInside ? 2 : 1, "once more for the call after it")
      XCTAssertNil(page.document)
      XCTAssertNil(page.runtime)
      page.root.removeFromSuperview()
    }
  }

  func testARootClosesAnotherAndWorksOn() throws {
    let one = page(), two = page(y: 440)
    let app = Self.box + "function pressed() { close(); console.log('pressed'); } __bn.commit();"
    try autoreleasepool {
      try two.load(app)
      let closeTwo = two.close
      try one.load(app)
      one.close = closeTwo
      try press(in: one.root.pageContentView)
    }
    // The first root's JavaScript closed it; its own did not run.
    assertAllGone(two, "the other root", inUse: false)
    XCTAssertEqual(one.logs, ["pressed"])
    try autoreleasepool { try press(in: one.root.pageContentView) }
    XCTAssertEqual(one.logs, ["pressed", "pressed"])
    one.root.destroy()
  }

  /// A module method can wait in a run loop of its own. A timer that is due in there must not start JavaScript.
  func testNothingEntersWhileTheClosingMethodWaits() throws {
    let page = page()
    try autoreleasepool {
      try page.load(Self.box + """
        function pressed() { setTimeout(function () { console.log("late"); }, 1); close(); console.log("end"); }
        __bn.commit();
        """)
      let close = page.close
      page.close = { [unowned self, unowned page] in
        let event = page.root.host.onDispatchEvent, timer = page.root.host.onFireTimer
        close()
        spin(0.05)
        event?(OpaquePointer(bitPattern: 8)!, "press", 0, nil)
        timer?(1)
      }
      try press(in: page.root.pageContentView)
    }
    XCTAssertEqual(page.logs, ["end"])
    assertAllGone(page, "nested run loop")
  }

  // MARK: - The core on the stack

  func testAViewOfTheAppClosesWhileTheCoreLaysOut() throws {
    // The core returns last, JavaScript returns last, and the core works without any JavaScript.
    for order in ["core", "javascript", "core alone"] {
      let page = page()
      try autoreleasepool {
        try page.load(Self.box + """
          var own = __bn.createCustom(\(BakeNativeCustomViewRegistry.typeId(for: ResizedView.name)));
          __bn.style(own, 3, 90, 0);
          __bn.style(own, 4, 20, 0);
          __bn.insert(root, own, null);
          var wide = __bn.createCustom(\(BakeNativeCustomViewRegistry.typeId(for: ResizedView.name)));
          __bn.style(wide, 4, 20, 0);
          __bn.insert(root, wide, null);
          function pressed() {
            if ("\(order)" === "core") return close();
            __bn.style(own, 3, 50, 0);
            __bn.commit();
            console.log("end");
          }
          __bn.commit();
          """)
        let close = page.close
        var closes = 0
        ResizedView.onResize = { [unowned self, unowned page] in
          guard closes == 0 else { return }
          closes += 1
          if order == "core" { try? press(in: page.root.pageContentView) } else { close() }
        }
        if order == "javascript" {
          try press(in: page.root.pageContentView)
        } else {
          page.root.frame.size.width -= 40
          page.root.layoutIfNeeded()
        }
        XCTAssertEqual(closes, 1, order)
      }
      spin()
      assertAllGone(page, order)
      XCTAssertEqual(page.logs, order == "javascript" ? ["end"] : [], order)
      page.root.removeFromSuperview()
    }
  }

  // MARK: - `onLayout` after a commit of the host (#579)

  /// A box with a text, below the pressed box, whose size JavaScript observes: `told()`.
  private static let observed = box + """
    var watched = __bn.create(0), text = __bn.create(1);
    __bn.text(text, "Text");
    __bn.insert(watched, text, null);
    __bn.handlers(watched, \(1 << 9));
    __bn.insert(root, watched, null);
    globalThis.__bnDispatch = function (key, type) {
      if (type === "press") pressed();
      if (type === "layout" && key === 0) told();
      return 0;
    };

    """

  /// A new size, a new text size, and one frame of a transition. `height` is the only size that has transitions, and
  /// this one still runs when the test ends, so only a frame can have told the listener.
  func testALayoutListenerCloses() throws {
    let causes = [
      "size": "__bn.attr(watched, 'style', 'width: 100%; height: 20px'); __bn.commit();",
      "text": "__bn.commit();",
      "frame": """
        __bn.attr(watched, "style", "width: 100px; height: 20px; transition: height 2s linear");
        __bn.commit();
        setTimeout(function () {
          __bn.attr(watched, "style", "width: 100px; height: 220px; transition: height 2s linear");
          __bn.commit();
        }, 5);
        """,
    ]
    for (cause, start) in causes {
      let page = page()
      try autoreleasepool {
        try page.load(Self.observed + "function told() { close(); console.log('end'); }" + start)
        if cause != "frame" {
          spin()
          XCTAssertEqual(page.logs, [], "\(cause): nothing told yet")
        }
        if cause == "size" {
          page.root.frame.size.width -= 40
          page.root.layoutIfNeeded()
        }
        if cause == "text" { page.root.fontScaleOverride = 2 }
      }
      wait(for: "\(cause): the listener closes the page") { page.isFreed && !page.logs.isEmpty }
      spin(0.5)
      assertAllGone(page, cause)
      XCTAssertEqual(page.logs, ["end"], cause)
      // Closed already, unless the case failed. An open root would call this page later, when it is gone.
      page.root.destroy()
      page.root.removeFromSuperview()
    }
  }

  /// The frames of a transition that leaves every box alone make no call for the layout listeners.
  func testAFrameThatChangesNoBoxTellsNoLayoutListener() throws {
    let page = page()
    try page.load(Self.observed + """
      function told() { console.log("told"); }
      var others = globalThis.__bnDispatch;
      globalThis.__bnDispatch = function (key, type) {
        if (type === "transitionend") console.log("end");
        return others(key, type);
      };
      __bn.handlers(watched, \(1 << 9 | 1 << 12));
      __bn.attr(watched, "style", "height: 20px; opacity: 1; transition: opacity 200ms linear");
      __bn.commit();
      setTimeout(function () {
        __bn.attr(watched, "style", "height: 20px; opacity: 0.2; transition: opacity 200ms linear");
        __bn.commit();
      }, 5);
      """)
    wait(for: "the end of the transition") { page.logs.contains("end") }
    spin(0.4)
    XCTAssertEqual(page.logs, ["end"])
    page.root.destroy()
    page.root.removeFromSuperview()
  }

  /// JavaScript can be in the middle of an update when a module makes the host commit. The module may even wait in
  /// a run loop of its own. The listener is told when that JavaScript has ended, and needs no further commit for it.
  func testACommitInsideJavaScriptTellsTheListenerAfterIt() throws {
    for waits in [false, true] {
      let page = page()
      try page.load(Self.observed + """
        var inside = false;
        function told() { console.log(inside ? "inside" : "after " + (__bn.localRect(watched).height > before)); }
        function pressed() { inside = true; close(); inside = false; console.log("end"); }
        __bn.commit();
        var before = __bn.localRect(watched).height;
        """)
      page.close = { [unowned self, unowned page] in
        page.root.fontScaleOverride = 2
        if waits { spin(0.2) }
      }
      try press(in: page.root.pageContentView)
      // Read before the run loop turns, so that no later commit can have helped.
      XCTAssertEqual(page.logs, ["end", "after true"], "waits: \(waits)")
      spin()
      XCTAssertEqual(page.logs.count, 2, "told once")
      page.root.destroy()
      page.root.removeFromSuperview()
    }
  }

  // MARK: - Layers in front of the page

  private static func layer(sheet: Bool) -> String {
    """
    function layer() {
      var modal = __bn.create(9), inside = __bn.create(0);
      __bn.attr(modal, "open", "true");
      \(sheet ? "" : "__bn.attr(modal, 'aria-modal', 'true');")
      __bn.style(inside, 3, 100, 0);
      __bn.style(inside, 4, 60, 0);
      __bn.handlers(inside, 1);
      __bn.insert(modal, inside, null);
      __bn.insert(root, modal, null);
      __bn.commit();
    }
    layer();

    """
  }
  private static let fixed = "bake-modal { position: fixed; inset: 0; width: 100vw; height: 100dvh; }"

  func testAButtonInAnOpenLayerClosesAndNoLayerComesBack() throws {
    UIView.setAnimationsEnabled(false)
    defer { UIView.setAnimationsEnabled(true) }
    for sheet in [false, true] {
      let page = page()
      try autoreleasepool {
        try page.load(
          Self.box + Self.layer(sheet: sheet) + "function pressed() { close(); layer(); console.log('end'); }",
          css: sheet ? "" : Self.fixed)
        page.root.syncOverlayBackdrop()
        wait(for: "the open layer") { (sheet ? page.root.hoistedSheetView : page.root.hoistedOverlayView) != nil }
        spin()
        let layer = try XCTUnwrap(sheet ? page.root.hoistedSheetView : page.root.hoistedOverlayView)
        try press(in: layer)
      }
      XCTAssertEqual(page.logs.last, "end")
      wait(for: "the end of the page and its layer") {
        page.isFreed && page.root.presentedSheetVC == nil && page.root.presentedModalVC == nil
          && (sheet || window.rootViewController?.presentedViewController == nil)
      }
      spin(0.3)
      assertAllGone(page, sheet ? "sheet" : "modal")
      XCTAssertNil(page.root.presentedSheetVC)
      XCTAssertNil(page.root.presentedModalVC)
      // Not for the sheet: these tests run without an app, where UIKit never ends the presentation of any sheet and
      // so never dismisses it.
      if !sheet { XCTAssertNil(window.rootViewController?.presentedViewController) }
      page.root.removeFromSuperview()
    }
  }

  /// The commit that opens the layer is the one in which a view of the app closes the root.
  func testALayerOfTheClosingCommitDoesNotOpen() throws {
    UIView.setAnimationsEnabled(false)
    defer { UIView.setAnimationsEnabled(true) }
    for sheet in [false, true] {
      let page = page()
      var closes = 0
      try autoreleasepool {
        try page.load(
          Self.box + Self.layer(sheet: sheet).replacingOccurrences(of: "layer();", with: "") + """
            var own = __bn.createCustom(\(BakeNativeCustomViewRegistry.typeId(for: ResizedView.name)));
            __bn.style(own, 3, 90, 0);
            __bn.style(own, 4, 20, 0);
            __bn.insert(root, own, null);
            function pressed() { __bn.style(own, 3, 50, 0); layer(); }
            __bn.commit();
            """,
          css: sheet ? "" : Self.fixed)
        let close = page.close
        ResizedView.onResize = {
          closes += 1
          if closes == 1 { close() }
        }
        try press(in: page.root.pageContentView)
      }
      spin(0.3)
      XCTAssertGreaterThan(closes, 0)
      assertAllGone(page, sheet ? "sheet" : "modal")
      XCTAssertNil(page.root.presentedSheetVC)
      XCTAssertNil(page.root.presentedModalVC)
      XCTAssertNil(page.root.hoistedOverlayView)
      XCTAssertNil(window.rootViewController?.presentedViewController)
      page.root.removeFromSuperview()
    }
  }

  func testTheOtherRootKeepsItsOpenModal() throws {
    let one = page(), two = page(y: 440)
    try autoreleasepool {
      try two.load(Self.box + Self.layer(sheet: false) + "function pressed() {}", css: Self.fixed)
      two.root.syncOverlayBackdrop()
      try one.load(Self.box + "function pressed() { close(); } __bn.commit();")
      try press(in: one.root.pageContentView)
    }
    wait(for: "the modal of the other root") { two.root.hoistedOverlayView?.window != nil }
    spin()
    assertAllGone(one, "the closed root")
    XCTAssertNotNil(two.root.hoistedOverlayView?.window)
    two.root.destroy()
  }

  /// UIKit can deliver the end of a dismissal or of editing after the page is gone.
  func testLateCallbacksOfAClosedLayerReachNothing() throws {
    let page = page()
    var late: [() -> Void] = []
    try autoreleasepool {
      try page.load(Self.box + Self.layer(sheet: true) + "function pressed() { close(); console.log('end'); }")
      wait(for: "the open sheet") { page.root.presentedSheetVC != nil && page.root.hoistedSheetView != nil }
      spin()
      let host = page.root.host
      let sheet = try XCTUnwrap(page.root.presentedSheetVC)
      let node = try XCTUnwrap(host.findNode(for: try XCTUnwrap(page.root.hoistedSheetView)))
      let userDismiss = sheet.onUserDismiss
      late = [
        { userDismiss?() },
        { host.onDispatchEvent?(node, "blur", 0, nil) },
        { host.onDispatchHostEvent?("scroll", nil) },
        { host.onRequestCommit?() },
      ]
      let close = page.close
      page.close = {
        close()
        late.forEach { $0() }
      }
      try press(in: page.root.pageContentView)
    }
    late.forEach { $0() }
    spin()
    XCTAssertEqual(page.logs.last, "end")
    assertAllGone(page, "late callbacks")
  }

  #if DEBUG
  func testADevReloadWaitsForTheCallThatIsRunning() throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    try Data("console.log('new build')".utf8).write(to: dir.appendingPathComponent("app.js"))
    let page = page()
    try autoreleasepool {
      try page.load(Self.box + "function pressed() { close(); console.log('end'); } __bn.commit();")
      XCTAssertTrue(page.root.connectDevServer("127.0.0.1:9", build: 1))
      page.close = { [unowned self, unowned page] in
        page.root.applyDevFrame(.reload(seq: 1, build: 2, dir: dir.path))
        spin(0.12)
        XCTAssertNotNil(page.document)
      }
      try press(in: page.root.pageContentView)
    }
    XCTAssertEqual(page.logs, ["end"])
    wait(for: "the new build") { page.logs.contains("new build") && page.document == nil }
    spin(0.3)
    XCTAssertEqual(page.logs, ["end", "new build"])
    XCTAssertNil(page.document)
    page.root.destroy()
  }
  #endif
}
#endif
