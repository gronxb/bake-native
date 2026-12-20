#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

@MainActor
final class FixedModalTests: XCTestCase {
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
