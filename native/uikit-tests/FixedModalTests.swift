#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

@MainActor
final class FixedModalTests: XCTestCase {
  func testInlineModalBackdropPressDoesNotRequestDismissal() {
    let modal = BakeModalView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    var events: [String] = []
    modal.setPressHandler { events.append("press") }
    modal.onDismiss = { events.append("dismiss") }

    for case let tap as BakeNativeTapGesture in modal.gestureRecognizers ?? [] {
      tap.invoke()
    }
    XCTAssertEqual(events, ["press"])
  }

  func testInlineModalScopesVoiceOverAcrossNavigationChromeUntilDismissed() {
    let host = UIView()
    let page = UIView()
    let root = UIView()
    let overlay = BakeOverlayContainerView()
    host.addSubview(page)
    page.addSubview(root)
    host.addSubview(UINavigationBar())
    host.addSubview(overlay)

    overlay.isolateModalBranch(containing: root)
    XCTAssertTrue(page.accessibilityViewIsModal)
    XCTAssertFalse(overlay.accessibilityViewIsModal)
    overlay.isolateModalBranch(containing: nil)
    XCTAssertFalse(page.accessibilityViewIsModal)

    overlay.isolateModalBranch(containing: root)
    overlay.removeFromSuperview()
    XCTAssertFalse(page.accessibilityViewIsModal)

    page.accessibilityViewIsModal = true
    host.addSubview(overlay)
    overlay.isolateModalBranch(containing: root)
    overlay.removeFromSuperview()
    XCTAssertTrue(page.accessibilityViewIsModal)
  }

  func testFloatingLayerStaysInsideTheInlineModalAccessibilityScope() {
    let host = UIView()
    let page = UIView()
    let root = UIView(frame: CGRect(x: 0, y: 88, width: 390, height: 756))
    host.addSubview(page)
    page.addSubview(root)
    host.addSubview(UINavigationBar())
    let overlay = BakeOverlayContainerView()
    overlay.attach(to: host, aboveInlineModalIn: root)
    XCTAssertTrue(page.accessibilityViewIsModal)
    XCTAssertTrue(overlay.isDescendant(of: page))
    XCTAssertEqual(overlay.frame, root.bounds)
    XCTAssertFalse(overlay.accessibilityViewIsModal)

    overlay.attach(to: host, aboveInlineModalIn: nil)
    XCTAssertFalse(page.accessibilityViewIsModal)
    XCTAssertTrue(overlay.superview === host)
  }

  func testFloatingOverlayOnlyInterceptsTouchesOnItsContent() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    let root = BakeNativeRootView(frame: window.bounds)
    owner.view = root
    window.rootViewController = owner
    window.makeKeyAndVisible()
    defer { root.destroy(); window.isHidden = true }
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    let js = """
      const overlay = __bn.create(9);
      __bn.attr(overlay, 'data-bake-level', '4');
      __bn.attr(overlay, 'data-bake-pass', 'true');
      __bn.attr(overlay, 'open', 'true');
      const child = __bn.create(0);
      __bn.className(child, 'badge');
      __bn.insert(overlay, child, null);
      __bn.insert(__bn.root(), overlay, null);
      __bn.showModal(overlay);
      __bn.commit();
    """
    let css = """
      bake-modal { position: fixed; inset: 0; width: 100vw; height: 100dvh; }
      .badge { position: absolute; top: 40px; left: 12px; width: 80px; height: 40px; }
    """
    try css.write(to: dir.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try js.write(to: dir.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
    root.loadBundle(at: dir, initialSize: root.bounds.size, deferHermes: false)
    root.syncOverlayBackdrop()
    let container = try XCTUnwrap(root.overlayContainerView)
    let overlay = try XCTUnwrap(root.hoistedOverlayView)
    let badge = try XCTUnwrap(overlay.subviews.first)
    let scrim = try XCTUnwrap(root.scrimView)
    XCTAssertTrue(scrim.isHidden)
    XCTAssertEqual(container.subviews, [scrim, overlay])
    for scrolls in [false, true] {
      root.scrollsPage = scrolls
      XCTAssertTrue(root.subviews.first === (scrolls ? root.pageScrollView : root.pageContentView))
      XCTAssertTrue(root.subviews.last === container)
      XCTAssertTrue(root.hitTest(badge.convert(CGPoint(x: 10, y: 10), to: root), with: nil) === badge)
    }
    XCTAssertFalse(container.accessibilityViewIsModal)
    XCTAssertFalse(overlay.accessibilityViewIsModal)
    XCTAssertNil(container.hitTest(CGPoint(x: 200, y: 300), with: nil))
    XCTAssertTrue(container.hitTest(badge.convert(CGPoint(x: 10, y: 10), to: container), with: nil) === badge)
  }

  func testFixedModalCoversNavigationBarWithoutPresentingANativeSheet() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    let root = BakeNativeRootView(frame: window.bounds)
    owner.view = root
    window.rootViewController = UINavigationController(rootViewController: owner)
    window.makeKeyAndVisible()
    window.layoutIfNeeded()
    owner.view.layoutIfNeeded()
    defer { root.destroy(); window.isHidden = true }
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    let css = """
      bake-modal { position: fixed; inset: 0; width: 100vw; height: 100dvh; }
      .scrim { position: absolute; inset: 0; background: rgba(0,0,0,0.4); }
      .actions { position: absolute; top: 100px; width: 100%; height: 32px; }
      .panel { position: absolute; bottom: 0; width: 100%; height: 120px; background: white; }
    """
    let js = """
      const modal = __bn.create(9);
      __bn.attr(modal, 'open', 'true');
      __bn.attr(modal, 'aria-modal', 'true');
      for (const name of ['scrim', 'panel']) {
        const child = __bn.create(0);
        __bn.className(child, name);
        if (name === 'panel') {
          const actions = __bn.create(0);
          __bn.className(actions, 'actions');
          __bn.insert(child, actions, null);
        }
        __bn.insert(modal, child, null);
      }
      __bn.insert(__bn.root(), modal, null);
      __bn.commit();
    """
    try css.write(to: dir.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try js.write(to: dir.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
    root.loadBundle(at: dir, initialSize: root.bounds.size, deferHermes: false)
    root.syncOverlayBackdrop()
    XCTAssertNil(root.presentedSheetVC)
    let modal = try XCTUnwrap(root.hoistedOverlayView)
    let scrim = try XCTUnwrap(modal.subviews.first)
    let panel = try XCTUnwrap(modal.subviews.last)
    XCTAssertEqual(scrim.convert(scrim.bounds, to: window), window.bounds)
    XCTAssertEqual(panel.convert(panel.bounds, to: window).maxY, window.bounds.maxY, accuracy: 0.5)
    let actions = try XCTUnwrap(panel.subviews.first)
    XCTAssertLessThanOrEqual(actions.convert(actions.bounds, to: window).maxY, window.bounds.maxY - 16)
    XCTAssertTrue(window.hitTest(CGPoint(x: 100, y: 12), with: nil) === scrim)
  }

  private func findView(in root: UIView, id: String) -> UIView? {
    if root.accessibilityIdentifier == id { return root }
    for sub in root.subviews {
      if let found = findView(in: sub, id: id) { return found }
    }
    return nil
  }

  func testStackedOverlaysBothHoistOutOfClippingAncestorAndReceiveHits() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    let root = BakeNativeRootView(frame: window.bounds)
    root.ignoresSafeArea = true
    owner.view = root
    window.rootViewController = owner
    window.makeKeyAndVisible()
    defer { root.destroy(); window.isHidden = true }
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    let css = """
      body { margin: 0; }
      .ov-clip {
        position: relative; overflow: hidden; margin-top: 199px; margin-left: 24px;
        width: 300px; height: 44px; z-index: 1; transform: translateX(0px);
      }
      .ov-trigger { anchor-name: --ov-menu; margin: 6px 0 0 16px; width: 120px; height: 32px; }
      bake-modal {
        position: fixed; inset: 0; margin: 0; padding: 0; border: 0;
        width: 100vw; height: 100dvh; max-width: none; max-height: none;
      }
      .ov-backdrop { background-color: rgba(0, 0, 0, 0.2); }
      .ov-menu {
        z-index: 10000; position: fixed; inset: auto; margin: 0; padding: 0; border: 0;
        position-anchor: --ov-menu; top: calc(anchor(bottom) + 4px); left: anchor(left);
        width: 200px; height: 66px; background-color: #ffffff;
      }
      .ov-center {
        z-index: 10001; position: fixed; inset: 0; margin: auto;
        width: 140px; height: 32px; background-color: #ffffff;
      }
    """
    let js = """
      const clip = __bn.create(0);
      __bn.className(clip, 'ov-clip');
      __bn.attr(clip, 'data-testid', 'ov-clip');
      const trigger = __bn.create(0);
      __bn.className(trigger, 'ov-trigger');
      __bn.insert(clip, trigger, null);

      const lowerLayer = __bn.create(9);
      __bn.attr(lowerLayer, 'data-testid', 'lower-layer');
      __bn.attr(lowerLayer, 'data-bake-level', '0');
      __bn.attr(lowerLayer, 'data-bake-pass', 'true');
      __bn.attr(lowerLayer, 'open', 'true');
      const menu = __bn.create(0);
      __bn.className(menu, 'ov-menu');
      __bn.attr(menu, 'data-testid', 'ov-menu');
      __bn.insert(lowerLayer, menu, null);
      __bn.insert(clip, lowerLayer, null);
      __bn.insert(__bn.root(), clip, null);

      const upperLayer = __bn.create(9);
      __bn.attr(upperLayer, 'data-testid', 'upper-layer');
      __bn.className(upperLayer, 'ov-backdrop');
      __bn.attr(upperLayer, 'data-bake-level', '0');
      __bn.attr(upperLayer, 'data-bake-pass', 'true');
      __bn.attr(upperLayer, 'open', 'true');
      const center = __bn.create(0);
      __bn.className(center, 'ov-center');
      __bn.attr(center, 'data-testid', 'ov-center');
      __bn.insert(upperLayer, center, null);
      __bn.insert(__bn.root(), upperLayer, null);

      __bn.showModal(lowerLayer);
      __bn.showModal(upperLayer);
      __bn.commit();
    """
    try css.write(to: dir.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try js.write(to: dir.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
    root.loadBundle(at: dir, initialSize: root.bounds.size, deferHermes: false)
    root.syncOverlayBackdrop()

    let clipView = try XCTUnwrap(findView(in: window, id: "ov-clip"))
    let lowerLayer = try XCTUnwrap(findView(in: window, id: "lower-layer"))
    let upperLayer = try XCTUnwrap(findView(in: window, id: "upper-layer"))
    let menuView = try XCTUnwrap(findView(in: window, id: "ov-menu"))
    let centerView = try XCTUnwrap(findView(in: window, id: "ov-center"))
    let container = try XCTUnwrap(root.overlayContainerView)

    XCTAssertTrue(clipView.clipsToBounds, "ancestor .ov-clip must clip its own children")
    XCTAssertFalse(lowerLayer.isDescendant(of: clipView), "lower overlay must hoist out of .ov-clip")
    XCTAssertTrue(lowerLayer.superview === container, "lower overlay must live in overlayContainerView")
    XCTAssertTrue(upperLayer.superview === container, "upper overlay must live in overlayContainerView")
    let lowerIdx = try XCTUnwrap(container.subviews.firstIndex(of: lowerLayer))
    let upperIdx = try XCTUnwrap(container.subviews.firstIndex(of: upperLayer))
    XCTAssertLessThan(lowerIdx, upperIdx, "overlays must preserve back-to-front stack order")

    let menuInWindow = menuView.convert(menuView.bounds, to: window)
    XCTAssertEqual(menuInWindow.origin.x, 40, accuracy: 0.5)
    XCTAssertEqual(menuInWindow.origin.y, 241, accuracy: 0.5)
    XCTAssertEqual(menuInWindow.size.width, 200, accuracy: 0.5)
    XCTAssertEqual(menuInWindow.size.height, 66, accuracy: 0.5)

    // Verify no clipping ancestor truncates menuView in window coordinates.
    var visibleRect = menuInWindow
    var ancestor = menuView.superview
    while let anc = ancestor, anc !== window {
      if anc.clipsToBounds {
        visibleRect = visibleRect.intersection(anc.convert(anc.bounds, to: window))
      }
      ancestor = anc.superview
    }
    XCTAssertEqual(visibleRect.height, 66, accuracy: 0.5, "anchored menu must not be clipped to 2px")

    // Tap inside menuView well below .ov-clip's bottom edge (199 + 44 = 243).
    XCTAssertTrue(
      window.hitTest(CGPoint(x: 100, y: 274), with: nil) === menuView,
      "real UIKit hitTest must route taps to the lower anchored menu"
    )
    XCTAssertTrue(
      window.hitTest(CGPoint(x: 195, y: 422), with: nil) === centerView,
      "real UIKit hitTest must still route taps to the upper centered popover"
    )
  }

  func testStackedBlockingModalsBothHoistIntoModalViewControllerInOrder() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    let root = BakeNativeRootView(frame: window.bounds)
    owner.view = root
    window.rootViewController = owner
    window.makeKeyAndVisible()
    defer { root.destroy(); window.isHidden = true }
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    let css = """
      body { margin: 0; }
      .ov-clip {
        position: relative; overflow: hidden; margin-top: 199px; margin-left: 24px;
        width: 300px; height: 44px; z-index: 1; transform: translateX(25px);
      }
      bake-modal {
        position: fixed; inset: 0; margin: 0; padding: 0; border: 0;
        width: 100vw; height: 100dvh; max-width: none; max-height: none;
      }
      .upper-modal { background-color: rgba(0, 0, 0, 0.2); }
      .lower-card { position: absolute; top: 241px; left: 40px; width: 200px; height: 66px; background: #fff; }
      .upper-card { position: absolute; top: 400px; left: 80px; width: 140px; height: 40px; background: #fff; }
    """
    let js = """
      const clip = __bn.create(0);
      __bn.className(clip, 'ov-clip');
      __bn.attr(clip, 'data-testid', 'ov-clip');

      const lowerModal = __bn.create(9);
      __bn.attr(lowerModal, 'data-testid', 'lower-modal');
      __bn.attr(lowerModal, 'data-bake-level', '0');
      __bn.attr(lowerModal, 'aria-modal', 'true');
      __bn.attr(lowerModal, 'open', 'true');
      const lowerCard = __bn.create(0);
      __bn.className(lowerCard, 'lower-card');
      __bn.attr(lowerCard, 'data-testid', 'lower-card');
      __bn.insert(lowerModal, lowerCard, null);
      __bn.insert(clip, lowerModal, null);
      __bn.insert(__bn.root(), clip, null);

      const upperModal = __bn.create(9);
      __bn.attr(upperModal, 'data-testid', 'upper-modal');
      __bn.className(upperModal, 'upper-modal');
      __bn.attr(upperModal, 'data-bake-level', '1');
      __bn.attr(upperModal, 'aria-modal', 'true');
      __bn.attr(upperModal, 'open', 'true');
      const upperCard = __bn.create(0);
      __bn.className(upperCard, 'upper-card');
      __bn.attr(upperCard, 'data-testid', 'upper-card');
      __bn.insert(upperModal, upperCard, null);
      __bn.insert(__bn.root(), upperModal, null);

      __bn.showModal(lowerModal);
      __bn.showModal(upperModal);
      __bn.commit();
    """
    try css.write(to: dir.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try js.write(to: dir.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
    root.loadBundle(at: dir, initialSize: root.bounds.size, deferHermes: false)
    root.syncOverlayBackdrop()

    let modalVC = try XCTUnwrap(root.presentedModalVC)
    let clipView = try XCTUnwrap(findView(in: window, id: "ov-clip"))
    let lowerModal = try XCTUnwrap(findView(in: modalVC.view, id: "lower-modal") ?? findView(in: window, id: "lower-modal"))
    let upperModal = try XCTUnwrap(findView(in: modalVC.view, id: "upper-modal") ?? findView(in: window, id: "upper-modal"))
    let lowerCard = try XCTUnwrap(findView(in: modalVC.view, id: "lower-card") ?? findView(in: window, id: "lower-card"))

    XCTAssertFalse(lowerModal.isDescendant(of: clipView), "lower modal must hoist out of .ov-clip")
    XCTAssertTrue(lowerModal.superview === modalVC.view)
    XCTAssertTrue(upperModal.superview === modalVC.view)
    let lowerIdx = try XCTUnwrap(modalVC.view.subviews.firstIndex(of: lowerModal))
    let upperIdx = try XCTUnwrap(modalVC.view.subviews.firstIndex(of: upperModal))
    XCTAssertLessThan(lowerIdx, upperIdx, "modals must preserve stack order in modalVC")

    let cardInModal = lowerCard.convert(lowerCard.bounds, to: modalVC.view)
    XCTAssertEqual(cardInModal.origin.x, 40, accuracy: 0.5)
    XCTAssertEqual(cardInModal.origin.y, 241, accuracy: 0.5)
    XCTAssertEqual(cardInModal.size.width, 200, accuracy: 0.5)
    XCTAssertEqual(cardInModal.size.height, 66, accuracy: 0.5)
    XCTAssertTrue(lowerModal.accessibilityElementsHidden)
    XCTAssertTrue(upperModal.accessibilityViewIsModal)
  }

  func testSteadyStateSyncWithOpenMenuAndModalDoesZeroReparentingOrReordering() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    let root = BakeNativeRootView(frame: window.bounds)
    root.ignoresSafeArea = true
    owner.view = root
    window.rootViewController = owner
    window.makeKeyAndVisible()
    defer { root.destroy(); window.isHidden = true }
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    let css = """
      body { margin: 0; }
      .bg-anim { width: 40px; height: 40px; background: #eee; }
      .ov-clip {
        position: relative; overflow: hidden; margin-top: 199px; margin-left: 24px;
        width: 300px; height: 44px; z-index: 1;
      }
      bake-modal {
        position: fixed; inset: 0; margin: 0; padding: 0; border: 0;
        width: 100vw; height: 100dvh; max-width: none; max-height: none;
      }
      .ov-menu { position: absolute; top: 241px; left: 40px; width: 200px; height: 66px; background: #fff; }
      .ov-modal-card { position: absolute; top: 380px; left: 80px; width: 200px; height: 80px; background: #fff; }
    """
    let js = """
      const bg = __bn.create(0);
      __bn.className(bg, 'bg-anim');
      __bn.insert(__bn.root(), bg, null);

      const clip = __bn.create(0);
      __bn.className(clip, 'ov-clip');
      const menuLayer = __bn.create(9);
      __bn.attr(menuLayer, 'data-testid', 'steady-menu-layer');
      __bn.attr(menuLayer, 'data-bake-level', '0');
      __bn.attr(menuLayer, 'data-bake-pass', 'true');
      const menu = __bn.create(0);
      __bn.className(menu, 'ov-menu');
      __bn.insert(menuLayer, menu, null);
      __bn.insert(clip, menuLayer, null);
      __bn.insert(__bn.root(), clip, null);

      const modalLayer = __bn.create(9);
      __bn.attr(modalLayer, 'data-testid', 'steady-modal-layer');
      __bn.attr(modalLayer, 'data-bake-level', '1');
      __bn.attr(modalLayer, 'aria-modal', 'true');
      __bn.attr(modalLayer, 'open', 'true');
      const card = __bn.create(0);
      __bn.className(card, 'ov-modal-card');
      __bn.insert(modalLayer, card, null);
      __bn.insert(__bn.root(), modalLayer, null);

      __bn.showModal(menuLayer);
      __bn.showModal(modalLayer);
      __bn.commit();
      globalThis.__bumpBg = (n) => {
        __bn.style(bg, 'width', (40 + (n % 20)) + 'px');
        __bn.commit();
      };
    """
    try css.write(to: dir.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try js.write(to: dir.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
    root.loadBundle(at: dir, initialSize: root.bounds.size, deferHermes: false)
    root.syncOverlayBackdrop()
    RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    root.syncOverlayBackdrop()

    XCTAssertNotNil(root.overlayContainerView)
    XCTAssertNotNil(root.presentedModalVC)
    XCTAssertGreaterThan(root.overlayReparentCount, 0, "initial open must hoist both overlays")

    // Reset counters after initial hoist and run 100 steady-state syncs with background updates.
    root.overlayReparentCount = 0
    root.overlayReorderCount = 0
    root.overlaySyncMutationCount = 0
    for i in 0..<100 {
      if let rt = root.runtime {
        let bytes = Array("globalThis.__bumpBg(\(i));".utf8)
        bytes.withUnsafeBufferPointer { buf in
          "steady.js".withCString { urlPtr in
            _ = rt.use { js in bake_jsi_eval_bundle(js, buf.baseAddress, buf.count, urlPtr, nil, 0) }
          }
        }
      }
      root.syncOverlayBackdrop()
    }

    XCTAssertEqual(root.overlayReparentCount, 0, "steady-state sync must do zero reparenting")
    XCTAssertEqual(root.overlayReorderCount, 0, "steady-state sync must do zero bringSubviewToFront reordering")
    XCTAssertEqual(root.overlaySyncMutationCount, 0, "steady-state sync must early-return without mutating containers")
    XCTAssertTrue(root.activeOverlayScratch.isEmpty, "activeOverlayScratch must release strong UIView refs between commits")
    XCTAssertTrue(root.retainedOverlayScratch.isEmpty, "retainedOverlayScratch must release strong UIView refs between commits")
  }
}
#endif
