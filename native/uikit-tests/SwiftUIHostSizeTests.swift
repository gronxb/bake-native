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

  /// Universal `<Host matchContents>`: the box takes the size SwiftUI measures, follows its content
  /// when that grows, and wraps it in a root that is narrower. The root is offset in its window.
  @MainActor
  func testAFittedHostKeepsTheSizeSwiftUIMeasures() {
    let js = """
      // `body` has the 8 px margin of the browser defaults, so without this only 144 of a root of 160 are free.
      __bn.stylesheet("body { margin: 0 } .host { display: flex; flex-direction: column } .fit { width: fit-content; max-width: 100% }");
      var root = __bn.root();
      var box = __bn.create(0);
      __bn.className(box, "host fit");
      var host = __bn.createCustom(5);
      var show = function (text) {
        __bn.customPayload(host, JSON.stringify({
          id: 1, kind: "host", props: { matchContents: true }, text: "",
          children: [{
            id: 2, kind: "vstack", props: { alignment: "leading", spacing: 0 }, text: "",
            children: [{ id: 3, kind: "text", props: {}, text: text, children: [] }]
          }]
        }));
      };
      show("Wi-Fi");
      __bn.insert(box, host, null);
      __bn.insert(root, box, null);
      __bn.commit();
    """
    let grow = "show('Wi-Fi and Bluetooth stay on in flight mode'); __bn.commit();"
    for width in [CGFloat(360), 160] {
      for (name, script) in [("short", js), ("grown", js + grow)] {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
        let root = BakeNativeRootView(frame: CGRect(x: 20, y: 120, width: width, height: 400))
        window.addSubview(root)
        let size = CGSize(width: width, height: 400)
        root.loadBundle(baked: nil, bundle: Data(script.utf8), initialSize: size, deferHermes: false)
        defer { root.destroy() }
        guard let host = findHost(in: root), let box = host.superview else { return XCTFail("no BakeSwiftUIHostView") }
        let wanted = SUIMeasure.size(of: host.model.root, width: nil)
        let fitted = min(wanted.width, width)
        let height = SUIMeasure.size(of: host.model.root, width: Double(fitted)).height
        XCTAssertEqual(host.frame.width, fitted, accuracy: 0.5, "\(name) text in \(width)")
        XCTAssertEqual(host.frame.height, height, accuracy: 0.5, "\(name) text in \(width)")
        XCTAssertEqual(box.frame.width, fitted, accuracy: 0.5, "the CSS box of \(name) text in \(width)")
        if name == "short" {
          XCTAssertLessThan(wanted.width, 160)
        } else {
          XCTAssertGreaterThan(wanted.width, 160, "the long text has to wrap in the narrow root")
        }
      }
    }
  }

  /// A fitted host in a parent of `parentWidth`, laid out as the engine does: as wide as the last report
  /// asked for, up to the parent. `reports` holds every size it asked for.
  @MainActor
  private final class FittedHost {
    let view = BakeSwiftUIHostView(frame: .zero)
    var reports: [CGSize] = []

    init() {
      view.onIntrinsicSize = { [weak self] width, height in
        self?.reports.append(CGSize(width: width, height: height))
      }
    }

    /// Shows `text` if given, then lays out until the host asks for nothing new. Returns the reports.
    func settle(_ text: String? = nil, parentWidth: CGFloat) -> [CGSize] {
      let start = reports.count
      if let text {
        view.applyPayload("""
          {"id":1,"kind":"host","props":{"matchContents":true},"text":"","children":[
            {"id":2,"kind":"text","props":{},"text":"\(text)","children":[]}]}
          """)
      }
      var seen = -1
      while seen != reports.count, reports.count - start < 20 {
        seen = reports.count
        guard let asked = reports.last else { break }
        let rect = CGRect(x: 0, y: 0, width: min(asked.width, parentWidth), height: asked.height)
        view.frame = rect
        view.didApplyLayoutFrame(rect)
      }
      return Array(reports[start...])
    }

    func size(width: CGFloat? = nil) -> CGSize {
      SUIMeasure.size(of: view.model.root, width: width.map { Double($0) })
    }
  }

  @MainActor
  func testAFittedHostWhoseTextGrowsInAWideParentIsNeverReportedTallerThanItsText() {
    let host = FittedHost()
    _ = host.settle("Wi-Fi", parentWidth: 360)
    let reports = host.settle("Wi-Fi and Bluetooth stay on", parentWidth: 360)
    let free = host.size()
    XCTAssertGreaterThan(free.width, host.reports[0].width)
    XCTAssertLessThan(free.width, 360)
    XCTAssertFalse(reports.isEmpty)
    for size in reports {
      XCTAssertEqual(size.width, free.width, accuracy: 0.5)
      XCTAssertLessThanOrEqual(size.height, free.height + 0.5, "reported \(reports)")
    }
  }

  @MainActor
  func testAFittedHostSettlesWhenItsParentGrowsAndItsTextShrinks() {
    let host = FittedHost()
    let long = "Wi-Fi and Bluetooth stay on in flight mode"
    // The free size, then the height of the wrapped text.
    let narrow = host.settle(long, parentWidth: 160)
    XCTAssertLessThanOrEqual(narrow.count, 2, "\(narrow)")
    XCTAssertGreaterThan(host.size().width, 160)
    XCTAssertEqual(host.view.frame.width, 160, accuracy: 0.5)
    XCTAssertEqual(host.view.frame.height, host.size(width: 160).height, accuracy: 0.5)
    XCTAssertGreaterThan(host.view.frame.height, host.size().height)

    // The parent grows: one report, the free height again.
    let wide = host.settle(parentWidth: 393)
    XCTAssertLessThanOrEqual(wide.count, 1, "\(wide)")
    XCTAssertEqual(host.view.frame.width, host.size().width, accuracy: 0.5)
    XCTAssertEqual(host.view.frame.height, host.size().height, accuracy: 0.5)

    // The text shrinks: one report, and the box follows.
    let short = host.settle("Wi-Fi", parentWidth: 393)
    XCTAssertLessThanOrEqual(short.count, 1, "\(short)")
    XCTAssertEqual(host.view.frame.width, host.size().width, accuracy: 0.5)
    XCTAssertTrue(host.settle(parentWidth: 393).isEmpty, "nothing changed")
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
