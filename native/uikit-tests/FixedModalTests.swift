#if canImport(UIKit)
@testable import BakeNativeKit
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
}
#endif
