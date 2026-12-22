#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

final class ContainerMountTests: XCTestCase {
  // Never merge. The test host receives the two rendered fixture bundles.
  @available(iOS 17.0, *)
  @MainActor
  func testDeviceScaleProbe() async throws {
    let base = URL(fileURLWithPath: ProcessInfo.processInfo.environment["BAKE_SCALE_PROBE"] ??
      URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("scale-probe").path)
    func lists(in view: UIView) -> [BakeCollectionList] {
      if let list = view as? BakeCollectionList { return [list] }
      return view.subviews.flatMap { lists(in: $0) }
    }
    for renderer in ["react", "octane"] {
      let bundle = base.appendingPathComponent(renderer)
      XCTAssertTrue(FileManager.default.fileExists(atPath: bundle.appendingPathComponent("app.hbc").path))
      for fresh in [false, true] {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.traitOverrides.displayScale = fresh ? 3 : 2
        let root = BakeNativeRootView(frame: CGRect(x: 16, y: 72, width: 352, height: 640))
        window.rootViewController = UIViewController()
        window.rootViewController!.view.addSubview(root)
        window.makeKeyAndVisible()
        defer { root.destroy(); window.isHidden = true }
        root.loadBundle(at: bundle, initialSize: root.bounds.size, deferHermes: false)
        root.layoutIfNeeded()
        try await Task.sleep(nanoseconds: 600_000_000)
        let inner = try XCTUnwrap(root.transitionSource(id: "inner") as? UIScrollView)
        let pair = lists(in: root)
        guard pair.count == 2 else { XCTFail("Expected two lists"); return }
        _ = root.scrollContainerForTest(testId: nil, x: 0, y: 96)
        _ = root.scrollContainerForTest(testId: "inner", x: 0, y: 160)
        _ = pair[0].scrollToProgrammatic(CGPoint(x: 0, y: 336), animated: false)
        _ = pair[1].scrollToProgrammatic(CGPoint(x: 0, y: 928), animated: false)
        for phase in fresh ? ["fresh"] : ["before", "after"] {
          if phase == "after" {
            window.traitOverrides.displayScale = 3
            root.commitViewportIfNeeded()
          }
          root.layoutIfNeeded()
          try await Task.sleep(nanoseconds: 400_000_000)
          let scale: CGFloat = phase == "before" ? 2 : 3
          XCTAssertEqual(root.viewportDisplayScale, Float(scale))
          let offsets = [root.pageScrollView as UIScrollView, inner, pair[0], pair[1]].map {
            $0.contentOffset.y + $0.adjustedContentInset.top
          }
          print("Scale probe", renderer, phase, scale, offsets)
          let format = UIGraphicsImageRendererFormat()
          format.scale = scale
          let data = UIGraphicsImageRenderer(bounds: root.bounds, format: format).pngData { ctx in
            root.layer.render(in: ctx.cgContext)
          }
          let name = renderer + "-" + phase + ".png"
          let attachment = XCTAttachment(data: data, uniformTypeIdentifier: "public.png")
          attachment.name = name
          attachment.lifetime = .keepAlways
          add(attachment)
          try data.write(to: FileManager.default.temporaryDirectory.appendingPathComponent(name))
          XCTAssertEqual(offsets, [96, 160, 336, 928])
        }
      }
    }
  }

  @available(iOS 17.0, *)
  @MainActor
  func testScaleOnlyChangeAndMoveBetweenWindowsKeepTheEmbeddedViewport() {
    let first = UIWindow(frame: CGRect(x: 0, y: 0, width: 400, height: 800))
    let second = UIWindow(frame: first.frame)
    first.traitOverrides.displayScale = 2
    second.traitOverrides.displayScale = 2
    let root = BakeNativeRootView(frame: CGRect(x: 24, y: 80, width: 210, height: 130))
    defer { root.destroy() }
    first.addSubview(root)
    root.commitViewportIfNeeded()
    let size = root.viewportSize
    XCTAssertEqual(root.lastEnvScale, 2)
    first.traitOverrides.displayScale = 3
    root.commitViewportIfNeeded()
    XCTAssertEqual(root.lastEnvScale, 3)
    XCTAssertEqual(root.host.textScale, 3)
    XCTAssertEqual(root.viewportSize, size)
    second.addSubview(root)
    root.layoutIfNeeded()
    XCTAssertEqual(root.lastEnvScale, 2)
    XCTAssertEqual(root.viewportCommitGate.committed?.displayScale, 2)
    XCTAssertEqual(root.viewportSize, size)
  }

  @MainActor
  func testMountKeepsHostViewsAndLoadsOnlyAtFirstUsableSize() {
    let host = UIViewController()
    let container = UIView()
    host.view.addSubview(container)
    let sibling = UIView()
    container.addSubview(sibling)
    let root = BakeNativeRootView()
    defer { root.destroy() }
    var sizes: [CGSize] = []
    root.mount(in: container) { view, size in
      XCTAssertTrue(view.superview === container)
      sizes.append(size)
    }
    container.layoutIfNeeded()
    XCTAssertTrue(sizes.isEmpty)
    container.frame = CGRect(x: 0, y: 0, width: 210, height: 130)
    container.layoutIfNeeded()
    container.frame.size.height = 300
    container.layoutIfNeeded()
    XCTAssertEqual(sizes, [CGSize(width: 210, height: 130)])
    XCTAssertEqual(root.frame, container.bounds)
    XCTAssertTrue(sibling.superview === container)
    XCTAssertTrue(host.children.isEmpty)
  }

  @MainActor
  func testMountedHeaderLeavesHostNavigationItemAlone() {
    let host = UIViewController()
    let nav = UINavigationController(rootViewController: host)
    host.navigationItem.title = "Host"
    let container = UIView(frame: CGRect(x: 0, y: 100, width: 210, height: 130))
    host.view.addSubview(container)
    let root = BakeNativeRootView()
    defer { root.destroy() }
    root.mount(in: container) { _, _ in }
    container.layoutIfNeeded()
    let header = BakeHeaderView(frame: .zero)
    header.applyPayload(#"{"title":"Feature","hidden":true}"#)
    root.pageContentView.addSubview(header)
    root.syncHeaderChrome()
    XCTAssertEqual(host.navigationItem.title, "Host")
    XCTAssertFalse(nav.isNavigationBarHidden)
    XCTAssertFalse(header.hostedExternally)
  }

  @MainActor
  func testOffsetCardUnderHostNavigationBarWithOwnOpaqueHeaderKeepsCardViewportAndHostBar() {
    let host = UIViewController()
    let nav = UINavigationController(rootViewController: host)
    host.navigationItem.title = "Host Screen"
    host.view.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
    let container = UIView(frame: CGRect(x: 16, y: 120, width: 358, height: 300))
    host.view.addSubview(container)

    let root = BakeNativeRootView()
    defer { root.destroy() }
    var loadedSize: CGSize?
    root.mount(in: container) { _, size in
      loadedSize = size
    }
    container.layoutIfNeeded()
    XCTAssertEqual(loadedSize, CGSize(width: 358, height: 300))

    let header = BakeHeaderView(frame: .zero)
    header.applyPayload(#"{"title":"Card","largeTitle":false,"transparent":false,"hidden":false}"#)
    root.pageContentView.addSubview(header)
    root.syncHeaderChrome()
    XCTAssertEqual(host.navigationItem.title, "Host Screen")
    XCTAssertFalse(nav.isNavigationBarHidden)
    XCTAssertFalse(root.isHostingExternalHeader)
    XCTAssertFalse(header.hostedExternally)
    XCTAssertEqual(root.frame.size, CGSize(width: 358, height: 300))
  }

  @MainActor
  func testHeaderChromeSyncHandlesPayloadDisplayNoneMoveRemoveAndReload() {
    let host = UIViewController()
    let nav = UINavigationController(rootViewController: host)
    host.navigationItem.title = "Host"
    host.view.frame = CGRect(x: 0, y: 0, width: 390, height: 844)

    let root = BakeNativeRootView(frame: host.view.bounds)
    host.view.addSubview(root)
    root.layoutIfNeeded()

    let screenA = UIView(frame: root.bounds)
    let screenB = UIView(frame: root.bounds)
    screenB.isHidden = true
    root.pageContentView.addSubview(screenA)
    root.pageContentView.addSubview(screenB)

    let header = BakeHeaderView(frame: .zero)
    header.applyPayload(#"{"title":"Screen A","largeTitle":true,"transparent":false,"hidden":false}"#)
    screenA.addSubview(header)
    root.syncHeaderChrome()
    XCTAssertTrue(root.isHostingExternalHeader)
    XCTAssertEqual(host.navigationItem.title, "Screen A")
    XCTAssertEqual(host.navigationItem.largeTitleDisplayMode, .always)
    XCTAssertEqual(root.pageScrollView.contentInsetAdjustmentBehavior, .always)
    XCTAssertFalse(nav.isNavigationBarHidden)

    // 1. customPayload transitions: largeTitle -> inline -> transparent -> hidden -> largeTitle.
    header.applyPayload(#"{"title":"Inline","largeTitle":false,"transparent":false,"hidden":false}"#)
    root.syncHeaderChrome()
    XCTAssertEqual(host.navigationItem.title, "Inline")
    XCTAssertEqual(host.navigationItem.largeTitleDisplayMode, .never)
    XCTAssertEqual(root.pageScrollView.contentInsetAdjustmentBehavior, .always)

    header.applyPayload(#"{"title":"Hero","largeTitle":false,"transparent":true,"hidden":false}"#)
    root.syncHeaderChrome()
    XCTAssertEqual(root.pageScrollView.contentInsetAdjustmentBehavior, .never)

    header.applyPayload(#"{"title":"Hidden","largeTitle":false,"transparent":false,"hidden":true}"#)
    root.syncHeaderChrome()
    XCTAssertTrue(nav.isNavigationBarHidden)
    XCTAssertEqual(root.pageScrollView.contentInsetAdjustmentBehavior, .never)

    header.applyPayload(#"{"title":"Restored","largeTitle":true,"transparent":false,"hidden":false}"#)
    root.syncHeaderChrome()
    XCTAssertFalse(nav.isNavigationBarHidden)
    XCTAssertEqual(root.pageScrollView.contentInsetAdjustmentBehavior, .always)

    // 2. display: none on ancestor screen wrapper (`isHidden = true`) drops external header.
    screenA.isHidden = true
    root.syncHeaderChrome()
    XCTAssertFalse(root.isHostingExternalHeader)
    XCTAssertEqual(root.pageScrollView.contentInsetAdjustmentBehavior, .never)
    XCTAssertEqual(host.navigationItem.title, "Host")

    screenA.isHidden = false
    root.syncHeaderChrome()
    XCTAssertTrue(root.isHostingExternalHeader)
    XCTAssertEqual(host.navigationItem.title, "Restored")

    // 3. Moving header to hidden screenB drops external header; showing screenB re-activates it.
    header.removeFromSuperview()
    screenB.addSubview(header)
    root.syncHeaderChrome()
    XCTAssertFalse(root.isHostingExternalHeader)
    XCTAssertEqual(root.pageScrollView.contentInsetAdjustmentBehavior, .never)

    screenB.isHidden = false
    root.syncHeaderChrome()
    XCTAssertTrue(root.isHostingExternalHeader)
    XCTAssertEqual(root.pageScrollView.contentInsetAdjustmentBehavior, .always)

    // 4. Removing header completely restores host nav bar and resets adjustment behavior.
    header.removeFromSuperview()
    root.syncHeaderChrome()
    XCTAssertFalse(root.isHostingExternalHeader)
    XCTAssertEqual(root.pageScrollView.contentInsetAdjustmentBehavior, .never)
    XCTAssertEqual(host.navigationItem.title, "Host")

    // 5. App reload / fresh root starts with clean chrome & scroll-settle gate state.
    root.restoreNavigationChrome(animated: false)
    root.removeFromSuperview()
    root.destroy()

    let freshRoot = BakeNativeRootView(frame: host.view.bounds)
    defer { freshRoot.destroy() }
    host.view.addSubview(freshRoot)
    freshRoot.layoutIfNeeded()
    freshRoot.syncHeaderChrome()
    XCTAssertFalse(freshRoot.isHostingExternalHeader)
    XCTAssertEqual(freshRoot.pageScrollView.contentInsetAdjustmentBehavior, .never)
    XCTAssertFalse(freshRoot.viewportCommitGate.isWaiting)
    XCTAssertEqual(host.navigationItem.title, "Host")
  }

  @MainActor
  func testHostTabBarControllerKeepsTranslucentTabBarInCssSafeAreaWithoutShrinking100vh() {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
    let host = UIViewController()
    let nav = UINavigationController(rootViewController: host)
    let tabs = UITabBarController()
    tabs.viewControllers = [nav]
    window.rootViewController = tabs
    window.makeKeyAndVisible()
    tabs.view.layoutIfNeeded()
    nav.view.layoutIfNeeded()
    host.view.layoutIfNeeded()

    let root = BakeNativeRootView(frame: host.view.bounds)
    defer { root.destroy() }
    host.view.addSubview(root)
    let header = BakeHeaderView(frame: .zero)
    header.applyPayload(#"{"title":"Tab","largeTitle":false,"transparent":false,"hidden":false}"#)
    root.pageContentView.addSubview(header)
    root.syncHeaderChrome()
    root.layoutIfNeeded()

    // Real UIKit measurement: translucent host UITabBar contributes to root.safeAreaInsets.bottom
    // and flows into env(safe-area-inset-bottom) via cssSafeInsets().bottom, NOT tabBarBottomInset.
    let tabSafeBottom = root.safeAreaInsets.bottom
    XCTAssertGreaterThan(tabSafeBottom, 0)
    XCTAssertEqual(root.cssSafeInsets().bottom, tabSafeBottom, accuracy: 0.5)
    XCTAssertEqual(root.tabBarBottomInset, 0)

    // With a 103pt opaque header in an 852pt root, 100vh / effectiveViewportHeight is 749pt
    // (does NOT subtract the translucent host UITabBar).
    XCTAssertEqual(
      BakeRootLayoutLogic.effectiveViewportHeight(
        safeFrameHeight: 852,
        fitsContent: false,
        screenHeight: 852,
        hasPinnedTabBarInRoot: root.pinnedTabBar != nil && root.tabBarHostView == nil,
        tabBarBottomInset: root.tabBarBottomInset,
        usesPageScrollView: true,
        adjustedTopInset: 103
      ),
      749
    )

    // Pushing a screen with hidesBottomBarWhenPushed = true removes the host tab bar inset cleanly.
    let detail = UIViewController()
    detail.hidesBottomBarWhenPushed = true
    let detailRoot = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
    defer { detailRoot.destroy() }
    detail.view.addSubview(detailRoot)
    nav.pushViewController(detail, animated: false)
    tabs.view.layoutIfNeeded()
    nav.view.layoutIfNeeded()
    detail.view.layoutIfNeeded()
    detailRoot.layoutIfNeeded()
    XCTAssertEqual(detailRoot.cssSafeInsets().bottom, detailRoot.safeAreaInsets.bottom, accuracy: 0.5)
    XCTAssertLessThan(detailRoot.cssSafeInsets().bottom, tabSafeBottom)
  }

  @MainActor
  func testDestroyCancelsPendingLoad() {
    let container = UIView()
    let root = BakeNativeRootView()
    root.mount(in: container) { _, _ in XCTFail("Loaded after teardown") }
    root.destroy()
    container.frame = CGRect(x: 0, y: 0, width: 210, height: 130)
    container.layoutIfNeeded()
  }
}
#endif
