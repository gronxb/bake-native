#if canImport(UIKit)
import SwiftUI
import UIKit

/// Hosts a `@bake-native/react/ui/swift-ui` `<Host>` subtree inside a `UIHostingController`,
/// parented to the nearest content `UIViewController` so sheets, menus, navigation stacks, and
/// tab bars present and behave identically to a native SwiftUI app.
///
/// Conforms to `SUIPortalProvider` so `<BakeView>` nodes inside the SwiftUI tree (including inside
/// `ContextMenu.Trigger`, `ContextMenu.Preview`, `BottomSheet`, and `ScrollView`) display live
/// HTML/CSS/Tailwind UIKit subtrees laid out by Rust Taffy.
@MainActor
final class BakeSwiftUIHostView: UIView, SUIPortalProvider {
  let model = SUIModel(root: SUINode(id: 0, kind: "host"))
  var onSwiftUIEvent: (@MainActor (_ targetId: Int, _ event: String, _ envelope: [String: Any]) -> Void)?
  var onIntrinsicSize: (@MainActor (_ width: CGFloat, _ height: CGFloat) -> Void)?
  var onPortalWidthRequest: (@MainActor (_ portalView: UIView, _ width: CGFloat) -> Void)?
  var onHostIdRegistered: (@MainActor (_ hostId: Int) -> Void)?

  private var lastPayload: String?
  private var lastIntrinsicSize: CGSize = .zero
  private var lastMeasuredWidth: CGFloat?
  private var matchContentsHorizontal: Bool = false
  private(set) var wantsSafeAreaRegions: Bool = false

  private var explicitWidthPortalIds: Set<Int> = []
  private var shrinkWrappedPortalIds: Set<Int> = []
  private var portalViews: [UIView] = []
  private var portalById: [Int: UIView] = [:]
  private var portalIdByView: [ObjectIdentifier: Int] = [:]
  private var portalSizes: [ObjectIdentifier: CGSize] = [:]
  private var lastProposedWidths: [Int: CGFloat] = [:]

  private lazy var hosting: UIHostingController<SUIHostContent> = {
    let h = UIHostingController(rootView: SUIHostContent(model: model))
    h.view.backgroundColor = .clear
    if #available(iOS 16.4, *) {
      h.safeAreaRegions = []
    }
    return h
  }()

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .clear
    model.portals = self
    model.send = { [weak self] id, type, payload in
      guard let self else { return }
      let envelope: [String: Any] = [
        "event": type,
        "payload": payload,
        "change": self.model.change,
      ]
      self.onSwiftUIEvent?(id, type, envelope)
    }
    addSubview(hosting.view)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  func applyPayload(_ json: String) {
    guard json != lastPayload else { return }
    lastPayload = json
    guard let tree = SUITree.from(json: json) else { return }
    let root = tree.root

    let prevExplicitPortals = explicitWidthPortalIds
    let (mcActive, mcHoriz, _) = Self.parseMatchContents(root)
    matchContentsHorizontal = mcHoriz

    wantsSafeAreaRegions = !mcActive && Self.wantsSafeArea(root)
    if #available(iOS 16.4, *) {
      let targetRegions: SafeAreaRegions = wantsSafeAreaRegions ? .all : []
      if hosting.safeAreaRegions != targetRegions {
        hosting.safeAreaRegions = targetRegions
      }
    }

    onHostIdRegistered?(root.id)

    explicitWidthPortalIds = Self.collectExplicitWidthPortals(in: root)
    if explicitWidthPortalIds != prevExplicitPortals {
      for (key, id) in portalIdByView {
        guard let view = portalById[id] else { continue }
        let (next, shrinkWrapped) = Self.contentSize(
          of: view,
          fallback: view.bakeLayoutFrame.size,
          hasExplicitWidth: explicitWidthPortalIds.contains(id)
        )
        if shrinkWrapped { shrinkWrappedPortalIds.insert(id) } else { shrinkWrappedPortalIds.remove(id) }
        if next.width > 0 && next.height > 0 {
          portalSizes[key] = next
          model.portalChanged(id)
        }
      }
    }

    model.update(root, answered: tree.answered)
    // A Host with no CSS height is as tall as its content, as the web's Host div is
    // (packages/octane/src/ui/swift-host.tsrx); a CSS height overrides the size reported here.
    measureAndReportIntrinsicSize(for: root)
  }

  func insertPortalChild(_ view: UIView, portalId: Int?) {
    if !portalViews.contains(where: { $0 === view }) {
      portalViews.append(view)
    }
    if let portalId {
      bindPortal(id: portalId, view: view)
      return
    }
    let key = ObjectIdentifier(view)
    let id = portalIdByView[key]
    let hasExplicitW = id.map { explicitWidthPortalIds.contains($0) } ?? false
    let (measured, shrinkWrapped) = Self.contentSize(
      of: view,
      fallback: view.bakeLayoutFrame.size,
      hasExplicitWidth: hasExplicitW
    )
    if let id {
      if shrinkWrapped { shrinkWrappedPortalIds.insert(id) } else { shrinkWrappedPortalIds.remove(id) }
    }
    if measured.width > 0 && measured.height > 0 {
      let prev = portalSizes[key] ?? .zero
      let sizeChanged = abs(prev.width - measured.width) > 0.5 || abs(prev.height - measured.height) > 0.5
      portalSizes[key] = measured
      if sizeChanged, let id {
        model.portalChanged(id)
      }
    }
    measureAndReportIntrinsicSize(for: model.root)
  }

  private func bindPortal(id: Int, view: UIView) {
    let key = ObjectIdentifier(view)
    if let oldId = portalIdByView[key], oldId != id {
      if portalById[oldId] === view {
        portalById.removeValue(forKey: oldId)
        lastProposedWidths.removeValue(forKey: oldId)
        shrinkWrappedPortalIds.remove(oldId)
        model.portalChanged(oldId)
      }
    }
    let bindingChanged = portalById[id] !== view || portalIdByView[key] != id
    portalById[id] = view
    portalIdByView[key] = id
    let (measured, shrinkWrapped) = Self.contentSize(
      of: view,
      fallback: view.bakeLayoutFrame.size,
      hasExplicitWidth: explicitWidthPortalIds.contains(id)
    )
    if shrinkWrapped { shrinkWrappedPortalIds.insert(id) } else { shrinkWrappedPortalIds.remove(id) }
    var sizeChanged = false
    if measured.width > 0 && measured.height > 0 {
      let prev = portalSizes[key] ?? .zero
      sizeChanged = abs(prev.width - measured.width) > 0.5 || abs(prev.height - measured.height) > 0.5
      portalSizes[key] = measured
    }
    if bindingChanged || sizeChanged {
      model.portalChanged(id)
      measureAndReportIntrinsicSize(for: model.root)
    }
  }

  func removePortalChild(_ view: UIView) {
    let key = ObjectIdentifier(view)
    portalViews.removeAll { $0 === view }
    portalSizes.removeValue(forKey: key)
    if let id = portalIdByView.removeValue(forKey: key) {
      if portalById[id] === view {
        portalById.removeValue(forKey: id)
        lastProposedWidths.removeValue(forKey: id)
        shrinkWrappedPortalIds.remove(id)
        model.portalChanged(id)
      }
    }
    if view.superview is SUIPortalSlotView {
      view.removeFromSuperview()
    }
    // Skip redundant off-screen SwiftUI measurement while the host itself is tearing down.
    if window != nil || superview != nil {
      measureAndReportIntrinsicSize(for: model.root)
    }
  }

  func portalViewDidLayout(_ view: UIView, size: CGSize) {
    updatePortalSize(for: view, fallback: size)
  }

  func portalContentDidLayout(_ portalView: UIView) {
    updatePortalSize(for: portalView, fallback: portalView.bakeLayoutFrame.size)
  }

  var fallbackPortalWidth: CGFloat {
    if bounds.width >= 1 { return bounds.width }
    if let winW = window?.bounds.width, winW >= 1 { return winW }
    return 390
  }

  func portalView(_ id: Int) -> UIView? {
    portalById[id]
  }

  func hasExplicitPortalWidth(_ id: Int) -> Bool {
    explicitWidthPortalIds.contains(id) || shrinkWrappedPortalIds.contains(id)
  }

  func portalSize(_ id: Int, width: CGFloat) -> CGSize? {
    guard let view = portalById[id] else { return nil }
    let isConcrete = width > 0
    let targetW = abs(width)
    if !hasExplicitPortalWidth(id), targetW.isFinite, targetW > 0, targetW < 10_000 {
      let prev = lastProposedWidths[id]
      if isConcrete || prev == nil {
        if prev == nil || abs(targetW - (prev ?? -1)) > 0.5 {
          lastProposedWidths[id] = targetW
          onPortalWidthRequest?(view, targetW)
        }
      }
    }
    let hasExplicitW = explicitWidthPortalIds.contains(id)
    let cached = portalSizes[ObjectIdentifier(view)]
      ?? Self.contentSize(of: view, fallback: view.bakeLayoutFrame.size, hasExplicitWidth: hasExplicitW).size
    guard cached.width > 0, cached.height > 0 else { return nil }
    return cached
  }

  private func updatePortalSize(for portalView: UIView, fallback: CGSize) {
    let key = ObjectIdentifier(portalView)
    let id = portalIdByView[key]
    let hasExplicitW = id.map { explicitWidthPortalIds.contains($0) } ?? false
    let (next, shrinkWrapped) = Self.contentSize(of: portalView, fallback: fallback, hasExplicitWidth: hasExplicitW)
    if let id {
      if shrinkWrapped { shrinkWrappedPortalIds.insert(id) } else { shrinkWrappedPortalIds.remove(id) }
    }
    guard next.width > 0, next.height > 0 else { return }
    let prev = portalSizes[key] ?? .zero
    guard abs(prev.width - next.width) > 0.5 || abs(prev.height - next.height) > 0.5 else { return }
    portalSizes[key] = next
    if let id {
      model.portalChanged(id)
    }
    measureAndReportIntrinsicSize(for: model.root)
  }

  private static func collectExplicitWidthPortals(in node: SUINode) -> Set<Int> {
    var ids: Set<Int> = []
    func walk(_ n: SUINode) {
      if n.kind == SUIKind.bakeview.rawValue, n["hasExplicitWidth"]?.bool == true {
        ids.insert(n.id)
      }
      for child in n.children { walk(child) }
    }
    walk(node)
    return ids
  }

  private static func contentSize(
    of portalView: UIView,
    fallback: CGSize,
    hasExplicitWidth: Bool
  ) -> (size: CGSize, shrinkWrapped: Bool) {
    var maxX: CGFloat = 0
    var maxY: CGFloat = 0
    var subCount = 0
    for sub in portalView.subviews where !(sub is BakeDecorationView) {
      let r = sub.bakeLayoutFrame
      if r.width > 0 || r.height > 0 {
        subCount += 1
        maxX = max(maxX, r.maxX)
        maxY = max(maxY, r.maxY)
      }
    }
    if subCount > 0 {
      // React/Octane `<BakeView>` renders `<swiftui-bakeview><div className={...} style={...}>`.
      // Because `<swiftui-bakeview>` uses `align-items: stretch`, a single wrapper `<div>` is
      // strictly narrower than `fallback.width` whenever it carries an authored fixed width (via
      // either inline `style.width` or a Tailwind class like `w-80` / `w-[320px]`). Shrink-wrap to
      // `maxX` in that case while keeping `max(maxY, fallback.height)` so outer padding is preserved.
      let shrinkWrapped = maxX > 0 && (hasExplicitWidth || (subCount == 1 && fallback.width > 0 && maxX < fallback.width - 0.5))
      let w = shrinkWrapped ? maxX : max(maxX, fallback.width)
      let h = max(maxY, fallback.height)
      if w > 0 && h > 0 {
        return (CGSize(width: ceil(w), height: ceil(h)), shrinkWrapped)
      }
    }
    if fallback.width > 0 && fallback.height > 0 {
      return (CGSize(width: ceil(fallback.width), height: ceil(fallback.height)), false)
    }
    return (.zero, false)
  }

  func didApplyLayoutFrame(_ rect: CGRect) {
    if hosting.view.frame != bounds {
      hosting.view.frame = bounds
    }
    remeasure(ifLaidOutAt: rect.width)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if hosting.view.frame != bounds {
      hosting.view.frame = bounds
    }
    remeasure(ifLaidOutAt: bounds.width)
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard window != nil else {
      if hosting.parent != nil {
        hosting.willMove(toParent: nil)
        hosting.removeFromParent()
      }
      return
    }
    guard let vc = parentController(), hosting.parent !== vc else { return }
    if hosting.parent != nil {
      hosting.willMove(toParent: nil)
      hosting.removeFromParent()
    }
    vc.addChild(hosting)
    hosting.didMove(toParent: vc)
  }

  /// The height is measured for the width that layout gave, so another width needs another measurement.
  /// A Host as wide as its content (`matchContents`) wraps only in a box narrower than that.
  private func remeasure(ifLaidOutAt width: CGFloat) {
    guard width >= 1 else { return }
    let used = matchContentsHorizontal ? min(width, lastIntrinsicSize.width) : width
    if abs(used - (lastMeasuredWidth ?? 0)) > 0.5 {
      measureAndReportIntrinsicSize(for: model.root)
    }
  }

  private func measureAndReportIntrinsicSize(for root: SUINode) {
    let laidOut: CGFloat? = bounds.width >= 1 ? bounds.width : nil
    var size: CGSize
    if matchContentsHorizontal {
      // The box is too narrow only if layout gave less than the last report asked for. A box that is
      // narrower than new content is still the old content's, and layout widens it.
      let gotLess = laidOut.map { $0 < lastIntrinsicSize.width - 0.5 } ?? false
      size = SUIMeasure.size(of: root, width: nil, portals: self, fonts: model.fonts)
      lastMeasuredWidth = size.width
      if gotLess, let laidOut, laidOut < size.width - 0.5 {
        size.height = SUIMeasure.size(of: root, width: Double(laidOut), portals: self, fonts: model.fonts).height
        lastMeasuredWidth = laidOut
      }
    } else {
      let measured = SUIMeasure.size(of: root, width: laidOut.map { Double($0) }, portals: self, fonts: model.fonts)
      size = CGSize(width: laidOut ?? measured.width, height: measured.height)
      lastMeasuredWidth = laidOut
    }
    guard size.width > 0, size.height > 0 else { return }
    guard abs(size.width - lastIntrinsicSize.width) > 0.5 || abs(size.height - lastIntrinsicSize.height) > 0.5 else {
      return
    }
    lastIntrinsicSize = size
    onIntrinsicSize?(size.width, size.height)
  }

  private static func parseMatchContents(_ root: SUINode) -> (active: Bool, horizontal: Bool, vertical: Bool) {
    switch root["matchContents"] {
    case .bool(true)?:
      return (true, true, true)
    case .bool(false)?:
      return (false, false, false)
    case .object(let obj)?:
      let h = obj["horizontal"]?.bool ?? false
      let v = obj["vertical"]?.bool ?? false
      return (h || v, h, v)
    case nil:
      // Universal UI `<Host>` omits `matchContents` unless the author opts out; non-scene roots
      // (stacks/controls) must measure their vertical intrinsic height so Taffy does not collapse
      // the host to 0 pt and push SwiftUI's centered content into the status/navigation bar.
      return wantsSafeArea(root) ? (false, false, false) : (true, false, true)
    default:
      return (false, false, false)
    }
  }

  /// Full-bleed SwiftUI scene containers (`NavigationStack`, `TabView`, `Form`, `List`) need
  /// UIKit's container & keyboard safe areas when mounted edge-to-edge under status bars or the
  /// Dynamic Island; when `BakeNativeRootView` is already inside `safeAreaLayoutGuide`, this
  /// view's own `safeAreaInsets` are `.zero` so no double-insetting occurs.
  private static func wantsSafeArea(_ root: SUINode) -> Bool {
    func containsScene(_ node: SUINode) -> Bool {
      switch node.kind {
      case SUIKind.navigationstack.rawValue,
           SUIKind.tabview.rawValue,
           SUIKind.form.rawValue,
           SUIKind.list.rawValue:
        return true
      default:
        return node.children.contains(where: containsScene)
      }
    }
    return containsScene(root)
  }

  /// The nearest content view controller up the responder chain (not a container's chrome).
  private func parentController() -> UIViewController? {
    var r: UIResponder? = next
    while let x = r {
      if let vc = x as? UIViewController, !(vc is UINavigationController), !(vc is UITabBarController) {
        return vc
      }
      r = x.next
    }
    return nil
  }
}
#endif
