import CoreGraphics
import XCTest
@testable import BakeNativeKit

final class BakeViewportCommitGateTests: XCTestCase {
  private let portrait = CGSize(width: 390, height: 844)
  private let landscape = CGSize(width: 844, height: 390)

  /// A page under an opaque bar whose bottom edge is at `bar`.
  private func opaque(bar: CGFloat, root: CGSize? = nil) -> BakeViewportInputs {
    let root = root ?? portrait
    return BakeViewportInputs(
      rootSize: root,
      viewport: CGSize(
        width: root.width,
        height: BakeRootLayoutLogic.effectiveViewportHeight(
          safeFrameHeight: root.height,
          fitsContent: false,
          screenHeight: 844,
          hasPinnedTabBarInRoot: false,
          tabBarBottomInset: 0,
          usesPageScrollView: true,
          adjustedTopInset: bar
        )
      ),
      layoutInsets: .zero,
      cssInsets: BakeRootInsets(top: 0, left: 0, bottom: 34, right: 0),
      tabBarInset: 0,
      adjustsForBar: true,
      hostsHeader: true,
      ignoresSafeArea: false,
      fitsContent: false
    )
  }

  /// An edge-to-edge page under a transparent bar: the bar only moves env(safe-area-inset-top).
  private func edgeToEdge(envTop: CGFloat) -> BakeViewportInputs {
    var inputs = opaque(bar: 0)
    inputs.cssInsets.top = envTop
    inputs.adjustsForBar = false
    inputs.ignoresSafeArea = true
    return inputs
  }

  /// A gate, and the env() insets its document has, driven the way the host drives them.
  private struct Page {
    var gate = BakeViewportCommitGate()
    var css: BakeRootInsets
    var heights: [CGFloat] = []

    init(_ inputs: BakeViewportInputs) {
      css = inputs.cssInsets
      gate.begin(with: inputs)
    }

    @discardableResult
    mutating func pass(_ inputs: BakeViewportInputs, scrolling: Bool) -> BakeViewportCommitGate.Decision {
      let decision = gate.decide(inputs, reportedCssInsets: css, scrollInProgress: scrolling)
      if case .commit = decision {
        css = inputs.cssInsets
        heights.append(inputs.viewport.height)
      }
      return decision
    }
  }

  func testFirstLayoutCommitsEvenDuringAScroll() {
    var gate = BakeViewportCommitGate()
    let inputs = opaque(bar: 155)
    let decision = gate.decide(inputs, reportedCssInsets: inputs.cssInsets, scrollInProgress: true)
    XCTAssertEqual(decision, .commit(sizeChanged: true, safeAreaChanged: false))
  }

  func testCollapsingOpaqueBarCommitsOnceAfterTheScroll() {
    var page = Page(opaque(bar: 155))
    for bar in stride(from: CGFloat(152), through: 103, by: -3) {
      XCTAssertEqual(page.pass(opaque(bar: bar), scrolling: true), .waitForScroll)
      // Another caller in the same frame gets the same answer and does not clear the wait.
      XCTAssertEqual(page.pass(opaque(bar: bar), scrolling: true), .waitForScroll)
    }
    XCTAssertEqual(page.pass(opaque(bar: 103), scrolling: true), .waitForScroll)
    XCTAssertTrue(page.gate.isWaiting)
    XCTAssertEqual(page.gate.commitCount, 0)

    page.pass(opaque(bar: 103), scrolling: false)
    page.pass(opaque(bar: 103), scrolling: false)
    XCTAssertEqual(page.heights, [741])
    XCTAssertFalse(page.gate.isWaiting)
  }

  func testStepsBelowTheToleranceStillAddUp() {
    var page = Page(opaque(bar: 155))
    for step in 1...10 { page.pass(opaque(bar: 155 - CGFloat(step) * 0.4), scrolling: true) }
    XCTAssertTrue(page.gate.isWaiting)
    page.pass(opaque(bar: 151), scrolling: false)
    XCTAssertEqual(page.heights, [693])
  }

  func testBarBackAtItsOldHeightNeedsNoCommit() {
    var page = Page(opaque(bar: 155))
    page.pass(opaque(bar: 120), scrolling: true)
    XCTAssertEqual(page.pass(opaque(bar: 155), scrolling: true), .upToDate)
    XCTAssertFalse(page.gate.isWaiting)
    page.pass(opaque(bar: 155), scrolling: false)
    XCTAssertEqual(page.gate.commitCount, 0)
  }

  func testRotationDuringADragCommitsAtOnceAndTheBarGoesOnWaiting() {
    var page = Page(opaque(bar: 155))
    page.pass(opaque(bar: 130), scrolling: true)
    XCTAssertEqual(
      page.pass(opaque(bar: 100, root: landscape), scrolling: true),
      .commit(sizeChanged: true, safeAreaChanged: false)
    )
    XCTAssertFalse(page.gate.isWaiting)
    XCTAssertEqual(page.pass(opaque(bar: 44, root: landscape), scrolling: true), .waitForScroll)
    page.pass(opaque(bar: 44, root: landscape), scrolling: false)
    XCTAssertEqual(page.heights, [290, 346])
  }

  func testRotationAndScaleChangeUnderAnOpaqueBarCommitOnceDuringAHold() {
    var page = Page(opaque(bar: 155))
    XCTAssertEqual(page.pass(opaque(bar: 130), scrolling: true), .waitForScroll)
    var next = opaque(bar: 100, root: landscape)
    next.displayScale = 3
    XCTAssertEqual(page.pass(next, scrolling: true), .commit(sizeChanged: true, safeAreaChanged: false))
    XCTAssertEqual(page.pass(next, scrolling: false), .upToDate)
    XCTAssertEqual(page.heights, [290])
    XCTAssertEqual(page.gate.committed?.displayScale, 3)
    XCTAssertFalse(page.gate.isWaiting)
  }

  func testScaleAloneReleasesAHeldBarChange() {
    var page = Page(opaque(bar: 155))
    var next = opaque(bar: 130)
    XCTAssertEqual(page.pass(next, scrolling: true), .waitForScroll)
    next.displayScale = 2
    XCTAssertEqual(page.pass(next, scrolling: true), .commit(sizeChanged: true, safeAreaChanged: false))
    XCTAssertEqual(page.pass(next, scrolling: false), .upToDate)
    XCTAssertEqual(page.heights, [714])
  }

  func testTransparentBarHoldsOnlyTheEnvTop() {
    var page = Page(edgeToEdge(envTop: 155))
    for envTop in stride(from: CGFloat(150), through: 103, by: -5) {
      XCTAssertEqual(page.pass(edgeToEdge(envTop: envTop), scrolling: true), .waitForScroll)
    }
    XCTAssertEqual(page.css.top, 155)
    XCTAssertEqual(
      page.pass(edgeToEdge(envTop: 103), scrolling: false),
      .commit(sizeChanged: false, safeAreaChanged: true)
    )
    XCTAssertEqual(page.css.top, 103)
    XCTAssertEqual(page.pass(edgeToEdge(envTop: 103), scrolling: false), .upToDate)
  }

  func testChangesTheBarCannotMakeCommitDuringADrag() {
    let start = opaque(bar: 155)
    var toTransparent = opaque(bar: 0)
    toTransparent.adjustsForBar = false
    var narrower = start
    narrower.layoutInsets.left = 44
    narrower.viewport.width -= 44
    var bottom = start
    bottom.cssInsets.bottom = 0
    var tabBar = start
    tabBar.tabBarInset = 84
    tabBar.viewport.height -= 84
    for next in [toTransparent, narrower, bottom, tabBar] {
      var page = Page(start)
      page.pass(next, scrolling: true)
      XCTAssertEqual(page.gate.commitCount, 1)
    }
  }

  func testIdleBarChangeCommitsAtOnce() {
    var page = Page(opaque(bar: 155))
    page.pass(opaque(bar: 103), scrolling: false)
    XCTAssertEqual(page.heights, [741])
  }
}

#if canImport(UIKit)
import UIKit

/// The same rule through the real callbacks: UIKit's layout passes, insets and scroll delegate.
final class ViewportCommitDuringDragTests: XCTestCase {
  @MainActor
  private func makePage(
    header payload: String,
    ignoresSafeArea: Bool = false
  ) -> (window: UIWindow, host: UIViewController, root: BakeNativeRootView) {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let host = UIViewController()
    host.additionalSafeAreaInsets.top = 60
    window.rootViewController = UINavigationController(rootViewController: host)
    window.makeKeyAndVisible()
    window.layoutIfNeeded()
    let root = BakeNativeRootView(frame: host.view.bounds)
    root.ignoresSafeArea = ignoresSafeArea
    host.view.addSubview(root)
    let header = BakeHeaderView(frame: .zero)
    header.applyPayload(payload)
    root.pageContentView.addSubview(header)
    root.syncHeaderChrome()
    window.layoutIfNeeded()
    root.layoutIfNeeded()
    return (window, host, root)
  }

  /// Shrinks the host's top safe area step by step, as a collapsing large title does.
  @MainActor
  private func collapseBar(_ page: (window: UIWindow, host: UIViewController, root: BakeNativeRootView)) {
    for top in stride(from: CGFloat(56), through: 0, by: -4) {
      page.host.additionalSafeAreaInsets.top = top
      page.window.layoutIfNeeded()
      page.root.setNeedsLayout()
      page.root.layoutIfNeeded()
    }
  }

  @MainActor
  func testOpaqueBarCollapseWaitsForTheEndOfTheDrag() {
    let page = makePage(header: #"{"title":"T","largeTitle":false,"transparent":false,"hidden":false}"#)
    let root = page.root
    defer { root.destroy(); page.window.isHidden = true }
    let scroll = root.pageScrollView
    let before = root.viewportSize
    let insetBefore = scroll.adjustedContentInset.top
    let commits = root.viewportCommitGate.commitCount

    scroll.scrollActivity = { _ in true }
    collapseBar(page)
    XCTAssertEqual(scroll.adjustedContentInset.top, insetBefore - 60, accuracy: 0.5)
    XCTAssertEqual(scroll.frame, root.bounds, "the page's own frames keep following")
    XCTAssertEqual(root.viewportCommitGate.commitCount, commits)
    XCTAssertEqual(root.viewportSize, before)

    // Lifting the finger into a fling is not the end yet; the end of the fling is.
    scroll.scrollViewDidEndDragging(scroll, willDecelerate: true)
    XCTAssertEqual(root.viewportCommitGate.commitCount, commits)
    scroll.scrollViewDidEndDecelerating(scroll)
    XCTAssertEqual(root.viewportCommitGate.commitCount, commits + 1)
    XCTAssertEqual(root.viewportSize.height, before.height + 60, accuracy: 0.5)

    scroll.scrollActivity = { _ in false }
    root.setNeedsLayout()
    root.layoutIfNeeded()
    XCTAssertEqual(root.viewportCommitGate.commitCount, commits + 1)
  }

  @MainActor
  func testCancelledDragCommitsOnce() {
    let page = makePage(header: #"{"title":"T","largeTitle":false,"transparent":false,"hidden":false}"#)
    let root = page.root
    defer { root.destroy(); page.window.isHidden = true }
    let commits = root.viewportCommitGate.commitCount
    root.pageScrollView.scrollActivity = { _ in true }
    collapseBar(page)
    // UIKit reports a cancelled drag as one that ends without decelerating.
    root.pageScrollView.scrollViewDidEndDragging(root.pageScrollView, willDecelerate: false)
    root.pageScrollView.scrollViewDidEndDragging(root.pageScrollView, willDecelerate: false)
    XCTAssertEqual(root.viewportCommitGate.commitCount, commits + 1)
  }

  @MainActor
  func testResizeDuringADragCommitsInThatLayoutPass() {
    let page = makePage(header: #"{"title":"T","largeTitle":false,"transparent":false,"hidden":false}"#)
    let root = page.root
    defer { root.destroy(); page.window.isHidden = true }
    root.pageScrollView.scrollActivity = { _ in true }
    collapseBar(page)
    root.frame = CGRect(x: 0, y: 0, width: 844, height: 390)
    root.layoutIfNeeded()
    XCTAssertEqual(root.viewportSize.width, 844, accuracy: 0.5)
    XCTAssertLessThan(root.viewportSize.height, 390)
  }

  @MainActor
  func testTransparentBarOverAnEdgeToEdgePageHoldsEnvTopUntilTheEnd() {
    let page = makePage(
      header: #"{"title":"T","largeTitle":false,"transparent":true,"hidden":false}"#,
      ignoresSafeArea: true
    )
    let root = page.root
    defer { root.destroy(); page.window.isHidden = true }
    let commits = root.viewportCommitGate.commitCount
    let viewport = root.viewportSize
    let envTop = root.lastReportedCssSafeInsets.top
    root.pageScrollView.scrollActivity = { _ in true }
    collapseBar(page)
    XCTAssertEqual(root.viewportCommitGate.commitCount, commits)
    XCTAssertEqual(root.lastReportedCssSafeInsets.top, envTop, accuracy: 0.5)

    root.pageScrollView.scrollViewDidEndDragging(root.pageScrollView, willDecelerate: false)
    XCTAssertEqual(root.viewportCommitGate.commitCount, commits + 1)
    XCTAssertEqual(root.lastReportedCssSafeInsets.top, envTop - 60, accuracy: 0.5)
    XCTAssertEqual(root.viewportSize, viewport)
  }
}
#endif
