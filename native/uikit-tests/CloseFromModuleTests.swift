#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// Probe for #715, no fix: a module method that closes its own screen, called from JavaScript. The runtime is freed
/// while its own code is still on the stack. Each test runs in a process of its own: `tools/probe-715/ios.ts`.
/// One line `PROBE …` says what happened up to the end; a process that dies prints the stack of the crash.
@MainActor
final class CloseFromModuleTests: XCTestCase {
  enum Caller: String { case press, effect, timer, promise, outside, resize }
  /// `destroy`: `root.destroy()`, then the view goes, as the iOS guide does. `release`: only the view and the last reference go.
  enum Close: String { case destroy, release }

  /// The host's screen: the one owner of the root, as a view controller is.
  private final class Screen {
    var root: BakeNativeRootView?
    var closes = 0
    var freedInsideTheCall = false
    var answers = 0
    var logs: [String] = []

    @MainActor func close(_ how: Close) {
      closes += 1
      weak var old = root
      if how == .destroy { root?.destroy() }
      root?.removeFromSuperview()
      root = nil
      freedInsideTheCall = old.map { $0.runtime == nil } ?? true
    }
  }

  /// No JavaScript here: the app gives the root another size, the core lays the page out and gives this view its new
  /// frame, and the view closes the screen. The core is still on the stack.
  private final class ClosesWhenResized: UIView {
    static let name = "ProbeClosesWhenResized"
    static var close: (() -> Void)?
    override var frame: CGRect {
      didSet { if oldValue.width > 0, oldValue.width != frame.width { Self.close?() } }
    }
  }

  private static func app(_ caller: Caller) -> String {
    """
    var root = __bn.root(), box = __bn.create(0);
    __bn.style(box, 3, 120, 0);
    __bn.style(box, 4, 80, 0);
    __bn.handlers(box, 1);
    __bn.insert(root, box, null);
    if ("\(caller)" === "resize") {
      var own = __bn.createCustom(\(BakeNativeCustomViewRegistry.typeId(for: ClosesWhenResized.name)));
      __bn.style(own, 4, 20, 0);
      __bn.insert(root, own, null);
    }
    var written = 0;
    function close() {
      __bn.invokeModule("Screen", "close", []);
      written = [1, 2, 3].map(function (n) { return { n: n }; }).length;
      console.log("after:" + written + ":" + __bn.invokeModule("Screen", "ask", []));
    }
    globalThis.__bnDispatch = function (key, type) {
      if (type !== "press") return 0;
      console.log("pressed");
      if ("\(caller)" === "press") close();
      return 0;
    };
    __bn.commit();
    if ("\(caller)" === "effect") close();
    if ("\(caller)" === "timer") setTimeout(close, 20);
    if ("\(caller)" === "promise") __bn.invokeModule("Later", "answer", []).then(close);
    """
  }

  private func spin(_ seconds: TimeInterval) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }

  private func open(_ caller: Caller, _ how: Close, in window: UIWindow, at frame: CGRect) -> Screen {
    let screen = Screen()
    let root = BakeNativeRootView(frame: frame)
    screen.root = root
    root.registerModule("Screen") { [unowned screen] method, _ in
      if method == "close" { screen.close(how) } else { screen.answers += 1 }
      return method
    }
    root.registerAsyncModule("Later") { _, _, settle in
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.02) { settle(.success("late")) }
    }
    root.onJsLog = { [unowned screen] _, text in screen.logs.append(text) }
    window.rootViewController!.view.addSubview(root)
    return screen
  }

  private func press(_ screen: Screen) throws {
    let root = try XCTUnwrap(screen.root)
    func first(_ view: UIView) -> UIView? {
      if view.gestureRecognizers?.contains(where: { $0 is BakeNativeTapGesture }) == true { return view }
      for sub in view.subviews { if let hit = first(sub) { return hit } }
      return nil
    }
    // Not the root's own tap recognizer, which closes the keyboard.
    XCTAssertTrue(try XCTUnwrap(first(root.pageContentView)).accessibilityActivate())
  }

  private func run(_ caller: Caller, _ how: Close, second: Bool) throws {
    CrashStack.install()
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    // Smaller than the window, and not at its corner.
    let screen = open(caller, how, in: window, at: CGRect(x: 24, y: 140, width: 300, height: 260))
    let other = second ? open(.outside, how, in: window, at: CGRect(x: 40, y: 440, width: 280, height: 200)) : nil
    BakeNativeCustomViewRegistry.shared.register(name: ClosesWhenResized.name) { ClosesWhenResized() }
    ClosesWhenResized.close = { [unowned screen] in screen.close(how) }
    defer { ClosesWhenResized.close = nil }
    for each in [other, screen].compactMap({ $0 }) {
      autoreleasepool {
        each.root?.loadBundle(
          baked: nil, bundle: Data(Self.app(each === screen ? caller : .outside).utf8),
          initialSize: each.root!.bounds.size, deferHermes: false)
      }
    }
    if caller != .effect { spin(0.01) }
    if caller == .press { try autoreleasepool { try press(screen) } }
    if caller == .outside {
      try autoreleasepool { try press(screen) }
      XCTAssertEqual(screen.logs, ["pressed"])
      autoreleasepool { screen.close(how) }
    }
    if caller == .resize {
      autoreleasepool {
        screen.root?.frame.size.width -= 40
        screen.root?.layoutIfNeeded()
      }
    }
    spin(0.3)
    XCTAssertEqual(screen.closes, 1)
    XCTAssertNil(screen.root)
    if let other {
      try press(other)
      XCTAssertEqual(other.logs, ["pressed"], "the other root still answers")
    }
    spin(0.1)
    print("PROBE freedInsideTheCall=\(screen.freedInsideTheCall) answersAfter=\(screen.answers) logs=\(screen.logs)")
    other?.close(.destroy)
    spin(0.1)
  }

  func testPressDestroy() throws { try run(.press, .destroy, second: false) }
  func testPressDestroySecond() throws { try run(.press, .destroy, second: true) }
  func testPressRelease() throws { try run(.press, .release, second: false) }
  func testPressReleaseSecond() throws { try run(.press, .release, second: true) }
  func testEffectDestroy() throws { try run(.effect, .destroy, second: false) }
  func testEffectDestroySecond() throws { try run(.effect, .destroy, second: true) }
  func testEffectRelease() throws { try run(.effect, .release, second: false) }
  func testEffectReleaseSecond() throws { try run(.effect, .release, second: true) }
  func testTimerDestroy() throws { try run(.timer, .destroy, second: false) }
  func testTimerDestroySecond() throws { try run(.timer, .destroy, second: true) }
  func testTimerRelease() throws { try run(.timer, .release, second: false) }
  func testTimerReleaseSecond() throws { try run(.timer, .release, second: true) }
  func testPromiseDestroy() throws { try run(.promise, .destroy, second: false) }
  func testPromiseDestroySecond() throws { try run(.promise, .destroy, second: true) }
  func testPromiseRelease() throws { try run(.promise, .release, second: false) }
  func testPromiseReleaseSecond() throws { try run(.promise, .release, second: true) }
  func testResizeDestroy() throws { try run(.resize, .destroy, second: false) }
  func testResizeDestroySecond() throws { try run(.resize, .destroy, second: true) }
  func testResizeRelease() throws { try run(.resize, .release, second: false) }
  func testResizeReleaseSecond() throws { try run(.resize, .release, second: true) }
  func testOutsideDestroy() throws { try run(.outside, .destroy, second: false) }
  func testOutsideDestroySecond() throws { try run(.outside, .destroy, second: true) }
  func testOutsideRelease() throws { try run(.outside, .release, second: false) }
  func testOutsideReleaseSecond() throws { try run(.outside, .release, second: true) }
}

/// The stack of a crash on stderr. The system writes only some crash reports of one program a day.
private enum CrashStack {
  static func install() {
    // Address Sanitizer has a report of its own.
    if ProcessInfo.processInfo.environment["PROBE_ASAN"] != nil { return }
    for sig in [SIGSEGV, SIGBUS, SIGABRT, SIGTRAP, SIGILL, SIGFPE] {
      signal(sig) { sig in
        var frames = [UnsafeMutableRawPointer?](repeating: nil, count: 64)
        let count = backtrace(&frames, 64)
        backtrace_symbols_fd(&frames, count, 2)
        signal(sig, SIG_DFL)
        raise(sig)
      }
    }
  }
}
#endif
