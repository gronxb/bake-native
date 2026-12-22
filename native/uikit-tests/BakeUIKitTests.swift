#if canImport(UIKit)
@testable import BakeNativeKit
import Foundation
import UIKit
import XCTest

enum UIKitBakedFixture {
  // Minimal binary `.baked` encoder in Swift for self-contained iOS unit & real-device bench tests.
  struct BakedNodeSpec {
    var kind: UInt8
    var handlers: UInt16 = 0
    var customTypeId: UInt16 = 0
    var styles: [(UInt16, UInt8, Double)] = []
    var text: String = ""
    var payload: String = ""
    var children: [BakedNodeSpec] = []
  }

  private static func fnv1a64(_ data: Data) -> UInt64 {
    guard data.count >= 20 else { return 0 }
    var h: UInt64 = 0xcbf2_9ce4_8422_2325
    for b in data.suffix(20) {
      h ^= UInt64(b)
      h = h &* 0x0000_0100_0000_01b3
    }
    return h
  }

  static func encodeBaked(roots: [BakedNodeSpec], bundleBytes: Data, w: Float, h: Float) -> Data {
    struct Row {
      var kind: UInt8
      var handlers: UInt16
      var parent: UInt32
      var firstStyle: UInt32
      var styleCount: UInt16
      var customTypeId: UInt16
      var textOff: UInt32
      var textLen: UInt32
      var payloadOff: UInt32
      var payloadLen: UInt32
    }
    var rows: [Row] = []
    var styles: [(UInt16, UInt8, Double)] = []
    var strings = Data()

    func pushStr(_ s: String) -> (UInt32, UInt32) {
      let bytes = Data(s.utf8)
      if bytes.isEmpty { return (0, 0) }
      let off = UInt32(strings.count)
      strings.append(bytes)
      return (off, UInt32(bytes.count))
    }

    func visit(_ n: BakedNodeSpec, parent: UInt32) {
      let myRow = UInt32(rows.count)
      let firstStyle = UInt32(styles.count)
      let sorted = n.styles.sorted { $0.0 < $1.0 }
      styles.append(contentsOf: sorted)
      let (tOff, tLen) = pushStr(n.text)
      let (pOff, pLen) = pushStr(n.payload)
      rows.append(Row(
        kind: n.kind,
        handlers: n.handlers,
        parent: parent,
        firstStyle: firstStyle,
        styleCount: UInt16(sorted.count),
        customTypeId: n.customTypeId,
        textOff: tOff,
        textLen: tLen,
        payloadOff: pOff,
        payloadLen: pLen
      ))
      for c in n.children {
        visit(c, parent: myRow)
      }
    }

    for r in roots { visit(r, parent: 0xFFFF_FFFF) }

    func align4(_ n: Int) -> Int { (n + 3) & ~3 }
    let headerSize = 80
    let nodesOff = headerSize
    let stylesOff = align4(nodesOff + rows.count * 48)
    let floatsOff = align4(stylesOff + styles.count * 12)
    let stringsOff = align4(floatsOff)
    let cssOff = align4(stringsOff + strings.count)
    let totalSize = cssOff

    var out = Data(count: totalSize)
    func putU16(_ off: Int, _ v: UInt16) {
      var le = v.littleEndian
      withUnsafeBytes(of: &le) { out.replaceSubrange(off..<(off + 2), with: $0) }
    }
    func putU32(_ off: Int, _ v: UInt32) {
      var le = v.littleEndian
      withUnsafeBytes(of: &le) { out.replaceSubrange(off..<(off + 4), with: $0) }
    }
    func putU64(_ off: Int, _ v: UInt64) {
      var le = v.littleEndian
      withUnsafeBytes(of: &le) { out.replaceSubrange(off..<(off + 8), with: $0) }
    }
    func putF32(_ off: Int, _ v: Float) {
      putU32(off, v.bitPattern)
    }
    func putF64(_ off: Int, _ v: Double) {
      putU64(off, v.bitPattern)
    }

    // Header (80 bytes, matching the binary `.baked` header in bake-core/src/baked.rs)
    putU32(0, 0x4232_4E42) // BAKED_MAGIC
    putU16(4, 2)           // version = 2
    putU16(6, 0)           // flags
    putU32(8, UInt32(rows.count))
    putU16(12, 3)          // style_schema_version = 3
    putU16(14, 4)          // kind_table_version = 4 (KIND_TABLE_VERSION, bake-core tags.rs)
    putU64(16, fnv1a64(bundleBytes))
    putF32(24, w)
    putF32(28, h)
    putU32(32, UInt32(nodesOff))
    putU32(36, UInt32(stylesOff))
    putU32(40, UInt32(floatsOff))
    putU32(44, 0)          // float_count
    putU32(48, UInt32(stringsOff))
    putU32(52, UInt32(strings.count))
    putU32(56, UInt32(styles.count))
    putU32(60, UInt32(cssOff))
    putU32(64, 0)          // css_len

    for (i, r) in rows.enumerated() {
      let o = nodesOff + i * 48
      out[o] = r.kind
      out[o + 1] = 0
      putU16(o + 2, r.handlers)
      putU32(o + 4, r.parent)
      putU32(o + 8, r.firstStyle)
      putU16(o + 12, r.styleCount)
      putU16(o + 14, r.customTypeId)
      putU32(o + 16, r.textOff)
      putU32(o + 20, r.textLen)
      putU32(o + 40, r.payloadOff)
      putU32(o + 44, r.payloadLen)
    }

    for (i, s) in styles.enumerated() {
      let o = stylesOff + i * 12
      putU16(o, s.0)
      out[o + 2] = s.1
      out[o + 3] = 0
      putF64(o + 4, s.2)
    }

    if !strings.isEmpty {
      out.replaceSubrange(stringsOff..<(stringsOff + strings.count), with: strings)
    }
    return out
  }
}

final class BakeUIKitTests: XCTestCase {
  private typealias BakedNodeSpec = UIKitBakedFixture.BakedNodeSpec

  private enum BakeTag {
    static let view: UInt8 = 0
    static let text: UInt8 = 1
    static let list: UInt8 = 4
    static let custom: UInt8 = 12
  }

  private enum BakeKey {
    static let width: UInt16 = 3
    static let height: UInt16 = 4
    static let position: UInt16 = 34
    static let flexDirection: UInt16 = 14
    static let bg: UInt16 = 50
    static let color: UInt16 = 95
    static let fontSize: UInt16 = 96
    static let lineColor: UInt16 = 109
    static let listCount: UInt16 = 110
    static let listHeight: UInt16 = 111
  }

  @MainActor
  func testLayoutDumpPreservesAppliedFontScaleThroughHydrationAndScroll() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 320, height: 400))
    defer { root.destroy() }
    let scale: Float = 1.713
    root.fontScaleOverride = scale
    root.holdHydration = true
    let bundle = Data("__bn.takeHydrationTree(); __bn.commit();".utf8)
    let baked = UIKitBakedFixture.encodeBaked(
      roots: [BakedNodeSpec(kind: BakeTag.view, styles: [(BakeKey.width, 0, 320), (BakeKey.height, 0, 1000)])],
      bundleBytes: bundle, w: 320, h: 400
    )
    func checkDump() throws {
      let dump = try XCTUnwrap(root.e2eLayoutDump())
      XCTAssertEqual(dump["fontScale"] as? Double, Double(scale))
      let data = try JSONSerialization.data(withJSONObject: dump)
      let saved = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
      XCTAssertEqual(saved["fontScale"] as? Double, Double(scale))
    }
    root.loadBundle(baked: baked, bundle: bundle, initialSize: root.bounds.size, deferHermes: true)
    XCTAssertTrue(root.isSnapshotHeld)
    try checkDump()
    root.startHermesIfNeeded()
    XCTAssertFalse(root.isSnapshotHeld)
    try checkDump()
    // Give the detached page a scroll range without relying on a window layout pass.
    root.pageScrollView.contentSize = CGSize(width: 320, height: 1000)
    XCTAssertEqual(root.scrollContainerForTest(testId: "root", x: 0, y: 180)?.y, 180)
    try checkDump()
  }

  @MainActor
  func testColdStartBakedAdoptZeroViewsAndFixedBoxZeroLayout() {
    let js = """
      var tree = __bn.takeHydrationTree();
      var box = tree.children[0].h;
      var txt = tree.children[0].children[0].h;
      __bn.text(txt, "Updated iOS!");
      var st = __bn.commit();
      console.log("adopted=" + (tree.children.length) + " layoutMs=" + st.layoutMs.toFixed(4) + " hostCalls=" + st.hostCalls);
      globalThis.__lastLayoutMs = st.layoutMs;
    """
    let bundle = Data(js.utf8)
    let baked = UIKitBakedFixture.encodeBaked(
      roots: [
        BakedNodeSpec(
          kind: BakeTag.view,
          styles: [
            (BakeKey.width, 0, 220),
            (BakeKey.height, 0, 64),
            (BakeKey.bg, 0, Double(0xFF1E293B as UInt32)),
          ],
          children: [
            BakedNodeSpec(
              kind: BakeTag.text,
              styles: [
                (BakeKey.width, 0, 200),
                (BakeKey.height, 0, 24),
                (BakeKey.fontSize, 0, 16),
              ],
              text: "Baked Hello iOS"
            ),
          ]
        ),
      ],
      bundleBytes: bundle,
      w: 390,
      h: 844
    )

    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    var logs: [String] = []
    root.onJsLog = { _, msg in logs.append(msg) }
    root.loadBundle(baked: baked, bundle: bundle, initialSize: CGSize(width: 390, height: 844), deferHermes: false)

    XCTAssertTrue(root.metrics.bakedLoaded)
    XCTAssertEqual(root.metrics.viewsBeforeHermes, 2)
    XCTAssertEqual(root.metrics.viewsCreatedOnAdopt, 0, "Adopted baked tree must create 0 new UIViews")
    // A fixed-box Text update goes straight to the live label (bake-core `set_text` fast path), so
    // the commit after it runs no Taffy layout and makes no host calls. The host's own metrics
    // keep the pre-Hermes baked commit, which did lay the tree out.
    XCTAssertTrue(
      logs.contains("adopted=1 layoutMs=0.0000 hostCalls=0"),
      "Fixed-box Text update must skip Taffy layout and the commit, logs=\(logs)"
    )
    let label = root.pageContentView.subviews.first?.subviews.first as? UILabel
    XCTAssertEqual(label?.text, "Updated iOS!")
    root.destroy()
  }

  /// A `<ContextMenu.Trigger><BakeView>` host, with a `<ContextMenu.Preview><BakeView>`, on a cold
  /// start (dogfood of 0.8.0): Hermes adopts the baked SwiftUI host, whose payload does not change,
  /// but the renderer mounts new `<BakeView>` portal views in place of the baked ones
  /// (packages/core/src/signal/signal-driver.js `materializePortal`). The new portal must reach the
  /// SwiftUI slot nested in the trigger, or the card stays blank until an HMR update changes the
  /// host payload.
  @MainActor
  func testColdStartBakeViewPortalReplacedOnAdoptionPaintsInNestedSwiftUISlot() throws {
    let hostJSON = """
      {"id":1,"kind":"host","props":{"matchContents":true},"text":"","children":[
        {"id":2,"kind":"contextmenu","props":{},"text":"","children":[
          {"id":3,"kind":"contextmenutrigger","props":{},"text":"","children":[
            {"id":4,"kind":"bakeview","props":{},"text":"","children":[]}]},
          {"id":5,"kind":"contextmenuitems","props":{},"text":"","children":[
            {"id":6,"kind":"button","props":{"label":"Share"},"text":"","children":[]}]},
          {"id":7,"kind":"contextmenupreview","props":{},"text":"","children":[
            {"id":8,"kind":"bakeview","props":{},"text":"","children":[]}]}]}]}
      """
    let bundle = Data("""
      var tree = __bn.takeHydrationTree();
      var root = __bn.root();
      __bn.remove(root, tree.children[1].h);
      var portalRoot = __bn.create(0);
      __bn.style(portalRoot, 34, 1, 0);
      __bn.style(portalRoot, 3, 100, 1);
      __bn.style(portalRoot, 4, 0, 0);
      __bn.customPayload(portalRoot, "bake-portal-root");
      __bn.insert(root, portalRoot, null);
      var portal = __bn.create(0);
      __bn.style(portal, 34, 1, 0);
      __bn.customPayload(portal, "bake-portal:1:4");
      var card = __bn.create(0);
      __bn.style(card, 3, 260, 0);
      __bn.style(card, 4, 80, 0);
      __bn.insert(portal, card, null);
      __bn.insert(portalRoot, portal, null);
      var preview = __bn.create(0);
      __bn.style(preview, 34, 1, 0);
      __bn.customPayload(preview, "bake-portal:1:8");
      var previewCard = __bn.create(0);
      __bn.style(previewCard, 3, 300, 0);
      __bn.style(previewCard, 4, 120, 0);
      __bn.insert(preview, previewCard, null);
      __bn.insert(portalRoot, preview, null);
      __bn.commit();
      """.utf8)
    let card = BakedNodeSpec(kind: BakeTag.view, styles: [(BakeKey.width, 0, 260), (BakeKey.height, 0, 80)])
    let previewCard = BakedNodeSpec(kind: BakeTag.view, styles: [(BakeKey.width, 0, 300), (BakeKey.height, 0, 120)])
    let baked = UIKitBakedFixture.encodeBaked(
      roots: [
        BakedNodeSpec(kind: BakeTag.custom, customTypeId: 5, payload: hostJSON),
        BakedNodeSpec(
          kind: BakeTag.view,
          styles: [(BakeKey.width, 1, 100), (BakeKey.height, 0, 0), (BakeKey.position, 0, 1)],
          payload: "bake-portal-root",
          children: [
            BakedNodeSpec(kind: BakeTag.view, styles: [(BakeKey.position, 0, 1)], payload: "bake-portal:1:4", children: [card]),
            BakedNodeSpec(kind: BakeTag.view, styles: [(BakeKey.position, 0, 1)], payload: "bake-portal:1:8", children: [previewCard]),
          ]
        ),
      ],
      bundleBytes: bundle,
      w: 390,
      h: 844
    )
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    defer { window.isHidden = true }
    let root = BakeNativeRootView(frame: owner.view.bounds)
    owner.view.addSubview(root)
    defer { root.destroy() }
    // As in an app, the baked frame paints first: SwiftUI attaches the baked portal. Hydration is
    // held until then so Hermes adopts the frame (mounting a new portal view) only after it.
    root.holdHydration = true
    root.loadBundle(baked: baked, bundle: bundle, initialSize: root.bounds.size, deferHermes: true)
    XCTAssertTrue(root.metrics.bakedLoaded)
    func find<T: UIView>(_: T.Type, in view: UIView) -> [T] {
      ((view as? T).map { [$0] } ?? []) + view.subviews.flatMap { find(T.self, in: $0) }
    }
    RunLoop.main.run(until: Date().addingTimeInterval(0.3))
    let slot = try XCTUnwrap(find(SUIPortalSlotView.self, in: root).first, "the trigger's BakeView has a SwiftUI slot")
    let bakedPortal = try XCTUnwrap(slot.subviews.first, "the baked frame paints its portal")

    root.startHermesIfNeeded()
    RunLoop.main.run(until: Date().addingTimeInterval(0.3))
    XCTAssertFalse(root.isSnapshotHeld, "Hermes adopted the baked frame")
    let portal = try XCTUnwrap(slot.subviews.first, "the slot holds the portal Hermes mounted")
    XCTAssertFalse(portal === bakedPortal, "Hermes mounted a new portal view")
    XCTAssertNotNil(portal.window)
    XCTAssertEqual(portal.subviews.first?.bounds.size, CGSize(width: 260, height: 80), "the card paints at its CSS size")
  }

  @MainActor
  func testPreHermesPressFollowsAdoptedViewAcrossSiblingInsertion() throws {
    let bundle = Data("""
      var button = __bn.takeHydrationTree().children[0].h;
      globalThis.__bnDispatch = function(key, type) {
        if (key === __bn.key(button)) console.log("replayed:" + type);
      };
      __bn.insert(__bn.root(), __bn.create(0), button);
      __bn.commit();
      """.utf8)
    let baked = UIKitBakedFixture.encodeBaked(
      roots: [BakedNodeSpec(kind: BakeTag.view, handlers: 1, styles: [(BakeKey.height, 0, 44)])],
      bundleBytes: bundle, w: 390, h: 844
    )
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    var logs: [String] = []
    root.onJsLog = { _, msg in logs.append(msg) }
    root.loadBundle(baked: baked, bundle: bundle, initialSize: root.bounds.size, deferHermes: true)
    XCTAssertTrue(root.metrics.bakedLoaded)
    let page = root.pageContentView
    let button = try XCTUnwrap(page.subviews.first as? BakeView)
    XCTAssertTrue(button.accessibilityActivate())
    XCTAssertEqual(root.metrics.viewsCreatedOnAdopt, 1)
    XCTAssertTrue(page.subviews.last === button)
    XCTAssertEqual(logs.filter { $0 == "replayed:press" }.count, 1)
  }

  @MainActor
  func testTabStacksUseSeparateChildNavigationControllers() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    let owner = UIViewController()
    owner.view = root
    let nav = UINavigationController(rootViewController: owner)
    root.installScreenStack(in: owner)
    let js = """
      for (const id of ["home", "inbox"]) {
        const container = __bn.create(0);
        __bn.attr(container, "id", "bn-tab-" + id);
        const page = __bn.create(0);
        __bn.attr(page, "id", "bn-root-" + id);
        __bn.insert(container, page, null);
        __bn.insert(__bn.root(), container, null);
        __bn.commit();
        __bn.invokeModule("BakeNativeScreen", "stack", [id, "activate", {}]);
      }
      __bn.invokeModule("BakeNativeScreen", "stack", ["home", "activate", {}]);
      __bn.commit();
    """
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    XCTAssertEqual(owner.children.compactMap { $0 as? UINavigationController }.count, 2)
    XCTAssertTrue(nav.topViewController === owner)
    root.installScreenStack(in: owner)
    XCTAssertTrue(owner.children.isEmpty)
    XCTAssertFalse(nav.isNavigationBarHidden)
  }

  @MainActor
  func testHideTabBarPushKeepsTabBarAttachedToFirstStackAndRepinsOnPop() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    root.ignoresSafeArea = true
    defer { root.destroy() }
    let owner = UIViewController()
    owner.view = root
    let outerNav = UINavigationController(rootViewController: owner)
    _ = outerNav
    root.installScreenStack(in: owner)
    let js = """
      const bar = __bn.createCustom(9);
      __bn.customPayload(bar, JSON.stringify({ selected: "home", items: [{ id: "home", title: "Home" }, { id: "inbox", title: "Inbox" }] }));
      __bn.insert(__bn.root(), bar, null);
      for (const id of ["home", "inbox"]) {
        const container = __bn.create(0);
        __bn.attr(container, "id", "bn-tab-" + id);
        __bn.style(container, 3, 390, 0);
        __bn.style(container, 4, 844, 0);
        const page = __bn.create(0);
        __bn.attr(page, "id", "bn-root-" + id);
        __bn.style(page, 3, 390, 0);
        __bn.style(page, 4, 844, 0);
        __bn.insert(container, page, null);
        __bn.insert(__bn.root(), container, null);
        __bn.commit();
        __bn.invokeModule("BakeNativeScreen", "stack", [id, "activate", {}]);
      }
      __bn.invokeModule("BakeNativeScreen", "stack", ["home", "activate", {}]);
      __bn.commit();
      globalThis.__bakeHostEvent = (name, payload) => {
        if (name === "pushAbout") {
          __bn.invokeModule("BakeNativeScreen", "stack", ["home", "push", { key: "about", template: "default", context: { hideTabBar: true } }]);
          const container = __bn.create(0);
          const about = __bn.create(0);
          __bn.attr(about, "id", "about");
          __bn.style(about, 3, 390, 0);
          __bn.style(about, 4, 844, 0);
          __bn.insert(container, about, null);
          __bn.insert(__bn.root(), container, null);
          __bn.commit();
        } else if (name === "selectTab") {
          __bn.invokeModule("BakeNativeScreen", "stack", [payload, "activate", {}]);
        }
      };
    """
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    root.layoutIfNeeded()
    let bar = try XCTUnwrap(root.subviews.first { $0 is BakeTabBarView })
    XCTAssertTrue(bar.superview === root)
    XCTAssertFalse(bar.isHidden)
    XCTAssertTrue(bar.isUserInteractionEnabled)

    let homeNav = try XCTUnwrap(owner.children.compactMap { $0 as? UINavigationController }.first)
    let firstVC = try XCTUnwrap(homeNav.viewControllers.first)

    // Push About with hideTabBar: true -> tabBar stays visible inside the first stack's view controller.
    root.sendEvent("pushAbout")
    RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    XCTAssertEqual(homeNav.viewControllers.count, 2)
    XCTAssertTrue(bar.superview === firstVC.view, "Tab bar should remain attached to the first stack page during hideTabBar push")
    XCTAssertFalse(bar.isHidden)
    XCTAssertFalse(bar.isUserInteractionEnabled)
    XCTAssertEqual(bar.frame.maxY, firstVC.view.bounds.maxY, accuracy: 0.5)

    // Switching to Inbox (whose top does not hide the tab bar) re-pins the tab bar to root.
    root.sendEvent("selectTab", payload: "inbox")
    XCTAssertTrue(bar.superview === root)
    XCTAssertTrue(bar.isUserInteractionEnabled)

    // Switching back to Home (still on About) parks the tab bar back onto Home's first stack page.
    root.sendEvent("selectTab", payload: "home")
    XCTAssertTrue(bar.superview === firstVC.view)
    XCTAssertFalse(bar.isUserInteractionEnabled)

    // Popping About back to Home re-pins the tab bar back to root.
    _ = homeNav.popViewController(animated: false)
    XCTAssertEqual(homeNav.viewControllers.count, 1)
    XCTAssertTrue(bar.superview === root)
    XCTAssertFalse(bar.isHidden)
    XCTAssertTrue(bar.isUserInteractionEnabled)
  }

  @MainActor
  func testPushedScreenOwnsItsNavigationItem() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    let owner = UIViewController()
    owner.view = root
    owner.navigationItem.title = "Itinerary"
    let nav = UINavigationController(rootViewController: owner)
    root.installScreenStack(in: owner)
    let js = """
      __bn.invokeModule("BakeNativeScreen", "push", ["city", "default", {}]);
      var page = __bn.create(0);
      __bn.attr(page, "id", "city");
      __bn.style(page, 3, 390, 0);
      __bn.style(page, 4, 743, 0);
      var header = __bn.createCustom(8);
      __bn.customPayload(header, JSON.stringify({title:"Kyoto", rightItems:[{id:"save", title:"Save"}]}));
      __bn.insert(page, header, null);
      __bn.insert(__bn.root(), page, null);
      __bn.commit();
    """
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    let pushed = try XCTUnwrap(nav.topViewController)
    XCTAssertFalse(pushed === owner)
    XCTAssertEqual(pushed.navigationItem.title, "Kyoto")
    XCTAssertEqual(pushed.navigationItem.rightBarButtonItem?.title, "Save")
    XCTAssertEqual(owner.navigationItem.title, "Itinerary")
    XCTAssertNil(owner.navigationItem.rightBarButtonItem)
  }

  @MainActor
  func testPostponedScreenIsDetachedBeforeTheSourceCanPaint() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    owner.view = root
    let nav = UINavigationController(rootViewController: owner)
    root.installScreenStack(in: owner)
    let js = """
      __bn.invokeModule("BakeNativeScreen", "push", ["photo", "zoom", {context: {postpone: true}}]);
      var photo = __bn.create(0);
      __bn.attr(photo, "id", "photo");
      __bn.style(photo, 3, 390, 0);
      __bn.style(photo, 4, 743, 0);
      __bn.insert(__bn.root(), photo, null);
      __bn.commit();
      console.log("waiting for image");
    """
    var pendingPage: UIView?
    root.onJsLog = { [weak root] _, message in
      guard message == "waiting for image" else { return }
      pendingPage = root?.transitionSource(id: "photo")
      XCTAssertNil(pendingPage?.superview, "the destination flashed over the source in the commit that created it")
    }
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    XCTAssertEqual(try XCTUnwrap(pendingPage).bounds.width, 390)
    XCTAssertTrue(nav.topViewController === owner)
  }

  @MainActor
  func testCustomViewRegistryAndBuiltinModules() {
    let typeId: UInt32 = 4209
    BakeNativeCustomViewRegistry.shared.register(typeId: typeId) {
      let v = UIView()
      v.accessibilityIdentifier = "bn-custom-video"
      return v
    }
    defer { BakeNativeCustomViewRegistry.shared.unregister(typeId: typeId) }

    let js = """
      var root = __bn.root();
      var custom = __bn.createCustom(4209);
      __bn.style(custom, 3, 160, 0);
      __bn.style(custom, 4, 90, 0);
      __bn.insert(root, custom, null);
      __bn.commit();
      // Storage and Linking are promise-based (async modules); Platform.getOS is sync.
      Promise.resolve(__bn.invokeModule("Storage", "setItem", ["iosKey", "iosVal"])).then(function() {
        return Promise.all([
          Promise.resolve(__bn.invokeModule("Storage", "getItem", ["iosKey"])),
          Promise.resolve(__bn.invokeModule("Linking", "canOpenURL", ["https://bakenative.dev"]))
        ]);
      }).then(function(r) {
        console.log("mod:" + __bn.invokeModule("Platform", "getOS", []) + "|" + r[0] + "|" + r[1]);
      });
    """
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    var logs: [String] = []
    root.onJsLog = { _, msg in logs.append(msg) }
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: CGSize(width: 390, height: 844), deferHermes: false)

    let deadline = Date().addingTimeInterval(2)
    while !logs.contains(where: { $0.hasPrefix("mod:") }) && Date() < deadline {
      RunLoop.main.run(until: Date().addingTimeInterval(0.01))
    }
    XCTAssertTrue(logs.contains("mod:ios|\"iosVal\"|true") || logs.contains("mod:ios|iosVal|true"), "logs=\(logs)")
    XCTAssertEqual(root.pageContentView.subviews.first?.accessibilityIdentifier, "bn-custom-video")
    root.destroy()
  }

  @MainActor
  func testBenchmarkCoinList500Rows() {
    let W: Float = 390
    let H: Float = 844
    let POOL = 18
    let COUNT = 500
    let ROW_H: Float = 64
    let syms = ["BTC", "ETH", "SOL", "XRP", "ADA", "DOGE", "AVAX", "DOT", "LINK", "UNI"]

    let js = """
      (function() {
        var COUNT = 500, POOL = 18;
        var syms = ["BTC","ETH","SOL","XRP","ADA","DOGE","AVAX","DOT","LINK","UNI"];
        var coins = [];
        for (var i = 0; i < COUNT; i++) {
          coins.push({ sym: syms[i % syms.length] + "-" + (i + 1), price: 100 + (i % 50) * 13.75 });
        }
        var tree = __bn.takeHydrationTree();
        var col = tree.children[0];
        var listNode = col.children[1];
        var list = listNode.h;
        var slots = [];
        for (var s = 0; s < listNode.children.length; s++) {
          var row = listNode.children[s];
          slots.push({ nameT: row.children[0].h, chart: row.children[1].h, priceT: row.children[2].h });
        }
        __bn.handlers(list, 2);
        var listKey = __bn.key(list);
        var binds = 0;
        globalThis.__bnDispatch = function(key, type, payload) {
          if (key === listKey && type === "bind") {
            var slot = Math.floor(payload / 16777216);
            var pos = Math.floor(payload % 16777216);
            if (slot >= 0 && slot < slots.length && pos >= 0 && pos < COUNT) {
              binds++;
              __bn.text(slots[slot].nameT, coins[pos].sym);
              __bn.text(slots[slot].priceT, "$" + coins[pos].price.toFixed(2));
              __bn.commit();
            }
            return true;
          }
          return false;
        };
        __bn.commit();
        // Run 100 fixed-box quote ticks (4 rows/tick = 400 text updates)
        var t0 = performance.now();
        var maxLayout = 0;
        for (var tick = 0; tick < 100; tick++) {
          for (var k = 0; k < 4; k++) {
            var idx = (tick + k) % POOL;
            coins[idx].price += 0.13;
            __bn.text(slots[idx].priceT, "$" + coins[idx].price.toFixed(2));
          }
          var st = __bn.commit();
          if (st.layoutMs > maxLayout) maxLayout = st.layoutMs;
        }
        var ticksMs = performance.now() - t0;
        console.log("TICKS100_MS=" + ticksMs.toFixed(3) + " MAX_LAYOUT_MS=" + maxLayout.toFixed(4));
      })();
    """
    let bundle = Data(js.utf8)

    var slotSpecs: [BakedNodeSpec] = []
    for s in 0..<POOL {
      slotSpecs.append(BakedNodeSpec(
        kind: BakeTag.view,
        styles: [
          (BakeKey.flexDirection, 0, 1), // FlexDirection row
          (BakeKey.width, 0, Double(W)),
          (BakeKey.height, 0, Double(ROW_H)),
        ],
        children: [
          BakedNodeSpec(kind: BakeTag.text, styles: [(BakeKey.width, 0, 120), (BakeKey.height, 0, 22), (BakeKey.fontSize, 0, 15)], text: "\(syms[s % syms.count])-\(s + 1)"),
          BakedNodeSpec(kind: BakeTag.custom, customTypeId: 1, styles: [(BakeKey.width, 0, 96), (BakeKey.height, 0, 32)]),
          BakedNodeSpec(kind: BakeTag.text, styles: [(BakeKey.width, 0, 120), (BakeKey.height, 0, 22), (BakeKey.fontSize, 0, 15)], text: "$100.00"),
        ]
      ))
    }
    let baked = UIKitBakedFixture.encodeBaked(
      roots: [
        BakedNodeSpec(
          kind: BakeTag.view,
          styles: [(BakeKey.width, 0, Double(W)), (BakeKey.height, 0, Double(H))],
          children: [
            BakedNodeSpec(
              kind: BakeTag.view,
              styles: [(BakeKey.width, 0, Double(W)), (BakeKey.height, 0, 56)],
              children: [BakedNodeSpec(kind: BakeTag.text, styles: [(BakeKey.width, 0, Double(W - 32)), (BakeKey.height, 0, 28), (BakeKey.fontSize, 0, 18)], text: "BakeNative iOS CoinList")]
            ),
            BakedNodeSpec(
              kind: BakeTag.list,
              styles: [(BakeKey.width, 0, Double(W)), (BakeKey.height, 0, Double(H - 56)), (BakeKey.listCount, 0, Double(COUNT)), (BakeKey.listHeight, 0, Double(ROW_H))],
              children: slotSpecs
            ),
          ]
        ),
      ],
      bundleBytes: bundle,
      w: W,
      h: H
    )

    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: CGFloat(W), height: CGFloat(H)))
    let vc = UIViewController()
    let root = BakeNativeRootView(frame: window.bounds)
    var logs: [String] = []
    root.onJsLog = { _, msg in logs.append(msg) }
    vc.view.addSubview(root)
    window.rootViewController = vc
    window.makeKeyAndVisible()

    root.loadBundle(baked: baked, bundle: bundle, initialSize: window.bounds.size, deferHermes: false)
    XCTAssertTrue(root.metrics.bakedLoaded)
    XCTAssertEqual(root.metrics.viewsCreatedOnAdopt, 0)
    XCTAssertEqual(root.metrics.lastLayoutMs, 0.0, accuracy: 0.0001)

    // Scroll the UICollectionView through 200 rows and measure wall time
    let list = root.pageContentView.subviews.first?.subviews.last as? BakeCollectionList
    XCTAssertNotNil(list, "expected BakeCollectionList in hierarchy")
    let tScroll0 = CFAbsoluteTimeGetCurrent()
    if let list {
      list.layoutIfNeeded()
      for step in 1...25 {
        list.setContentOffset(CGPoint(x: 0, y: CGFloat(step * 400)), animated: false)
        list.layoutIfNeeded()
      }
    }
    let scrollMs = (CFAbsoluteTimeGetCurrent() - tScroll0) * 1000.0
    let tickLine = logs.first(where: { $0.contains("TICKS100_MS=") }) ?? ""
    print("BAKE_IOS_BENCH device=\(UIDevice.current.model) ios=\(UIDevice.current.systemVersion) viewsBeforeHermes=\(root.metrics.viewsBeforeHermes) viewsCreatedOnAdopt=\(root.metrics.viewsCreatedOnAdopt) firstCommitMs=\(String(format: "%.3f", root.metrics.firstCommitMs)) hermesCreateMs=\(String(format: "%.3f", root.metrics.hermesCreateMs)) evalMs=\(String(format: "%.3f", root.metrics.evalMs)) scroll25StepsMs=\(String(format: "%.3f", scrollMs)) \(tickLine)")
    root.destroy()
  }

  @MainActor
  func testDirectTranslationSurvivesLayoutAndReturnsToAffineTransform() {
    let parent = BakeView(frame: CGRect(x: 0, y: 0, width: 300, height: 200))
    let box = BakeView(frame: CGRect(x: 20, y: 30, width: 40, height: 10))
    parent.addSubview(box)
    func translate(_ x: Float, _ y: Float) {
      box.applyDirectTransform(.init(a: 1, b: 0, c: 0, d: 1, tx: x, ty: y), ox: 50, oy: 50)
    }
    translate(10, 5)
    translate(-4, 8)
    XCTAssertEqual(box.frame.origin, CGPoint(x: 16, y: 38))
    box.bakeStickyOffset = CGPoint(x: 0, y: 6)
    box.applyFrame(CGRect(x: 80, y: 40, width: 20, height: 20))
    XCTAssertEqual(box.frame.origin, CGPoint(x: 76, y: 54))
    translate(7, 1)
    XCTAssertEqual(box.frame.origin, CGPoint(x: 87, y: 47))
    box.bakeStickyOffset = .zero
    box.applyDirectTransform(.init(a: 2, b: 0, c: 0, d: 2, tx: 0, ty: 0), ox: 50, oy: 50)
    XCTAssertEqual(box.frame, CGRect(x: 70, y: 30, width: 40, height: 40))
    translate(0, 0)
    XCTAssertEqual(box.frame, CGRect(x: 80, y: 40, width: 20, height: 20))
  }

  @MainActor
  func testTransformOriginPercentPreservesFrame() {
    let js = """
      var root = __bn.root();
      var box = __bn.create(0);
      __bn.style(box, 3, 100, 0);
      __bn.style(box, 4, 50, 0);
      __bn.style(box, 93, 25, 0);
      __bn.style(box, 94, 75, 0);
      __bn.transform(box, 1, 0, 0, 1, 10, 20);
      __bn.insert(root, box, null);
      __bn.commit();
    """
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: CGSize(width: 390, height: 844), deferHermes: false)

    guard let box = root.pageContentView.subviews.first else {
      XCTFail("Expected child view")
      root.destroy()
      return
    }
    // bake-core passes origin in 0..100 percent -> CALayer anchorPoint (0.25, 0.75) while preserving frame!
    XCTAssertEqual(box.layer.anchorPoint.x, 0.25, accuracy: 0.001)
    XCTAssertEqual(box.layer.anchorPoint.y, 0.75, accuracy: 0.001)
    XCTAssertEqual(box.frame.origin.x, 10, accuracy: 0.5)
    XCTAssertEqual(box.frame.origin.y, 20, accuracy: 0.5)
    XCTAssertEqual(box.frame.size.width, 100, accuracy: 0.5)
    XCTAssertEqual(box.frame.size.height, 50, accuracy: 0.5)
    root.destroy()
  }

  @MainActor
  func testInitialPropsCustomModulesAsyncPromiseAndSendEvent() {
    let js = """
      var out = [];
      out.push("variant=" + (globalThis.__bakeInitialProps && globalThis.__bakeInitialProps.variant));
      out.push("hasOrder=" + globalThis.__bnAllowedModules.includes("OrderScreen"));
      out.push("hasGhost=" + globalThis.__bnAllowedModules.includes("GhostModule"));
      out.push("route=" + globalThis.__bnModuleConstants.GalleryScreen.route);
      out.push("sync=" + __bn.invokeModule("OrderScreen", "setTip", [5]));
      globalThis.__bnHostListeners["speed"] = [function(payload) {
        console.log("HOST_SPEED=" + payload);
      }];
      __bn.invokeModule("AsyncDemo", "echo", ["hello"]).then(function(res) {
        console.log("ASYNC_RES=" + res);
      });
      console.log("SUMMARY=" + out.join("|"));
    """
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    var logs: [String] = []
    var receivedTip: Int = 0
    let exp = expectation(description: "async promise settles")
    root.onJsLog = { _, msg in
      logs.append(msg)
      if msg.hasPrefix("ASYNC_RES=") { exp.fulfill() }
    }
    root.initialProps = ["variant": "delivery"]
    root.registerModule("OrderScreen") { method, args in
      if method == "setTip", let n = (args.first as? NSNumber)?.intValue, n == 5 {
        receivedTip = 5
        return "ok5"
      }
      return nil
    }
    root.registerModuleConstants("GalleryScreen", constants: ["route": "gallery", "photoId": "p1"])
    root.registerAsyncModule("AsyncDemo") { method, _, done in
      DispatchQueue.main.async {
        done(.success("\(method):done"))
      }
    }

    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: CGSize(width: 390, height: 844), deferHermes: false)
    root.sendEvent("speed", payload: "express")

    wait(for: [exp], timeout: 1.0)

    XCTAssertEqual(receivedTip, 5)
    XCTAssertTrue(
      logs.contains("SUMMARY=variant=delivery|hasOrder=true|hasGhost=false|route=gallery|sync=ok5"),
      "logs=\(logs)"
    )
    XCTAssertTrue(logs.contains("HOST_SPEED=express"), "logs=\(logs)")
    XCTAssertTrue(logs.contains("ASYNC_RES=echo:done"), "logs=\(logs)")
    root.destroy()
  }

  @MainActor
  func testFitsContentAndAutoCssLoad() throws {
    let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("bn-autocss-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: tmp) }

    let css = """
      body { margin: 0 }
      .card {
        width: 300px;
        height: 144px;
        background-color: #2563eb;
        border-radius: 12px 4px 16px 8px;
        border: 2px dashed #ffffff;
      }
    """
    let js = """
      var root = __bn.root();
      var card = __bn.create(0);
      __bn.className(card, "card");
      __bn.insert(root, card, null);
      __bn.commit();
    """
    try css.write(to: tmp.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try js.write(to: tmp.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)

    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 1))
    root.fitsContent = true
    var reportedHeight: CGFloat = 0
    root.onContentHeight = { h in reportedHeight = h }
    root.loadBundle(at: tmp, initialSize: CGSize(width: 390, height: 1), deferHermes: false)

    XCTAssertEqual(root.bundleDirectory, tmp)
    // View UA border-box: 144px border-box height includes the 2px top and bottom borders.
    XCTAssertEqual(reportedHeight, 144, accuracy: 1.0)
    XCTAssertEqual(root.intrinsicContentSize.height, 144, accuracy: 1.0)
    XCTAssertNotNil(root.pageContentView.subviews.first?.layer.mask, "Per-corner borderRadius should attach a CAShapeLayer mask")
    root.destroy()
  }

  @MainActor
  func testEdgeToEdgeStackKeepsItsViewportWhenTheTabBarIsPinned() throws {
    let js = """
      var bar = __bn.createCustom(9);
      __bn.customPayload(bar, JSON.stringify({ selected: "home", items: [{ id: "home", title: "Home" }] }));
      __bn.insert(__bn.root(), bar, null);
      __bn.commit();
    """
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    root.layoutIfNeeded()
    let bar = try XCTUnwrap(root.subviews.first { $0 is BakeTabBarView })
    XCTAssertEqual(root.viewportSize.height, bar.frame.minY, accuracy: 0.5)
    root.ignoresSafeArea = true
    root.layoutIfNeeded()
    XCTAssertEqual(root.viewportSize.height, root.bounds.height, accuracy: 0.5)
    XCTAssertEqual(root.pageScrollView.contentInset.bottom, 0, accuracy: 0.5)
    XCTAssertEqual(bar.frame.maxY, root.bounds.maxY, accuracy: 0.5)
  }

  @MainActor
  func testHidingPinnedTabBarRestoresBottomCssSafeInset() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let vc = UIViewController()
    let root = BakeNativeRootView(frame: window.bounds)
    defer { root.destroy() }
    root.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    vc.view.frame = window.bounds
    vc.view.addSubview(root)
    window.rootViewController = vc
    window.makeKeyAndVisible()
    vc.additionalSafeAreaInsets = UIEdgeInsets(top: 0, left: 0, bottom: 34, right: 0)
    vc.view.setNeedsLayout()
    vc.view.layoutIfNeeded()

    let js = """
      var bar = __bn.createCustom(9);
      __bn.customPayload(bar, JSON.stringify({ selected: "home", items: [{ id: "home", title: "Home" }] }));
      __bn.insert(__bn.root(), bar, null);
      __bn.commit();
    """
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    root.layoutIfNeeded()
    let bar = try XCTUnwrap(root.subviews.first { $0 is BakeTabBarView })
    let expectedBottom = root.safeAreaInsets.bottom
    XCTAssertGreaterThanOrEqual(expectedBottom, 34.0)
    XCTAssertEqual(root.lastReportedCssSafeInsets.bottom, 0, accuracy: 0.5)

    // Hiding the pinned tab bar expands the viewport to the bottom edge, so CSS must clear the home indicator again.
    bar.isHidden = true
    root.simulateCommitForTesting()
    root.layoutIfNeeded()
    XCTAssertEqual(root.lastReportedCssSafeInsets.bottom, expectedBottom, accuracy: 0.5)

    // Showing the tab bar again hands bottom clearance back to the native tab bar.
    bar.isHidden = false
    root.simulateCommitForTesting()
    root.layoutIfNeeded()
    XCTAssertEqual(root.lastReportedCssSafeInsets.bottom, 0, accuracy: 0.5)
  }

  @MainActor
  func testControlsHeaderTabBarModalAndVideo() {
    let js = """
      var root = __bn.root();
      var header = __bn.createCustom(8);
      __bn.style(header, 3, 390, 0);
      __bn.style(header, 4, 56, 0);
      __bn.customPayload(header, JSON.stringify({ title: "Markets", largeTitle: false, rightItems: [{ id: "add", icon: "plus" }] }));
      __bn.handlers(header, 1);
      __bn.insert(root, header, null);

      var tabbar = __bn.createCustom(9);
      __bn.style(tabbar, 3, 390, 0);
      __bn.style(tabbar, 4, 49, 0);
      __bn.customPayload(tabbar, JSON.stringify({ selected: "home", items: [{ id: "home", title: "Home", icon: "house" }, { id: "settings", title: "Settings", icon: "gear" }] }));
      __bn.handlers(tabbar, 8);
      __bn.insert(root, tabbar, null);

      var ta = __bn.create(5);
      __bn.attr(ta, "multiline", "true");
      __bn.style(ta, 3, 240, 0);
      __bn.style(ta, 4, 80, 0);
      __bn.handlers(ta, 4 | 8 | 16 | 32);
      __bn.insert(root, ta, null);

      var sel = __bn.createCustom(12);
      __bn.style(sel, 3, 160, 0);
      __bn.style(sel, 4, 36, 0);
      __bn.customPayload(sel, JSON.stringify({ value: "b", options: [{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }] }));
      __bn.handlers(sel, 8);
      __bn.insert(root, sel, null);

      var modal = __bn.create(9);
      __bn.style(modal, 3, 390, 0);
      __bn.style(modal, 4, 844, 0);
      __bn.handlers(modal, 1 << 13);
      __bn.insert(root, modal, null);

      var video = __bn.createCustom(2);
      __bn.style(video, 3, 320, 0);
      __bn.style(video, 4, 180, 0);
      __bn.customPayload(video, JSON.stringify({ src: "", muted: true, loop: true, autoplay: false, controls: true }));
      __bn.insert(root, video, null);

      __bn.commit();
    """
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: CGSize(width: 390, height: 844), deferHermes: false)

    // The tab bar is pinned chrome on the root view; the other five stay in page order.
    let content = root.pageContentView.subviews
    XCTAssertEqual(content.count, 5)
    XCTAssertTrue(root.subviews.contains { $0 is BakeTabBarView }, "Tab bar should be pinned to the root view")
    XCTAssertTrue(content.count > 1 && content[1] is UITextView, "Textarea should create UITextView")
    root.destroy()
  }

  private func findDescendants(in view: UIView, matching: (UIView) -> Bool) -> [UIView] {
    var out: [UIView] = []
    if matching(view) { out.append(view) }
    for sub in view.subviews {
      out.append(contentsOf: findDescendants(in: sub, matching: matching))
    }
    return out
  }

  private func hasScrollViewAncestor(_ view: UIView, stoppingAt root: UIView) -> Bool {
    var cur = view.superview
    while let v = cur, v !== root {
      if v is UIScrollView { return true }
      cur = v.superview
    }
    return false
  }

  @MainActor
  func testScrollsPageFalseMountsSwiftUIOutsideScrollViewAndCentersAutoMargins() {
    // Regression guard for iPhone Duo:
    // 1. scrollsPage = false must mount content outside any UIScrollView ancestor so SwiftUI
    //    NavigationStack toolbars avoid the Duo's right-side system rail and Form TextFields
    //    receive keyboard safe-area avoidance.
    // 2. width: 100% + maxWidth: 700 + marginLeft/Right: auto must horizontally center the Host
    //    on an unfolded Duo viewport (951x669).
    let js = """
      var root = __bn.root();
      var host = __bn.createCustom(5); // BAKE_CUSTOM_TYPE_SWIFTUI
      __bn.style(host, 3, 100, 1);  // width: 100%
      __bn.style(host, 4, 100, 6);  // height: 100vh
      __bn.style(host, 6, 700, 0);  // maxWidth: 700pt
      __bn.style(host, 30, 0, 0);   // marginTop: 0
      __bn.style(host, 31, 0, 2);   // marginRight: auto
      __bn.style(host, 32, 0, 0);   // marginBottom: 0
      __bn.style(host, 33, 0, 2);   // marginLeft: auto
      __bn.customPayload(host, JSON.stringify({
        id: 1,
        kind: "host",
        props: {},
        text: "",
        children: [{
          id: 2,
          kind: "navigationstack",
          props: {},
          text: "",
          children: [{
            id: 3,
            kind: "form",
            props: {},
            text: "",
            children: []
          }]
        }]
      }));
      __bn.insert(root, host, null);
      __bn.commit();
    """
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 951, height: 669))
    root.scrollsPage = false
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: CGSize(width: 951, height: 669), deferHermes: false)
    root.layoutIfNeeded()

    let swiftUiHosts = findDescendants(in: root) { String(describing: type(of: $0)) == "BakeSwiftUIHostView" }
    XCTAssertEqual(swiftUiHosts.count, 1, "Expected one BakeSwiftUIHostView")
    guard let hostView = swiftUiHosts.first else {
      root.destroy()
      return
    }

    XCTAssertFalse(
      hasScrollViewAncestor(hostView, stoppingAt: root),
      "scrollsPage = false must NOT wrap SwiftUI Host in a UIScrollView ancestor"
    )
    XCTAssertEqual(hostView.frame.width, 700, accuracy: 1.0)
    XCTAssertEqual(hostView.frame.origin.x, (951.0 - 700.0) / 2.0, accuracy: 1.0)

    // Toggling scrollsPage back to true restores UIScrollView page hosting.
    root.scrollsPage = true
    XCTAssertTrue(
      hasScrollViewAncestor(hostView, stoppingAt: root),
      "scrollsPage = true should re-attach the outer UIScrollView"
    )

    // Without explicitly overriding scrollsPage, a SwiftUI NavigationStack scene automatically
    // avoids the wrapping UIScrollView so toolbars respect display cutouts.
    let autoRoot = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 951, height: 669))
    autoRoot.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: CGSize(width: 951, height: 669), deferHermes: false)
    autoRoot.layoutIfNeeded()
    let autoHosts = findDescendants(in: autoRoot) { String(describing: type(of: $0)) == "BakeSwiftUIHostView" }
    XCTAssertEqual(autoHosts.count, 1)
    if let autoHost = autoHosts.first {
      XCTAssertFalse(
        hasScrollViewAncestor(autoHost, stoppingAt: autoRoot),
        "SwiftUI NavigationStack scene must auto-unwrap UIScrollView when scrollsPage is not explicitly overridden"
      )
    }
    autoRoot.destroy()

    root.destroy()
  }

  @MainActor
  func testSwiftUIFormStructureDiffDetectsDeleteToEmptyStateWithoutAnimatingTextEdits() {
    func hostTree(hosts: [(Int, String, String)], linkText: String) -> SUINode {
      var sections: [SUINode] = []
      if hosts.isEmpty {
        sections.append(SUINode(
          id: 50,
          kind: "section",
          children: [
            SUINode(id: 51, kind: "contentunavailableview", props: [
              "title": .string("Connect Your Computer"),
              "systemImage": .string("laptopcomputer.and.iphone"),
              "description": .string("Install Example on your Mac."),
            ]),
            SUINode(id: 52, kind: "button", props: ["label": .string("Send Download Link")]),
          ]
        ))
      } else {
        sections.append(SUINode(
          id: 20,
          kind: "section",
          props: ["title": .string("My Computers")],
          children: hosts.map { id, name, dotColor in
            SUINode(id: id, kind: "swipeactions", children: [
              SUINode(id: id + 100, kind: "button", children: [
                SUINode(id: id + 200, kind: "hstack", children: [
                  SUINode(id: id + 300, kind: "text", text: name),
                  SUINode(id: id + 400, kind: "image", props: [
                    "systemName": .string("circle.fill"),
                    "color": .string(dotColor),
                  ]),
                ]),
              ]),
              SUINode(id: id + 500, kind: "swipeactiongroup", props: ["edge": .string("trailing")], children: [
                SUINode(id: id + 600, kind: "button", props: ["label": .string("Delete"), "role": .string("destructive")]),
              ]),
            ])
          }
        ))
      }
      var addProps: [String: SUIValue] = [:]
      if !hosts.isEmpty { addProps["title"] = .string("Add Another Computer") }
      sections.append(SUINode(
        id: 30,
        kind: "section",
        props: addProps,
        children: [
          SUINode(id: 31, kind: "button", props: ["label": .string("Scan QR Code")]),
          SUINode(id: 32, kind: "textfield", props: ["placeholder": .string("Paste link"), "text": .string(linkText)]),
        ]
      ))
      return SUINode(id: 1, kind: "host", children: [
        SUINode(id: 2, kind: "navigationstack", children: [
          SUINode(id: 3, kind: "form", children: sections),
        ]),
      ])
    }

    let twoHosts = hostTree(hosts: [(101, "Mac mini", "#ffd60a"), (102, "MacBook Air", "#30d158")], linkText: "")
    let twoHostsTyping = hostTree(hosts: [(101, "Mac mini", "#6e6e73"), (102, "MacBook Air", "#30d158")], linkText: "example://abc")
    let oneHost = hostTree(hosts: [(102, "MacBook Air", "#30d158")], linkText: "")
    let emptyState = hostTree(hosts: [], linkText: "")

    XCTAssertEqual(
      SUIModel.listStructures(in: twoHosts),
      SUIModel.listStructures(in: twoHostsTyping),
      "Inline status dot changes and TextField typing must not trigger Form structural animation"
    )
    XCTAssertNotEqual(
      SUIModel.listStructures(in: twoHosts),
      SUIModel.listStructures(in: oneHost),
      "Deleting a row must change Form structure so SwiftUI animates the removal"
    )
    XCTAssertNotEqual(
      SUIModel.listStructures(in: oneHost),
      SUIModel.listStructures(in: emptyState),
      "Deleting the last row and swapping to empty-state section must change Form structure"
    )

    // Exercise live BakeSwiftUIHostView transition through 2 -> 1 -> 0 saved hosts.
    let hostView = BakeSwiftUIHostView(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
    hostView.applyPayload(twoHosts.json)
    hostView.layoutIfNeeded()
    hostView.applyPayload(oneHost.json)
    hostView.layoutIfNeeded()
    hostView.applyPayload(emptyState.json)
    hostView.layoutIfNeeded()
    RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    XCTAssertEqual(hostView.model.root, emptyState)
  }

  /// A touch goes to the nearest view with pointer handlers above the view it hit, as the other
  /// hosts send a press to the nearest node with pointer handlers: the page (its node has pointer
  /// handlers while the document listens for pointerdown) does not send a press a card under it
  /// already sends.
  @MainActor
  func testPointerRecognizerOwnsOnlyTouchesWithNoNearerPointerView() {
    let page = UIView()
    let card = UIView()
    let label = UILabel()
    let text = UILabel()
    page.addSubview(card)
    card.addSubview(label)
    page.addSubview(text)
    page.bakeSetPointerHandler { _, _ in }
    card.bakeSetPointerHandler { _, _ in }
    XCTAssertTrue(BakePointerRecognizer.owns(hit: label, owner: card))
    XCTAssertFalse(BakePointerRecognizer.owns(hit: label, owner: page), "the card sends it")
    XCTAssertTrue(BakePointerRecognizer.owns(hit: text, owner: page), "text on the page: the page sends it")
    XCTAssertTrue(BakePointerRecognizer.owns(hit: page, owner: page))
    XCTAssertFalse(BakePointerRecognizer.owns(hit: text, owner: card), "not under the card")
    // Calibration: without the card's handlers the page sends it.
    card.bakeSetPointerHandler(nil)
    XCTAssertTrue(BakePointerRecognizer.owns(hit: label, owner: page))
  }

  /// A hovering pointer is reported over the view a touch at the same point would go to: the
  /// nearest view with pointer handlers at or above the hit, never one past the root view.
  @MainActor
  func testHoverReportsTheNearestPointerViewAboveTheHit() {
    let outside = UIView()
    let root = UIView()
    let card = UIView()
    let label = UILabel()
    let text = UILabel()
    outside.addSubview(root)
    root.addSubview(card)
    card.addSubview(label)
    root.addSubview(text)
    outside.bakeSetPointerHandler { _, _ in }
    card.bakeSetPointerHandler { _, _ in }
    XCTAssertTrue(BakePointerRecognizer.pointerView(over: label, root: root) === card)
    XCTAssertTrue(BakePointerRecognizer.pointerView(over: card, root: root) === card)
    XCTAssertNil(BakePointerRecognizer.pointerView(over: text, root: root), "not past the root")
    XCTAssertNil(BakePointerRecognizer.pointerView(over: nil, root: root))
    root.bakeSetPointerHandler { _, _ in }
    XCTAssertTrue(BakePointerRecognizer.pointerView(over: text, root: root) === root)
    card.bakeSetPointerHandler(nil)
    XCTAssertTrue(BakePointerRecognizer.pointerView(over: label, root: root) === root, "calibration")
  }

  /// Two fingers held at once on two views with pointer handlers (a joystick and a fire button)
  /// are two pointers, as on the web: JS keys pointer capture by `pointerId`, so a shared id
  /// sends one finger's moves to the element the other finger captured.
  @MainActor
  func testConcurrentTouchesOnDifferentViewsGetDistinctPointerIds() {
    final class FakeTouch: UITouch {
      let hit: UIView
      init(_ hit: UIView) { self.hit = hit }
      override var view: UIView? { hit }
      override var type: UITouch.TouchType { .direct }
      override func location(in view: UIView?) -> CGPoint { .zero }
    }
    final class FakeEvent: UIEvent {
      override var timestamp: TimeInterval { 1 }
    }
    let root = UIView()
    let stick = UIView()
    let fire = UIView()
    root.addSubview(stick)
    root.addSubview(fire)
    var downs: [(String, Int)] = []
    stick.bakeSetPointerHandler { type, p in if type == "pointerdown" { downs.append(("stick", p["pointerId"] as! Int)) } }
    fire.bakeSetPointerHandler { type, p in if type == "pointerdown" { downs.append(("fire", p["pointerId"] as! Int)) } }
    let recognizers = [stick, fire].map { $0.gestureRecognizers!.first { $0 is BakePointerRecognizer }! }
    let held = FakeTouch(stick)
    recognizers[0].touchesBegan([held], with: FakeEvent())
    recognizers[1].touchesBegan([FakeTouch(fire)], with: FakeEvent())
    XCTAssertEqual(downs.map(\.0), ["stick", "fire"])
    XCTAssertNotEqual(downs[0].1, downs[1].1, "each finger is its own pointer")
    XCTAssertFalse(downs.contains { $0.1 == 1 }, "1 is the mouse")
    // Calibration: a second finger on the same view is a third pointer.
    recognizers[0].touchesBegan([FakeTouch(stick)], with: FakeEvent())
    XCTAssertEqual(Set(downs.map(\.1)).count, 3)
    XCTAssertTrue(stick.isMultipleTouchEnabled, "bakeSetPointerHandler must enable UIKit multi-touch")
    XCTAssertTrue(fire.isMultipleTouchEnabled, "bakeSetPointerHandler must enable UIKit multi-touch")
    XCTAssertTrue(BakeView().isMultipleTouchEnabled, "BakeView must allow simultaneous touches")
    XCTAssertTrue(BakeText().isMultipleTouchEnabled, "BakeText must allow simultaneous touches")
    XCTAssertTrue(BakeImageView().isMultipleTouchEnabled, "BakeImageView must allow simultaneous touches")
    XCTAssertTrue(BakeSvgView().isMultipleTouchEnabled, "BakeSvgView must allow simultaneous touches")
    XCTAssertTrue(BakeNativeRootView().isMultipleTouchEnabled, "BakeNativeRootView must allow simultaneous touches")
  }

  /// A virtualized List's slot is where its row is in the core's page coordinates (client rects,
  /// accessibility frames): the row the UICollectionView bound it to, less the list's scroll.
  @MainActor
  func testListSlotsAreWhereTheirBoundRowsAreAfterAScroll() throws {
    let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("bn-list-rows-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: tmp) }
    // packages/react/src/list.js: each slot is position absolute, left 0, right 0, one row tall.
    let js = """
      var root = __bn.root();
      var list = __bn.create(4);
      __bn.style(list, 4, 108, 0);
      __bn.style(list, 110, 10, 0);
      __bn.style(list, 111, 36, 0);
      for (var i = 0; i < 5; i++) {
        var slot = __bn.create(0);
        __bn.style(slot, 34, 1, 0);
        __bn.style(slot, 38, 0, 0);
        __bn.style(slot, 36, 0, 0);
        __bn.style(slot, 35, i * 36, 0);
        __bn.style(slot, 4, 36, 0);
        var label = __bn.create(1);
        __bn.text(label, "Row " + i);
        __bn.insert(slot, label, null);
        __bn.insert(list, slot, null);
      }
      __bn.insert(root, list, null);
      __bn.commit();
    """
    try "body { margin: 0 }".write(to: tmp.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try js.write(to: tmp.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)

    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let vc = UIViewController()
    let root = BakeNativeRootView(frame: window.bounds)
    vc.view.addSubview(root)
    window.rootViewController = vc
    window.makeKeyAndVisible()
    root.loadBundle(at: tmp, initialSize: window.bounds.size, deferHermes: false)
    defer { root.destroy() }

    guard let list = findDescendants(in: root, matching: { $0 is BakeCollectionList }).first as? BakeCollectionList else {
      return XCTFail("expected a BakeCollectionList")
    }
    list.layoutIfNeeded()
    list.setContentOffset(CGPoint(x: 0, y: 150), animated: false)
    list.layoutIfNeeded()

    var rows: [Int: CGFloat] = [:]
    for cell in list.visibleCells {
      guard let slot = cell.contentView.subviews.first, let rect = root.coreRectForTesting(slot) else { continue }
      let row = Int((cell.frame.minY / 36).rounded())
      rows[row] = rect.minY
      XCTAssertEqual(rect.minY, CGFloat(row) * 36 - 150, accuracy: 0.5, "row \(row)")
    }
    XCTAssertEqual(rows[5] ?? .nan, 30, accuracy: 0.5, "row 5, 150 scrolled, 36pt rows; rows=\(rows)")
  }

  @MainActor
  func testMultiTouchEnabledOnInteractiveAndContainerViews() {
    XCTAssertTrue(BakeScrollView(frame: .zero).isMultipleTouchEnabled)
    XCTAssertTrue(BakeChartView(frame: .zero).isMultipleTouchEnabled)
    XCTAssertTrue(BakeTextInput(frame: .zero).isMultipleTouchEnabled)
    XCTAssertTrue(BakeControlContainer(frame: .zero).isMultipleTouchEnabled)
  }

  @MainActor
  func testShowAlertGuardsMultipleCancelActionsWithoutCrashing() {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let vc = UIViewController()
    let root = BakeNativeRootView(frame: window.bounds)
    vc.view.addSubview(root)
    window.rootViewController = vc
    window.makeKeyAndVisible()
    defer { root.destroy() }

    let js = """
      __bn.invokeModule("BakeDialogs", "showAlert", [JSON.stringify({
        title: "Confirm",
        message: "Choose",
        buttons: [
          { text: "No", style: "cancel" },
          { text: "Abort", style: "cancel" },
          { text: "Yes", style: "default" }
        ],
        cancelable: true
      })]);
    """
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: window.bounds.size, deferHermes: false)
    RunLoop.main.run(until: Date().addingTimeInterval(0.1))
    if let presented = vc.presentedViewController as? UIAlertController {
      XCTAssertEqual(presented.actions.count, 3)
      let cancelCount = presented.actions.filter { $0.style == .cancel }.count
      XCTAssertEqual(cancelCount, 1)
      presented.dismiss(animated: false)
    } else {
      XCTFail("expected UIAlertController to be presented")
    }
  }

  /// A BakeScrollView with no JS onScroll listener (mask == 0) must still deliver its node scroll
  /// offsets so JS element handles keep live scrollTop / scrollLeft (KeyboardAwareScrollView
  /// restoration, scrollIntoView).
  @MainActor
  func testScrollViewReportsNodeScrollOffsetWithoutScrollHandler() throws {
    let js = """
      var root = __bn.root();
      var sc = __bn.create(3);
      __bn.style(sc, 3, 320, 0);
      __bn.style(sc, 4, 400, 0);
      var child = __bn.create(0);
      __bn.style(child, 3, 320, 0);
      __bn.style(child, 4, 1000, 0);
      __bn.insert(sc, child, null);
      __bn.insert(root, sc, null);
      var scKey = __bn.key(sc);
      globalThis.__bnDispatch = function(key, type, payload, extra) {
        if (key === scKey && type === "scroll") {
          var parsed = typeof extra === "string" ? JSON.parse(extra) : extra;
          console.log("scroll:" + Math.round(payload) + ":" + Math.round(parsed && parsed.y));
        }
      };
      __bn.commit();
    """
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 320, height: 400))
    defer { root.destroy() }
    var logs: [String] = []
    root.onJsLog = { _, msg in logs.append(msg) }
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)

    let sv = try XCTUnwrap(
      findDescendants(in: root.pageContentView, matching: { $0 is BakeScrollView }).first as? BakeScrollView
    )
    sv.layoutIfNeeded()
    sv.setContentOffset(CGPoint(x: 0, y: 180), animated: false)
    XCTAssertTrue(logs.contains("scroll:180:180"), "expected scroll offset 180 dispatched to JS, got logs=\(logs)")
  }

  /// A `pointer-events: none` view must pass UIKit hit-testing through to views behind it while
  /// still allowing a descendant with `pointer-events: auto` to receive hits.
  @MainActor
  func testPointerEventsNonePassesHitTestThroughWhileAllowingAutoChild() throws {
    let js = """
      var root = __bn.root();
      var behind = __bn.create(0);
      __bn.style(behind, 34, 1, 0);
      __bn.style(behind, 35, 0, 0);
      __bn.style(behind, 38, 0, 0);
      __bn.style(behind, 3, 200, 0);
      __bn.style(behind, 4, 200, 0);
      __bn.attr(behind, "data-testid", "behind");
      var overlay = __bn.create(0);
      __bn.style(overlay, 34, 1, 0);
      __bn.style(overlay, 35, 0, 0);
      __bn.style(overlay, 38, 0, 0);
      __bn.style(overlay, 3, 200, 0);
      __bn.style(overlay, 4, 200, 0);
      __bn.style(overlay, 82, 1, 0);
      __bn.attr(overlay, "data-testid", "overlay");
      var inner = __bn.create(0);
      __bn.style(inner, 34, 1, 0);
      __bn.style(inner, 35, 120, 0);
      __bn.style(inner, 38, 120, 0);
      __bn.style(inner, 3, 60, 0);
      __bn.style(inner, 4, 60, 0);
      __bn.style(inner, 82, 0, 0);
      __bn.attr(inner, "data-testid", "inner");
      __bn.insert(overlay, inner, null);
      __bn.insert(root, behind, null);
      __bn.insert(root, overlay, null);
      __bn.commit();
    """
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 320, height: 400))
    defer { root.destroy() }
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)

    let page = root.pageContentView
    let hitBehind = page.hitTest(CGPoint(x: 40, y: 40), with: nil)
    XCTAssertEqual(hitBehind?.accessibilityIdentifier, "behind")
    let hitInner = page.hitTest(CGPoint(x: 150, y: 150), with: nil)
    XCTAssertEqual(hitInner?.accessibilityIdentifier, "inner")
  }

  @MainActor
  func testCheckboxAndRadioDispatchPressBeforeInputAndChangeAndHonorPreventDefault() {
    let host = BakeUIKitHost()
    var events: [(String, Double)] = []
    var preventNextPress = false
    host.onDispatchEvent = { _, type, payload, _ in
      events.append((type, payload))
    }
    host.onDispatchEventFlags = { _, type, payload, _ in
      events.append((type, payload))
      return (type == "press" && preventNextPress) ? 3 : 1
    }

    let cb = BakeControlContainer(frame: CGRect(x: 0, y: 0, width: 24, height: 24))
    let cbNode = OpaquePointer(bitPattern: 0x1001)!
    cb.applyControl(kind: 2, value: "", checked: false, disabled: false, numericValue: 0)
    host.setHandlers(view: cb, node: cbNode, mask: 1) // BAKE_HANDLER_PRESS

    // 1. Checkbox with ONLY HANDLER_PRESS fires press -> input -> change via accessibilityActivate.
    XCTAssertTrue(cb.accessibilityActivate())
    XCTAssertEqual(events.map(\.0), ["press", "input", "change"])
    XCTAssertEqual(events.map(\.1), [1.0, 1.0, 1.0])
    XCTAssertEqual(cb.accessibilityValue, "checkbox, checked")

    // 2. Programmatic checked update does NOT fire press, input, or change.
    events.removeAll()
    cb.applyControl(kind: 2, value: "", checked: false, disabled: false, numericValue: 0)
    XCTAssertTrue(events.isEmpty)
    XCTAssertEqual(cb.accessibilityValue, "checkbox, unchecked")

    // 3. preventDefault() on press reverts checkbox and suppresses input/change (no sleep needed).
    preventNextPress = true
    XCTAssertTrue(cb.accessibilityActivate())
    preventNextPress = false
    XCTAssertEqual(events.map(\.0), ["press"])
    XCTAssertEqual(cb.accessibilityValue, "checkbox, unchecked")

    // 4. Radio with ONLY HANDLER_PRESS fires press -> input -> change when unchecked,
    //    and press ONLY when already checked (accessibilityActivate bypasses touch debounce).
    let radio = BakeControlContainer(frame: CGRect(x: 0, y: 0, width: 24, height: 24))
    let radioNode = OpaquePointer(bitPattern: 0x1002)!
    radio.applyControl(kind: 12, value: "", checked: false, disabled: false, numericValue: 0)
    host.setHandlers(view: radio, node: radioNode, mask: 1) // BAKE_HANDLER_PRESS
    events.removeAll()
    XCTAssertTrue(radio.accessibilityActivate())
    XCTAssertEqual(events.map(\.0), ["press", "input", "change"])
    XCTAssertEqual(radio.accessibilityValue, "radio button, checked")

    events.removeAll()
    XCTAssertTrue(radio.accessibilityActivate())
    XCTAssertEqual(events.map(\.0), ["press"])

    // 5. Disabled checkbox fires nothing.
    cb.applyControl(kind: 2, value: "", checked: false, disabled: true, numericValue: 0)
    events.removeAll()
    XCTAssertFalse(cb.accessibilityActivate())
    XCTAssertTrue(events.isEmpty)
  }

  @MainActor
  func testUnattachedRootDefersLoadAndHermesUntilUsableLayoutAndPublishesSeparateScreenMetrics() throws {
    let js = """
      console.log("dims:" + JSON.stringify({
        win: globalThis.__bnViewport,
        screen: globalThis.__bnScreenMetrics
      }));
      __bn.commit();
    """
    let bundle = Data(js.utf8)
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    var logs: [String] = []
    root.onJsLog = { _, msg in logs.append(msg) }

    // Calling loadBundle with zero bounds and nil initialSize must wait for layout (never boot at screen size).
    root.loadBundle(baked: nil, bundle: bundle, initialSize: nil, deferHermes: true)
    XCTAssertFalse(root.isHydrated)
    RunLoop.main.run(until: Date().addingTimeInterval(0.3))
    XCTAssertFalse(root.isHydrated, "unattached zero-bounds view must not boot Hermes on a 0.25s fallback timer")
    XCTAssertTrue(logs.isEmpty)

    // First nonempty layout loads at the container's real size and publishes separate screen metrics.
    root.frame = CGRect(x: 0, y: 0, width: 280, height: 180)
    root.layoutIfNeeded()
    XCTAssertTrue(root.isHydrated)
    let line = try XCTUnwrap(logs.first { $0.hasPrefix("dims:") })
    let payload = try XCTUnwrap(
      JSONSerialization.jsonObject(with: Data(line.dropFirst(5).utf8)) as? [String: Any]
    )
    let win = try XCTUnwrap(payload["win"] as? [String: Any])
    let screen = try XCTUnwrap(payload["screen"] as? [String: Any])
    XCTAssertEqual(win["width"] as? Double ?? 0, 280, accuracy: 0.5)
    XCTAssertEqual(win["height"] as? Double ?? 0, 180, accuracy: 0.5)
    XCTAssertEqual(screen["width"] as? Double ?? 0, Double(UIScreen.main.bounds.width), accuracy: 0.5)
    XCTAssertEqual(screen["height"] as? Double ?? 0, Double(UIScreen.main.bounds.height), accuracy: 0.5)
  }

  #if DEBUG
  @MainActor
  func testDeferredLoadWarningFiresOnceAndCancelsOnLayoutOrDetach() {
    let bundle = Data("__bn.commit();".utf8)

    // 1. Stuck 0x0 root warns once after the delay naming the bundle and 0x0pt.
    let stuckRoot = BakeNativeRootView(frame: .zero)
    defer { stuckRoot.destroy() }
    stuckRoot.bundleDirectory = URL(fileURLWithPath: "/tmp/chat-card")
    stuckRoot.deferredLoadWarningDelayForTesting = 0.05
    var warnings: [String] = []
    stuckRoot.onDeferredLoadWarningForTesting = { warnings.append($0) }
    stuckRoot.loadBundle(baked: nil, bundle: bundle, initialSize: nil, deferHermes: true)
    XCTAssertNotNil(stuckRoot.deferredLoadWarningWorkItem)
    RunLoop.main.run(until: Date().addingTimeInterval(0.15))
    XCTAssertEqual(warnings.count, 1)
    XCTAssertTrue(warnings[0].contains("chat-card"))
    XCTAssertTrue(warnings[0].contains("0x0pt"))
    RunLoop.main.run(until: Date().addingTimeInterval(0.1))
    XCTAssertEqual(warnings.count, 1)

    // 2. Usable layout before the delay cancels the warning timer immediately.
    let laidOutRoot = BakeNativeRootView(frame: .zero)
    defer { laidOutRoot.destroy() }
    laidOutRoot.deferredLoadWarningDelayForTesting = 0.05
    var layoutWarnings: [String] = []
    laidOutRoot.onDeferredLoadWarningForTesting = { layoutWarnings.append($0) }
    laidOutRoot.loadBundle(baked: nil, bundle: bundle, initialSize: nil, deferHermes: false)
    XCTAssertNotNil(laidOutRoot.deferredLoadWarningWorkItem)
    laidOutRoot.frame = CGRect(x: 0, y: 0, width: 280, height: 180)
    laidOutRoot.layoutIfNeeded()
    XCTAssertNil(laidOutRoot.deferredLoadWarningWorkItem)
    RunLoop.main.run(until: Date().addingTimeInterval(0.12))
    XCTAssertTrue(layoutWarnings.isEmpty)

    // 3. Detaching from the window before the delay cancels the warning timer.
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let vc = UIViewController()
    window.rootViewController = vc
    window.makeKeyAndVisible()
    let detachedRoot = BakeNativeRootView(frame: .zero)
    defer { detachedRoot.destroy() }
    detachedRoot.deferredLoadWarningDelayForTesting = 0.05
    var detachWarnings: [String] = []
    detachedRoot.onDeferredLoadWarningForTesting = { detachWarnings.append($0) }
    vc.view.addSubview(detachedRoot)
    detachedRoot.loadBundle(baked: nil, bundle: bundle, initialSize: nil, deferHermes: true)
    XCTAssertNotNil(detachedRoot.deferredLoadWarningWorkItem)
    detachedRoot.removeFromSuperview()
    XCTAssertNil(detachedRoot.deferredLoadWarningWorkItem)
    RunLoop.main.run(until: Date().addingTimeInterval(0.12))
    XCTAssertTrue(detachWarnings.isEmpty)

    // 4. destroy() before the delay cancels the warning timer.
    let destroyedRoot = BakeNativeRootView(frame: .zero)
    destroyedRoot.deferredLoadWarningDelayForTesting = 0.05
    var destroyWarnings: [String] = []
    destroyedRoot.onDeferredLoadWarningForTesting = { destroyWarnings.append($0) }
    destroyedRoot.loadBundle(baked: nil, bundle: bundle, initialSize: nil, deferHermes: true)
    XCTAssertNotNil(destroyedRoot.deferredLoadWarningWorkItem)
    destroyedRoot.destroy()
    XCTAssertNil(destroyedRoot.deferredLoadWarningWorkItem)
    RunLoop.main.run(until: Date().addingTimeInterval(0.12))
    XCTAssertTrue(destroyWarnings.isEmpty)
  }
  #endif
}
#endif
