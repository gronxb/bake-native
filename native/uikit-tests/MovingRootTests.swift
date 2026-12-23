#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// A root that only moves in the window, as in a scroll view of the host app, is not laid out again on the way (#735).
@MainActor
final class MovingRootTests: XCTestCase {
  private let size = UIScreen.main.bounds.size

  /// Counts what reaches JavaScript: `resize` as an event of the document, `safeArea` as a host event.
  private static let script = """
  var log = [];
  globalThis.__bnDispatch = function (key, type) { if (type === 'resize') log.push('resize'); return 0; };
  globalThis.__bnHostEvent = function (name) {
    if (name === 'safeArea') log.push('safeArea');
    if (name === 'report') { var l = log; log = []; throw new Error('LOG[' + l.join(',') + ']'); }
    return true;
  };
  """

  private struct Seen: Equatable, CustomStringConvertible {
    var commits = 0, resize = 0, safeArea = 0
    var description: String { "commits=\(commits) resize=\(resize) safeArea=\(safeArea)" }
  }

  /// A scroll view whose finger the test holds.
  private final class HostScrollView: UIScrollView {
    var finger = false, coasting = false
    override var isTracking: Bool { finger }
    override var isDragging: Bool { finger || coasting }
    override var isDecelerating: Bool { coasting }
  }

  /// A window, a screen with bars of 62 and 34 pt also on a device without them, a host scroll view that leaves the insets alone, and a root 300 pt high in it.
  @MainActor private final class Rig {
    let window: UIWindow, controller = UIViewController(), scroll = HostScrollView(), root: BakeNativeRootView
    private let folder: URL
    private var report = "", commitsBefore = 0

    init(size: CGSize, rootAt frame: CGRect) throws {
      folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      try MovingRootTests.script.write(to: folder.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
      window = UIWindow(frame: CGRect(origin: .zero, size: size))
      root = BakeNativeRootView(frame: frame)
      window.rootViewController = controller
      window.isHidden = false
      controller.view.frame = window.bounds
      controller.additionalSafeAreaInsets.top = max(0, 62 - window.safeAreaInsets.top)
      controller.additionalSafeAreaInsets.bottom = max(0, 34 - window.safeAreaInsets.bottom)
      scroll.frame = controller.view.bounds
      scroll.contentInsetAdjustmentBehavior = .never
      scroll.contentSize = CGSize(width: size.width, height: 2648)
      controller.view.addSubview(scroll)
      scroll.addSubview(root)
      window.layoutIfNeeded()
      root.showsUncaughtErrors = false
      root.onUncaughtError = { [weak self] in self?.report += $0 }
      root.loadBundle(at: folder, deferHermes: false)
      wait(0.1)
      _ = take()
    }

    var bars: UIEdgeInsets { controller.view.safeAreaInsets }

    func close() {
      root.destroy()
      window.isHidden = true
      try? FileManager.default.removeItem(at: folder)
    }

    func wait(_ seconds: TimeInterval) { RunLoop.main.run(until: Date(timeIntervalSinceNow: seconds)) }

    /// What happened since the last call.
    func take() -> Seen {
      report = ""
      root.sendEvent("report")
      XCTAssertTrue(report.contains("LOG["), "the script must answer: \(report)")
      let commits = root.viewportCommitGate.commitCount
      defer { commitsBefore = commits }
      // The message can repeat itself in its stack: the first list is the answer.
      let list = report.components(separatedBy: "LOG[").dropFirst().first?.prefix { $0 != "]" }
      let names = (list ?? "").split(separator: ",")
      return Seen(
        commits: commits - commitsBefore,
        resize: names.filter { $0 == "resize" }.count,
        safeArea: names.filter { $0 == "safeArea" }.count
      )
    }

    func scroll(from start: CGFloat, to end: CGFloat, step: CGFloat = 4) {
      var y = start
      while y != end {
        y = start < end ? min(y + step, end) : max(y - step, end)
        scroll.contentOffset.y = y
        window.layoutIfNeeded()
        wait(0.017)
      }
    }
  }

  private func rig(y: CGFloat) throws -> Rig {
    let rig = try Rig(size: size, rootAt: CGRect(x: 0, y: y, width: size.width, height: 300))
    addTeardownBlock { @MainActor in rig.close() }
    return rig
  }

  private func text(_ insets: UIEdgeInsets) -> String { "\(insets.top)/\(insets.bottom)" }

  /// Calibration: without these insets the other tests prove nothing.
  func testUIKitReportsTheBarsToARootInAScrollView() throws {
    let first = try rig(y: 0), last = try rig(y: size.height - 300), middle = try rig(y: 300)
    let bars = first.bars
    XCTAssertGreaterThan(min(bars.top, bars.bottom), 20, "bars at both ends")
    XCTAssertEqual(text(first.root.safeAreaInsets), "\(bars.top)/0.0")
    XCTAssertEqual(text(last.root.safeAreaInsets), "0.0/\(bars.bottom)")
    XCTAssertEqual(text(middle.root.safeAreaInsets), "0.0/0.0")
  }

  func testScrollingTheHostsViewSendsNothingOnTheWay() throws {
    let rig = try rig(y: 1174)
    rig.scroll.contentOffset.y = 560
    rig.window.layoutIfNeeded()
    rig.wait(0.2)
    _ = rig.take()
    rig.scroll(from: 560, to: 1240)
    let way = rig.take()
    print("MOVING on the way: \(way), insets \(text(rig.root.safeAreaInsets))")
    rig.wait(0.2)
    let rest = rig.take()
    print("MOVING at rest: \(rest), insets \(text(rig.root.safeAreaInsets))")
    XCTAssertEqual(way, Seen())
    XCTAssertEqual(rest, Seen(commits: 1, resize: 1, safeArea: 1), "one change, with what UIKit reports then")
  }

  /// A finger that holds still has not let go: the page waits, however long that takes.
  func testAFingerThatHoldsStillIsNotRest() throws {
    let rig = try rig(y: 1174)
    rig.scroll(from: 0, to: 1100, step: 100)
    rig.wait(0.2)
    _ = rig.take()
    rig.scroll.finger = true
    rig.scroll(from: 1100, to: 1140)
    rig.wait(0.3)
    XCTAssertEqual(rig.take(), Seen(), "the finger holds still under the bar")
    rig.scroll.finger = false
    rig.scroll.coasting = true
    rig.scroll(from: 1140, to: 1160)
    rig.wait(0.1)
    XCTAssertEqual(rig.take(), Seen(), "it still coasts")
    rig.scroll.coasting = false
    rig.wait(0.2)
    XCTAssertEqual(rig.take(), Seen(commits: 1, resize: 1, safeArea: 1), "at rest")
  }

  /// Every pause without a finger is a rest, and a rest is one change.
  func testADragWithPausesChangesThePageOncePerPause() throws {
    let rig = try rig(y: 1174)
    rig.scroll(from: 0, to: 1100, step: 100)
    rig.wait(0.2)
    _ = rig.take()
    for (start, end) in [(1100, 1130), (1130, 1150), (1150, 1170)] as [(CGFloat, CGFloat)] {
      rig.scroll(from: start, to: end, step: 5)
      XCTAssertEqual(rig.take(), Seen(), "on the way to \(end)")
      rig.wait(0.2)
      XCTAssertEqual(rig.take(), Seen(commits: 1, resize: 1, safeArea: 1), "the pause at \(end)")
    }
  }

  /// The app moves the view itself, a little per frame, and it ends with other insets: under the top bar, or free of
  /// the bottom bar.
  func testASlowSlideByAppCodeChangesThePageOnceAtRest() throws {
    for (start, end) in [(100, 20), (size.height - 300, size.height - 340)] as [(CGFloat, CGFloat)] {
      let rig = try rig(y: start), bars = rig.bars
      let before = text(rig.root.takenSafeAreaInsets)
      _ = rig.take()
      slide(rig, from: start, to: end)
      XCTAssertEqual(rig.take(), Seen(), "on the way to \(end)")
      XCTAssertEqual(text(rig.root.takenSafeAreaInsets), before, "on the way to \(end)")
      rig.wait(0.2)
      XCTAssertEqual(rig.take(), Seen(commits: 1, resize: 1, safeArea: 1), "at rest at \(end)")
      XCTAssertEqual(text(rig.root.takenSafeAreaInsets), end == 20 ? "\(bars.top - 20)/0.0" : "0.0/0.0")
      XCTAssertEqual(text(rig.root.takenSafeAreaInsets), text(rig.root.safeAreaInsets), "what UIKit reports")
    }
  }

  /// Off the lower edge the root stays under the whole bar: the same insets, so nothing on the way and nothing at rest.
  func testASlowSlideOffTheEdgeSendsNothing() throws {
    let rig = try rig(y: size.height - 300), bars = rig.bars
    _ = rig.take()
    slide(rig, from: size.height - 300, to: size.height - 260)
    rig.wait(0.2)
    XCTAssertEqual(rig.take(), Seen())
    XCTAssertEqual(text(rig.root.takenSafeAreaInsets), "0.0/\(bars.bottom)")
  }

  /// A new size reaches the page at once, also while the root moves.
  func testANewSizeWhileMovingIsThereAtOnce() throws {
    let rig = try rig(y: 1174)
    rig.scroll(from: 0, to: 1100, step: 100)
    rig.wait(0.2)
    _ = rig.take()
    rig.scroll.finger = true
    rig.scroll(from: 1100, to: 1140)
    rig.root.frame.size.height = 400
    rig.window.layoutIfNeeded()
    XCTAssertEqual(rig.take(), Seen(commits: 1, resize: 1, safeArea: 1))
  }

  /// The device turns while a finger moves the root: a new size and bars at the sides, so one change at once, and
  /// nothing more at rest.
  func testARotationWhileMovingIsOneChange() throws {
    let rig = try rig(y: 1174)
    rig.scroll(from: 0, to: 1100, step: 100)
    rig.wait(0.2)
    _ = rig.take()
    rig.scroll.finger = true
    rig.scroll(from: 1100, to: 1140)
    XCTAssertEqual(rig.take(), Seen(), "on the way")
    rig.window.frame.size = CGSize(width: size.height, height: size.width)
    rig.scroll.frame = CGRect(origin: .zero, size: rig.window.bounds.size)
    rig.root.frame.size.width = size.height
    rig.controller.additionalSafeAreaInsets.left = 50
    rig.controller.additionalSafeAreaInsets.right = 50
    rig.window.layoutIfNeeded()
    XCTAssertEqual(rig.take(), Seen(commits: 1, resize: 1, safeArea: 1), "at once")
    rig.scroll.finger = false
    rig.wait(0.2)
    XCTAssertEqual(rig.take(), Seen(), "at rest")
    XCTAssertGreaterThanOrEqual(rig.root.takenSafeAreaInsets.left, 50, "a bar at the side")
    XCTAssertTrue(rig.root.takenSafeAreaInsets == rig.root.safeAreaInsets, "what UIKit reports")
  }

  /// A bar of the host changes while the root stays: at once.
  func testABarThatShowsIsThereAtOnce() throws {
    let rig = try rig(y: 0)
    _ = rig.take()
    rig.controller.additionalSafeAreaInsets.top += 20
    rig.window.layoutIfNeeded()
    XCTAssertEqual(rig.take(), Seen(commits: 1, resize: 1, safeArea: 1))
  }

  /// UIKit gives the insets of the end when an animation starts, and so does the page: no jump at the end.
  func testASlideInHasItsInsetsFromTheFirstFrame() throws {
    let rig = try rig(y: size.height)
    rig.root.frame.size.height = size.height
    rig.window.layoutIfNeeded()
    rig.wait(0.1)
    let bars = rig.bars
    XCTAssertEqual(text(rig.root.safeAreaInsets), "0.0/\(bars.bottom)", "below the window")
    _ = rig.take()
    UIView.animate(withDuration: 0.2) {
      rig.root.frame.origin.y = 0
      rig.window.layoutIfNeeded()
    }
    XCTAssertEqual(text(rig.root.safeAreaInsets), "\(bars.top)/\(bars.bottom)")
    XCTAssertEqual(rig.take(), Seen(commits: 1, resize: 1, safeArea: 1), "at the start")
    rig.wait(0.4)
    XCTAssertEqual(rig.take(), Seen(), "nothing at the end")
  }

  func testASpringHasItsInsetsFromTheFirstFrame() throws {
    let (rig, bars) = try below()
    UIView.animate(withDuration: 0.3, delay: 0, usingSpringWithDamping: 0.5, initialSpringVelocity: 0) {
      rig.root.frame.origin.y = 0
      rig.window.layoutIfNeeded()
    }
    XCTAssertEqual(rig.take(), Seen(commits: 1, resize: 1, safeArea: 1), "at the start")
    rig.wait(0.6)
    XCTAssertEqual(rig.take(), Seen(), "nothing at the end")
    XCTAssertEqual(text(rig.root.takenSafeAreaInsets), text(bars))
  }

  func testAnAnimationThatTurnsBackEndsWithTheInsetsOfItsEnd() throws {
    let (rig, bars) = try below()
    UIView.animate(withDuration: 0.4) {
      rig.root.frame.origin.y = 0
      rig.window.layoutIfNeeded()
    }
    rig.wait(0.15)
    UIView.animate(withDuration: 0.2, delay: 0, options: .beginFromCurrentState) {
      rig.root.frame.origin.y = size.height
      rig.window.layoutIfNeeded()
    }
    rig.wait(0.7)
    XCTAssertEqual(text(rig.root.safeAreaInsets), "0.0/\(bars.bottom)")
    XCTAssertEqual(text(rig.root.takenSafeAreaInsets), "0.0/\(bars.bottom)")

    // An animator that is reversed puts the frame back without an animation when it ends.
    let animator = UIViewPropertyAnimator(duration: 0.3, curve: .linear) {
      rig.root.frame.origin.y = 0
      rig.window.layoutIfNeeded()
    }
    animator.startAnimation()
    rig.wait(0.1)
    animator.isReversed = true
    rig.wait(0.7)
    XCTAssertEqual(text(rig.root.takenSafeAreaInsets), text(rig.root.safeAreaInsets))
    XCTAssertNil(rig.root.rootMotionLink)
  }

  func testNothingRunsAtRestAfterRemovalOrAfterDestroy() throws {
    for end in ["rest", "removed", "destroyed"] {
      let rig = try rig(y: 1174)
      rig.scroll(from: 0, to: 1100, step: 100)
      rig.wait(0.2)
      XCTAssertNil(rig.root.rootMotionLink, "the root does not move")
      rig.scroll.finger = true
      rig.scroll(from: 1100, to: 1140)
      XCTAssertNotNil(rig.root.rootMotionLink, "a change waits")
      switch end {
      case "rest": rig.scroll.finger = false
      case "removed": rig.root.removeFromSuperview()
      default: rig.root.destroy()
      }
      if end != "rest" { XCTAssertNil(rig.root.rootMotionLink, end) }
      rig.wait(0.2)
      XCTAssertNil(rig.root.rootMotionLink, end)
      rig.scroll.contentOffset.y = 1160
      rig.window.layoutIfNeeded()
      if end != "rest" { XCTAssertNil(rig.root.rootMotionLink, "\(end): it does not start again") }
    }
  }

  /// A navigation bar of the host that hides and shows, with an animation: UIKit's insets at once, nothing at the end.
  func testAHostBarThatHidesAndShowsIsThereAtOnce() throws {
    let rig = try rig(y: 0)
    let navigation = navigate(rig)
    for hidden in [true, false] {
      _ = rig.take()
      navigation.setNavigationBarHidden(hidden, animated: true)
      rig.window.layoutIfNeeded()
      XCTAssertEqual(text(rig.root.takenSafeAreaInsets), text(rig.root.safeAreaInsets), "hidden=\(hidden) at once")
      rig.wait(0.6)
      XCTAssertEqual(text(rig.root.takenSafeAreaInsets), text(rig.root.safeAreaInsets), "hidden=\(hidden) at the end")
      XCTAssertNil(rig.root.rootMotionLink)
    }
  }

  /// Another screen covers the root's screen and goes away again. The root has UIKit's insets whenever it is in place.
  func testAPushedScreenAndASheetLeaveTheRootWithUIKitsInsets() throws {
    let rig = try rig(y: 0)
    let navigation = navigate(rig)
    navigation.pushViewController(UIViewController(), animated: true)
    rig.wait(0.8)
    navigation.popViewController(animated: true)
    rig.wait(0.8)
    XCTAssertNotNil(rig.root.window, "the screen is back")
    XCTAssertEqual(text(rig.root.takenSafeAreaInsets), text(rig.root.safeAreaInsets), "after the pop")
    navigation.present(UIViewController(), animated: true)
    rig.wait(0.8)
    XCTAssertEqual(text(rig.root.takenSafeAreaInsets), text(rig.root.safeAreaInsets), "behind the sheet")
    navigation.dismiss(animated: true)
    rig.wait(0.8)
    XCTAssertEqual(text(rig.root.takenSafeAreaInsets), text(rig.root.safeAreaInsets), "after the sheet")
    XCTAssertNil(rig.root.rootMotionLink)
  }

  /// A root on a screen that is pushed has its insets before it is seen, and no change when the push ends.
  func testARootOnAPushedScreenHasItsInsetsFromTheStart() throws {
    let rig = try rig(y: 0), screen = rig.controller, bars = rig.bars
    rig.window.rootViewController = nil
    let navigation = UINavigationController(rootViewController: UIViewController())
    rig.window.rootViewController = navigation
    rig.window.layoutIfNeeded()
    rig.wait(0.1)
    navigation.pushViewController(screen, animated: true)
    rig.window.layoutIfNeeded()
    rig.wait(0.05)
    XCTAssertNotNil(rig.root.window)
    XCTAssertEqual(text(rig.root.takenSafeAreaInsets), text(rig.root.safeAreaInsets), "while it comes in")
    _ = rig.take()
    rig.wait(0.8)
    XCTAssertEqual(rig.take(), Seen(), "nothing at the end")
    XCTAssertEqual(text(rig.root.takenSafeAreaInsets), text(rig.root.safeAreaInsets))
    XCTAssertGreaterThan(rig.root.takenSafeAreaInsets.top, bars.top, "under the navigation bar")
  }

  /// A page that scrolls inside a root that stays: the root does not move.
  func testScrollingInsideTheRootStartsNothing() throws {
    let rig = try rig(y: 0)
    let page = UIScrollView(frame: rig.root.bounds)
    page.contentSize.height = 2000
    rig.root.addSubview(page)
    rig.wait(0.1)
    _ = rig.take()
    for y in stride(from: CGFloat(0), through: 100, by: 5) {
      page.contentOffset.y = y
      rig.window.layoutIfNeeded()
      rig.wait(0.017)
      XCTAssertNil(rig.root.rootMotionLink)
    }
    XCTAssertEqual(rig.take(), Seen())
  }

  /// Puts the screen of the rig into a navigation controller.
  private func navigate(_ rig: Rig) -> UINavigationController {
    rig.window.rootViewController = nil
    let navigation = UINavigationController(rootViewController: rig.controller)
    rig.window.rootViewController = navigation
    rig.window.layoutIfNeeded()
    rig.wait(0.2)
    return navigation
  }

  private func slide(_ rig: Rig, from start: CGFloat, to end: CGFloat) {
    for y in stride(from: start, through: end, by: start < end ? 1 : -1) {
      rig.root.frame.origin.y = y
      rig.window.layoutIfNeeded()
      rig.wait(0.017)
    }
  }

  /// A root as high as the window, right below it.
  private func below() throws -> (Rig, UIEdgeInsets) {
    let rig = try rig(y: size.height)
    rig.root.frame.size.height = size.height
    rig.window.layoutIfNeeded()
    rig.wait(0.1)
    _ = rig.take()
    return (rig, rig.bars)
  }
}
#endif
