#if canImport(UIKit)
@testable import BakeNativeKit
import Foundation
import UIKit
import XCTest

/// A `<Host>` with no CSS height (examples/ui: `<Host style={{ padding: 16 }}>`) is as tall as its
/// SwiftUI content, as the web's Host div is as tall as its children (packages/octane/src/ui/swift-host.tsrx:
/// "The `swiftui-host` has no CSS size: it is as tall as its content"). The Brownfield Universal UI
/// row drew a 0-tall host: SwiftUI centred the overflowing content on that line, so it sat under
/// the navigation bar and no touch reached it.
final class SwiftUIHostSizeTests: XCTestCase {
  @MainActor
  func testAHostWithoutHeightIsAsTallAsItsContent() {
    let js = """
      var root = __bn.root();
      var host = __bn.createCustom(5); // BAKE_CUSTOM_TYPE_SWIFTUI, no CSS size
      __bn.customPayload(host, JSON.stringify({
        id: 1, kind: "host", props: {}, text: "",
        children: [{
          id: 2, kind: "vstack", props: { alignment: "leading", spacing: 16 }, text: "",
          children: [
            { id: 3, kind: "text", props: {}, text: "Settings", children: [] },
            { id: 4, kind: "text", props: {}, text: "Notifications", children: [] },
            { id: 5, kind: "text", props: {}, text: "Remember me", children: [] }
          ]
        }]
      }));
      __bn.insert(root, host, null);
      __bn.commit();
    """
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: CGSize(width: 393, height: 852), deferHermes: false)
    defer { root.destroy() }
    // Intrinsic height must settle synchronously on the very first commit (no RunLoop wait / frame-1 jump).
    guard let hostView = findHost(in: root) else { return XCTFail("no BakeSwiftUIHostView") }
    let content = SUIMeasure.size(of: hostView.model.root, width: Double(hostView.bounds.width))
    XCTAssertGreaterThan(content.height, 40, "three lines of text")
    XCTAssertEqual(hostView.frame.width, 393, accuracy: 0.5)
    XCTAssertEqual(hostView.frame.height, content.height, accuracy: 0.5, "the host is as tall as its content on frame 1")
  }

  @MainActor
  func testSiblingHostsAndBakeViewPortalSettleWithoutOverlapOnFirstFrame() {
    let js = """
      var root = __bn.root();
      var portalRoot = __bn.create(0);
      __bn.style(portalRoot, 34, 1, 0); // position: absolute
      __bn.style(portalRoot, 35, 0, 0); // top: 0
      __bn.style(portalRoot, 38, 0, 0); // left: 0
      __bn.style(portalRoot, 3, 100, 1); // width: 100%
      __bn.style(portalRoot, 4, 0, 0); // height: 0
      __bn.style(portalRoot, 40, 1, 0); // overflow: hidden
      __bn.customPayload(portalRoot, "bake-portal-root");
      __bn.insert(root, portalRoot, null);

      var host1 = __bn.createCustom(5);
      __bn.customPayload(host1, JSON.stringify({
        id: 1, kind: "host", props: {}, text: "",
        children: [{
          id: 2, kind: "vstack", props: { alignment: "center", spacing: 8 }, text: "",
          children: [
            { id: 3, kind: "text", props: {}, text: "@bake-native/octane/ui", children: [] },
            { id: 4, kind: "text", props: {}, text: "Theme system, volume 40%", children: [] }
          ]
        }]
      }));
      __bn.insert(root, host1, null);

      var host2 = __bn.createCustom(5);
      // Canonical `<Host style={{ padding: 16 }}>` with a `<BakeView>` portal must keep full
      // SwiftUI height + padding (never collapse to padding-only 32pt).
      __bn.style(host2, 26, 16, 0); // paddingTop: 16
      __bn.style(host2, 28, 16, 0); // paddingBottom: 16
      var portal = __bn.create(0);
      __bn.style(portal, 34, 1, 0); // position: absolute
      __bn.style(portal, 35, 0, 0); // top: 0
      __bn.style(portal, 38, 0, 0); // left: 0
      __bn.style(portal, 3, 100, 1); // width: 100%
      __bn.style(portal, 4, 76, 0); // height: 76pt
      __bn.customPayload(portal, "bake-portal:10:12");
      __bn.insert(portalRoot, portal, null);
      __bn.customPayload(host2, JSON.stringify({
        id: 10, kind: "host", props: { matchContents: { vertical: true } }, text: "",
        children: [{
          id: 11, kind: "vstack", props: { alignment: "leading", spacing: 12 }, text: "",
          children: [
            { id: 12, kind: "bakeview", props: {}, text: "", children: [] },
            { id: 13, kind: "text", props: {}, text: "Context menu: idle", children: [] }
          ]
        }]
      }));
      __bn.insert(root, host2, null);
      __bn.commit();
    """
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: CGSize(width: 393, height: 852), deferHermes: false)
    defer { root.destroy() }
    let hosts = findAllHosts(in: root)
    XCTAssertEqual(hosts.count, 2, "expected two sibling BakeSwiftUIHostViews")
    guard hosts.count == 2 else { return }
    let first = hosts[0]
    let second = hosts[1]
    XCTAssertGreaterThan(first.frame.height, 30, "first host must have non-zero height on frame 1")
    XCTAssertGreaterThanOrEqual(second.frame.minY, first.frame.maxY - 0.5, "second host must not overlap first host on frame 1")
    XCTAssertGreaterThanOrEqual(second.frame.height, 120, "padded host must include 76pt BakeView portal + text + 32pt padding on frame 1")
  }

  @MainActor
  func testExplicitWidthBakeViewWrapperMeasuresAtInnerChildWidthAndPreservesCssHostHeight() {
    let js = """
      var root = __bn.root();
      var portalRoot = __bn.create(0);
      __bn.style(portalRoot, 34, 1, 0);
      __bn.style(portalRoot, 3, 100, 1);
      __bn.style(portalRoot, 4, 0, 0);
      __bn.style(portalRoot, 40, 1, 0);
      __bn.customPayload(portalRoot, "bake-portal-root");
      __bn.insert(root, portalRoot, null);

      var host = __bn.createCustom(5);
      __bn.style(host, 4, 300, 0); // explicit CSS height: 300pt
      var portal = __bn.create(0);
      __bn.style(portal, 34, 1, 0); // position: absolute
      __bn.style(portal, 35, 0, 0); // top: 0
      __bn.style(portal, 38, 0, 0); // left: 0
      __bn.style(portal, 3, 100, 1); // width: 100%
      __bn.customPayload(portal, "bake-portal:1:20");
      var inner = __bn.create(0);
      __bn.style(inner, 3, 320, 0); // width: 320pt (same layout result as Tailwind `w-80`)
      __bn.style(inner, 4, 110, 0); // height: 110pt
      __bn.insert(portal, inner, null);
      __bn.insert(portalRoot, portal, null);
      // Omit `hasExplicitWidth` to prove Tailwind-class fixed widths shrink-wrap too!
      __bn.customPayload(host, JSON.stringify({
        id: 1, kind: "host", props: {}, text: "",
        children: [{
          id: 20, kind: "bakeview", props: {}, text: "", children: []
        }]
      }));
      __bn.insert(root, host, null);
      __bn.commit();
    """
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: CGSize(width: 393, height: 852), deferHermes: false)
    defer { root.destroy() }
    guard let hostView = findHost(in: root) else { return XCTFail("no BakeSwiftUIHostView") }
    XCTAssertEqual(hostView.frame.height, 300, accuracy: 0.5, "explicit CSS host height must not be clobbered by portal size")
    let portalSize = hostView.portalSize(20, width: 393)
    XCTAssertEqual(portalSize?.width ?? 0, 320, accuracy: 0.5, "narrower single inner <div> must shrink-wrap to 320pt, not 393pt")
    XCTAssertEqual(portalSize?.height ?? 0, 110, accuracy: 0.5)
  }

  @MainActor
  func testDynamicPortalMountOnExistingLeafHostDoesNotCollapseToZero() {
    let js = """
      var root = __bn.root();
      var portalRoot = __bn.create(0);
      __bn.style(portalRoot, 34, 1, 0);
      __bn.style(portalRoot, 3, 100, 1);
      __bn.style(portalRoot, 4, 0, 0);
      __bn.style(portalRoot, 40, 1, 0);
      __bn.customPayload(portalRoot, "bake-portal-root");
      __bn.insert(root, portalRoot, null);

      var host = __bn.createCustom(5);
      __bn.style(host, 26, 16, 0); // paddingTop: 16
      __bn.style(host, 28, 16, 0); // paddingBottom: 16
      __bn.customPayload(host, JSON.stringify({
        id: 1, kind: "host", props: { matchContents: { vertical: true } }, text: "",
        children: [{
          id: 2, kind: "vstack", props: {}, text: "",
          children: [{ id: 3, kind: "text", props: {}, text: "Hello", children: [] }]
        }]
      }));
      __bn.insert(root, host, null);
      __bn.commit();

      // Dynamically attach a portal (e.g. BottomSheet) onto portalRoot without touching host children.
      var portal = __bn.create(0);
      __bn.style(portal, 34, 1, 0);
      __bn.style(portal, 3, 100, 1);
      __bn.style(portal, 4, 80, 0);
      __bn.customPayload(portal, "bake-portal:1:99");
      __bn.insert(portalRoot, portal, null);
      __bn.commit();
    """
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: CGSize(width: 393, height: 852), deferHermes: false)
    defer { root.destroy() }
    guard let hostView = findHost(in: root) else { return XCTFail("no BakeSwiftUIHostView") }
    XCTAssertGreaterThan(hostView.frame.height, 45, "padded host must keep full text + padding height when a portal mounts dynamically")
  }

  @MainActor
  private func findHost(in view: UIView) -> BakeSwiftUIHostView? {
    findAllHosts(in: view).first
  }

  @MainActor
  private func findAllHosts(in view: UIView) -> [BakeSwiftUIHostView] {
    var result: [BakeSwiftUIHostView] = []
    if let h = view as? BakeSwiftUIHostView { result.append(h) }
    for sub in view.subviews {
      result.append(contentsOf: findAllHosts(in: sub))
    }
    return result
  }
}
#endif
