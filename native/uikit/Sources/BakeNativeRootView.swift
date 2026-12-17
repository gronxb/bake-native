#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import QuartzCore
import UIKit

public struct BakeNativeMetrics: Sendable {
  public var bakedLoaded: Bool = false
  /// The bundle file the baked first screen came from (`frame.baked`, `frames/<screen>.baked`,
  /// or `app.baked` from a bundle without manifest.json), relative to the bundle directory;
  /// empty when `loadBundle(at:)` found none.
  public var bakedFrameFile: String = ""
  public var viewsBeforeHermes: Int = 0
  public var viewsCreatedOnAdopt: Int = 0
  public var adoptedNodes: Int = 0
  /// How far the first commit after Hermes moved or resized a view of the baked first screen,
  /// in points (the largest change of any edge): 0 when the adopted tree is laid out as the
  /// snapshot was. Measured in DEBUG builds only (a walk of the page's views); -1 otherwise.
  public var firstCommitShift: Double = -1
  public var firstCommitMs: Double = 0
  public var hermesCreateMs: Double = 0
  public var evalMs: Double = 0
  public var lastLayoutMs: Double = 0
  public var lastHostCalls: UInt32 = 0
  public var prefetchesStarted: Int = 0
  public var prefetchesClaimed: Int = 0
}

/// BakeNative Signal Engine embeddable UIKit root view (`BakeNativeRootView`).
///
/// Cold-start flow:
/// 1. `loadBundle(at:)` / `loadBundle(baked:bundle:)` synchronously loads the `.baked` snapshot
///    (or auto-loads `app.css` when unbaked) and commits the native UIKit tree BEFORE Hermes starts.
/// 2. On the next main-runloop tick (after first frame presentation), Hermes boots, injects
///    `initialProps` and registered native modules, evaluates `app.hbc`, and adopts the existing
///    baked `UIView`s with `viewsCreatedOnAdopt == 0`.
@MainActor
public final class BakeNativeRootView: UIView {
  private let host = BakeUIKitHost()
  var moduleSubscriptions = [String: BakeNativeSubscription]()
  var screenStack: BakeScreenStack?
  private var isContainerMounted = false
  private var pendingMount: (@MainActor (BakeNativeRootView, CGSize) -> Void)?

  /// Fill an existing container and load once at the first nonempty layout.
  public func mount(
    in container: UIView,
    load: @escaping @MainActor (BakeNativeRootView, CGSize) -> Void
  ) {
    isContainerMounted = true
    translatesAutoresizingMaskIntoConstraints = false
    container.addSubview(self)
    NSLayoutConstraint.activate([
      leadingAnchor.constraint(equalTo: container.leadingAnchor),
      trailingAnchor.constraint(equalTo: container.trailingAnchor),
      topAnchor.constraint(equalTo: container.topAnchor),
      bottomAnchor.constraint(equalTo: container.bottomAnchor),
    ])
    pendingMount = load
    setNeedsLayout()
  }

  /// Install one screen host per runtime before loadBundle. Templates override built-ins by name.
  public func installScreenStack(in owner: UIViewController, templates: [String: BakeScreenTemplate] = [:]) {
    screenStack?.removeTabs()
    screenStack = BakeScreenStack(root: self, owner: owner, templates: templates)
  }
  private let pageScrollView = BakeScrollView()
  // A positioned child can be attached directly to the page. Keep the same overflow
  // accessibility and z-ordered touch dispatch as nested layout containers.
  private let pageContentView: UIView = BakeView(frame: .zero)
  private var hasExplicitScrollsPage: Bool = false
  private var usesPageScrollView: Bool {
    fitsContent || (scrollsPage && (hasExplicitScrollsPage || !host.hasSafeAreaSwiftUIScene))
  }
  private var doc: OpaquePointer?
  private var runtime: OpaquePointer?
  private var viewportSize: CGSize = .zero
  private var pendingBundle: Data?
  private var pendingHostEvents: [(String, Any?)] = []
  private var pendingPreHermesEvents: [(BakeUIKitHost.HandlerBinding, String, Double, Any?)] = []
  private var hermesStarted = false
  private var cssAutoLoaded = false
  private var motionDisplayLink: BakeNativeDisplayLink?
  private var dismissKeyboardTap: BakeDismissKeyboardTapGesture?
  private var linkingToken: UUID?
  private var measuredContentHeight: CGFloat = 0
  private var intrinsicCommitScheduled = false
  private var isSettlingLayoutUpdates = false

  // What the last `loadBundle` asked for: a dev reload opens the new build the same way.
  private var bundleScreen: String?
  private var bundleParams: [String: String]?
  private var bundleInitialSize: CGSize?

  #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
  // `bake dev` (BakeDevClient): the build on screen, and the `shown` frame that says so.
  private var devClient: BakeDevClient?
  private var devBuild: UInt32 = 0
  private var devShown: Data?
  private var devReloading = false
  private let createdAt = CFAbsoluteTimeGetCurrent()
  #endif

  nonisolated(unsafe) private var keyboardChangeObserver: NSObjectProtocol?
  nonisolated(unsafe) private var keyboardShowObserver: NSObjectProtocol?
  nonisolated(unsafe) private var keyboardHideObserver: NSObjectProtocol?
  /// Text field and text view focus, to bring a field focused with the keyboard up into view.
  private var editingBeganObservers: [NSObjectProtocol] = []
  private var keyboardBottomInset: CGFloat = 0
  /// The keyboard's frame on screen (window coordinates) while it is up, and its animation.
  private var keyboardScreenRect: CGRect?
  private var keyboardAnimation: (duration: Double, curve: UIView.AnimationOptions) = (0.25, [])
  /// How far the page is panned up (the root's bounds origin) to keep a field in a
  /// `position: fixed` box above the keyboard: Safari's visual viewport offsetTop.
  private var keyboardPan: CGFloat = 0
  private var overlayKeyboardPan: CGFloat = 0 {
    didSet {
      guard oldValue != overlayKeyboardPan else { return }
      hoistedOverlayView?.bakeStickyOffset = CGPoint(x: 0, y: -overlayKeyboardPan)
      emitVisualViewportIfChanged()
    }
  }
  private var resolvedScreen: String?
  private var resolvedScreenGroup: String?
  private var resolvedScreenParamsJson: String?
  private var screenGroupDefaultsKey: String = "bakenative.screenGroup.default"

  private var keyboardOverlap: CGFloat = 0
  private var keyboardAvoidanceMode: String = "auto"
  private var keyboardLink: BakeNativeDisplayLink?
  private let keyboardMotion = UIView()
  private var keyboardAnimTargetH: CGFloat = 0
  private var keyboardCurrentRenderedH: CGFloat = 0

  private struct VisualViewportSnapshot: Equatable {
    var width: Double
    var height: Double
    var offsetTop: Double
    var pageLeft: Double
    var pageTop: Double
  }
  private var lastVisualViewportSent: VisualViewportSnapshot?

  private var lastVisibilitySent: String = "visible"
  nonisolated(unsafe) private var visibilityObservers: [NSObjectProtocol] = []

  private weak var pinnedTabBar: BakeTabBarView?
  private weak var pinnedTabBarOriginalParent: UIView?
  private var pinnedTabBarOriginalIndex: Int = 0
  private weak var tabBarHostView: UIView?
  private var tabBarBottomInset: CGFloat = 0

  private var overlayContainerView: UIView?
  private var scrimView: UIView?
  private var scrimTapGesture: BakeNativeTapGesture?
  private var overlayDismissKeyboardTap: BakeDismissKeyboardTapGesture?
  private weak var hoistedOverlayView: UIView?
  private weak var hoistedOverlayOriginalParent: UIView?
  private var hoistedOverlayOriginalIndex: Int = 0
  private var hoistedOverlayPrevA11yModal: Bool = false
  private struct HoistedFixedEntry {
    weak var view: UIView?
    weak var originalParent: UIView?
    var originalIndex: Int
  }

  private struct PendingSheetDismiss {
    weak var vc: BakeSheetViewController?
    weak var view: UIView?
    weak var originalParent: UIView?
    var originalIndex: Int
  }

  private var fixedOverlayContainer: UIView?
  private var fixedOverlayDismissKeyboardTap: BakeDismissKeyboardTapGesture?
  private var fixedWrapperBackdropView: UIView?
  private var savedWrapperScrimBg: UIColor?
  private weak var activeFixedScrimView: UIView?
  private weak var activeFixedScrimOriginalParent: UIView?
  private var activeFixedScrimOriginalIndex: Int = 0
  private var hoistedFixedForegroundViews: [HoistedFixedEntry] = []

  private var presentedModalVC: BakeModalViewController?
  private weak var hoistedModalView: UIView?
  private weak var hoistedModalOriginalParent: UIView?
  private var hoistedModalOriginalIndex: Int = 0
  private var hoistedModalPrevA11yModal: Bool = false
  private var modalViewportActive: Bool = false
  private var lastModalViewportSize: CGSize = .zero
  private var lastModalSafeInsets: UIEdgeInsets = .zero

  private var presentedSheetVC: BakeSheetViewController?
  private weak var hoistedSheetView: UIView?
  private weak var hoistedSheetOriginalParent: UIView?
  private var hoistedSheetOriginalIndex: Int = 0
  private var pendingSheetDismiss: PendingSheetDismiss?

  private struct SavedNavBarState {
    var title: String?
    var largeDisplayMode: UINavigationItem.LargeTitleDisplayMode
    var tintColor: UIColor?
    var prefersLargeTitles: Bool
    var hidden: Bool
  }

  private struct SavedSystemChrome {
    weak var viewController: UIViewController?
    var navBarTintColor: UIColor?
    var hasSavedNavBarTint: Bool
    var didMutateNavBarTint: Bool
    var vcBackgroundColor: UIColor?
    var didMutateVcBackgroundColor: Bool
    var overrideUserInterfaceStyle: UIUserInterfaceStyle
    var didMutateOverrideUserInterfaceStyle: Bool
    var standardAppearance: UINavigationBarAppearance?
    var scrollEdgeAppearance: UINavigationBarAppearance?
    var compactAppearance: UINavigationBarAppearance?
  }

  private var savedNavBar: SavedNavBarState?
  private var savedSystemChrome: SavedSystemChrome?
  private var windowTraitObservation: AnyObject?
  private weak var observedTraitWindow: UIWindow?
  private var chromeSyncSuspended: Bool = false
  private var lastAppliedHeaderSpec: BakeHeaderSpec?
  /// Whether the header's bar last followed a dark page background.
  private var lastAppliedHeaderDarkPage: Bool = false
  private weak var observedHeaderView: BakeHeaderView?
  private var isHostingExternalHeader: Bool = false
  private var hasExplicitSafeAreaInsets: Bool = false
  private var appliedLayoutSafeInsets: UIEdgeInsets = .zero
  private var lastReportedCssSafeInsets: UIEdgeInsets = .zero
  private var pendingDeferredHermes: Bool = false
  private var deferredHermesFallback: DispatchWorkItem?
  private var deferredHermesDisplayLink: BakeNativeDisplayLink?
  private var chromeSyncScheduled: Bool = false
  private var lastSystemBarBgArgb: UInt32 = 0
  private var lastSystemBarBg: UIColor?
  private var lastSystemBarIsDark: Bool?
  private var lastSystemBarExternalHeader: Bool = false
  private var lastSystemBarNavVisible: Bool = false
  private var systemBarSyncedWithVC: Bool = false
  private var lastEnvDark: UInt8?
  private var lastEnvScale: Float = 0
  private var lastEnvRtl: UInt8 = 255
  private var lastEnvFontScale: Float = 0
  private static let cachedLocaleIdentifier: String = Locale.current.identifier

  public private(set) var bundleDirectory: URL?
  public private(set) var metrics = BakeNativeMetrics()
  public var initialProps: [String: Any]?
  /// Allow cleartext `http://` Frame-0 prefetches for non-loopback hosts (default false; E2E/dev opt-in).
  public var allowHttpPrefetch: Bool = false
  /// Optional text-size multiplier override (0.5...4.0). Nil follows iOS Dynamic Type (`preferredContentSizeCategory`).
  public var fontScaleOverride: Float? {
    didSet {
      handleEnvironmentFontScaleChange()
    }
  }
  /// Optional Brownfield hook invoked before each Frame-0 prefetch request starts. Return false to skip.
  public var onPreparePrefetch: ((BakePrefetchDescriptor, inout URLRequest) -> Bool)?
  /// Optional Brownfield hook invoked before BOTH Frame-0 prefetches and runtime JS `fetch()`
  /// requests (e.g. injecting live `Authorization` headers). Return false to cancel the request.
  public var onPrepareRequest: ((inout URLRequest) -> Bool)? {
    didSet {
      host.onPrepareRequest = onPrepareRequest
    }
  }
  public var holdHydration: Bool = false
  public var isHydrated: Bool { hermesStarted }
  public var isSnapshotHeld: Bool { metrics.bakedLoaded && !hermesStarted }

  public static func setDefaultFontFamily(_ family: String?) {
    BakeFontRegistry.setDefaultFamily(family)
  }
  public var fitsContent: Bool = false {
    didSet {
      if let doc {
        bake_doc_set_external_chrome(doc, fitsContent ? 0 : 1, fitsContent ? 0 : 1)
      }
      if fitsContent {
        backgroundColor = .clear
        invalidateIntrinsicContentSize()
      }
      syncPageContainerHierarchy()
      updateSafeAreaAndLayoutIfNeeded()
    }
  }
  public var scrollsPage: Bool = true {
    didSet {
      hasExplicitScrollsPage = true
      syncPageContainerHierarchy()
      if scrollsPage {
        updateContentHeightIfNeeded()
      }
    }
  }
  public var ignoresSafeArea: Bool = false {
    didSet {
      guard oldValue != ignoresSafeArea else { return }
      if pinnedTabBar != nil { layoutPinnedTabBarIfNeeded() }
      updateSafeAreaAndLayoutIfNeeded()
    }
  }
  public var syncsHostSystemChrome: Bool = false {
    didSet {
      guard oldValue != syncsHostSystemChrome else { return }
      invalidateSystemBarCache()
      if syncsHostSystemChrome {
        syncSystemBarsToPageBackground()
      } else {
        restoreSavedSystemChrome()
        if !chromeSyncSuspended {
          syncSystemBarsToPageBackground()
        }
      }
    }
  }
  public private(set) var preferredStatusBarStyle: UIStatusBarStyle = .default
  public var onPreferredChromeStyleChanged: (() -> Void)?
  public var onContentHeight: ((CGFloat) -> Void)?
  public var onNeedsFullScreenTopLayout: ((Bool) -> Void)?
  public var onHydrated: ((BakeNativeMetrics) -> Void)?
  internal var onMetricsUpdated: ((BakeNativeMetrics) -> Void)?
  public var onJsLog: ((Int32, String) -> Void)?
  /// An error no JS code caught ("Uncaught Error: ...", as Chromium's console words it): thrown
  /// while the bundle ran, from an event, a timer, an animation frame or a settled promise. It is
  /// always logged; this hook gets it too.
  public var onUncaughtError: ((String) -> Void)?
  /// Show uncaught errors over the page (default: debug builds), so a failure is not a blank screen.
  #if DEBUG
  public var showsUncaughtErrors = true
  #else
  public var showsUncaughtErrors = false
  #endif
  private var uncaughtErrorPanel: UILabel?
  private var uncaughtErrors: [String] = []

  var pageScrollViewForTesting: BakeScrollView { pageScrollView }
  var pageContentViewForTesting: UIView { pageContentView }
  var viewportSizeForTesting: CGSize { viewportSize }
  var lastReportedCssSafeInsetsForTesting: UIEdgeInsets { lastReportedCssSafeInsets }
  /// The `state` of each keyboard event queued for JS (no runtime in unit tests), in order.
  var queuedKeyboardStatesForTesting: [String] {
    pendingHostEvents.compactMap { $0.0 == "__bakeKeyboard" ? ($0.1 as? [String: Any])?["state"] as? String : nil }
  }

  func invokeKeyboardModuleForTesting(_ method: String, args: [Any] = []) -> Any? {
    switch host.invokeModule(reqId: 0, module: "Keyboard", method: method, args: args) {
    case .sync(let value): return value
    case .asyncPending: return "__async__"
    case .error(let msg): return "__error__:\(msg)"
    }
  }

  /// `view`'s box in the core's page coordinates (`getBoundingClientRect()`).
  func coreRectForTesting(_ view: UIView) -> CGRect? {
    guard let node = host.findNode(for: view) else { return nil }
    var f = bake_frame()
    bake_node_get_rect(node, &f)
    return CGRect(x: CGFloat(f.x), y: CGFloat(f.y), width: CGFloat(f.w), height: CGFloat(f.h))
  }

  func syncSystemBarsForTesting() {
    syncSystemBarsToPageBackground()
  }

  func simulateCommitForTesting() {
    guard let doc, viewportSize.width > 0, viewportSize.height > 0 else { return }
    var stats = bake_commit_stats()
    bake_doc_commit_current(doc, &stats)
    let settled = settlePendingLayoutUpdates(doc: doc)
    metrics.lastLayoutMs = stats.layout_ms + settled.layout_ms
    metrics.lastHostCalls = stats.host_calls + settled.host_calls
    syncPostCommitChrome()
  }

  var pageViewportOrigin: CGPoint {
    if usesPageScrollView {
      return CGPoint(
        x: pageScrollView.frame.origin.x + pageScrollView.adjustedContentInset.left,
        y: pageScrollView.frame.origin.y + pageScrollView.adjustedContentInset.top
      )
    }
    return pageContentView.frame.origin
  }

  var pageScrollOffset: CGPoint {
    guard usesPageScrollView else { return .zero }
    return CGPoint(
      x: pageScrollView.contentOffset.x + pageScrollView.adjustedContentInset.left,
      y: pageScrollView.contentOffset.y + pageScrollView.adjustedContentInset.top
    )
  }

  private func edgeInsetsEqual(_ a: UIEdgeInsets, _ b: UIEdgeInsets) -> Bool {
    abs(a.top - b.top) <= 0.5
      && abs(a.left - b.left) <= 0.5
      && abs(a.bottom - b.bottom) <= 0.5
      && abs(a.right - b.right) <= 0.5
  }

  /// The insets the page box keeps clear. The bottom is never one of them: the page runs to
  /// the bottom edge, under the home indicator, as a page does in mobile Safari, and
  /// env(safe-area-inset-bottom) (`cssSafeInsets()`) tells it how much to clear.
  private func effectiveLayoutSafeInsets() -> UIEdgeInsets {
    if fitsContent || ignoresSafeArea {
      return .zero
    }
    let sa = safeAreaInsets
    return UIEdgeInsets(top: isHostingExternalHeader ? 0 : sa.top, left: sa.left, bottom: 0, right: sa.right)
  }

  /// env(safe-area-inset-*): the part of the page box under system chrome. The sides the host
  /// insets (`effectiveLayoutSafeInsets()`) are 0; a pinned tab bar covers the bottom itself.
  private func cssSafeInsets() -> UIEdgeInsets {
    if ignoresSafeArea { return safeAreaInsets }
    let hasVisibleTabBar = tabBarHostView == nil && pinnedTabBar?.isHidden == false
    return UIEdgeInsets(top: 0, left: 0, bottom: hasVisibleTabBar ? 0 : safeAreaInsets.bottom, right: 0)
  }

  private func effectiveSafeFrame(insets: UIEdgeInsets? = nil) -> CGRect {
    let eff = insets ?? effectiveLayoutSafeInsets()
    let w = max(0, bounds.width - eff.left - eff.right)
    let h = max(0, bounds.height - eff.top - eff.bottom)
    return CGRect(x: eff.left, y: eff.top, width: w, height: h)
  }

  @discardableResult
  private func syncEffectiveCssSafeInsets() -> Bool {
    guard !fitsContent, !hasExplicitSafeAreaInsets, let doc else { return false }
    let target = cssSafeInsets()
    guard !edgeInsetsEqual(target, lastReportedCssSafeInsets) else { return false }
    lastReportedCssSafeInsets = target
    bake_doc_set_root_insets(doc, Float(target.top), Float(target.right), Float(target.bottom), Float(target.left))
    return true
  }

  private func applyPageContainerFrames(safeFrame: CGRect) {
    if usesPageScrollView {
      if pageScrollView.frame != safeFrame {
        pageScrollView.frame = safeFrame
      }
      let targetW = max(safeFrame.width, pageScrollView.contentSize.width)
      let targetH = max(safeFrame.height, pageScrollView.contentSize.height)
      let targetContentFrame = CGRect(x: 0, y: 0, width: targetW, height: targetH)
      if pageContentView.frame != targetContentFrame {
        pageContentView.frame = targetContentFrame
      }
    } else if pageContentView.frame != safeFrame {
      pageContentView.frame = safeFrame
    }
  }

  /// Called by hosted screen-stack pages (`BakePageController`) when their safe-area insets
  /// change (e.g. a 180-degree landscape flip while a pushed page covers the root VC).
  func syncSafeAreaFromHostedPage() {
    updateSafeAreaAndLayoutIfNeeded()
  }

  private func updateSafeAreaAndLayoutIfNeeded() {
    let cssChanged = syncEffectiveCssSafeInsets()
    let nextInsets = effectiveLayoutSafeInsets()
    let layoutInsetsChanged = !edgeInsetsEqual(nextInsets, appliedLayoutSafeInsets)
    if layoutInsetsChanged {
      appliedLayoutSafeInsets = nextInsets
      let safeFrame = effectiveSafeFrame(insets: nextInsets)
      applyPageContainerFrames(safeFrame: safeFrame)
      setNeedsLayout()
    }
    if layoutInsetsChanged || cssChanged {
      if bounds.width > 0 && bounds.height > 0 {
        commitViewportIfNeeded(forceCommit: true, notifySafeAreaChange: true)
      }
      sendEvent("safeArea")
    }
  }

  private func syncPageContainerHierarchy() {
    let effInsets = effectiveLayoutSafeInsets()
    appliedLayoutSafeInsets = effInsets
    let safeFrame = effectiveSafeFrame(insets: effInsets)
    if usesPageScrollView {
      clipsToBounds = false
      pageScrollView.autoresizingMask = []
      pageScrollView.frame = safeFrame
      pageScrollView.bounces = true
      pageScrollView.panGestureRecognizer.isEnabled = true
      if pageScrollView.superview !== self {
        insertSubview(pageScrollView, at: 0)
      }
      if pageContentView.superview !== pageScrollView {
        pageContentView.removeFromSuperview()
        pageScrollView.addSubview(pageContentView)
      }
      pageContentView.autoresizingMask = []
      let targetW = max(safeFrame.width, pageScrollView.contentSize.width)
      let targetH = max(safeFrame.height, pageScrollView.contentSize.height)
      pageContentView.frame = CGRect(x: 0, y: 0, width: targetW, height: targetH)
    } else {
      clipsToBounds = true
      pageScrollView.isScrollEnabled = false
      pageScrollView.alwaysBounceVertical = false
      pageScrollView.alwaysBounceHorizontal = false
      pageScrollView.bounces = false
      pageScrollView.panGestureRecognizer.isEnabled = false
      if pageContentView.superview !== self {
        pageContentView.removeFromSuperview()
        insertSubview(pageContentView, at: 0)
      }
      pageContentView.autoresizingMask = []
      pageContentView.frame = safeFrame
      if pageScrollView.superview != nil {
        pageScrollView.removeFromSuperview()
      }
      if let vc = nearestViewController(), vc.contentScrollView(for: .top) === pageScrollView {
        vc.setContentScrollView(nil, for: .top)
      }
    }
  }

    public func transitionSource(id: String) -> UIView? {
    guard let doc, !id.isEmpty else { return nil }
    let utf8 = Array(id.utf8)
    let raw = utf8.withUnsafeBufferPointer { buf -> UnsafeMutableRawPointer? in
      guard let base = buf.baseAddress else { return nil }
      return base.withMemoryRebound(to: CChar.self, capacity: buf.count) { cPtr in
        bake_doc_view_by_id(doc, cPtr, buf.count)
      }
    }
    guard let raw else { return nil }
    return Unmanaged<UIView>.fromOpaque(raw).takeUnretainedValue()
  }

  #if DEBUG
  public func scrollContainerForTest(testId: String?, x: CGFloat, y: CGFloat) -> CGPoint? {
    let target: UIScrollView?
    if let id = testId, !id.isEmpty, id != "root" {
      target = transitionSource(id: id) as? UIScrollView
    } else {
      target = usesPageScrollView ? pageScrollView : nil
    }
    guard let sv = target else { return nil }
    if let list = sv as? BakeCollectionList {
      host.clearPendingListScrollTo(for: list)
      list.layoutIfNeeded()
      let applied = list.scrollToProgrammatic(CGPoint(x: x, y: y), animated: false)
      list.layoutIfNeeded()
      if let doc {
        var stats = bake_commit_stats()
        bake_doc_commit_current(doc, &stats)
        _ = settlePendingLayoutUpdates(doc: doc)
        list.layoutIfNeeded()
        host.syncCssExtras(doc: doc)
        host.refreshBackdropBlurs(in: self)
      }
      return applied
    }
    let maxX = max(0, sv.contentSize.width - sv.bounds.width + sv.adjustedContentInset.left + sv.adjustedContentInset.right)
    let maxY = max(0, sv.contentSize.height - sv.bounds.height + sv.adjustedContentInset.top + sv.adjustedContentInset.bottom)
    let cx = min(max(0, x), maxX)
    let cy = min(max(0, y), maxY)
    sv.setContentOffset(CGPoint(x: cx - sv.adjustedContentInset.left, y: cy - sv.adjustedContentInset.top), animated: false)
    if let doc {
      if sv === pageScrollView, let rootNode = bake_doc_root(doc) {
        bake_node_set_scroll_offset(rootNode, Float(cx), Float(cy))
      }
      var stats = bake_commit_stats()
      bake_doc_commit_current(doc, &stats)
      _ = settlePendingLayoutUpdates(doc: doc)
      host.syncCssExtras(doc: doc)
      host.refreshBackdropBlurs(in: self)
    }
    return CGPoint(x: cx, y: cy)
  }

  /// The accessibility tree the core gives assistive technology, as JSON (`bake_doc_a11y_json`:
  /// `{"root": {role, name, description, states, children, ...}}`).
  public func e2eA11yJSON() -> String? {
    guard let doc, let cPtr = bake_doc_a11y_json(doc) else { return nil }
    defer { bake_core_string_free(cPtr) }
    return String(cString: cPtr)
  }

  /// Every view of the page with its frame in this view's coordinates (firstCommitShift).
  private func pageViewFrames() -> [(view: UIView, frame: CGRect)] {
    var out: [(view: UIView, frame: CGRect)] = []
    func walk(_ v: UIView) {
      for s in v.subviews {
        out.append((s, s.convert(s.bounds, to: self)))
        walk(s)
      }
    }
    walk(pageContentView)
    return out
  }

  public func e2eLayoutDump() -> [String: Any]? {
    guard let doc, let cPtr = bake_doc_layout_dump_json(doc) else { return nil }
    defer { bake_core_string_free(cPtr) }
    let jsonStr = String(cString: cPtr)
    guard let data = jsonStr.data(using: .utf8),
          var obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    else { return nil }
    let defaultFam = BakeFontRegistry.defaultFamily ?? UIFont.systemFont(ofSize: 16).familyName
    if var nodes = obj["nodes"] as? [[String: Any]] {
      for i in nodes.indices {
        var n = nodes[i]
        let role = n["role"] as? String ?? ""
        let txt = n["text"] as? String ?? ""
        if !txt.isEmpty && (role == "text" || role == "styledButton" || role == "button") {
          var resolvedFam = defaultFam
          let nodePtrVal = (n["text_node_ptr"] as? NSNumber)?.uintValue ?? (n["node_ptr"] as? NSNumber)?.uintValue ?? 0
          if nodePtrVal != 0, let rawView = bake_apple_doc_node_view(doc, nodePtrVal) {
            let v = Unmanaged<UIView>.fromOpaque(rawView).takeUnretainedValue()
            if let tv = v as? BakeText, let customFam = tv.resolvedFontFamily, !customFam.isEmpty {
              resolvedFam = customFam
            }
          }
          n["font"] = resolvedFam
          let fs = (n["fontSize"] as? NSNumber)?.doubleValue ?? 16.0
          let lhStr = n["lineHeight"] as? String ?? "normal"
          let lh: Double
          if lhStr.hasSuffix("px"), let v = Double(lhStr.dropLast(2)), v > 0 {
            lh = v
          } else {
            lh = max(1.0, fs * 1.2)
          }
          let h = ((n["rect"] as? [NSNumber])?.count ?? 0) >= 4
            ? (n["rect"] as! [NSNumber])[3].doubleValue
            : lh
          // The core reports the lines its text measure laid the text out in; the box height is
          // only a fallback (padding or a fixed height make it taller than its text).
          if n["lines"] == nil {
            if role == "styledButton" || role == "button" {
              n["lines"] = 1
            } else {
              n["lines"] = max(1, Int((h / lh).rounded()))
            }
          }
        }
        n["node_ptr"] = nil
        n["text_node_ptr"] = nil
        nodes[i] = n
      }
      obj["nodes"] = nodes
    }
    obj["source"] = "ios"
    obj["scale"] = traitCollection.displayScale
    obj["contentSize"] = traitCollection.preferredContentSizeCategory.rawValue
    return obj
  }
  #endif

  private func restoreSavedSystemChrome() {
    unregisterWindowTraitObserver()
    guard let saved = savedSystemChrome else { return }
    savedSystemChrome = nil
    guard let vc = saved.viewController ?? hostViewController() else { return }
    if saved.didMutateVcBackgroundColor {
      vc.view.backgroundColor = saved.vcBackgroundColor
    }
    if saved.didMutateOverrideUserInterfaceStyle,
       vc.overrideUserInterfaceStyle != saved.overrideUserInterfaceStyle
    {
      vc.overrideUserInterfaceStyle = saved.overrideUserInterfaceStyle
    }
    if !isHostingExternalHeader {
      vc.navigationItem.standardAppearance = saved.standardAppearance
      vc.navigationItem.scrollEdgeAppearance = saved.scrollEdgeAppearance
      vc.navigationItem.compactAppearance = saved.compactAppearance
    }
    if saved.didMutateNavBarTint, let nav = vc.navigationController {
      nav.navigationBar.tintColor = saved.navBarTintColor
    }
    if !isHostingExternalHeader, vc.contentScrollView(for: .top) === pageScrollView {
      vc.setContentScrollView(nil, for: .top)
    }
    vc.setNeedsStatusBarAppearanceUpdate()
  }

  private func restoreHeaderChrome(animated: Bool) {
    guard let saved = savedNavBar else { return }
    savedNavBar = nil
    lastAppliedHeaderSpec = nil
    lastAppliedHeaderDarkPage = false
    let wasHostingHeader = isHostingExternalHeader
    isHostingExternalHeader = false
    if wasHostingHeader {
      setNeedsLayout()
    }
    guard let vc = hostViewController() else { return }
    let item = vc.navigationItem
    item.title = saved.title
    item.titleView = nil
    if #available(iOS 26.0, *) {
      item.subtitle = nil
    }
    item.largeTitleDisplayMode = saved.largeDisplayMode
    item.leftBarButtonItems = nil
    item.rightBarButtonItems = nil
    item.standardAppearance = nil
    item.scrollEdgeAppearance = nil
    item.compactAppearance = nil
    if let nav = vc.navigationController {
      nav.navigationBar.tintColor = saved.tintColor
      nav.navigationBar.prefersLargeTitles = saved.prefersLargeTitles
      if nav.isNavigationBarHidden != saved.hidden {
        nav.setNavigationBarHidden(saved.hidden, animated: animated)
      }
    }
  }

  public func restoreNavigationChrome(animated: Bool = false) {
    chromeSyncSuspended = true
    invalidateSystemBarCache()
    if animated, let vc = hostViewController(), let tc = vc.transitionCoordinator {
      // Restore shared UINavigationBar properties immediately while keeping per-VC
      // overrideUserInterfaceStyle and navigationItem appearances intact during the transition so
      // interactive swipe-back cross-fades cleanly without a seam or title flash.
      if let saved = savedSystemChrome, saved.didMutateNavBarTint, let nav = vc.navigationController {
        nav.navigationBar.tintColor = saved.navBarTintColor
        savedSystemChrome?.didMutateNavBarTint = false
      }
      if let saved = savedNavBar, let nav = vc.navigationController {
        nav.navigationBar.tintColor = saved.tintColor
        nav.navigationBar.prefersLargeTitles = saved.prefersLargeTitles
        if nav.isNavigationBarHidden != saved.hidden {
          nav.setNavigationBarHidden(saved.hidden, animated: animated)
        }
      }
      tc.animate(alongsideTransition: nil) { [weak self] context in
        guard let self else { return }
        if context.isCancelled {
          self.chromeSyncSuspended = false
          self.invalidateSystemBarCache()
          self.schedulePostCommitChromeSync()
        } else {
          self.restoreHeaderChrome(animated: false)
          self.restoreSavedSystemChrome()
        }
      }
      return
    }
    restoreHeaderChrome(animated: animated)
    restoreSavedSystemChrome()
  }

  public override init(frame: CGRect) {
    super.init(frame: frame)
    // CSS Canvas defaults to white unless the page opts into dark color-scheme or sets a background
    // (matching Chromium and BakeCore's Doc::canvas_argb; syncSystemBarsToPageBackground updates it
    // whenever the page paints its own background).
    backgroundColor = .white
    setupEngine()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  deinit {
    MainActor.assumeIsolated { destroy() }
  }

  public override var intrinsicContentSize: CGSize {
    if fitsContent {
      return CGSize(width: UIView.noIntrinsicMetric, height: max(1, measuredContentHeight))
    }
    return super.intrinsicContentSize
  }

  private var lastDispatchedScrollX: CGFloat = -.greatestFiniteMagnitude
  private var lastDispatchedScrollY: CGFloat = -.greatestFiniteMagnitude
  private var lastDispatchedScrollH: CGFloat = -.greatestFiniteMagnitude

  private func setupEngine() {
    pageScrollView.frame = effectiveSafeFrame()
    pageScrollView.autoresizingMask = []
    pageScrollView.contentInsetAdjustmentBehavior = .never
    pageScrollView.alwaysBounceVertical = false
    pageScrollView.isScrollEnabled = false
    pageScrollView.setScrollHandler { [weak self] _, vpSize in
      guard let self, !self.fitsContent else { return }
      let docOffset = self.pageScrollOffset
      if let doc = self.doc, let rootNode = bake_doc_root(doc) {
        bake_node_set_scroll_offset(rootNode, Float(docOffset.x), Float(docOffset.y))
      }
      self.emitVisualViewportIfChanged()
      let h = vpSize.height > 0 ? vpSize.height : self.pageScrollView.bounds.height
      let visH = max(0, h - self.pageScrollView.adjustedContentInset.top - self.pageScrollView.adjustedContentInset.bottom)
      let maxScrollY = max(0, self.pageScrollView.contentSize.height - visH)
      let atEdge = docOffset.y <= 0.5 || docOffset.y >= maxScrollY - 0.5
      let moved = abs(docOffset.y - self.lastDispatchedScrollY) >= 16.0
        || abs(docOffset.x - self.lastDispatchedScrollX) >= 16.0
        || abs(visH - self.lastDispatchedScrollH) >= 1.0
      if atEdge || moved {
        self.lastDispatchedScrollX = docOffset.x
        self.lastDispatchedScrollY = docOffset.y
        self.lastDispatchedScrollH = visH
        self.sendHostEventValue("scroll", payload: [
          "x": (Double(docOffset.x) * 100.0).rounded() / 100.0,
          "y": (Double(docOffset.y) * 100.0).rounded() / 100.0,
          "height": (Double(visH) * 100.0).rounded() / 100.0,
        ])
      }
    }
    isMultipleTouchEnabled = true
    pageScrollView.isMultipleTouchEnabled = true
    pageContentView.isMultipleTouchEnabled = true
    pageContentView.backgroundColor = .clear
    syncPageContainerHierarchy()

    let dismissTap = BakeDismissKeyboardTapGesture { [weak self] _ in
      self?.endEditing(true)
    }
    let backSwipe = BakeBackSwipeGuard(target: nil, action: nil)
    backSwipe.delaysTouchesEnded = false
    addGestureRecognizer(backSwipe)
    addGestureRecognizer(dismissTap)
    dismissKeyboardTap = dismissTap
    let lightDismissTap = BakeLightDismissTapGesture { [weak self] tap in
      self?.lightDismiss(at: tap.location(in: tap.view))
    }
    lightDismissTap.began = { [weak self] in
      guard let self else { return }
      self.lightDismissOpenAtStart = self.doc.flatMap { bake_doc_light_dismiss_target($0, nil) }
    }
    addGestureRecognizer(lightDismissTap)

    // A hovering pointer (iPad trackpad or mouse, Mac Catalyst): the node under it, for the
    // boundary events. A touch has no hover; the renderer enters and leaves around its press.
    let hover = UIHoverGestureRecognizer(target: hoverTarget, action: BakeNativeTargetAction.selector)
    addGestureRecognizer(hover)

    host.rootView = self
    host.isRuntimeReady = false
    host.onLoadChunk = { [weak self] chunkId in
      guard let self, let dir = self.bundleDirectory else { return nil }
      let primary = dir.appendingPathComponent(chunkId)
      if let data = try? Data(contentsOf: primary, options: .mappedIfSafe), !data.isEmpty {
        return data
      }
      if chunkId.hasSuffix(".hbc") {
        let jsFallback = dir.appendingPathComponent(String(chunkId.dropLast(4)) + ".js")
        if let data = try? Data(contentsOf: jsFallback, options: .mappedIfSafe), !data.isEmpty {
          return data
        }
      }
      return nil
    }
    host.onDispatchEventFlags = { [weak self] nodePtr, type, payload, extra in
      guard let self else { return 0 }
      guard let rt = self.runtime else {
        // Capture user interaction events arriving on the baked Frame 0 before Hermes boots,
        // immediately wake deferred Hermes startup, and replay FIFO right after adoption.
        let action = type.withCString {
          bake_pre_hermes_input(
            $0, type.utf8.count, self.pendingPreHermesEvents.count,
            self.metrics.bakedLoaded ? 1 : 0, self.holdHydration ? 1 : 0,
            (self.pendingDeferredHermes || self.pendingBundle != nil) ? 1 : 0
          )
        }
        if action == 2, let target = self.host.handlerBinding(nodePtr) {
          self.pendingPreHermesEvents.append((target, type, payload, extra))
        }
        if action != 0 && self.pendingDeferredHermes { self.startHermesIfNeeded() }
        return 0
      }
      let rawExtra: OpaquePointer? = if let extra { BakeJsiValueCodec.toRaw(extra) } else { nil }
      defer { if let rawExtra { bake_jsi_value_free(rawExtra) } }
      let rc: Int32 = type.withCString { tPtr in
        bake_jsi_dispatch_event(rt, nodePtr, tPtr, payload, rawExtra)
      }
      self.updateMotionLink()
      // Row recycling only needs a chrome sync if a commit changes layout or host views.
      if type != "bind" && type != "unbind" {
        self.schedulePostCommitChromeSync()
      }
      return rc
    }
    host.onDispatchEvent = { [weak self] nodePtr, type, payload, extra in
      _ = self?.host.onDispatchEventFlags?(nodePtr, type, payload, extra)
    }
    host.onDispatchHostEvent = { [weak self] name, payload in
      self?.sendHostEventValue(name, payload: payload)
    }
    host.onFireTimer = { [weak self] id in
      guard let self, let rt = self.runtime else { return }
      bake_jsi_fire_timer(rt, id)
    }
    host.onFireRaf = { [weak self] id, nowMs in
      guard let self, let rt = self.runtime else { return }
      bake_jsi_fire_raf(rt, id, nowMs)
    }
    host.onResolveFetch = { [weak self] reqId, status, headers, body, err in
      guard let self, let rt = self.runtime else { return }
      let rawHeaders = BakeJsiValueCodec.toRaw(headers)
      defer { bake_jsi_value_free(rawHeaders) }
      body.withCString { bPtr in
        if let err {
          err.withCString { ePtr in
            bake_jsi_settle_fetch(rt, reqId, status, rawHeaders, bPtr, ePtr)
          }
        } else {
          bake_jsi_settle_fetch(rt, reqId, status, rawHeaders, bPtr, nil)
        }
      }
      self.updateMotionLink()
    }
    host.onSettlePromise = { [weak self] reqId, ok, value, err in
      guard let self, let rt = self.runtime else { return }
      if ok {
        let rawVal = BakeJsiValueCodec.toRaw(value)
        defer { bake_jsi_value_free(rawVal) }
        bake_jsi_settle_promise(rt, reqId, 1, rawVal, nil)
      } else {
        let msg = err ?? "error"
        msg.withCString { ePtr in
          bake_jsi_settle_promise(rt, reqId, 0, nil, ePtr)
        }
      }
      self.updateMotionLink()
    }
    host.onDrainWorkerEvents = { [weak self] in
      guard let self, let rt = self.runtime else { return }
      if bake_jsi_drain_worker_events(rt) > 0 {
        self.updateMotionLink()
        self.schedulePostCommitChromeSync()
      }
    }
    host.onKeyboardCommand = { [weak self] method, args in
      guard let self else { return nil }
      switch method {
      case "dismiss":
        self.window?.endEditing(true)
        self.endEditing(true)
        self.presentedModalVC?.view.endEditing(true)
        self.presentedSheetVC?.view.endEditing(true)
        return true
      case "isVisible":
        return self.keyboardOverlap > 0.5
      case "getHeight":
        return (Double(self.keyboardOverlap) * 100.0).rounded() / 100.0
      case "setAvoidanceMode":
        let raw = (args.first as? String)?.lowercased() ?? "auto"
        self.keyboardAvoidanceMode = raw == "manual" ? "manual" : "auto"
        if self.keyboardAvoidanceMode == "manual" {
          self.handleKeyboardAvoidanceHide()
        } else if self.keyboardOverlap > 0, let responder = self.findFirstResponder(in: self.pageContentView) {
          self.avoidKeyboard(for: responder)
        }
        return true
      default:
        return nil
      }
    }
    host.onCommit = { [weak self] stats in
      guard let self else { return }
      self.screenStack?.detachPendingPage()
      var total = stats
      if let doc = self.doc {
        let settled = self.settlePendingLayoutUpdates(doc: doc)
        total.host_calls += settled.host_calls
        total.layout_ms += settled.layout_ms
      }
      self.metrics.lastLayoutMs = total.layout_ms
      self.metrics.lastHostCalls = total.host_calls
      if let doc = self.doc, !self.fitsContent {
        if bake_doc_has_modal(doc) == 0 {
          self.syncOpenSheet(doc: doc)
          if bake_doc_top_overlay_view(doc) == nil,
             (total.host_calls > 0 || total.layout_ms > 0 || self.fixedOverlayContainer != nil)
          {
            self.syncFixedScrimTopBand()
          }
        }
      }
      if total.host_calls > 0 || total.layout_ms > 0 {
        self.schedulePostCommitChromeSync()
        self.updateMotionLink()
      }
    }
    host.onRequestCommit = { [weak self] in
      self?.scheduleIntrinsicCommit()
    }
    host.onLog = { [weak self] level, msg in
      guard let self else { return }
      #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
      self.devClient?.send(BakeDevProtocol.console(level: level, text: msg))
      #endif
      if msg.hasPrefix("\u{0001}bake:dev ") { return }
      self.onJsLog?(level, msg)
      if level >= 2 && msg.hasPrefix("Uncaught ") {
        self.reportUncaughtError(msg)
      } else if level >= 2 {
        NSLog("[BakeNative] %@", msg)
      }
    }

    linkingToken = BakeNativeLinking.subscribe { [weak self] urlString in
      self?.sendEvent("url", payload: urlString)
    }

    keyboardChangeObserver = NotificationCenter.default.addObserver(
      forName: UIResponder.keyboardWillChangeFrameNotification,
      object: nil,
      queue: .main
    ) { [weak self] note in
      let kbRect = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
      let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double) ?? 0.25
      let curve = (note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? NSNumber)?.uintValue ?? 7
      MainActor.assumeIsolated {
        guard let kbRect else { return }
        self?.handleKeyboardFrameChange(kbScreenRect: kbRect, duration: duration, curve: curve)
      }
    }
    keyboardShowObserver = NotificationCenter.default.addObserver(
      forName: UIResponder.keyboardWillShowNotification,
      object: nil,
      queue: .main
    ) { [weak self] note in
      let kbRect = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
      let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double) ?? 0.25
      let curve = (note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? NSNumber)?.uintValue ?? 7
      MainActor.assumeIsolated {
        guard let kbRect else { return }
        self?.handleKeyboardFrameChange(kbScreenRect: kbRect, duration: duration, curve: curve)
      }
    }
    editingBeganObservers = [UITextField.textDidBeginEditingNotification, UITextView.textDidBeginEditingNotification].map { name in
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
        let field = note.object as? UIView
        MainActor.assumeIsolated {
          guard let self, let field, field.isDescendant(of: self) else { return }
          self.avoidKeyboard(for: field)
        }
      }
    }
    keyboardHideObserver = NotificationCenter.default.addObserver(
      forName: UIResponder.keyboardWillHideNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.handleKeyboardWillHide()
      }
    }

    let appBgObs = NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.sendVisibility("hidden")
      }
    }
    let appFgObs = NotificationCenter.default.addObserver(
      forName: UIApplication.willEnterForegroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.sendVisibility("visible")
      }
    }
    let sceneBgObs = NotificationCenter.default.addObserver(
      forName: UIScene.didEnterBackgroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] note in
      let noteObjId = (note.object as? NSObject).map(ObjectIdentifier.init)
      MainActor.assumeIsolated {
        guard let self else { return }
        if let myScene = self.window?.windowScene,
           let noteObjId,
           ObjectIdentifier(myScene) != noteObjId
        {
          return
        }
        self.sendVisibility("hidden")
      }
    }
    let sceneFgObs = NotificationCenter.default.addObserver(
      forName: UIScene.willEnterForegroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] note in
      let noteObjId = (note.object as? NSObject).map(ObjectIdentifier.init)
      MainActor.assumeIsolated {
        guard let self else { return }
        if let myScene = self.window?.windowScene,
           let noteObjId,
           ObjectIdentifier(myScene) != noteObjId
        {
          return
        }
        self.sendVisibility("visible")
      }
    }
    let appResignObs = NotificationCenter.default.addObserver(
      forName: UIApplication.willResignActiveNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.sendHostEventValue("__bakeAppState", payload: "inactive")
      }
    }
    let appActiveObs = NotificationCenter.default.addObserver(
      forName: UIApplication.didBecomeActiveNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.sendHostEventValue("__bakeAppState", payload: "active")
      }
    }
    visibilityObservers = [appBgObs, appFgObs, sceneBgObs, sceneFgObs, appResignObs, appActiveObs]

    createDocument()
  }

  /// Starts an empty document whose views go into `pageContentView`.
  private func createDocument() {
    var cb = host.makeHostCallbacks()
    let rootPtr = Unmanaged.passUnretained(pageContentView).toOpaque()
    doc = bake_doc_new(&cb, rootPtr)
    bake_doc_set_canvas_presenter(doc) { _, view, width, height, rgba in
      guard let view, let rgba else { return }
      MainActor.assumeIsolated {
        let w = Int(width), h = Int(height)
        let data = Data(bytes: rgba, count: w * h * 4)
        guard let provider = CGDataProvider(data: data as CFData),
          let image = CGImage(
            width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
            provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent
          ) else { return }
        let target = Unmanaged<UIView>.fromOpaque(view).takeUnretainedValue()
        (target as? UIImageView)?.image = UIImage(cgImage: image)
      }
    }
    if let doc {
      bake_doc_set_external_chrome(doc, fitsContent ? 0 : 1, fitsContent ? 0 : 1)
      host.installStyledTextCallbacks(doc: doc)
    }
    host.docPtr = doc
    syncEnvironment()
  }

  private func syncPostCommitChrome() {
    host.syncCssExtras(doc: doc)
    if (pageContentView.superview === pageScrollView) != usesPageScrollView {
      syncPageContainerHierarchy()
    }
    screenStack?.mount()
    updateContentHeightIfNeeded()
    layoutPinnedTabBarIfNeeded()
    syncOverlayBackdrop()
    syncSystemBarsToPageBackground()
    syncHeaderChromeIfNeeded()
    host.refreshBackdropBlurs(in: self)
    updateMotionLink()
  }

  @discardableResult
  private func settlePendingLayoutUpdates(doc: OpaquePointer, maxPasses: Int = 3) -> bake_commit_stats {
    var total = bake_commit_stats()
    guard !isSettlingLayoutUpdates else { return total }
    isSettlingLayoutUpdates = true
    defer { isSettlingLayoutUpdates = false }
    for _ in 0..<maxPasses {
      let flushedLayout = host.flushPendingLayoutUpdates()
      if flushedLayout {
        var pass = bake_commit_stats()
        bake_doc_commit_current(doc, &pass)
        total.nodes_visited += pass.nodes_visited
        total.host_calls += pass.host_calls
        total.layout_ms += pass.layout_ms
      }
      let flushedLists = host.flushPendingListUpdates()
      if !flushedLayout && !flushedLists {
        break
      }
    }
    _ = host.flushPendingListUpdates()
    host.syncDynamicListSlotsAfterCommit()
    return total
  }

  private func scheduleIntrinsicCommit() {
    guard !intrinsicCommitScheduled else { return }
    intrinsicCommitScheduled = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.intrinsicCommitScheduled = false
      guard let doc = self.doc, self.viewportSize.width > 0, self.viewportSize.height > 0 else { return }
      let settled = self.settlePendingLayoutUpdates(doc: doc)
      guard settled.host_calls > 0 || settled.layout_ms > 0 else { return }
      self.metrics.lastLayoutMs = settled.layout_ms
      self.metrics.lastHostCalls = settled.host_calls
      self.syncPostCommitChrome()
    }
  }

  /// Registers a synchronous per-root native module callable as `native.<name>.<method>(...args)`.
  /// Returning `nil` falls through to an async handler registered under the same module name (if any),
  /// or returns `null` otherwise. Throwing raises a synchronous JS Error.
  public func registerModule(_ name: String, handler: @escaping @MainActor (String, [Any]) throws -> Any?) {
    host.registerModule(name, handler: handler)
  }

  /// Registers an asynchronous per-root native module returning a JS Promise settled via `bake_jsi_settle_promise`.
  public func registerAsyncModule(
    _ name: String,
    handler: @escaping @MainActor (String, [Any], @escaping @MainActor (Result<Any?, Error>) -> Void) -> Void
  ) {
    host.registerAsyncModule(name, handler: handler)
  }

  /// Registers readonly constant properties exposed on `native.<name>.<prop>`.
  public func registerModuleConstants(_ name: String, constants: [String: Any]) {
    host.registerModuleConstants(name, constants: constants)
  }

  /// Dispatches a host event (`host.on(name, cb)` in JS) with a native Swift payload (zero JSON across JSI).
  public func sendEvent(_ name: String, payload: Any? = nil) {
    sendHostEventValue(name, payload: payload)
  }

  private func sendHostEventValue(_ name: String, payload: Any?) {
    guard let rt = runtime else {
      pendingHostEvents.append((name, payload))
      return
    }
    let rawPayload = BakeJsiValueCodec.toRaw(payload)
    defer { bake_jsi_value_free(rawPayload) }
    name.withCString { nPtr in
      bake_jsi_dispatch_host_event(rt, nPtr, rawPayload)
    }
    updateMotionLink()
  }

  /// Loads a Signal Engine bundle directory containing `app.hbc` (or `app.js`), optional
  /// `manifest.json` + `frames/<screen>.baked` / `frame.baked`, optional `app.css`, and optional
  /// `assets/` + `fonts/` subdirectories.
  public func loadBundle(
    at directory: URL,
    initialSize: CGSize? = nil,
    deferHermes: Bool = true
  ) {
    loadBundle(at: directory, screen: nil, initialSize: initialSize, deferHermes: deferHermes)
  }

  /// Loads a Signal Engine bundle directory with an explicit launch `screen` override and optional
  /// structured frame-0 `params` dictionary (filling `bakedParam(...)` slots before Hermes starts).
  /// Resolves `explicit -> manifest.screenRules (native KV) -> manifest.defaultScreen` fail-closed
  /// through `bake-core` so an unknown/missing screen never paints another screen's baked frame.
  public func loadBundle(
    at directory: URL,
    screen: String?,
    params: [String: String]? = nil,
    initialSize: CGSize? = nil,
    deferHermes: Bool = true
  ) {
    bundleDirectory = directory
    host.bundleDirectory = directory
    bundleScreen = screen
    bundleParams = params
    let storageKey = "bakenative.screenGroup.\(directory.lastPathComponent)"
    screenGroupDefaultsKey = storageKey
    host.onSetScreenGroup = { group in
      if let group, !group.isEmpty {
        UserDefaults.standard.set(group, forKey: storageKey)
      } else {
        UserDefaults.standard.removeObject(forKey: storageKey)
      }
    }

    let hbcURL = directory.appendingPathComponent("app.hbc")
    let jsURL = directory.appendingPathComponent("app.js")
    let bundleData = (try? Data(contentsOf: hbcURL, options: .mappedIfSafe))
      ?? (try? Data(contentsOf: jsURL, options: .mappedIfSafe))
    guard let bundleData else { return }

    let manifestData = try? Data(contentsOf: directory.appendingPathComponent("manifest.json"))
    let savedGroup = UserDefaults.standard.string(forKey: storageKey)
    let rawParamsJson = Self.encodeScreenParamsJson(params)
    let resolved = Self.resolveScreenFromManifest(
      manifestData: manifestData,
      explicitScreen: screen,
      savedGroup: savedGroup,
      explicitParamsJson: rawParamsJson
    )
    resolvedScreen = resolved.screen
    resolvedScreenGroup = resolved.group
    resolvedScreenParamsJson = resolved.paramsJson
    if resolved.ok {
      startPrefetchesForManifest(
        manifestData: manifestData,
        resolvedScreen: resolved.screen,
        resolvedParamsJson: resolved.paramsJson
      )
    } else {
      host.cancelPrefetchesIfLoaded()
      metrics.prefetchesStarted = 0
      metrics.prefetchesClaimed = 0
    }

    var bakedData: Data? = nil
    var bakedFile = ""
    if let relPath = resolved.frameRelPath {
      let resolvedURL = directory.appendingPathComponent(relPath)
      bakedData = try? Data(contentsOf: resolvedURL, options: .mappedIfSafe)
      bakedFile = relPath
      if bakedData == nil && manifestData == nil && screen == nil && relPath == "frame.baked" {
        let appBakedURL = directory.appendingPathComponent("app.baked")
        bakedData = try? Data(contentsOf: appBakedURL, options: .mappedIfSafe)
        bakedFile = "app.baked"
      }
    }
    metrics.bakedFrameFile = bakedData == nil ? "" : bakedFile

    loadBundle(baked: bakedData, bundle: bundleData, initialSize: initialSize, deferHermes: deferHermes)
  }

  private func startPrefetchesForManifest(
    manifestData: Data?,
    resolvedScreen: String?,
    resolvedParamsJson: String?
  ) {
    host.cancelPrefetchesIfLoaded()
    metrics.prefetchesStarted = 0
    metrics.prefetchesClaimed = 0
    guard let manifestData, !manifestData.isEmpty else { return }

    let keysPtr: UnsafeMutablePointer<CChar>? = manifestData.withUnsafeBytes { raw in
      guard let ptr = raw.baseAddress?.assumingMemoryBound(to: CChar.self) else { return nil }
      return Self.withOptionalCString(resolvedScreen) { scrPtr in
        bake_prefetch_input_keys_json(ptr, raw.count, scrPtr)
      }
    }
    guard let keysPtr else { return }
    let keysJson = String(cString: keysPtr)
    bake_core_string_free(keysPtr)

    guard let keysData = keysJson.data(using: .utf8),
          let keysObj = (try? JSONSerialization.jsonObject(with: keysData)) as? [String: Any]
    else { return }

    var propsDict: [String: String] = [:]
    if let propKeys = keysObj["props"] as? [String], let props = initialProps {
      for path in propKeys where !path.isEmpty {
        if let scalar = Self.readNestedPropScalar(props, dottedPath: path) {
          propsDict[path] = scalar
        }
      }
    }
    var storageDict: [String: String] = [:]
    if let storageKeys = keysObj["storage"] as? [String] {
      for key in storageKeys where !key.isEmpty {
        if let scalar = host.readStorageScalar(key: key) {
          storageDict[key] = scalar
        }
      }
    }

    let propsJson = Self.encodeScreenParamsJson(propsDict)
    let storageJson = Self.encodeScreenParamsJson(storageDict)
    let allowHttp: UInt8 = allowHttpPrefetch ? 1 : 0

    let resolvedPtr: UnsafeMutablePointer<CChar>? = manifestData.withUnsafeBytes { raw in
      guard let ptr = raw.baseAddress?.assumingMemoryBound(to: CChar.self) else { return nil }
      return Self.withOptionalCString(resolvedScreen) { scrPtr in
        Self.withOptionalCString(resolvedParamsJson) { paramsPtr in
          Self.withOptionalCString(propsJson) { propsPtr in
            Self.withOptionalCString(storageJson) { storagePtr in
              bake_resolve_prefetches_json(
                ptr,
                raw.count,
                scrPtr,
                paramsPtr,
                propsPtr,
                storagePtr,
                allowHttp
              )
            }
          }
        }
      }
    }
    guard let resolvedPtr else { return }
    let resolvedJson = String(cString: resolvedPtr)
    bake_core_string_free(resolvedPtr)

    host.prefetchStore.onClaimed = { [weak self] count in
      guard let self else { return }
      self.metrics.prefetchesClaimed = count
      self.onMetricsUpdated?(self.metrics)
    }
    host.prefetchStore.onPersistStorage = { [weak self] key, val in
      self?.host.writeStorageScalar(key: key, value: val)
    }
    host.prefetchStore.startFromResolvedJson(
      resolvedJson,
      allowHttp: allowHttpPrefetch,
      onPrepareRequest: onPrepareRequest,
      onPrepare: onPreparePrefetch
    )
    metrics.prefetchesStarted = host.prefetchStore.startedCount
    metrics.prefetchesClaimed = host.prefetchStore.claimedCount
  }

  private static func readNestedPropScalar(_ root: [String: Any], dottedPath: String) -> String? {
    let parts = dottedPath.split(separator: ".").map(String.init)
    var cur: Any? = root
    for p in parts {
      guard let dict = cur as? [String: Any] else { return nil }
      cur = dict[p]
    }
    if let s = cur as? String { return s }
    if let n = cur as? NSNumber {
      if CFGetTypeID(n) == CFBooleanGetTypeID() {
        return n.boolValue ? "true" : "false"
      }
      let d = n.doubleValue
      if d.isFinite && d.truncatingRemainder(dividingBy: 1) == 0 && d >= Double(Int64.min) && d <= Double(Int64.max) {
        return String(Int64(d))
      }
      return n.stringValue
    }
    if let b = cur as? Bool { return b ? "true" : "false" }
    return nil
  }

  private static func encodeScreenParamsJson(_ params: [String: String]?) -> String? {
    guard let params, !params.isEmpty else { return nil }
    let clean = params.filter { !$0.key.isEmpty }
    guard !clean.isEmpty,
          let data = try? JSONSerialization.data(withJSONObject: clean, options: [.sortedKeys]),
          let json = String(data: data, encoding: .utf8)
    else { return nil }
    return json
  }

  private static func resolveScreenFromManifest(
    manifestData: Data?,
    explicitScreen: String?,
    savedGroup: String?,
    explicitParamsJson: String?
  ) -> (ok: Bool, screen: String?, group: String?, frameRelPath: String?, paramsJson: String?) {
    var screenBuf = [CChar](repeating: 0, count: 256)
    var groupBuf = [CChar](repeating: 0, count: 256)
    var frameBuf = [CChar](repeating: 0, count: 512)
    var paramsBuf = [CChar](repeating: 0, count: 16384)

    let rc: Int32 = withOptionalCString(explicitScreen) { expPtr in
      withOptionalCString(savedGroup) { grpPtr in
        withOptionalCString(explicitParamsJson) { paramsPtr in
          if let manifestData, !manifestData.isEmpty {
            return manifestData.withUnsafeBytes { raw -> Int32 in
              let ptr = raw.baseAddress?.assumingMemoryBound(to: CChar.self)
              return bake_resolve_screen(
                ptr,
                raw.count,
                expPtr,
                grpPtr,
                paramsPtr,
                &screenBuf,
                screenBuf.count,
                &groupBuf,
                groupBuf.count,
                &frameBuf,
                frameBuf.count,
                &paramsBuf,
                paramsBuf.count
              )
            }
          }
          return bake_resolve_screen(
            nil,
            0,
            expPtr,
            grpPtr,
            paramsPtr,
            &screenBuf,
            screenBuf.count,
            &groupBuf,
            groupBuf.count,
            &frameBuf,
            frameBuf.count,
            &paramsBuf,
            paramsBuf.count
          )
        }
      }
    }

    let screenStr = String(cString: screenBuf)
    let groupStr = String(cString: groupBuf)
    let frameStr = String(cString: frameBuf)
    let paramsStr = String(cString: paramsBuf)
    return (
      ok: rc == 0,
      screen: (rc == 0 && !screenStr.isEmpty) ? screenStr : nil,
      group: !groupStr.isEmpty ? groupStr : nil,
      frameRelPath: (rc == 0 && !frameStr.isEmpty) ? frameStr : nil,
      paramsJson: (rc == 0 && !paramsStr.isEmpty) ? paramsStr : nil
    )
  }

  private static func withOptionalCString<R>(
    _ value: String?,
    _ body: (UnsafePointer<CChar>?) -> R
  ) -> R {
    if let value {
      return value.withCString { body($0) }
    }
    return body(nil)
  }

  /// Loads a Signal Engine bundle from explicit `app.hbc` and optional `frame.baked` file URLs.
  public func loadBundle(
    hbcURL: URL,
    bakedURL: URL? = nil,
    initialSize: CGSize? = nil,
    deferHermes: Bool = true
  ) {
    let dir = hbcURL.deletingLastPathComponent()
    bundleDirectory = dir
    host.bundleDirectory = dir
    BakeResourceLoader.registerBundleFonts(in: dir)

    guard let bundleData = try? Data(contentsOf: hbcURL, options: .mappedIfSafe) else { return }
    let bakedData = bakedURL.flatMap { try? Data(contentsOf: $0, options: .mappedIfSafe) }
    loadBundle(baked: bakedData, bundle: bundleData, initialSize: initialSize, deferHermes: deferHermes)
  }

  public func loadBundle(
    baked: Data?,
    bundle: Data,
    initialSize: CGSize? = nil,
    deferHermes: Bool = true
  ) {
    guard let doc else { return }
    pendingPreHermesEvents.removeAll()
    bundleInitialSize = initialSize
    #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
    connectDevServerFromEnvironmentIfNeeded()
    #endif
    let extHeader: UInt8 = (!fitsContent && !isContainerMounted && nearestViewController()?.navigationController != nil) ? 1 : 0
    let extTabBar: UInt8 = fitsContent ? 0 : 1
    bake_doc_set_external_chrome(doc, extHeader, extTabBar)
    syncEnvironment()
    if let dir = bundleDirectory {
      host.bundleDirectory = dir
      BakeResourceLoader.registerBundleFonts(in: dir)
    }

    let fallbackSize = CGSize(width: 390, height: 844)
    let rawSize = initialSize ?? (bounds.size.width > 0 ? bounds.size : fallbackSize)
    let effInsets = effectiveLayoutSafeInsets()
    appliedLayoutSafeInsets = effInsets
    var sz = CGSize(
      width: max(0, rawSize.width - effInsets.left - effInsets.right),
      height: max(0, rawSize.height - effInsets.top - effInsets.bottom)
    )
    if sz.width <= 0 { sz.width = rawSize.width }
    if sz.height <= 0 { sz.height = rawSize.height }
    if fitsContent && sz.height <= 2 {
      sz.height = max(UIScreen.main.bounds.height, 844)
    }
    _ = syncEffectiveCssSafeInsets()
    viewportSize = sz
    bake_doc_set_viewport(doc, Float(sz.width), Float(sz.height))
    pendingBundle = bundle

    #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
    // With a dev server, app.css is the sheet a `css` frame replaces: it goes in first, and a
    // baked frame's own copy of it then adds nothing.
    if devClient != nil { loadBundleStylesheetIfNeeded() }
    #endif

    var bakedRc: Int32 = -1
    if let baked {
      let expectedId: UInt64 = bundle.withUnsafeBytes { raw -> UInt64 in
        guard let ptr = raw.baseAddress?.assumingMemoryBound(to: UInt8.self), raw.count >= 20 else { return 0 }
        return bake_compute_hbc_identity(ptr, raw.count)
      }
      bakedRc = baked.withUnsafeBytes { raw -> Int32 in
        guard let ptr = raw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return BAKE_BAKED_ERR_NULL_ARG }
        if let paramsJson = resolvedScreenParamsJson, !paramsJson.isEmpty {
          let pData = Data(paramsJson.utf8)
          return pData.withUnsafeBytes { pRaw -> Int32 in
            let pPtr = pRaw.baseAddress?.assumingMemoryBound(to: CChar.self)
            return bake_doc_load_baked_checked_with_params(doc, ptr, raw.count, expectedId, pPtr, pRaw.count)
          }
        }
        return bake_doc_load_baked_checked(doc, ptr, raw.count, expectedId)
      }
    }

    if bakedRc == BAKE_BAKED_OK {
      metrics.bakedLoaded = true
      let t0 = CFAbsoluteTimeGetCurrent()
      var stats = bake_commit_stats()
      bake_doc_commit(doc, Float(sz.width), Float(sz.height), &stats)
      let settled = settlePendingLayoutUpdates(doc: doc)
      metrics.firstCommitMs = (CFAbsoluteTimeGetCurrent() - t0) * 1000.0
      metrics.viewsBeforeHermes = host.viewsCreated
      metrics.lastLayoutMs = stats.layout_ms + settled.layout_ms
      metrics.lastHostCalls = stats.host_calls + settled.host_calls
      syncPostCommitChrome()
      if holdHydration {
        pendingDeferredHermes = false
        #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
        noteDevShown(phase: "baked")
        #endif
      } else if deferHermes {
        pendingDeferredHermes = true
        if window != nil && bounds.width > 0 {
          scheduleHermesAfterFirstFrame()
        } else {
          // Fallback for headless tests where the view is never attached to a UIWindow.
          let fallback = DispatchWorkItem { [weak self] in
            self?.startHermesIfNeeded()
          }
          deferredHermesFallback = fallback
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: fallback)
        }
      } else {
        startHermesIfNeeded()
      }
    } else {
      loadBundleStylesheetIfNeeded()
      startHermesIfNeeded()
    }
  }

  private func loadBundleStylesheetIfNeeded() {
    guard !cssAutoLoaded, let doc, let dir = bundleDirectory else { return }
    let cssURL = dir.appendingPathComponent("app.css")
    guard let cssData = try? Data(contentsOf: cssURL), !cssData.isEmpty else { return }
    cssAutoLoaded = true
    // Keyed, so a dev `css` frame for `app.css` replaces it where it stands in the cascade.
    _ = cssData.withUnsafeBytes { raw -> Int32 in
      guard let base = raw.baseAddress?.assumingMemoryBound(to: CChar.self) else { return -1 }
      return "app.css".withCString { key in
        bake_doc_set_stylesheet(doc, key, strlen(key), base, raw.count)
      }
    }
  }

  private func scheduleHermesAfterFirstFrame() {
    guard pendingDeferredHermes, !hermesStarted, window != nil, bounds.width > 0 else { return }
    pendingDeferredHermes = false
    deferredHermesFallback?.cancel()
    deferredHermesFallback = nil
    // Wait for the next display vsync after Frame 0 layout so CoreAnimation
    // commits and presents the baked screen before Hermes boots and adopts it.
    let link = BakeNativeDisplayLink(highRefreshRate: false) { [weak self] _ in
      guard let self else { return }
      self.deferredHermesDisplayLink?.invalidate()
      self.deferredHermesDisplayLink = nil
      if BakeImageView.activeEagerDecodes > 0 {
        let safety = DispatchWorkItem { [weak self] in
          self?.startHermesIfNeeded()
        }
        self.deferredHermesFallback = safety
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.04, execute: safety)
        BakeImageView.whenEagerDecodesIdle { [weak self] in
          DispatchQueue.main.async {
            self?.startHermesIfNeeded()
          }
        }
      } else {
        self.startHermesIfNeeded()
      }
    }
    deferredHermesDisplayLink = link
    link.add(to: .main, forMode: .common)
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    invalidateSystemBarCache()
    if window != nil {
      if let vc = hostViewController(),
         !vc.isMovingFromParent,
         !vc.isBeingDismissed,
         (vc.navigationController == nil || vc.navigationController?.topViewController === vc)
      {
        chromeSyncSuspended = false
      }
      BakeReadyQueue.shared.drain()
      handleEnvironmentFontScaleChange()
      updateSafeAreaAndLayoutIfNeeded()
      if bounds.width > 0 && pendingDeferredHermes {
        scheduleHermesAfterFirstFrame()
      }
      schedulePostCommitChromeSync()
    } else {
      restoreSavedSystemChrome()
    }
  }

  public func startHermesIfNeeded() {
    pendingDeferredHermes = false
    deferredHermesFallback?.cancel()
    deferredHermesFallback = nil
    deferredHermesDisplayLink?.invalidate()
    deferredHermesDisplayLink = nil
    guard !hermesStarted, let doc, let bundle = pendingBundle else { return }
    hermesStarted = true
    pendingBundle = nil

    if !metrics.bakedLoaded {
      loadBundleStylesheetIfNeeded()
    }

    let viewsBefore = host.viewsCreated
    #if DEBUG
    let framesBefore = metrics.bakedLoaded ? pageViewFrames() : []
    #endif
    let liveNodes = Int(bake_doc_live_node_count(doc))
    metrics.adoptedNodes = max(0, liveNodes - 1)

    let scale = Float(window?.screen.scale ?? UIScreen.main.scale)
    host.textScale = CGFloat(scale)
    var jsiEnv = host.makeJsiEnv()

    let t0 = CFAbsoluteTimeGetCurrent()
    let rt = bake_jsi_runtime_new(
      doc,
      &jsiEnv,
      Float(viewportSize.width),
      Float(jsViewportHeight(for: viewportSize.height)),
      scale
    )
    let t1 = CFAbsoluteTimeGetCurrent()
    runtime = rt

    var errBuf = [CChar](repeating: 0, count: 1024)
    if let rt {
      if let activeScreen = resolvedScreen, !activeScreen.isEmpty {
        activeScreen.withCString { sPtr in
          bake_jsi_set_screen(rt, sPtr)
        }
      }
      if let activeGroup = resolvedScreenGroup, !activeGroup.isEmpty {
        activeGroup.withCString { gPtr in
          bake_jsi_set_screen_group(rt, gPtr)
        }
      }
      if let paramsJson = resolvedScreenParamsJson, !paramsJson.isEmpty,
         let paramsData = paramsJson.data(using: .utf8),
         let paramsDict = (try? JSONSerialization.jsonObject(with: paramsData)) as? [String: Any] {
        let rawParams = BakeJsiValueCodec.toRaw(paramsDict)
        defer { bake_jsi_value_free(rawParams) }
        bake_jsi_set_screen_params(rt, rawParams)
      }
      injectBootstrapPrelude(rt: rt)
      let evaluated = bundle.withUnsafeBytes { raw -> Int32 in
        guard let ptr = raw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return -1 }
        return "app.hbc".withCString { urlPtr in
          bake_jsi_eval_bundle(rt, ptr, raw.count, urlPtr, &errBuf, errBuf.count)
        }
      }
      if evaluated != 0 {
        let thrown = String(cString: errBuf)
        let msg = "Uncaught " + (thrown.isEmpty ? "error while the bundle ran" : thrown)
        #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
        self.devClient?.send(BakeDevProtocol.console(level: 2, text: msg))
        #endif
        reportUncaughtError(msg)
      }
      _ = settlePendingLayoutUpdates(doc: doc)
    }
    let t2 = CFAbsoluteTimeGetCurrent()

    metrics.hermesCreateMs = (t1 - t0) * 1000.0
    metrics.evalMs = (t2 - t1) * 1000.0
    metrics.viewsCreatedOnAdopt = host.viewsCreated - viewsBefore
    metrics.prefetchesStarted = host.prefetchStartedCount
    metrics.prefetchesClaimed = host.prefetchClaimedCount
    host.schedulePrefetchGraceCleanupIfLoaded(after: 3.0)
    #if DEBUG
    if metrics.bakedLoaded {
      metrics.firstCommitShift = Double(framesBefore.reduce(CGFloat(0)) { shift, entry in
        let v = entry.view
        guard v.isDescendant(of: self) else { return shift }
        let now = v.convert(v.bounds, to: self)
        let b = entry.frame
        return max(shift, abs(now.minX - b.minX), abs(now.minY - b.minY), abs(now.maxX - b.maxX), abs(now.maxY - b.maxY))
      })
    }
    #endif

    if !pendingHostEvents.isEmpty {
      let queued = pendingHostEvents
      pendingHostEvents.removeAll()
      for (name, payload) in queued {
        sendHostEventValue(name, payload: payload)
      }
    }
    host.flushPendingCustomEvents()

    if !pendingPreHermesEvents.isEmpty {
      let queued = pendingPreHermesEvents
      pendingPreHermesEvents.removeAll()
      // Recheck after every dispatch. A previous tap may have changed the screen.
      for (target, type, payload, extra) in queued {
        guard runtime != nil, host.handlerBinding(target.node) === target else { continue }
        _ = host.onDispatchEventFlags?(target.node, type, payload, extra)
      }
    }

    let isBackground = (window?.windowScene?.activationState == .background)
      || (UIApplication.shared.applicationState == .background)
    if isBackground {
      sendVisibility("hidden")
    }
    emitVisualViewportIfChanged()

    syncPostCommitChrome()
    notifyJsViewportChange()
    #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
    noteDevShown(phase: "hydrated")
    #endif
    onHydrated?(metrics)
  }

  private func invalidateSystemBarCache() {
    lastSystemBarBgArgb = 0
    lastSystemBarBg = nil
    lastSystemBarIsDark = nil
    systemBarSyncedWithVC = false
  }

  private func schedulePostCommitChromeSync() {
    guard !chromeSyncScheduled else { return }
    chromeSyncScheduled = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.chromeSyncScheduled = false
      self.syncPostCommitChrome()
    }
  }

  /// The nearest node with pointer handlers last reported under the hovering pointer.
  private var hoverPointerNode: OpaquePointer?
  private lazy var hoverTarget = BakeNativeTargetAction { [weak self] sender in
    if let g = sender as? UIHoverGestureRecognizer { self?.handleHover(g) }
  }

  /// Reports the nearest node with pointer handlers under the hovering pointer as `pointerover`
  /// when it changes (nil: over none, or the pointer left), then a `pointermove` to it, as the
  /// desktop host does for the mouse. A touch's press view is found the same way (`hitTest`).
  private func handleHover(_ g: UIHoverGestureRecognizer) {
    guard let rt = runtime else { return }
    let pt = g.location(in: self)
    var over: OpaquePointer?
    if g.state == .began || g.state == .changed,
       let v = BakePointerRecognizer.pointerView(over: hitTest(pt, with: nil), root: self) {
      over = host.findNode(for: v)
    }
    let origin = pageViewportOrigin
    let scroll = pageScrollOffset
    let cx = Double(pt.x - origin.x)
    let cy = Double(pt.y - origin.y)
    let payload: [String: Any] = [
      "pointerId": 1,
      "clientX": cx,
      "clientY": cy,
      "pageX": cx + Double(scroll.x),
      "pageY": cy + Double(scroll.y),
      "buttons": 0,
      "pointerType": "mouse",
      "timeStamp": ProcessInfo.processInfo.systemUptime * 1000.0,
    ]
    let rawExtra = BakeJsiValueCodec.toRaw(payload)
    defer { bake_jsi_value_free(rawExtra) }
    var sent = false
    if over != hoverPointerNode {
      hoverPointerNode = over
      "pointerover".withCString { t in _ = bake_jsi_dispatch_event(rt, over, t, 0, rawExtra) }
      sent = true
    }
    if let over {
      "pointermove".withCString { t in _ = bake_jsi_dispatch_event(rt, over, t, 0, rawExtra) }
      sent = true
    }
    if sent {
      updateMotionLink()
      schedulePostCommitChromeSync()
    }
  }

  private func notifyJsViewportChange() {
    guard let rt = runtime, viewportSize.width > 0, viewportSize.height > 0 else { return }
    "resize".withCString { tPtr in
      _ = bake_jsi_dispatch_event(rt, nil, tPtr, 0, nil)
    }
    updateMotionLink()
    schedulePostCommitChromeSync()
  }

  /// Injects `globalThis.__bakeInitialProps` and tightens `globalThis.native` so `hasNative(name)`
  /// reflects the actual built-in + per-root registered modules and readonly module constants.
  private func injectBootstrapPrelude(rt: OpaquePointer) {
    if let props = initialProps {
      let rawProps = BakeJsiValueCodec.toRaw(props)
      defer { bake_jsi_value_free(rawProps) }
      "__bakeInitialProps".withCString { namePtr in
        bake_jsi_set_global(rt, namePtr, rawProps)
      }
    }

    let rawModNames = BakeJsiValueCodec.toRaw(host.registeredModuleNames)
    defer { bake_jsi_value_free(rawModNames) }
    "__bnAllowedModules".withCString { namePtr in
      bake_jsi_set_global(rt, namePtr, rawModNames)
    }

    let rawConsts = BakeJsiValueCodec.toRaw(host.allModuleConstants)
    defer { bake_jsi_value_free(rawConsts) }
    "__bnModuleConstants".withCString { namePtr in
      bake_jsi_set_global(rt, namePtr, rawConsts)
    }

    let script = """
      (function() {
        var allowed = Object.create(null);
        var names = globalThis.__bnAllowedModules || [];
        var consts = globalThis.__bnModuleConstants || {};
        delete globalThis.__bnAllowedModules;
        delete globalThis.__bnModuleConstants;
        for (var i = 0; i < names.length; i++) allowed[names[i]] = true;
        var asyncModules = {
          Clipboard: { writeText: 1, setString: 1, readText: 1, getString: 1 },
          Linking: { getInitialURL: 1, canOpenURL: 1, openURL: 1, openSettings: 1 },
          Share: { share: 1 },
          Storage: { get: 1, getItem: 1, set: 1, setItem: 1, remove: 1, removeItem: 1 },
          Platform: { delay: 1 },
          BakeDialogs: { alert: 1, confirm: 1, prompt: 1, showAlert: 1 }
        };
        var viewsProxy = globalThis.native && globalThis.native.$views ? globalThis.native.$views : {};
        var modCache = Object.create(null);
        globalThis.native = new Proxy({ $views: viewsProxy }, {
          get: function(target, modName) {
            if (modName === '$views') return target.$views;
            if (typeof modName !== 'string' || !allowed[modName]) return undefined;
            if (!modCache[modName]) {
              var modConsts = consts[modName] || null;
              var modAsync = asyncModules[modName] || null;
              modCache[modName] = new Proxy({}, {
                get: function(__, methodName) {
                  if (typeof methodName !== 'string') return undefined;
                  if (modConsts && Object.prototype.hasOwnProperty.call(modConsts, methodName)) {
                    return modConsts[methodName];
                  }
                  var isAsync = !!(modAsync && modAsync[methodName]);
                  return function() {
                    var args = Array.prototype.slice.call(arguments);
                    if (isAsync) {
                      try {
                        return Promise.resolve(__bn.invokeModule(modName, methodName, args));
                      } catch (err) {
                        return Promise.reject(err);
                      }
                    }
                    return __bn.invokeModule(modName, methodName, args);
                  };
                },
                has: function(__, key) {
                  return typeof key === 'string';
                }
              });
            }
            return modCache[modName];
          },
          has: function(_, key) {
            return key === '$views' || (typeof key === 'string' && !!allowed[key]);
          },
          ownKeys: function() {
            return Object.keys(allowed);
          },
          getOwnPropertyDescriptor: function(_, key) {
            if (typeof key === 'string' && allowed[key]) {
              return { enumerable: true, configurable: true, value: true };
            }
            return undefined;
          }
        });
      })();
      """

    var errBuf = [CChar](repeating: 0, count: 512)
    let data = Data(script.utf8)
    _ = data.withUnsafeBytes { raw -> Int32 in
      guard let ptr = raw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return -1 }
      return "bake_ios_prelude.js".withCString { urlPtr in
        bake_jsi_eval_bundle(rt, ptr, raw.count, urlPtr, &errBuf, errBuf.count)
      }
    }
  }

  /// Logs an uncaught JS error, hands it to `onUncaughtError` and, with `showsUncaughtErrors`,
  /// shows it over the page.
  private func reportUncaughtError(_ message: String) {
    NSLog("[BakeNative] %@", message)
    onUncaughtError?(message)
    #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
    // When connected to `bake dev`, `dev-overlay.js` renders the interactive source-mapped modal;
    // keep the legacy red UILabel hidden so it does not linger beneath a dismissed modal.
    if devClient != nil { return }
    #endif
    guard showsUncaughtErrors else { return }
    uncaughtErrors.append(message)
    let panel = uncaughtErrorPanel ?? {
      let label = UILabel()
      label.accessibilityIdentifier = "bake-uncaught-error"
      label.numberOfLines = 14
      label.lineBreakMode = .byTruncatingTail
      label.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
      label.textColor = .white
      label.backgroundColor = UIColor(red: 0.72, green: 0.11, blue: 0.11, alpha: 0.94)
      label.isUserInteractionEnabled = false
      uncaughtErrorPanel = label
      return label
    }()
    let more = uncaughtErrors.count > 1 ? "\n(+\(uncaughtErrors.count - 1) more)" : ""
    panel.text = uncaughtErrors[0] + more
    if panel.superview !== self { addSubview(panel) }
    bringSubviewToFront(panel)
    layoutUncaughtErrorPanel()
  }

  private func layoutUncaughtErrorPanel() {
    guard let panel = uncaughtErrorPanel, panel.superview === self else { return }
    let inset = safeAreaInsets
    let width = max(0, bounds.width - 16 - inset.left - inset.right)
    let fit = panel.sizeThatFits(CGSize(width: width - 16, height: .greatestFiniteMagnitude))
    panel.frame = CGRect(x: 8 + inset.left, y: max(8, inset.top), width: width, height: min(fit.height + 16, bounds.height / 2))
  }

  public override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    updateSafeAreaAndLayoutIfNeeded()
  }

  public func setSafeAreaInsets(_ insets: UIEdgeInsets) {
    hasExplicitSafeAreaInsets = true
    guard let doc else { return }
    lastReportedCssSafeInsets = insets
    bake_doc_set_root_insets(doc, Float(insets.top), Float(insets.right), Float(insets.bottom), Float(insets.left))
    if viewportSize.width > 0 && viewportSize.height > 0 {
      var stats = bake_commit_stats()
      bake_doc_commit(doc, Float(viewportSize.width), Float(viewportSize.height), &stats)
      _ = settlePendingLayoutUpdates(doc: doc)
      syncPostCommitChrome()
    }
  }

  public func trimMemory() {
    if let doc { _ = bake_doc_drain_release_queue(doc) }
  }

  /// The host's actual interface style (ignoring our own per-VC `.dark` chrome override so
  /// CSS `prefers-color-scheme` never flips on a light-mode device, and adaptive pages still
  /// observe system dark -> light transitions).
  private func environmentUserInterfaceStyle() -> UIUserInterfaceStyle {
    if let saved = savedSystemChrome, saved.didMutateOverrideUserInterfaceStyle {
      if saved.overrideUserInterfaceStyle != .unspecified {
        return saved.overrideUserInterfaceStyle
      }
      if let parentStyle = saved.viewController?.parent?.traitCollection.userInterfaceStyle,
         parentStyle != .unspecified
      {
        return parentStyle
      }
      if let windowStyle = (window ?? saved.viewController?.viewIfLoaded?.window)?.traitCollection.userInterfaceStyle,
         windowStyle != .unspecified
      {
        return windowStyle
      }
    }
    return traitCollection.userInterfaceStyle
  }

  private func registerWindowTraitObserverIfNeeded() {
    guard #available(iOS 17.0, *) else { return }
    guard let win = window ?? savedSystemChrome?.viewController?.viewIfLoaded?.window else { return }
    if observedTraitWindow === win && windowTraitObservation != nil { return }
    unregisterWindowTraitObserver()
    observedTraitWindow = win
    windowTraitObservation = win.registerForTraitChanges(
      [UITraitUserInterfaceStyle.self, UITraitPreferredContentSizeCategory.self]
    ) { [weak self] (_: UIWindow, _) in
      MainActor.assumeIsolated {
        self?.handleEnvironmentColorAppearanceChange()
        self?.handleEnvironmentFontScaleChange()
      }
    }
  }

  private func unregisterWindowTraitObserver() {
    if #available(iOS 17.0, *),
       let win = observedTraitWindow,
       let token = windowTraitObservation as? UITraitChangeRegistration
    {
      win.unregisterForTraitChanges(token)
    }
    windowTraitObservation = nil
    observedTraitWindow = nil
  }

  private func handleEnvironmentColorAppearanceChange() {
    let newDark: UInt8 = environmentUserInterfaceStyle() == .dark ? 1 : 0
    guard lastEnvDark != newDark else { return }
    invalidateSystemBarCache()
    syncEnvironment()
    if let doc, viewportSize.width > 0 && viewportSize.height > 0 {
      var stats = bake_commit_stats()
      bake_doc_commit(doc, Float(viewportSize.width), Float(viewportSize.height), &stats)
      _ = settlePendingLayoutUpdates(doc: doc)
      syncPostCommitChrome()
    }
  }

  private func environmentFontScale() -> Float {
    if let override = fontScaleOverride, override.isFinite, override > 0 {
      return min(max(override, 0.5), 4.0)
    }
    let effectiveTraits = window?.traitCollection ?? traitCollection
    let bodyPt = UIFont.preferredFont(forTextStyle: .body, compatibleWith: effectiveTraits).pointSize
    let raw = Float(bodyPt / 17.0)
    guard raw.isFinite, raw > 0 else { return 1.0 }
    return min(max(raw, 0.5), 4.0)
  }

  private func handleEnvironmentFontScaleChange() {
    let nextScale = environmentFontScale()
    guard abs(lastEnvFontScale - nextScale) > 0.0001 else { return }
    syncEnvironment()
    if let doc, viewportSize.width > 0 && viewportSize.height > 0 {
      var stats = bake_commit_stats()
      bake_doc_commit(doc, Float(viewportSize.width), Float(viewportSize.height), &stats)
      _ = settlePendingLayoutUpdates(doc: doc)
    }
    if let rt = runtime {
      bake_jsi_set_font_scale(rt, nextScale)
      sendHostEventValue("__bakeFontScale", payload: ["fontScale": Double(nextScale)])
    }
    if let doc, viewportSize.width > 0 && viewportSize.height > 0 {
      var stats = bake_commit_stats()
      bake_doc_commit(doc, Float(viewportSize.width), Float(viewportSize.height), &stats)
      _ = settlePendingLayoutUpdates(doc: doc)
      syncPostCommitChrome()
    }
  }

  private func syncEnvironment() {
    guard let doc else { return }
    let dark: UInt8 = environmentUserInterfaceStyle() == .dark ? 1 : 0
    let scale = Float(window?.screen.scale ?? UIScreen.main.scale)
    host.textScale = CGFloat(scale)
    let rtl: UInt8 = effectiveUserInterfaceLayoutDirection == .rightToLeft ? 1 : 0
    let fontScale = environmentFontScale()
    let envChanged = lastEnvDark != dark || lastEnvScale != scale || lastEnvRtl != rtl
    let fontChanged = abs(lastEnvFontScale - fontScale) > 0.0001
    if !envChanged && !fontChanged {
      return
    }
    if envChanged {
      lastEnvDark = dark
      lastEnvScale = scale
      lastEnvRtl = rtl
      Self.cachedLocaleIdentifier.withCString { locPtr in
        bake_doc_set_environment(doc, dark, scale, rtl, locPtr, strlen(locPtr))
      }
    }
    if fontChanged {
      lastEnvFontScale = fontScale
      bake_doc_set_font_scale(doc, fontScale)
    }
  }

  public override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    if let previousTraitCollection {
      if traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection) {
        handleEnvironmentColorAppearanceChange()
      }
      if traitCollection.preferredContentSizeCategory != previousTraitCollection.preferredContentSizeCategory {
        handleEnvironmentFontScaleChange()
      }
    } else {
      handleEnvironmentFontScaleChange()
    }
  }

  public override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    if let doc, !fitsContent {
      if !usesPageScrollView {
        if pageScrollView.isScrollEnabled {
          pageScrollView.isScrollEnabled = false
        }
      } else {
        let locked = bake_doc_root_scroll_locked(doc) != 0
        let h = CGFloat(bake_node_content_height(doc))
        let safeFrame = effectiveSafeFrame()
        let vpH = safeFrame.height > 0 ? safeFrame.height : viewportSize.height
        let visVpH = max(1, vpH - pageScrollView.adjustedContentInset.top - pageScrollView.adjustedContentInset.bottom)
        let want = (h > visVpH + 1.0) && !locked
        if pageScrollView.isScrollEnabled != want {
          pageScrollView.isScrollEnabled = want
        }
      }
    }
    return super.hitTest(point, with: event)
  }

  private func commitViewportIfNeeded(forceCommit: Bool = false, notifySafeAreaChange: Bool = false) {
    let safeFrame = effectiveSafeFrame()
    guard safeFrame.width > 0, let doc else { return }
    if window != nil && pendingDeferredHermes {
      scheduleHermesAfterFirstFrame()
    }

    let effectiveHeight: CGFloat = if fitsContent {
      max(safeFrame.height, max(UIScreen.main.bounds.height, 844))
    } else if pinnedTabBar != nil, tabBarHostView == nil {
      max(0, safeFrame.height - tabBarBottomInset)
    } else {
      safeFrame.height
    }
    guard effectiveHeight > 0 else { return }

    let nextViewport = CGSize(width: safeFrame.width, height: effectiveHeight)
    let sizeChanged = fitsContent
      ? abs(nextViewport.width - viewportSize.width) > 0.5
      : (abs(nextViewport.width - viewportSize.width) > 0.5 || abs(nextViewport.height - viewportSize.height) > 0.5)
    guard sizeChanged || forceCommit else {
      layoutPinnedTabBarIfNeeded()
      syncOverlayBackdrop()
      syncSystemBarsToPageBackground()
      return
    }

    viewportSize = nextViewport
    let scale = Float(window?.screen.scale ?? UIScreen.main.scale)
    host.textScale = CGFloat(scale)
    if let rt = runtime {
      bake_jsi_update_viewport(rt, Float(nextViewport.width), Float(jsViewportHeight(for: nextViewport.height)), scale)
    }
    var stats = bake_commit_stats()
    bake_doc_commit(doc, Float(nextViewport.width), Float(nextViewport.height), &stats)
    let settled = settlePendingLayoutUpdates(doc: doc)
    metrics.lastLayoutMs = stats.layout_ms + settled.layout_ms
    metrics.lastHostCalls = stats.host_calls + settled.host_calls
    syncPostCommitChrome()
    emitVisualViewportIfChanged()
    if sizeChanged || notifySafeAreaChange {
      notifyJsViewportChange()
    }
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    if let load = pendingMount, superview != nil, bounds.width > 0, bounds.height > 0 {
      pendingMount = nil
      load(self, bounds.size)
    }
    let cssChanged = syncEffectiveCssSafeInsets()
    let effInsets = effectiveLayoutSafeInsets()
    let layoutInsetsChanged = !edgeInsetsEqual(effInsets, appliedLayoutSafeInsets)
    appliedLayoutSafeInsets = effInsets
    let safeFrame = effectiveSafeFrame(insets: effInsets)
    applyPageContainerFrames(safeFrame: safeFrame)
    syncPageScrollBottomInset()
    let safeAreaChanged = cssChanged || layoutInsetsChanged
    commitViewportIfNeeded(forceCommit: safeAreaChanged, notifySafeAreaChange: safeAreaChanged)
    if safeAreaChanged {
      sendEvent("safeArea")
    }
    layoutUncaughtErrorPanel()
  }

  private func updateContentHeightIfNeeded() {
    guard let doc else { return }
    let h = CGFloat(bake_node_content_height(doc))
    guard h > 0 else { return }
    let safeFrame = effectiveSafeFrame()
    if fitsContent {
      if abs(h - measuredContentHeight) > 0.5 {
        measuredContentHeight = h
        invalidateIntrinsicContentSize()
        onContentHeight?(h)
      }
      pageScrollView.isScrollEnabled = false
      let targetW = max(safeFrame.width, viewportSize.width)
      let targetH = max(safeFrame.height, h)
      let targetFrame = CGRect(x: 0, y: 0, width: targetW, height: targetH)
      if pageContentView.frame != targetFrame {
        pageContentView.frame = targetFrame
      }
    } else if !usesPageScrollView {
      if pageContentView.frame != safeFrame {
        pageContentView.frame = safeFrame
      }
    } else {
      let vpH = safeFrame.height > 0 ? safeFrame.height : viewportSize.height
      let vpW = safeFrame.width > 0 ? safeFrame.width : viewportSize.width
      var maxSubW: CGFloat = 0
      for sub in pageContentView.subviews {
        if sub.frame.maxX > maxSubW { maxSubW = sub.frame.maxX }
      }
      let contentW = max(vpW, maxSubW)
      let baseBottom = max(0, pageScrollView.adjustedContentInset.bottom - keyboardBottomInset)
      let visVpH = max(1, vpH - pageScrollView.adjustedContentInset.top - baseBottom)
      let visWithKeyboardH = max(1, vpH - pageScrollView.adjustedContentInset.top - pageScrollView.adjustedContentInset.bottom)
      let scrollable = (scrollsPage && (h > visVpH + 1.0 || (keyboardBottomInset > 0 && h > visWithKeyboardH + 1.0)))
        || contentW > vpW + 1.0
      let scrollLocked = bake_doc_root_scroll_locked(doc) != 0
      pageScrollView.isScrollEnabled = scrollable && !scrollLocked
      let targetSize = CGSize(width: max(contentW, 0), height: scrollsPage ? max(visVpH, h) : max(visVpH, 0))
      if abs(pageScrollView.contentSize.height - targetSize.height) > 0.5
        || abs(pageScrollView.contentSize.width - targetSize.width) > 0.5
      {
        pageScrollView.contentSize = targetSize
      }
      let targetFrame = CGRect(
        x: 0,
        y: 0,
        width: max(safeFrame.width, targetSize.width),
        height: max(safeFrame.height, targetSize.height)
      )
      if pageContentView.frame != targetFrame {
        pageContentView.frame = targetFrame
      }
    }
  }

  private func jsViewportHeight(for rawHeight: CGFloat) -> CGFloat {
    guard usesPageScrollView else { return rawHeight }
    let baseBottom = max(0, pageScrollView.adjustedContentInset.bottom - keyboardBottomInset)
    return max(1, rawHeight - pageScrollView.adjustedContentInset.top - baseBottom)
  }

  private func syncPageScrollBottomInset() {
    guard !fitsContent else { return }
    // An adjusting scroll view (under a navigation bar) also adds the home indicator's inset;
    // the page clears that itself (env(safe-area-inset-bottom)), so it is taken back out.
    let systemBottom = pageScrollView.contentInsetAdjustmentBehavior == .never ? 0 : pageScrollView.safeAreaInsets.bottom
    let targetBottom = max(tabBarBottomInset, keyboardBottomInset) - systemBottom
    if abs(pageScrollView.contentInset.bottom - targetBottom) > 0.5 {
      var inset = pageScrollView.contentInset
      inset.bottom = targetBottom
      pageScrollView.contentInset = inset
    }
  }

  // MARK: - Pinned Bottom TabBar

  private func findTabBar(in container: UIView, depth: Int = 0) -> BakeTabBarView? {
    if depth > 4 { return nil }
    for sub in container.subviews {
      if let tb = sub as? BakeTabBarView { return tb }
      if let nested = findTabBar(in: sub, depth: depth + 1) { return nested }
    }
    return nil
  }

  private func resolveActiveTabBar() -> BakeTabBarView? {
    if let existing = pinnedTabBar,
       host.tabBarViewCount > 0,
       existing.superview != nil {
      return existing
    }
    pinnedTabBar = nil
    pinnedTabBarOriginalParent = nil
    return findTabBar(in: pageContentView)
  }

  func isActiveTabNavigation(_ nav: UINavigationController?) -> Bool {
    screenStack?.isActiveTabNavigation(nav) ?? false
  }

  func setTabBarHostView(_ hostView: UIView?) {
    let target = (hostView !== self) ? hostView : nil
    if tabBarHostView === target {
      if let target { layoutHostedTabBar(in: target) }
      return
    }
    tabBarHostView = target
    if let target {
      if tabBarBottomInset != 0 {
        tabBarBottomInset = 0
        syncPageScrollBottomInset()
      }
      let cssChanged = syncEffectiveCssSafeInsets()
      commitViewportIfNeeded(forceCommit: cssChanged)
      target.superview?.layoutIfNeeded()
      target.layoutIfNeeded()
      layoutHostedTabBar(in: target)
    } else {
      if let tabBar = resolveActiveTabBar() {
        tabBar.autoresizingMask = []
        tabBar.isUserInteractionEnabled = true
      }
      layoutPinnedTabBarIfNeeded()
      let cssChanged = syncEffectiveCssSafeInsets()
      commitViewportIfNeeded(forceCommit: cssChanged)
    }
  }

  func layoutHostedTabBar(in hostView: UIView) {
    guard !fitsContent, tabBarHostView === hostView else { return }
    guard let tabBar = resolveActiveTabBar(), !tabBar.isHidden else { return }
    pinnedTabBar = tabBar
    tabBar.bakeIsPinnedChrome = true
    tabBar.isUserInteractionEnabled = false
    tabBar.autoresizingMask = [.flexibleWidth, .flexibleTopMargin]
    if tabBar.superview !== hostView {
      if pinnedTabBarOriginalParent == nil {
        pinnedTabBarOriginalParent = tabBar.superview
        pinnedTabBarOriginalIndex = tabBar.superview?.subviews.firstIndex(of: tabBar) ?? 0
      }
      tabBar.removeFromSuperview()
      hostView.addSubview(tabBar)
    }
    hostView.bringSubviewToFront(tabBar)
    guard hostView.bounds.width > 0, hostView.bounds.height > 0 else { return }
    let barH: CGFloat = 50.0 + safeAreaInsets.bottom
    let targetFrame = CGRect(
      x: 0,
      y: max(0, hostView.bounds.height - barH),
      width: hostView.bounds.width,
      height: barH
    )
    if tabBar.frame != targetFrame {
      tabBar.applyFrame(targetFrame)
    }
  }

  private func layoutPinnedTabBarIfNeeded() {
    guard !fitsContent else { return }
    let prevTabBar = pinnedTabBar
    let prevInset = tabBarBottomInset
    if host.tabBarViewCount == 0 && pinnedTabBar == nil {
      if tabBarBottomInset != 0 {
        tabBarBottomInset = 0
        syncPageScrollBottomInset()
        setNeedsLayout()
      }
      return
    }
    let activeTabBar = resolveActiveTabBar()

    if let hostView = tabBarHostView {
      pinnedTabBar = activeTabBar
      if tabBarBottomInset != 0 {
        tabBarBottomInset = 0
        syncPageScrollBottomInset()
      }
      if activeTabBar?.isHidden == false {
        layoutHostedTabBar(in: hostView)
      }
      if pinnedTabBar !== prevTabBar || prevInset != 0 {
        setNeedsLayout()
      }
      return
    }

    guard let tabBar = activeTabBar, !tabBar.isHidden else {
      if tabBarBottomInset != 0 {
        tabBarBottomInset = 0
        syncPageScrollBottomInset()
      }
      if pinnedTabBar !== prevTabBar || prevInset != 0 {
        setNeedsLayout()
      }
      return
    }

    tabBar.autoresizingMask = []
    tabBar.isUserInteractionEnabled = true
    if tabBar.superview !== self {
      if pinnedTabBarOriginalParent == nil {
        pinnedTabBarOriginalParent = tabBar.superview
        pinnedTabBarOriginalIndex = tabBar.superview?.subviews.firstIndex(of: tabBar) ?? 0
      }
      tabBar.bakeIsPinnedChrome = true
      tabBar.removeFromSuperview()
      addSubview(tabBar)
    }
    pinnedTabBar = tabBar
    bringSubviewToFront(tabBar)

    let bottomSafe = safeAreaInsets.bottom
    let barH: CGFloat = 50.0 + bottomSafe
    let targetFrame = CGRect(
      x: 0,
      y: max(0, bounds.height - barH),
      width: bounds.width,
      height: barH
    )
    if tabBar.frame != targetFrame {
      tabBar.applyFrame(targetFrame)
    }
    let bottomInset = ignoresSafeArea ? 0 : barH
    if abs(tabBarBottomInset - bottomInset) > 0.5 {
      tabBarBottomInset = bottomInset
      syncPageScrollBottomInset()
    }
    if pinnedTabBar !== prevTabBar || abs(tabBarBottomInset - prevInset) > 0.5 {
      setNeedsLayout()
    }
  }

  // MARK: - Top-Layer Overlay + Full-Screen Backdrop Scrim

  private func overlayHostContainer() -> UIView? {
    if let navView = nearestViewController()?.navigationController?.view {
      return navView
    }
    if let vcView = nearestViewController()?.view {
      return vcView
    }
    return window
  }

  private func ensureOverlayBackdropViews() -> (UIView, UIView) {
    if let container = overlayContainerView, let scrim = scrimView {
      return (container, scrim)
    }
    let container = BakeOverlayContainerView()
    container.backgroundColor = .clear
    container.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    container.accessibilityViewIsModal = true
    container.onAccessibilityEscape = { [weak self] in self?.dispatchCloseRequest() ?? false }

    let scrim = UIView()
    scrim.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    scrim.isAccessibilityElement = false
    let tap = BakeNativeTapGesture { [weak self] _ in
      self?.handleScrimTap()
    }
    scrim.addGestureRecognizer(tap)
    container.addSubview(scrim)

    let dismissKb = BakeDismissKeyboardTapGesture { [weak container] _ in
      container?.endEditing(true)
    }
    container.addGestureRecognizer(dismissKb)
    container.canPan = { [weak self] in
      guard let self, self.keyboardOverlap > 0, self.keyboardAvoidanceMode != "manual",
            let overlay = self.hoistedOverlayView else { return false }
      return self.findFirstResponder(in: overlay) != nil
    }
    container.addGestureRecognizer(UIPanGestureRecognizer(target: overlayPanTarget, action: BakeNativeTargetAction.selector))

    overlayContainerView = container
    scrimView = scrim
    scrimTapGesture = tap
    overlayDismissKeyboardTap = dismissKb
    return (container, scrim)
  }

  // The overlay lives outside the page scroll view. Pan it within the keyboard inset
  // without scrolling the locked document or moving its full-window backdrop.
  private lazy var overlayPanTarget = BakeNativeTargetAction { [weak self] sender in
    guard let self, let pan = sender as? UIPanGestureRecognizer,
          pan.state == .began || pan.state == .changed else { return }
    let dy = pan.translation(in: pan.view).y
    pan.setTranslation(.zero, in: pan.view)
    overlayKeyboardPan = min(keyboardOverlap, max(0, overlayKeyboardPan - dy))
  }

  // MARK: - Page Visibility & VisualViewport

  private func sendVisibility(_ state: String) {
    guard state != lastVisibilitySent else { return }
    lastVisibilitySent = state
    sendHostEventValue("__bakeVisibility", payload: state)
  }

  private func emitVisualViewportIfChanged() {
    let safeFrame = effectiveSafeFrame()
    let rawW = safeFrame.width > 0 ? safeFrame.width : viewportSize.width
    let rawH = safeFrame.height > 0 ? safeFrame.height : viewportSize.height
    guard rawW > 0, rawH > 0 else { return }
    let visH = max(0, rawH - keyboardOverlap)
    let scroll = pageScrollOffset
    let pan = keyboardPan + overlayKeyboardPan
    let snap = VisualViewportSnapshot(
      // Match the Float viewport passed to JSI at launch, including fractional points on 3x screens.
      width: Double(Float(rawW)),
      height: Double(Float(visH)),
      offsetTop: (Double(pan) * 100.0).rounded() / 100.0,
      pageLeft: (Double(max(0, scroll.x)) * 100.0).rounded() / 100.0,
      pageTop: (Double(max(0, scroll.y) + pan) * 100.0).rounded() / 100.0
    )
    guard snap != lastVisualViewportSent else { return }
    lastVisualViewportSent = snap
    sendHostEventValue("__bakeVisualViewport", payload: [
      "width": snap.width,
      "height": snap.height,
      "offsetLeft": 0.0,
      "offsetTop": snap.offsetTop,
      "pageLeft": snap.pageLeft,
      "pageTop": snap.pageTop,
      "scale": 1.0,
    ])
  }

  /// A close request (Escape, VoiceOver's escape): the newest close watcher (an open Radix
  /// layer, an aria-modal dialog) handles it. Returns whether one did.
  @discardableResult
  private func dispatchCloseRequest() -> Bool {
    guard let rt = runtime else { return false }
    let flags = "closerequest".withCString { tPtr in
      bake_jsi_dispatch_event(rt, nil, tPtr, 0, nil)
    }
    updateMotionLink()
    schedulePostCommitChromeSync()
    return flags != 0
  }

  /// VoiceOver's escape (the two-finger scrub) is a close request, as Escape and Android's Back
  /// are. The hoisted overlay container (outside this view) forwards it here.
  override public func accessibilityPerformEscape() -> Bool {
    dispatchCloseRequest() || super.accessibilityPerformEscape()
  }

  private func handleScrimTap() {
    guard let doc else { return }
    guard bake_doc_top_overlay_is_modal(doc) == 0 else { return }
    let topPtr = bake_doc_top_overlay_view(doc)
    let topNode: OpaquePointer? = topPtr.flatMap { ptr in
      let v = Unmanaged<UIView>.fromOpaque(ptr).takeUnretainedValue()
      return host.findNode(for: v)
    }
    if bake_doc_dismiss_top_overlay(doc) != 0 {
      overlayDismissed(doc: doc, node: topNode)
    }
  }

  /// The popover a press would close as the current press began (HTML's pointerdown record).
  private var lightDismissOpenAtStart: OpaquePointer?

  /// A press in the page outside a light-dismiss popover with no scrim (a transparent `::backdrop`
  /// lets presses through): the popover the core names closes, and the press goes on.
  private func lightDismiss(at point: CGPoint) {
    let openAtStart = lightDismissOpenAtStart
    lightDismissOpenAtStart = nil
    guard let doc, bake_doc_top_overlay_view(doc) != nil, bake_doc_top_overlay_is_modal(doc) == 0 else { return }
    let view = hitTest(point, with: nil)
    // A press on the scrim is the scrim's (handleScrimTap).
    if let view, let container = overlayContainerView, view.isDescendant(of: container) { return }
    BakeLightDismiss(
      node: { [host] in host.findNode(for: $0) },
      target: { bake_doc_light_dismiss_target(doc, $0) },
      dismiss: { [weak self] popover in
        bake_node_hide_overlay(popover)
        self?.overlayDismissed(doc: doc, node: popover)
      }
    ).press(on: view, openAtStart: openAtStart)
  }

  /// After a light dismiss: the page hears the popover close, and the screen commits without it.
  private func overlayDismissed(doc: OpaquePointer, node: OpaquePointer?) {
    if let node {
      host.onDispatchEvent?(node, "toggle", 0, ["newState": "closed", "oldState": "open"])
      host.onDispatchEvent?(node, "dismiss", 0, nil)
    }
    var stats = bake_commit_stats()
    bake_doc_commit_current(doc, &stats)
    let settled = settlePendingLayoutUpdates(doc: doc)
    metrics.lastLayoutMs = stats.layout_ms + settled.layout_ms
    metrics.lastHostCalls = stats.host_calls + settled.host_calls
    if !fitsContent && bake_doc_has_modal(doc) == 0 {
      syncOpenSheet(doc: doc)
    }
    schedulePostCommitChromeSync()
  }

  private func restoreHoistedOverlay() {
    overlayKeyboardPan = 0
    guard let v = hoistedOverlayView else {
      hoistedOverlayOriginalParent = nil
      return
    }
    v.bakeIsHoistedOverlay = false
    v.accessibilityViewIsModal = hoistedOverlayPrevA11yModal
    if v.superview === overlayContainerView {
      v.removeFromSuperview()
      if let origParent = hoistedOverlayOriginalParent {
        let idx = max(0, min(hoistedOverlayOriginalIndex, origParent.subviews.count))
        origParent.insertSubview(v, at: idx)
      }
      let rawFrame = v.bakeLayoutFrame
      if let framed = v as? BakeFramedView {
        framed.applyFrame(rawFrame)
      } else {
        bakeApplyFrame(v, rawFrame)
      }
    }
    hoistedOverlayView = nil
    hoistedOverlayOriginalParent = nil
    hoistedOverlayOriginalIndex = 0
    hoistedOverlayPrevA11yModal = false
  }

  private func teardownOverlayBackdrop() {
    restoreHoistedOverlay()
    overlayContainerView?.isHidden = true
    overlayContainerView?.removeFromSuperview()
  }

  private func applyFixedHoistedFrame(_ view: UIView, _ rect: CGRect) {
    if let framed = view as? BakeFramedView {
      framed.applyFrame(rect)
    } else {
      bakeApplyFrame(view, rect)
    }
  }

  private func restoreSingleFixedView(
    _ view: UIView,
    originalParent: UIView?,
    originalIndex: Int
  ) {
    let wasInContainer = (fixedOverlayContainer != nil && view.superview === fixedOverlayContainer)
    view.bakeIsHoistedOverlay = false
    view.bakeHoistedOriginOffset = nil
    if wasInContainer {
      view.removeFromSuperview()
      if let origParent = originalParent, (doc == nil || host.findNode(for: view) != nil) {
        let idx = max(0, min(originalIndex, origParent.subviews.count))
        origParent.insertSubview(view, at: idx)
        applyFixedHoistedFrame(view, view.bakeLayoutFrame)
      }
    }
  }

  private func teardownFixedOverlay() {
    if let scrim = activeFixedScrimView {
      if let savedBg = savedWrapperScrimBg {
        if scrim.backgroundColor == nil || scrim.backgroundColor == .clear {
          scrim.backgroundColor = savedBg
        }
        savedWrapperScrimBg = nil
      }
      restoreSingleFixedView(
        scrim,
        originalParent: activeFixedScrimOriginalParent,
        originalIndex: activeFixedScrimOriginalIndex
      )
    } else {
      savedWrapperScrimBg = nil
    }

    let sortedForeground = hoistedFixedForegroundViews.sorted { $0.originalIndex < $1.originalIndex }
    for entry in sortedForeground {
      guard let v = entry.view else { continue }
      restoreSingleFixedView(v, originalParent: entry.originalParent, originalIndex: entry.originalIndex)
    }

    hoistedFixedForegroundViews.removeAll()
    activeFixedScrimView = nil
    activeFixedScrimOriginalParent = nil
    activeFixedScrimOriginalIndex = 0
    fixedWrapperBackdropView?.removeFromSuperview()
    fixedWrapperBackdropView = nil
    fixedOverlayContainer?.removeFromSuperview()
    fixedOverlayContainer = nil
    fixedOverlayDismissKeyboardTap = nil
    if usesPageScrollView {
      pageScrollView.applyStickyOffsets()
    }
  }

  private func syncFixedWrapperBackdropAlpha() {
    guard let backdrop = fixedWrapperBackdropView, let wrapper = activeFixedScrimView else { return }
    if let bg = wrapper.backgroundColor, bg != .clear {
      savedWrapperScrimBg = bg
      backdrop.backgroundColor = bg
      wrapper.backgroundColor = .clear
    }
    backdrop.alpha = wrapper.alpha
  }

  private func handleTopBandScrimTap() {
    endEditing(true)
    if let scrim = activeFixedScrimView, let node = host.findNode(for: scrim) {
      let tsMs = ProcessInfo.processInfo.systemUptime * 1000.0
      let downPayload: [String: Any] = [
        "pointerId": 1,
        "clientX": 0.0,
        "clientY": 0.0,
        "pageX": 0.0,
        "pageY": 0.0,
        "buttons": 1,
        "pointerType": "touch",
        "timeStamp": tsMs,
      ]
      let upPayload: [String: Any] = [
        "pointerId": 1,
        "clientX": 0.0,
        "clientY": 0.0,
        "pageX": 0.0,
        "pageY": 0.0,
        "buttons": 0,
        "pointerType": "touch",
        "timeStamp": tsMs,
      ]
      host.onDispatchEvent?(node, "pointerdown", 0, downPayload)
      host.onDispatchEvent?(node, "pointerup", 0, upPayload)
      host.onDispatchEvent?(node, "press", 0, nil)
    } else {
      dispatchCloseRequest()
    }
  }

  private func matchesFixedFullViewportScrim(
    _ view: UIView,
    vpW: CGFloat,
    vpH: CGFloat,
    allowZeroAlpha: Bool,
    overrideBg: UIColor? = nil
  ) -> (color: UIColor, baseColor: UIColor)? {
    if view.isHidden { return nil }
    if (view as? BakeView)?.bakePassesPointerThrough == true { return nil }
    if !allowZeroAlpha && view.alpha <= 0.04 { return nil }
    guard view.bakeIsFixedPosition else { return nil }
    let layoutRect = (view.bakeLayoutFrame.width > 0 || view.bakeLayoutFrame.height > 0)
      ? view.bakeLayoutFrame
      : view.frame
    let w = max(view.frame.width, layoutRect.width)
    let h = max(view.frame.height, layoutRect.height)
    guard w >= vpW * 0.95, h >= vpH * 0.95 else { return nil }
    guard let bg = overrideBg ?? view.backgroundColor, bg != .clear else { return nil }
    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
    guard bg.getRed(&r, green: &g, blue: &b, alpha: &a), a >= 0.05 && a <= 0.95 else { return nil }
    let lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    guard lum < 0.3 else { return nil }
    let baseColor = UIColor(red: r, green: g, blue: b, alpha: a)
    let effectiveColor = UIColor(red: r, green: g, blue: b, alpha: a * view.alpha)
    return (effectiveColor, baseColor)
  }

  private func findFixedFullViewportScrim(
    in container: UIView,
    depth: Int = 0
  ) -> (view: UIView, color: UIColor, baseColor: UIColor)? {
    if depth > 4 { return nil }
    let safeFrame = effectiveSafeFrame()
    let vpW = safeFrame.width > 0 ? safeFrame.width : viewportSize.width
    let vpH = safeFrame.height > 0 ? safeFrame.height : viewportSize.height
    guard vpW > 1 && vpH > 1 else { return nil }
    let allowZeroAlpha = (doc != nil && bake_doc_has_active_motion(doc!) != 0)

    if depth == 0,
       container === pageContentView,
       let active = activeFixedScrimView,
       let hostOverlay = fixedOverlayContainer,
       active.superview === hostOverlay,
       !active.isHidden,
       (doc == nil || host.findNode(for: active) != nil)
    {
      let overrideBg = fixedWrapperBackdropView != nil ? savedWrapperScrimBg : nil
      if let matched = matchesFixedFullViewportScrim(
        active,
        vpW: vpW,
        vpH: vpH,
        allowZeroAlpha: allowZeroAlpha,
        overrideBg: overrideBg
      ) {
        return (active, matched.color, matched.baseColor)
      }
    }

    for sub in container.subviews.reversed() {
      if let matched = matchesFixedFullViewportScrim(
        sub,
        vpW: vpW,
        vpH: vpH,
        allowZeroAlpha: allowZeroAlpha
      ) {
        return (sub, matched.color, matched.baseColor)
      }
      if let nested = findFixedFullViewportScrim(in: sub, depth: depth + 1) {
        return nested
      }
    }
    return nil
  }

  func findFixedFullViewportScrimColor(in container: UIView, depth: Int = 0) -> UIColor? {
    findFixedFullViewportScrim(in: container, depth: depth)?.color
  }

  private func ensureFixedOverlayContainer(in hostContainer: UIView) -> UIView {
    let container = fixedOverlayContainer ?? {
      let v = BakePassThroughContainerView()
      v.backgroundColor = .clear
      v.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      let dismissKb = BakeDismissKeyboardTapGesture { [weak v] _ in
        v?.endEditing(true)
      }
      v.addGestureRecognizer(dismissKb)
      fixedOverlayDismissKeyboardTap = dismissKb
      fixedOverlayContainer = v
      return v
    }()
    if container.superview !== hostContainer {
      hostContainer.addSubview(container)
    }
    if container.frame != hostContainer.bounds {
      container.frame = hostContainer.bounds
    }
    hostContainer.bringSubviewToFront(container)
    return container
  }

  func computeFixedHoistedOriginOffset(
    for view: UIView,
    originalParent: UIView?,
    rootOrigin: CGPoint,
    hostHeight: CGFloat,
    allowLandscapeBottomAdjustment: Bool
  ) -> CGPoint {
    let parentOffset: CGPoint
    if let origParent = originalParent, origParent.isDescendant(of: pageContentView) {
      parentOffset = pageContentView.convert(CGPoint.zero, from: origParent)
    } else {
      parentOffset = .zero
    }
    let raw = (view.bakeLayoutFrame.width > 0 || view.bakeLayoutFrame.height > 0)
      ? view.bakeLayoutFrame
      : view.frame
    let xOffset = rootOrigin.x + parentOffset.x
    var yOffset = rootOrigin.y + parentOffset.y
    if allowLandscapeBottomAdjustment && view.bakeIsFixedPosition && view.accessibilityViewIsModal {
      let inPageY = raw.minY + parentOffset.y
      // The page already ends at the bottom of the host. Only compensate for actual
      // overflow when moving a modal from a larger viewport into a shorter host.
      let overflow = rootOrigin.y + inPageY + raw.height - hostHeight
      if raw.height > 0 && inPageY >= rootOrigin.y && overflow > 0 {
        yOffset -= min(overflow, rootOrigin.y)
      }
    }
    return CGPoint(x: xOffset, y: yOffset)
  }

  private func syncFixedScrimTopBand() {
    guard !fitsContent,
          window != nil,
          host.fixedViewCount > 0,
          let match = findFixedFullViewportScrim(in: pageContentView),
          let hostContainer = overlayHostContainer() else
    {
      if fixedOverlayContainer != nil || activeFixedScrimView != nil {
        teardownFixedOverlay()
      }
      return
    }
    let viewportView: UIView = usesPageScrollView ? pageScrollView : pageContentView
    let rootOrigin = hostContainer.convert(viewportView.frame.origin, from: self)
    let needsHoist = rootOrigin.y > 0.5
      || rootOrigin.x > 0.5
      || viewportView.bounds.width < hostContainer.bounds.width - 0.5
      || viewportView.bounds.height < hostContainer.bounds.height - 0.5
      || bounds.width < hostContainer.bounds.width - 0.5
      || (usesPageScrollView && pageScrollView.frame != bounds)
    guard needsHoist else {
      if fixedOverlayContainer != nil || activeFixedScrimView != nil {
        teardownFixedOverlay()
      }
      return
    }

    let isLeafScrim = !match.view.subviews.contains { !($0 is BakeDecorationView) }
    if activeFixedScrimView != nil {
      let switchedView = activeFixedScrimView !== match.view
      let switchedMode = (isLeafScrim && fixedWrapperBackdropView != nil)
        || (!isLeafScrim && fixedWrapperBackdropView == nil)
      if switchedView || switchedMode {
        teardownFixedOverlay()
      }
    }

    let container = ensureFixedOverlayContainer(in: hostContainer)

    if isLeafScrim {
      if activeFixedScrimView !== match.view {
        let origParent = match.view.superview
        let origIndex = origParent?.subviews.firstIndex(of: match.view) ?? 0
        var initialSiblings: [(UIView, Int)] = []
        if let origParent, origIndex + 1 < origParent.subviews.count {
          for idx in (origIndex + 1)..<origParent.subviews.count {
            let sib = origParent.subviews[idx]
            if !sib.isHidden && (sib.bakeIsFixedPosition || sib.accessibilityViewIsModal) {
              initialSiblings.append((sib, idx))
            }
          }
        }
        activeFixedScrimView = match.view
        activeFixedScrimOriginalParent = origParent
        activeFixedScrimOriginalIndex = origIndex
        match.view.bakeIsHoistedOverlay = true
        match.view.bakeHoistedOriginOffset = nil
        match.view.bakeStickyOffset = .zero
        match.view.removeFromSuperview()
        container.insertSubview(match.view, at: 0)

        for (sib, idx) in initialSiblings {
          sib.bakeIsHoistedOverlay = true
          sib.bakeStickyOffset = .zero
          sib.removeFromSuperview()
          container.addSubview(sib)
          hoistedFixedForegroundViews.append(
            HoistedFixedEntry(view: sib, originalParent: origParent, originalIndex: idx)
          )
        }
      } else {
        if match.view.superview !== container {
          match.view.removeFromSuperview()
          container.insertSubview(match.view, at: 0)
        }
        match.view.bakeIsHoistedOverlay = true
        match.view.bakeHoistedOriginOffset = nil
        match.view.bakeStickyOffset = .zero

        // Prune removed, hidden, or demoted foreground siblings.
        var kept: [HoistedFixedEntry] = []
        for entry in hoistedFixedForegroundViews {
          guard let v = entry.view else { continue }
          if v.superview !== container {
            continue
          }
          if v.isHidden || (!v.bakeIsFixedPosition && !v.accessibilityViewIsModal) {
            restoreSingleFixedView(v, originalParent: entry.originalParent, originalIndex: entry.originalIndex)
            continue
          }
          kept.append(entry)
        }
        hoistedFixedForegroundViews = kept

        // Pick up any foreground fixed/modal siblings mounted or unhidden after initial hoist.
        if let origParent = activeFixedScrimOriginalParent {
          let startIdx = min(activeFixedScrimOriginalIndex, origParent.subviews.count)
          if startIdx < origParent.subviews.count {
            var newlyFound: [(UIView, Int)] = []
            for idx in startIdx..<origParent.subviews.count {
              let sib = origParent.subviews[idx]
              if sib !== match.view,
                 !sib.isHidden,
                 (sib.bakeIsFixedPosition || sib.accessibilityViewIsModal),
                 !hoistedFixedForegroundViews.contains(where: { $0.view === sib })
              {
                newlyFound.append((sib, idx + 1))
              }
            }
            for (sib, origIdx) in newlyFound {
              sib.bakeIsHoistedOverlay = true
              sib.bakeStickyOffset = .zero
              sib.removeFromSuperview()
              container.addSubview(sib)
              hoistedFixedForegroundViews.append(
                HoistedFixedEntry(view: sib, originalParent: origParent, originalIndex: origIdx)
              )
            }
          }
        }
      }

      applyFixedHoistedFrame(match.view, container.bounds)
      container.sendSubviewToBack(match.view)
      if let blurLayer = bakeBackdropBlurLayer(of: match.view, create: false) {
        blurLayer.removeFromSuperlayer()
        container.layer.insertSublayer(blurLayer, below: match.view.layer)
      }

      for entry in hoistedFixedForegroundViews {
        guard let v = entry.view, v.superview === container else { continue }
        let raw = (v.bakeLayoutFrame.width > 0 || v.bakeLayoutFrame.height > 0)
          ? v.bakeLayoutFrame
          : v.frame
        let offset = computeFixedHoistedOriginOffset(
          for: v,
          originalParent: entry.originalParent,
          rootOrigin: rootOrigin,
          hostHeight: hostContainer.bounds.height,
          allowLandscapeBottomAdjustment: true
        )
        v.bakeIsHoistedOverlay = true
        v.bakeHoistedOriginOffset = offset
        v.bakeStickyOffset = .zero
        applyFixedHoistedFrame(v, raw.offsetBy(dx: offset.x, dy: offset.y))
        container.bringSubviewToFront(v)
      }
      let scrimPassingThrough = (match.view as? BakeView)?.bakePassesPointerThrough == true
      container.isUserInteractionEnabled = !(scrimPassingThrough && hoistedFixedForegroundViews.isEmpty)
    } else {
      container.isUserInteractionEnabled = true
      // Wrapper scrim fallback: match.view has children, so mount a single full-screen backdrop
      // behind match.view and clear match.view's own background to prevent double-darkening.
      let backdrop = fixedWrapperBackdropView ?? {
        let v = UIView()
        v.isUserInteractionEnabled = true
        v.isAccessibilityElement = false
        v.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        let tap = BakeNativeTapGesture { [weak self] _ in
          self?.handleTopBandScrimTap()
        }
        v.addGestureRecognizer(tap)
        fixedWrapperBackdropView = v
        return v
      }()
      backdrop.frame = container.bounds
      backdrop.backgroundColor = match.baseColor
      backdrop.alpha = match.view.alpha
      if backdrop.superview !== container {
        container.insertSubview(backdrop, at: 0)
      }

      if activeFixedScrimView !== match.view {
        let origParent = match.view.superview
        let origIndex = origParent?.subviews.firstIndex(of: match.view) ?? 0
        savedWrapperScrimBg = match.view.backgroundColor
        activeFixedScrimView = match.view
        activeFixedScrimOriginalParent = origParent
        activeFixedScrimOriginalIndex = origIndex
        match.view.backgroundColor = .clear
        match.view.bakeIsHoistedOverlay = true
        match.view.bakeStickyOffset = .zero
        match.view.removeFromSuperview()
        container.addSubview(match.view)
      } else if match.view.superview !== container {
        match.view.removeFromSuperview()
        container.addSubview(match.view)
      }

      let raw = (match.view.bakeLayoutFrame.width > 0 || match.view.bakeLayoutFrame.height > 0)
        ? match.view.bakeLayoutFrame
        : match.view.frame
      let offset = computeFixedHoistedOriginOffset(
        for: match.view,
        originalParent: activeFixedScrimOriginalParent,
        rootOrigin: rootOrigin,
        hostHeight: hostContainer.bounds.height,
        allowLandscapeBottomAdjustment: false
      )
      match.view.bakeIsHoistedOverlay = true
      match.view.bakeHoistedOriginOffset = offset
      match.view.bakeStickyOffset = .zero
      applyFixedHoistedFrame(match.view, raw.offsetBy(dx: offset.x, dy: offset.y))
      syncFixedWrapperBackdropAlpha()
      container.sendSubviewToBack(backdrop)
      container.bringSubviewToFront(match.view)
    }
  }

  private func applyModalViewportAndCommit(size: CGSize, insets: UIEdgeInsets) {
    guard let doc, size.width > 0, size.height > 0 else { return }
    let changed = !modalViewportActive
      || abs(lastModalViewportSize.width - size.width) > 0.5
      || abs(lastModalViewportSize.height - size.height) > 0.5
      || abs(lastModalSafeInsets.top - insets.top) > 0.5
      || abs(lastModalSafeInsets.right - insets.right) > 0.5
      || abs(lastModalSafeInsets.bottom - insets.bottom) > 0.5
      || abs(lastModalSafeInsets.left - insets.left) > 0.5
    guard changed else { return }
    modalViewportActive = true
    lastModalViewportSize = size
    lastModalSafeInsets = insets
    bake_doc_set_modal_viewport(
      doc,
      Float(size.width),
      Float(size.height),
      Float(insets.top),
      Float(insets.right),
      Float(insets.bottom),
      Float(insets.left)
    )
    var stats = bake_commit_stats()
    bake_doc_commit_current(doc, &stats)
    let settled = settlePendingLayoutUpdates(doc: doc)
    metrics.lastLayoutMs = stats.layout_ms + settled.layout_ms
    metrics.lastHostCalls = stats.host_calls + settled.host_calls
    applyHoistedModalFrame()
  }

  private func applyHoistedModalFrame() {
    guard let modalView = hoistedModalView else { return }
    let rawFrame = (modalView.bakeLayoutFrame.width > 0 || modalView.bakeLayoutFrame.height > 0)
      ? modalView.bakeLayoutFrame
      : modalView.frame
    var ox: CGFloat = 0
    var oy: CGFloat = 0
    if let origParent = hoistedModalOriginalParent, origParent.isDescendant(of: pageContentView) {
      var cur: UIView? = origParent
      while let v = cur, v !== pageContentView {
        let f = (v.bakeLayoutFrame.width > 0 || v.bakeLayoutFrame.height > 0) ? v.bakeLayoutFrame : v.frame
        ox += f.origin.x
        oy += f.origin.y
        cur = v.superview
      }
    }
    let offset = CGPoint(x: ox, y: oy)
    modalView.bakeHoistedOriginOffset = (ox != 0 || oy != 0) ? offset : nil
    let resolved = rawFrame.offsetBy(dx: ox, dy: oy)
    modalView.bakeStickyOffset = .zero
    if let framed = modalView as? BakeFramedView {
      framed.applyFrame(resolved)
    } else {
      bakeApplyFrame(modalView, resolved)
    }
  }

  private func restoreHoistedModal() {
    guard let v = hoistedModalView else {
      hoistedModalOriginalParent = nil
      return
    }
    v.bakeIsHoistedOverlay = false
    v.bakeHoistedOriginOffset = nil
    v.accessibilityViewIsModal = hoistedModalPrevA11yModal
    if let vc = presentedModalVC, v.superview === vc.view {
      v.removeFromSuperview()
      if let origParent = hoistedModalOriginalParent {
        let idx = max(0, min(hoistedModalOriginalIndex, origParent.subviews.count))
        origParent.insertSubview(v, at: idx)
      }
      let rawFrame = v.bakeLayoutFrame
      if let framed = v as? BakeFramedView {
        framed.applyFrame(rawFrame)
      } else {
        bakeApplyFrame(v, rawFrame)
      }
    }
    hoistedModalView = nil
    hoistedModalOriginalParent = nil
    hoistedModalOriginalIndex = 0
    hoistedModalPrevA11yModal = false
  }

  private func teardownModalOverlay() {
    restoreHoistedModal()
    if modalViewportActive {
      modalViewportActive = false
      lastModalViewportSize = .zero
      lastModalSafeInsets = .zero
      if let doc {
        bake_doc_clear_modal_viewport(doc)
      }
    }
    if let vc = presentedModalVC {
      presentedModalVC = nil
      vc.onViewportChange = nil
      vc.onEscapeKey = nil
      if vc.presentingViewController != nil && !vc.isBeingDismissed {
        vc.dismiss(animated: false)
      }
    }
  }

  private func restoreHoistedSheetView(
    _ v: UIView?,
    originalParent: UIView?,
    originalIndex: Int
  ) {
    guard let v else { return }
    // If the view was re-hoisted into a newly active sheet presentation, leave it alone.
    if hoistedSheetView === v { return }
    v.bakeIsHoistedOverlay = false
    v.bakeHoistedOriginOffset = nil
    if let origParent = originalParent, v.superview !== origParent {
      v.removeFromSuperview()
      if doc == nil || host.findNode(for: v) != nil {
        let idx = max(0, min(originalIndex, origParent.subviews.count))
        origParent.insertSubview(v, at: idx)
        let rawFrame = v.bakeLayoutFrame
        if let framed = v as? BakeFramedView {
          framed.applyFrame(rawFrame)
        } else {
          bakeApplyFrame(v, rawFrame)
        }
      }
    }
  }

  private func restoreHoistedSheet() {
    let v = hoistedSheetView
    let origParent = hoistedSheetOriginalParent
    let origIndex = hoistedSheetOriginalIndex
    hoistedSheetView = nil
    hoistedSheetOriginalParent = nil
    hoistedSheetOriginalIndex = 0
    restoreHoistedSheetView(v, originalParent: origParent, originalIndex: origIndex)
  }

  private func completePendingSheetDismiss(
    vc: BakeSheetViewController,
    sheetView: UIView?,
    origParent: UIView?,
    origIndex: Int
  ) {
    if pendingSheetDismiss?.vc === vc {
      pendingSheetDismiss = nil
    }
    if let sheetView, let sv = sheetView.superview, !sv.isDescendant(of: vc.view) {
      return
    }
    sheetView?.isHidden = true
    restoreHoistedSheetView(sheetView, originalParent: origParent, originalIndex: origIndex)
  }

  private func teardownOpenSheet(animated: Bool = UIView.areAnimationsEnabled) {
    guard let vc = presentedSheetVC else {
      if !animated, let pending = pendingSheetDismiss {
        pendingSheetDismiss = nil
        restoreHoistedSheetView(
          pending.view,
          originalParent: pending.originalParent,
          originalIndex: pending.originalIndex
        )
      }
      restoreHoistedSheet()
      return
    }

    presentedSheetVC = nil
    vc.onUserDismiss = nil
    let sheetView = hoistedSheetView
    let origParent = hoistedSheetOriginalParent
    let origIndex = hoistedSheetOriginalIndex
    hoistedSheetView = nil
    hoistedSheetOriginalParent = nil
    hoistedSheetOriginalIndex = 0

    if animated && vc.presentingViewController != nil {
      if vc.freezeForDismiss() {
        // Restore the live view right away (hidden until next open) while the native sheet
        // slides down smoothly showing the exact frozen open content.
        sheetView?.isHidden = true
        restoreHoistedSheetView(sheetView, originalParent: origParent, originalIndex: origIndex)
        if !vc.isBeingDismissed {
          vc.dismiss(animated: true)
        }
        return
      }
      pendingSheetDismiss = PendingSheetDismiss(
        vc: vc,
        view: sheetView,
        originalParent: origParent,
        originalIndex: origIndex
      )
      if !vc.isBeingDismissed {
        vc.dismiss(animated: true) { [weak self] in
          self?.completePendingSheetDismiss(
            vc: vc,
            sheetView: sheetView,
            origParent: origParent,
            origIndex: origIndex
          )
        }
      } else if let tc = vc.transitionCoordinator {
        tc.animate(alongsideTransition: nil) { [weak self] _ in
          self?.completePendingSheetDismiss(
            vc: vc,
            sheetView: sheetView,
            origParent: origParent,
            origIndex: origIndex
          )
        }
      } else {
        completePendingSheetDismiss(
          vc: vc,
          sheetView: sheetView,
          origParent: origParent,
          origIndex: origIndex
        )
      }
    } else {
      sheetView?.isHidden = true
      restoreHoistedSheetView(sheetView, originalParent: origParent, originalIndex: origIndex)
      if vc.presentingViewController != nil && !vc.isBeingDismissed {
        vc.dismiss(animated: false)
      }
    }
  }

  private func syncOpenSheet(doc: OpaquePointer) {
    guard let sheetPtr = bake_doc_open_sheet_view(doc), window != nil else {
      teardownOpenSheet(animated: UIView.areAnimationsEnabled)
      return
    }
    let sheetView = Unmanaged<UIView>.fromOpaque(sheetPtr).takeUnretainedValue()
    sheetView.isHidden = false
    let rawFrame = (sheetView.bakeLayoutFrame.width > 0 || sheetView.bakeLayoutFrame.height > 0)
      ? sheetView.bakeLayoutFrame
      : sheetView.frame

    let sheetVC = presentedSheetVC ?? {
      let vc = BakeSheetViewController()
      vc.onUserDismiss = { [weak self, weak sheetView] in
        guard let self else { return }
        sheetView?.isHidden = true
        self.presentedSheetVC = nil
        self.restoreHoistedSheet()
        if let sheetView, let node = self.host.findNode(for: sheetView) {
          self.host.onDispatchEvent?(node, "dismiss", 0, nil)
        }
        self.schedulePostCommitChromeSync()
      }
      presentedSheetVC = vc
      return vc
    }()

    if hoistedSheetView !== sheetView {
      restoreHoistedSheet()
      if let pending = pendingSheetDismiss, pending.view === sheetView {
        hoistedSheetOriginalParent = pending.originalParent
        hoistedSheetOriginalIndex = pending.originalIndex
        pendingSheetDismiss = nil
      } else {
        hoistedSheetOriginalParent = sheetView.superview
        hoistedSheetOriginalIndex = sheetView.superview?.subviews.firstIndex(of: sheetView) ?? 0
      }
      hoistedSheetView = sheetView
      sheetView.bakeIsHoistedOverlay = true
    }

    sheetVC.attach(view: sheetView, frame: rawFrame)

    if sheetVC.presentingViewController == nil && !sheetVC.isBeingPresented,
       let topVC = BakeResourceLoader.topViewController(from: self),
       topVC !== sheetVC
    {
      if topVC.isBeingDismissed {
        if let tc = topVC.transitionCoordinator {
          tc.animate(alongsideTransition: nil) { [weak self, weak sheetVC] _ in
            guard let self, let sheetVC, self.presentedSheetVC === sheetVC,
                  sheetVC.presentingViewController == nil, !sheetVC.isBeingPresented,
                  let nextTop = BakeResourceLoader.topViewController(from: self),
                  nextTop !== sheetVC, !nextTop.isBeingDismissed else { return }
            nextTop.present(sheetVC, animated: UIView.areAnimationsEnabled)
          }
        }
      } else {
        topVC.present(sheetVC, animated: UIView.areAnimationsEnabled)
      }
    }
  }

  private func syncOverlayBackdrop() {
    guard !fitsContent, let doc else { return }

    // 1. Full-screen `.overFullScreen` modal for `dialog.showModal()` (`bake_doc_has_modal(doc) != 0`)
    let hasModal = bake_doc_has_modal(doc) != 0
    if hasModal, let modalPtr = bake_doc_top_modal_view(doc), window != nil {
      if bake_doc_open_sheet_view(doc) == nil {
        teardownOpenSheet(animated: false)
      }
      teardownFixedOverlay()

      let modalView = Unmanaged<UIView>.fromOpaque(modalPtr).takeUnretainedValue()
      let modalVC = presentedModalVC ?? {
        let vc = BakeModalViewController()
        vc.onViewportChange = { [weak self] size, insets in
          self?.applyModalViewportAndCommit(size: size, insets: insets)
        }
        vc.onEscapeKey = { [weak self] in
          self?.dispatchCloseRequest()
        }
        presentedModalVC = vc
        return vc
      }()
      modalVC.loadViewIfNeeded()
      let targetStyle: UIUserInterfaceStyle =
        lastSystemBarIsDark == true ? .dark : traitCollection.userInterfaceStyle
      if modalVC.overrideUserInterfaceStyle != targetStyle {
        modalVC.overrideUserInterfaceStyle = targetStyle
        modalVC.setNeedsStatusBarAppearanceUpdate()
      }

      if let win = window, win.bounds.width > 0, win.bounds.height > 0 {
        let refSize = modalVC.view.bounds.width > 0 ? modalVC.view.bounds.size : win.bounds.size
        let refInsets = modalVC.view.window != nil ? modalVC.view.safeAreaInsets : win.safeAreaInsets
        applyModalViewportAndCommit(size: refSize, insets: refInsets)
      }

      let backdropArgb = bake_doc_overlay_backdrop_argb(doc)
      modalVC.scrimView.backgroundColor = bakeColor(backdropArgb)
      modalVC.scrimView.isHidden = false

      if hoistedModalView !== modalView {
        restoreHoistedModal()
        hoistedModalOriginalParent = modalView.superview
        hoistedModalOriginalIndex = modalView.superview?.subviews.firstIndex(of: modalView) ?? 0
        hoistedModalPrevA11yModal = modalView.accessibilityViewIsModal
        hoistedModalView = modalView
        modalView.bakeIsHoistedOverlay = true
        modalView.removeFromSuperview()
        modalVC.view.addSubview(modalView)
      } else if modalView.superview !== modalVC.view {
        modalView.removeFromSuperview()
        modalVC.view.addSubview(modalView)
      }

      applyHoistedModalFrame()
      modalView.accessibilityViewIsModal = true
      modalVC.view.bringSubviewToFront(modalView)

      if modalVC.presentingViewController == nil && !modalVC.isBeingPresented,
         let topVC = BakeResourceLoader.topViewController(from: self),
         topVC !== modalVC,
         !topVC.isBeingDismissed
      {
        topVC.present(modalVC, animated: false)
      }
    } else {
      teardownModalOverlay()
    }

    // 2. Content-sized `UISheetPresentationController` for non-modal `<dialog open>`
    if !hasModal {
      syncOpenSheet(doc: doc)
    }

    // 3. Non-modal top-layer popover (`bake_doc_top_overlay_view(doc) != nil && bake_doc_top_overlay_is_modal(doc) == 0`)
    let topPtr = bake_doc_top_overlay_view(doc)
    let topIsModal = bake_doc_top_overlay_is_modal(doc) != 0
    if topIsModal {
      teardownOverlayBackdrop()
      return
    }
    let backdropArgb = bake_doc_overlay_backdrop_argb(doc)
    let backdropAlpha = (backdropArgb >> 24) & 0xFF

    guard let topPtr, window != nil else {
      teardownOverlayBackdrop()
      if !hasModal {
        syncFixedScrimTopBand()
      }
      return
    }

    let overlayView = Unmanaged<UIView>.fromOpaque(topPtr).takeUnretainedValue()
    let wantsScrim = backdropAlpha > 0 || (overlayView is BakeModalView) || overlayView.accessibilityViewIsModal
    let hostContainer: UIView? = presentedModalVC?.view ?? overlayHostContainer()
    guard wantsScrim, let hostContainer else {
      teardownOverlayBackdrop()
      if !hasModal {
        syncFixedScrimTopBand()
      }
      return
    }

    teardownFixedOverlay()

    let (container, scrim) = ensureOverlayBackdropViews()
    if container.superview !== hostContainer {
      hostContainer.addSubview(container)
    }
    container.frame = hostContainer.bounds
    container.isHidden = false
    scrim.frame = container.bounds
    scrim.backgroundColor = backdropAlpha > 0 ? bakeColor(backdropArgb) : UIColor.black.withAlphaComponent(0.4)
    scrim.isHidden = false

    if hoistedOverlayView !== overlayView {
      restoreHoistedOverlay()
      hoistedOverlayOriginalParent = overlayView.superview
      hoistedOverlayOriginalIndex = overlayView.superview?.subviews.firstIndex(of: overlayView) ?? 0
      hoistedOverlayPrevA11yModal = overlayView.accessibilityViewIsModal
      hoistedOverlayView = overlayView
      overlayView.bakeIsHoistedOverlay = true
      overlayView.removeFromSuperview()
      container.addSubview(overlayView)
    } else if overlayView.superview !== container {
      overlayView.removeFromSuperview()
      container.addSubview(overlayView)
    }

    let rawFrame = (overlayView.bakeLayoutFrame.width > 0 || overlayView.bakeLayoutFrame.height > 0)
      ? overlayView.bakeLayoutFrame
      : overlayView.frame
    let viewportView: UIView = usesPageScrollView ? pageScrollView : pageContentView
    let inViewport: CGRect
    if let origParent = hoistedOverlayOriginalParent, origParent.isDescendant(of: pageContentView) {
      let refContainer: UIView = usesPageScrollView ? pageScrollView : pageContentView
      inViewport = refContainer.convert(rawFrame, from: origParent)
    } else {
      inViewport = rawFrame
    }
    let rootOrigin = container.convert(viewportView.frame.origin, from: self)
    var hoistedRect = CGRect(
      x: rootOrigin.x + inViewport.origin.x,
      y: rootOrigin.y + inViewport.origin.y,
      width: inViewport.width,
      height: inViewport.height
    )
    let vpH = viewportView.bounds.height > 0 ? viewportView.bounds.height : viewportSize.height
    if vpH > 0 && inViewport.origin.y > 20 && abs((inViewport.origin.y + inViewport.height) - vpH) <= 24.0 {
      let extraBottom = container.bounds.height - (rootOrigin.y + inViewport.origin.y + inViewport.height)
      if extraBottom > 0.5 {
        hoistedRect.size.height += extraBottom
      }
      // If a bottom-docked sheet's children overflow into the bottom safe-area strip (e.g. landscape
      // `max-h-[80%]` against below-nav-bar height), expand upward while keeping bottom flush.
      var maxChildBottom: CGFloat = 0
      for sub in overlayView.subviews where !sub.isHidden {
        maxChildBottom = max(maxChildBottom, sub.frame.maxY)
      }
      let bottomPad = max(safeAreaInsets.bottom, 16.0)
      let neededH = maxChildBottom + bottomPad
      if neededH > hoistedRect.size.height + 1.0 && hoistedRect.origin.y > 24.0 {
        let grow = min(hoistedRect.origin.y - 24.0, neededH - hoistedRect.size.height)
        if grow > 0.5 {
          hoistedRect.origin.y -= grow
          hoistedRect.size.height += grow
        }
      }
    }

    overlayView.bakeStickyOffset = CGPoint(x: 0, y: -overlayKeyboardPan)
    if let framed = overlayView as? BakeFramedView {
      framed.applyFrame(hoistedRect)
    } else {
      bakeApplyFrame(overlayView, hoistedRect)
    }
    overlayView.accessibilityViewIsModal = true
    container.bringSubviewToFront(overlayView)
    hostContainer.bringSubviewToFront(container)
  }

  // MARK: - Keyboard Frame Tracking & Non-Fixed Keyboard Avoidance

  private func findFirstResponder(in view: UIView) -> UIView? {
    if view.isFirstResponder { return view }
    for sub in view.subviews {
      if let found = findFirstResponder(in: sub) { return found }
    }
    return nil
  }

  private func isInsideModal(_ view: UIView) -> Bool {
    var cur: UIView? = view
    while let v = cur, v !== pageContentView, v !== pageScrollView {
      if v is BakeModalView || v.accessibilityViewIsModal || v.bakeIsHoistedOverlay {
        return true
      }
      cur = v.superview
    }
    return false
  }

  /// The outermost `position: fixed` box `view` is in, if any.
  private func fixedBox(of view: UIView) -> UIView? {
    var found: UIView?
    var cur: UIView? = view
    while let v = cur, v !== pageContentView, v !== pageScrollView {
      if v.bakeIsFixedPosition { found = v }
      cur = v.superview
    }
    return found
  }

  private func emitKeyboardEvent(
    state: String,
    height: CGFloat,
    targetHeight: CGFloat,
    progress: Double,
    durationMs: Double
  ) {
    let bottomInset = cssSafeInsets().bottom
    let visible = height > 0.5 || (state == "willShow" && targetHeight > 0.5)
    // Keyboard notifications arrive inside a UIKit animation transaction. The JS
    // layout already describes this frame, including a newly mounted toolbar.
    UIView.performWithoutAnimation {
      sendHostEventValue("__bakeKeyboard", payload: [
        "state": state,
        "height": (Double(max(0, height)) * 100.0).rounded() / 100.0,
        "targetHeight": (Double(max(0, targetHeight)) * 100.0).rounded() / 100.0,
        "bottomInset": (Double(max(0, bottomInset)) * 100.0).rounded() / 100.0,
        "progress": (min(1.0, max(0.0, progress)) * 1000.0).rounded() / 1000.0,
        "duration": (max(0.0, durationMs) * 100.0).rounded() / 100.0,
        "visible": visible,
      ])
    }
  }

  /// One show or hide is one willShow/didShow (willHide/didHide) pair, as on Android: iOS posts
  /// keyboardWillChangeFrame and keyboardWillShow/Hide for the same transition, reposts an
  /// unchanged frame when focus moves between fields, and posts a new frame while the keyboard
  /// is still moving when it changes (numeric to text). A notification for the height the
  /// keyboard is at or moving to does nothing; a new height in the same direction carries the
  /// transition on to it; the opposite direction ends the interrupted transition first.
  private func driveKeyboardTransition(to targetH: CGFloat, duration: Double) {
    let inFlight = keyboardLink != nil
    if abs(targetH - (inFlight ? keyboardAnimTargetH : keyboardCurrentRenderedH)) < 0.5 { return }
    keyboardLink?.invalidate()
    keyboardLink = nil
    keyboardMotion.removeFromSuperview()
    let showing = targetH > 0.5
    let wasShowing = keyboardAnimTargetH > 0.5
    keyboardAnimTargetH = targetH
    let startH = keyboardCurrentRenderedH
    let durMs = max(0.0, duration) * 1000.0
    if inFlight && showing != wasShowing {
      emitKeyboardEvent(
        state: wasShowing ? "didShow" : "didHide",
        height: startH,
        targetHeight: startH,
        progress: wasShowing ? 1.0 : 0.0,
        durationMs: 0.0
      )
    }
    if !inFlight || showing != wasShowing {
      emitKeyboardEvent(
        state: showing ? "willShow" : "willHide",
        height: duration > 0.01 ? startH : targetH,
        targetHeight: targetH,
        progress: duration > 0.01 ? (showing ? 0.0 : 1.0) : (showing ? 1.0 : 0.0),
        durationMs: durMs
      )
    }
    if duration <= 0.01 || abs(targetH - startH) < 0.5 {
      keyboardCurrentRenderedH = targetH
      emitKeyboardEvent(
        state: showing ? "didShow" : "didHide",
        height: targetH,
        targetHeight: targetH,
        progress: showing ? 1.0 : 0.0,
        durationMs: 0.0
      )
      return
    }
    // Sample UIKit's keyboard curve in the display's refresh cycle, including in
    // tracking mode. The zero-size view carries the animation, not any content.
    let start = CACurrentMediaTime()
    let animated = UIView.areAnimationsEnabled && window?.windowScene?.activationState == .foregroundActive
    if animated {
      keyboardMotion.layer.removeAllAnimations()
      keyboardMotion.center.y = startH
      addSubview(keyboardMotion)
      UIView.animate(withDuration: duration, delay: 0, options: keyboardAnimation.curve) {
        self.keyboardMotion.center.y = targetH
      }
      // Sample one refresh ahead: the layout committed on this tick is presented on the next one.
      let layer = keyboardMotion.layer
      if let motion = layer.animation(forKey: "position")?.copy() as? CAAnimation {
        motion.timeOffset = 1.0 / Double(window?.windowScene?.screen.maximumFramesPerSecond ?? 60)
        layer.add(motion, forKey: "position")
      }
    }
    keyboardLink = BakeNativeDisplayLink { [weak self] link in
      guard let self else { return }
      let elapsed = max(0, link.targetTimestamp - start)
      let done = elapsed >= duration
      var fraction = min(1, elapsed / duration)
      if animated && !done {
        guard let layer = self.keyboardMotion.layer.presentation() else { return }
        fraction = min(1, max(0, (layer.position.y - startH) / (targetH - startH)))
        if fraction == 0 { return }
      }
      if done {
        self.keyboardLink?.invalidate()
        self.keyboardLink = nil
        self.keyboardMotion.removeFromSuperview()
      }
      self.keyboardCurrentRenderedH = startH + (targetH - startH) * fraction
      self.emitKeyboardEvent(
        state: done ? (showing ? "didShow" : "didHide") : "move",
        height: self.keyboardCurrentRenderedH,
        targetHeight: targetH,
        progress: showing ? fraction : 1 - fraction,
        durationMs: done ? 0 : durMs
      )
    }
    keyboardLink?.add()
  }

  private func handleKeyboardFrameChange(kbScreenRect: CGRect, duration: Double, curve: UInt = 7) {
    let kbInSelf = convert(kbScreenRect, from: nil)
    let refMaxY = bounds.height > 0 ? bounds.maxY : viewportSize.height
    let overlap = max(0, refMaxY - kbInSelf.minY)
    keyboardOverlap = overlap
    overlayKeyboardPan = min(overlayKeyboardPan, overlap)
    keyboardAnimation = (duration, UIView.AnimationOptions(rawValue: curve << 16))
    driveKeyboardTransition(to: overlap, duration: duration)

    if overlap <= 0 {
      keyboardScreenRect = nil
      emitVisualViewportIfChanged()
      handleKeyboardAvoidanceHide()
      return
    }
    keyboardScreenRect = kbScreenRect
    if let responder = findFirstResponder(in: pageContentView) {
      avoidKeyboard(for: responder)
    }
    emitVisualViewportIfChanged()
  }

  /// Keeps `field` (focused) in sight above the keyboard, as Chromium keeps a focused editable
  /// in the visual viewport: a field in the page's flow is scrolled up; a field in a
  /// `position: fixed` box (a bottom composer) has the whole page panned up with the keyboard,
  /// so its box sits right on the keyboard (Safari's visual viewport offsetTop).
  private func avoidKeyboard(for field: UIView) {
    guard keyboardAvoidanceMode != "manual" else { return }
    guard let kbScreenRect = keyboardScreenRect, keyboardOverlap > 0 else { return }
    guard !fitsContent, window != nil else { return }
    if hoistedOverlayView != nil || hoistedModalView != nil { return }
    if let doc, bake_doc_top_overlay_view(doc) != nil { return }
    guard field.isDescendant(of: pageContentView), !isInsideModal(field) else { return }
    let (duration, curve) = keyboardAnimation
    let animate = { (changes: @escaping () -> Void) in
      if UIView.areAnimationsEnabled && duration > 0 {
        UIView.animate(withDuration: duration, delay: 0, options: [curve, .beginFromCurrentState], animations: changes)
      } else {
        changes()
      }
    }

    if let box = fixedBox(of: field) {
      // Where the box and the keyboard would be with no pan.
      let kbTop = convert(kbScreenRect, from: nil).minY - bounds.minY
      let boxRect = box.convert(box.bounds, to: self).offsetBy(dx: 0, dy: -bounds.minY)
      let fieldRect = field.convert(field.bounds, to: self).offsetBy(dx: 0, dy: -bounds.minY)
      let pan = max(0, min(boxRect.maxY - kbTop, fieldRect.minY))
      guard abs(pan - keyboardPan) > 0.5 else { return }
      keyboardPan = pan
      animate { self.bounds.origin.y = pan }
      emitVisualViewportIfChanged()
      return
    }
    if keyboardPan != 0 {
      keyboardPan = 0
      animate { self.bounds.origin.y = 0 }
    }

    guard usesPageScrollView else { return }
    keyboardBottomInset = keyboardOverlap
    syncPageScrollBottomInset()

    let kbInSelf = convert(kbScreenRect, from: nil)
    let fieldInSelf = field.convert(field.bounds, to: self)
    let visibleBottom = kbInSelf.minY
    let desiredBottom = fieldInSelf.maxY + 80.0
    guard desiredBottom > visibleBottom else { return }
    let neededDelta = desiredBottom - visibleBottom
    let maxSafeDelta = max(0, fieldInSelf.minY - 16.0)
    let delta = min(neededDelta, maxSafeDelta)
    guard delta > 1.0 else { return }
    let minOffsetY = -pageScrollView.adjustedContentInset.top
    let maxOffsetY = max(
      minOffsetY,
      pageScrollView.contentSize.height + pageScrollView.adjustedContentInset.bottom - pageScrollView.bounds.height
    )
    let targetY = min(maxOffsetY, max(minOffsetY, pageScrollView.contentOffset.y + delta))
    let targetOffset = CGPoint(x: pageScrollView.contentOffset.x, y: targetY)
    animate { self.pageScrollView.contentOffset = targetOffset }
  }

  private func handleKeyboardWillHide() {
    let duration = keyboardAnimation.0
    keyboardOverlap = 0
    overlayKeyboardPan = 0
    keyboardScreenRect = nil
    driveKeyboardTransition(to: 0, duration: duration)
    handleKeyboardAvoidanceHide()
    emitVisualViewportIfChanged()
  }

  private func handleKeyboardAvoidanceHide() {
    guard !fitsContent else { return }
    if keyboardPan != 0 {
      keyboardPan = 0
      let (duration, curve) = keyboardAnimation
      if UIView.areAnimationsEnabled && duration > 0 {
        UIView.animate(withDuration: duration, delay: 0, options: [curve, .beginFromCurrentState]) { self.bounds.origin.y = 0 }
      } else {
        bounds.origin.y = 0
      }
    }
    guard keyboardBottomInset > 0 else { return }
    let savedOffset = pageScrollView.contentOffset
    keyboardBottomInset = 0
    syncPageScrollBottomInset()
    let minOffsetY = -pageScrollView.adjustedContentInset.top
    let maxOffsetY = max(
      minOffsetY,
      pageScrollView.contentSize.height + pageScrollView.adjustedContentInset.bottom - pageScrollView.bounds.height
    )
    let clampedY = max(minOffsetY, min(savedOffset.y, maxOffsetY))
    if abs(pageScrollView.contentOffset.y - clampedY) > 0.5 {
      pageScrollView.contentOffset = CGPoint(x: savedOffset.x, y: clampedY)
    }
  }

  // MARK: - Header Chrome Sync

  func findHeaderView(in container: UIView, depth: Int = 0) -> BakeHeaderView? {
    if depth > 4 { return nil }
    for sub in container.subviews {
      if let header = sub as? BakeHeaderView {
        return header
      }
      if let nested = findHeaderView(in: sub, depth: depth + 1) {
        return nested
      }
    }
    return nil
  }

  private static func blurStyle(_ raw: String?) -> UIBlurEffect.Style? {
    guard let raw, !raw.isEmpty, raw != "none" else { return nil }
    switch raw.lowercased() {
    case "regular": return .regular
    case "prominent": return .prominent
    case "light", "systemmaterial", "systemmateriallight": return .systemMaterialLight
    case "dark", "systemmaterialdark": return .systemMaterialDark
    case "ultrathin", "systemultrathinmaterial": return .systemUltraThinMaterial
    case "thin", "systemthinmaterial": return .systemThinMaterial
    case "thick", "systemthickmaterial": return .systemThickMaterial
    case "chrome", "systemchromematerial": return .systemChromeMaterial
    default: return .systemChromeMaterial
    }
  }

  private func makeBarItem(_ it: BakeHeaderItem, header: BakeHeaderView, spec: BakeHeaderSpec) -> UIBarButtonItem {
    let action = UIAction { [weak self, weak header] _ in
      guard let self, let header else { return }
      self.host.dispatchHeaderItemPress(for: header, itemId: it.id)
    }
    let itemTint = it.tintColor ?? spec.tintColor
    if #available(iOS 26.0, *) {
      let b: UIBarButtonItem
      if let s = it.systemImage, let img = UIImage(systemName: s) {
        b = UIBarButtonItem(image: img, primaryAction: action)
        b.accessibilityLabel = it.title ?? it.id
      } else {
        b = UIBarButtonItem(title: it.title ?? it.id, primaryAction: action)
      }
      b.isEnabled = !it.disabled
      b.tintColor = itemTint
      if let badge = it.badge {
        b.badge = Int(badge).map { .count($0) } ?? .string(badge)
      }
      return b
    }

    if let badge = it.badge {
      let btn = UIButton(type: .system)
      btn.tintColor = itemTint ?? .tintColor
      btn.isEnabled = !it.disabled
      if let s = it.systemImage, let img = UIImage(systemName: s) {
        btn.setImage(img, for: .normal)
        btn.accessibilityLabel = it.title ?? it.id
      } else {
        btn.setTitle(it.title ?? it.id, for: .normal)
      }
      btn.sizeToFit()
      btn.frame.size.width = max(32, btn.frame.width + 6)
      btn.frame.size.height = max(32, btn.frame.height)
      btn.addAction(action, for: .touchUpInside)

      let pill = UILabel()
      pill.text = badge
      pill.font = UIFont.systemFont(ofSize: 10, weight: .bold)
      pill.textColor = .white
      pill.backgroundColor = .systemRed
      pill.textAlignment = .center
      pill.layer.cornerRadius = 8
      pill.clipsToBounds = true
      let w = max(16, pill.intrinsicContentSize.width + 8)
      pill.frame = CGRect(x: btn.bounds.width - w * 0.55, y: -2, width: w, height: 16)
      btn.addSubview(pill)
      let barBtn = UIBarButtonItem(customView: btn)
      barBtn.isEnabled = !it.disabled
      barBtn.accessibilityLabel = it.title ?? it.id
      return barBtn
    }

    let b: UIBarButtonItem
    if let s = it.systemImage, let img = UIImage(systemName: s) {
      b = UIBarButtonItem(image: img, primaryAction: action)
      b.accessibilityLabel = it.title ?? it.id
    } else {
      b = UIBarButtonItem(title: it.title ?? it.id, primaryAction: action)
    }
    b.isEnabled = !it.disabled
    b.tintColor = itemTint
    return b
  }

  private func syncHeaderChromeIfNeeded() {
    if host.headerViewCount == 0 && !isHostingExternalHeader && observedHeaderView == nil {
      return
    }
    syncHeaderChrome()
  }

  func syncHeaderChromeForTesting() {
    syncHeaderChrome()
  }

  private func syncHeaderChrome() {
    if screenStack?.hostsTabs == true { return }
    guard !fitsContent, !isContainerMounted, !chromeSyncSuspended else { return }
    guard let vc = hostViewController() else { return }
    guard !vc.isMovingFromParent, !vc.isBeingDismissed else { return }
    let headerView = findHeaderView(in: pageContentView)
    if headerView !== observedHeaderView {
      lastAppliedHeaderSpec = nil
      observedHeaderView = headerView
      headerView?.onSpecChanged = { [weak self] in
        self?.schedulePostCommitChromeSync()
      }
    }

    guard let headerView, let spec = headerView.spec else {
      if isHostingExternalHeader {
        invalidateSystemBarCache()
        restoreHeaderChrome(animated: false)
        pageScrollView.contentInsetAdjustmentBehavior = .never
        syncPageScrollBottomInset()
        onNeedsFullScreenTopLayout?(false)
        syncSystemBarsToPageBackground()
      }
      return
    }

    guard let nav = vc.navigationController else {
      headerView.hostedExternally = false
      return
    }
    guard nav.topViewController === vc else { return }

    let wasHostingHeader = isHostingExternalHeader
    headerView.hostedExternally = true
    isHostingExternalHeader = true
    if !wasHostingHeader {
      setNeedsLayout()
    }

    if savedNavBar == nil {
      savedNavBar = SavedNavBarState(
        title: vc.navigationItem.title,
        largeDisplayMode: vc.navigationItem.largeTitleDisplayMode,
        tintColor: nav.navigationBar.tintColor,
        prefersLargeTitles: nav.navigationBar.prefersLargeTitles,
        hidden: nav.isNavigationBarHidden
      )
    }

    onNeedsFullScreenTopLayout?(true)
    if usesPageScrollView {
      // Only a bar the page runs under insets it; a hidden or transparent bar, or a screen
      // drawn edge to edge (env(safe-area-inset-*)), leaves the page its own insets.
      let underBar = !spec.transparent && !spec.hidden && !ignoresSafeArea
      let wantAdjustment: UIScrollView.ContentInsetAdjustmentBehavior = underBar ? .always : .never
      if pageScrollView.contentInsetAdjustmentBehavior != wantAdjustment {
        pageScrollView.contentInsetAdjustmentBehavior = wantAdjustment
        syncPageScrollBottomInset()
      }
      vc.setContentScrollView(pageScrollView, for: .top)
    }

    // A header without an explicit background color follows a dark page with transparent
    // scrollEdge + default translucent standard/compact material (never an opaque flat color).
    let isDarkPage = preferredStatusBarStyle == .lightContent
    if lastAppliedHeaderSpec != spec || lastAppliedHeaderDarkPage != isDarkPage {
      lastAppliedHeaderSpec = spec
      lastAppliedHeaderDarkPage = isDarkPage
      if spec.largeTitle { nav.navigationBar.prefersLargeTitles = true }
      applyHeader(spec, from: headerView, to: vc, isDarkPage: isDarkPage)
    }

    nav.navigationBar.tintColor = spec.tintColor ?? savedNavBar?.tintColor
    if nav.isNavigationBarHidden != spec.hidden {
      nav.setNavigationBarHidden(spec.hidden, animated: false)
    }
  }

  func applyHeader(_ spec: BakeHeaderSpec, from headerView: BakeHeaderView, to vc: UIViewController, isDarkPage: Bool) {
    let item = vc.navigationItem
    item.title = spec.title
    if #available(iOS 26.0, *) {
      let subtitle = spec.subtitle
      if item.subtitle != subtitle {
        if let tc = vc.transitionCoordinator {
          tc.animate(alongsideTransition: nil) { [weak vc] _ in
            vc?.navigationItem.subtitle = subtitle
          }
        } else {
          item.subtitle = subtitle
        }
      }
      item.titleView = nil
    } else if !spec.largeTitle, let sub = spec.subtitle, !sub.isEmpty {
      let stack = UIStackView()
      stack.axis = .vertical
      stack.alignment = .center
      stack.spacing = 0
      let tLbl = UILabel()
      tLbl.text = spec.title
      tLbl.font = UIFont.systemFont(ofSize: 16, weight: .semibold)
      tLbl.textColor = spec.titleColor ?? .label
      let sLbl = UILabel()
      sLbl.text = sub
      sLbl.font = UIFont.systemFont(ofSize: 12, weight: .regular)
      sLbl.textColor = spec.titleColor?.withAlphaComponent(0.75) ?? .secondaryLabel
      stack.addArrangedSubview(tLbl)
      stack.addArrangedSubview(sLbl)
      item.titleView = stack
    } else {
      item.titleView = nil
    }

    item.largeTitleDisplayMode = spec.largeTitle ? .always : .never
    item.backButtonTitle = spec.backTitle
    item.leftItemsSupplementBackButton = true
    item.leftBarButtonItems = spec.leftItems.map { makeBarItem($0, header: headerView, spec: spec) }
    item.rightBarButtonItems = spec.rightItems.reversed().map { makeBarItem($0, header: headerView, spec: spec) }

    let hasCustomAppearance = spec.transparent
      || spec.backgroundColor != nil
      || spec.blurEffect != nil
      || !spec.shadowVisible
      || spec.titleColor != nil
    if hasCustomAppearance {
      let a = UINavigationBarAppearance()
      if spec.transparent {
        a.configureWithTransparentBackground()
      } else if let bg = spec.backgroundColor {
        a.configureWithOpaqueBackground()
        a.backgroundColor = bg
      } else {
        a.configureWithDefaultBackground()
        if let style = Self.blurStyle(spec.blurEffect) {
          a.backgroundEffect = UIBlurEffect(style: style)
        }
      }
      if !spec.shadowVisible || spec.transparent {
        a.shadowColor = .clear
      }
      if isDarkPage && spec.backgroundColor == nil {
        Self.configureDarkPageBarTextAndButtons(on: a)
      }
      if let titleColor = spec.titleColor {
        a.titleTextAttributes[.foregroundColor] = titleColor
        a.largeTitleTextAttributes[.foregroundColor] = titleColor
      }
      item.standardAppearance = a
      item.compactAppearance = a
      if spec.transparent || spec.backgroundColor != nil {
        item.scrollEdgeAppearance = a
      } else {
        let edge = UINavigationBarAppearance()
        edge.configureWithTransparentBackground()
        if !spec.shadowVisible || isDarkPage {
          edge.shadowColor = .clear
        }
        if isDarkPage {
          Self.configureDarkPageBarTextAndButtons(on: edge)
        }
        edge.titleTextAttributes = a.titleTextAttributes
        edge.largeTitleTextAttributes = a.largeTitleTextAttributes
        item.scrollEdgeAppearance = edge
      }
    } else if isDarkPage {
      let standard = Self.darkPageStandardBarAppearance()
      let scrollEdge = Self.darkPageScrollEdgeBarAppearance()
      item.standardAppearance = standard
      item.compactAppearance = standard
      item.scrollEdgeAppearance = scrollEdge
    } else {
      item.standardAppearance = nil
      item.compactAppearance = nil
      item.scrollEdgeAppearance = nil
    }
  }

  private func detectOpaquePageBackground(in container: UIView, depth: Int = 0) -> UIColor? {
    if depth > 3 { return nil }
    let safeFrame = effectiveSafeFrame()
    let vpW = safeFrame.width > 0 ? safeFrame.width : viewportSize.width
    let vpH = safeFrame.height > 0 ? safeFrame.height : viewportSize.height
    guard vpW > 1 && vpH > 1 else { return nil }
    let minW = vpW * 0.9
    let minH = vpH * 0.75
    for child in container.subviews {
      if child.isHidden || child.alpha <= 0.01 { continue }
      // Only consider full-viewport wrappers starting near the top; ignore below-the-fold spacers, cards, or headers.
      let inScroll = container.convert(child.frame, to: pageContentView)
      guard inScroll.minY <= 16.0 && inScroll.width >= minW && inScroll.height >= minH else { continue }
      if let bg = child.backgroundColor, bg != .clear {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        if bg.getRed(&r, green: &g, blue: &b, alpha: &a), a > 0.5 {
          return bg
        }
      }
      if let nested = detectOpaquePageBackground(in: child, depth: depth + 1) {
        return nested
      }
    }
    return nil
  }

  /// Transparent scroll-edge appearance for a dark page: at scroll top no opaque bar is drawn,
  /// so the page's own background (including frame 0 from `.baked`) shines seamlessly edge-to-edge
  /// under the bar and interactive swipe-back slides with zero seam.
  static func darkPageScrollEdgeBarAppearance() -> UINavigationBarAppearance {
    let appearance = UINavigationBarAppearance()
    appearance.configureWithTransparentBackground()
    appearance.shadowColor = .clear
    configureDarkPageBarTextAndButtons(on: appearance)
    return appearance
  }

  /// Default translucent material appearance for a dark page when scrolled: UIKit's native blur /
  /// iOS 26 Liquid Glass darkened by `vc.overrideUserInterfaceStyle = .dark`, never a flat opaque
  /// rectangle.
  static func darkPageStandardBarAppearance() -> UINavigationBarAppearance {
    let appearance = UINavigationBarAppearance()
    appearance.configureWithDefaultBackground()
    configureDarkPageBarTextAndButtons(on: appearance)
    return appearance
  }

  private static func configureDarkPageBarTextAndButtons(on appearance: UINavigationBarAppearance) {
    appearance.titleTextAttributes = [.foregroundColor: UIColor.white]
    appearance.largeTitleTextAttributes = [.foregroundColor: UIColor.white]
    let btnAppearance = UIBarButtonItemAppearance()
    btnAppearance.normal.titleTextAttributes = [.foregroundColor: UIColor.white]
    appearance.buttonAppearance = btnAppearance
    appearance.backButtonAppearance = btnAppearance
    appearance.doneButtonAppearance = btnAppearance
    // The back chevron takes the shared bar's tint; this screen's own is light, and the bar's
    // tint stays the host's.
    if let chevron = UIImage(systemName: "chevron.backward")?.withTintColor(.white, renderingMode: .alwaysOriginal) {
      appearance.setBackIndicatorImage(chevron, transitionMaskImage: chevron)
    }
  }

  /// Whether this root is `vc`'s screen: the whole width of its view down to the bottom, from
  /// the top or the top of its safe area (under a navigation bar).
  private func isScreenOf(_ vc: UIViewController) -> Bool {
    guard !fitsContent, let vcView = vc.viewIfLoaded, vcView.bounds.width > 0, isDescendant(of: vcView) else {
      return false
    }
    let f = convert(bounds, to: vcView)
    return abs(f.minX) <= 0.5
      && abs(f.width - vcView.bounds.width) <= 0.5
      && abs(f.maxY - vcView.bounds.height) <= 0.5
      && f.minY <= vcView.safeAreaInsets.top + 0.5
  }

  private func hostViewController() -> UIViewController? {
    nearestViewController()
  }

  private func nearestViewController() -> UIViewController? {
    var responder: UIResponder? = next
    while let r = responder {
      if let vc = r as? UIViewController { return vc }
      responder = r.next
    }
    return nil
  }

  /// Mirrors a full-viewport page background color onto `self` and `pageScrollView`, updates
  /// `preferredStatusBarStyle`, and for a full-screen `BakeNativeRootView` (`isScreenOf(vc)`) on a
  /// dark page configures per-VC `overrideUserInterfaceStyle = .dark`, transparent
  /// `scrollEdgeAppearance`, and default translucent `standardAppearance` / `compactAppearance`
  /// (never an opaque flat bar color). Only mutates `nav.navigationBar.tintColor` and
  /// `vc.view.backgroundColor` when `syncsHostSystemChrome` is explicitly opted in.
  private func syncSystemBarsToPageBackground() {
    guard !fitsContent, let doc else { return }
    let rootBgArgb = bake_doc_root_bg_argb(doc)
    let hasOpaqueRootBg = ((rootBgArgb >> 24) & 0xFF) > 128

    let bg: UIColor
    if hasOpaqueRootBg {
      if lastSystemBarBgArgb == rootBgArgb, let cached = lastSystemBarBg {
        bg = cached
      } else {
        bg = bakeColor(rootBgArgb)
      }
    } else if let detected = detectOpaquePageBackground(in: pageContentView) {
      bg = detected
    } else {
      return
    }

    if backgroundColor != bg {
      backgroundColor = bg
    }
    if pageScrollView.backgroundColor != bg {
      pageScrollView.backgroundColor = bg
    }

    var r: CGFloat = 1, g: CGFloat = 1, b: CGFloat = 1, a: CGFloat = 1
    guard bg.getRed(&r, green: &g, blue: &b, alpha: &a) else { return }
    let luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
    let isDark = luminance < 0.5
    let nextStatusBarStyle: UIStatusBarStyle = isDark ? .lightContent : .darkContent
    if preferredStatusBarStyle != nextStatusBarStyle {
      preferredStatusBarStyle = nextStatusBarStyle
      onPreferredChromeStyleChanged?()
    }

    let prevBg = lastSystemBarBg
    lastSystemBarBgArgb = hasOpaqueRootBg ? rootBgArgb : 0
    lastSystemBarBg = bg

    guard !chromeSyncSuspended, let vc = hostViewController() else { return }
    guard !vc.isMovingFromParent, !vc.isBeingDismissed else { return }
    // The page's own screen: its navigation bar follows a dark page via per-VC
    // `overrideUserInterfaceStyle = .dark`, transparent `scrollEdgeAppearance`, and default
    // translucent `standardAppearance` / `compactAppearance`. The host's view, the shared bar's
    // tint and other screens stay the host's unless it opts in (`syncsHostSystemChrome`).
    let syncsHost = syncsHostSystemChrome
    guard syncsHost || (!isContainerMounted && isScreenOf(vc)) else {
      if savedSystemChrome != nil {
        invalidateSystemBarCache()
        restoreSavedSystemChrome()
      }
      return
    }
    let nav = vc.navigationController
    if let nav, nav.topViewController !== vc { return }

    let navBarVisible = (nav != nil && !(nav?.isNavigationBarHidden ?? true))
    if systemBarSyncedWithVC
      && prevBg == bg
      && lastSystemBarIsDark == isDark
      && lastSystemBarExternalHeader == isHostingExternalHeader
      && lastSystemBarNavVisible == navBarVisible
    {
      return
    }
    lastSystemBarIsDark = isDark
    lastSystemBarExternalHeader = isHostingExternalHeader
    lastSystemBarNavVisible = navBarVisible
    systemBarSyncedWithVC = true

    if !isDark && !syncsHost {
      if savedSystemChrome != nil {
        restoreSavedSystemChrome()
      }
      vc.setNeedsStatusBarAppearanceUpdate()
      return
    }

    if savedSystemChrome == nil {
      savedSystemChrome = SavedSystemChrome(
        viewController: vc,
        navBarTintColor: nav?.navigationBar.tintColor,
        hasSavedNavBarTint: nav != nil,
        didMutateNavBarTint: false,
        vcBackgroundColor: vc.view.backgroundColor,
        didMutateVcBackgroundColor: false,
        overrideUserInterfaceStyle: vc.overrideUserInterfaceStyle,
        didMutateOverrideUserInterfaceStyle: false,
        standardAppearance: vc.navigationItem.standardAppearance,
        scrollEdgeAppearance: vc.navigationItem.scrollEdgeAppearance,
        compactAppearance: vc.navigationItem.compactAppearance
      )
    } else if savedSystemChrome?.hasSavedNavBarTint == false, let nav {
      savedSystemChrome?.navBarTintColor = nav.navigationBar.tintColor
      savedSystemChrome?.hasSavedNavBarTint = true
    }

    if isDark {
      if vc.overrideUserInterfaceStyle != .dark {
        savedSystemChrome?.didMutateOverrideUserInterfaceStyle = true
        vc.overrideUserInterfaceStyle = .dark
      }
      registerWindowTraitObserverIfNeeded()
      if usesPageScrollView, !isHostingExternalHeader, isScreenOf(vc) {
        vc.setContentScrollView(pageScrollView, for: .top)
      }
    } else if let saved = savedSystemChrome {
      unregisterWindowTraitObserver()
      if saved.didMutateOverrideUserInterfaceStyle,
         vc.overrideUserInterfaceStyle != saved.overrideUserInterfaceStyle
      {
        vc.overrideUserInterfaceStyle = saved.overrideUserInterfaceStyle
        savedSystemChrome?.didMutateOverrideUserInterfaceStyle = false
      }
    }

    if !isHostingExternalHeader {
      if isDark && navBarVisible {
        let standard = Self.darkPageStandardBarAppearance()
        let scrollEdge = Self.darkPageScrollEdgeBarAppearance()
        vc.navigationItem.standardAppearance = standard
        vc.navigationItem.compactAppearance = standard
        vc.navigationItem.scrollEdgeAppearance = scrollEdge
        if syncsHost, savedSystemChrome?.hasSavedNavBarTint == true {
          savedSystemChrome?.didMutateNavBarTint = true
          nav?.navigationBar.tintColor = .white
        }
      } else if !isDark, let saved = savedSystemChrome {
        vc.navigationItem.standardAppearance = saved.standardAppearance
        vc.navigationItem.scrollEdgeAppearance = saved.scrollEdgeAppearance
        vc.navigationItem.compactAppearance = saved.compactAppearance
        if saved.didMutateNavBarTint {
          nav?.navigationBar.tintColor = saved.navBarTintColor
          savedSystemChrome?.didMutateNavBarTint = false
        }
      }
    }

    if syncsHost, vc.view.backgroundColor != bg {
      savedSystemChrome?.didMutateVcBackgroundColor = true
      vc.view.backgroundColor = bg
    }
    vc.setNeedsStatusBarAppearanceUpdate()
  }

  private func updateMotionLink() {
    guard let doc else { return }
    let active = bake_doc_has_active_motion(doc) != 0
    if active && motionDisplayLink == nil {
      let link = BakeNativeDisplayLink(highRefreshRate: true) { [weak self] _ in
        guard let self, let d = self.doc else { return }
        let remaining = bake_doc_tick_motion(d, CACurrentMediaTime() * 1000.0)
        self.syncFixedWrapperBackdropAlpha()
        if self.fitsContent {
          self.updateContentHeightIfNeeded()
        }
        if remaining == 0 {
          self.motionDisplayLink?.invalidate()
          self.motionDisplayLink = nil
          self.schedulePostCommitChromeSync()
        }
      }
      link.add()
      motionDisplayLink = link
    } else if !active, let link = motionDisplayLink {
      link.invalidate()
      motionDisplayLink = nil
    }
  }

  #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
  /// Connects this root to `bake dev` at `address` (`host:port`), which then sends it stylesheet
  /// and JS updates and full reloads (`BakeDevClient`). `build` is the number of the build this
  /// root loads. Returns false when `address` is not an address.
  @discardableResult
  func connectDevServer(_ address: String, build: UInt32 = 0) -> Bool {
    let client = BakeDevClient(address: address, build: build, onFrame: { [weak self] frame in
      self?.applyDevFrame(frame)
    })
    guard let client else { return false }
    devClient?.close()
    devClient = client
    devBuild = build
    if let devShown { client.send(devShown) }
    return true
  }

  /// An app started with `BAKE_DEV_SERVER` in its environment connects to that dev server.
  private func connectDevServerFromEnvironmentIfNeeded() {
    guard devClient == nil else { return }
    let env = ProcessInfo.processInfo.environment
    guard let address = env["BAKE_DEV_SERVER"], !address.isEmpty else { return }
    // Without `BAKE_DEV_BUILD`, the build is the name of its directory (`.bake/dev/<n>`).
    let named = env["BAKE_DEV_BUILD"].flatMap { UInt32($0) }
    let build = named ?? bundleDirectory.flatMap { UInt32($0.lastPathComponent) } ?? 0
    if !connectDevServer(address, build: build) {
      NSLog("[BakeNative] BAKE_DEV_SERVER is not host:port: %@", address)
    }
  }

  /// The current build is on screen in `phase` (`baked` or `hydrated`): says so to the dev server.
  private func noteDevShown(phase: String, ms: Double? = nil) {
    guard !devReloading else { return }
    let sinceCreated = (CFAbsoluteTimeGetCurrent() - createdAt) * 1000.0
    let frame = BakeDevProtocol.shown(build: devBuild, ms: ms ?? sinceCreated, phase: phase)
    devShown = frame
    devClient?.send(frame)
  }

  private func commitForDev() {
    guard let doc, viewportSize.width > 0, viewportSize.height > 0 else { return }
    var stats = bake_commit_stats()
    bake_doc_commit(doc, Float(viewportSize.width), Float(viewportSize.height), &stats)
    let settled = settlePendingLayoutUpdates(doc: doc)
    metrics.lastLayoutMs = stats.layout_ms + settled.layout_ms
    metrics.lastHostCalls = stats.host_calls + settled.host_calls
    syncPostCommitChrome()
  }

  /// Applies one frame from the dev server and answers it.
  private func applyDevFrame(_ frame: BakeDevFrame) {
    guard let client = devClient, let doc else { return }
    let t0 = CFAbsoluteTimeGetCurrent()
    func ms() -> Double { (CFAbsoluteTimeGetCurrent() - t0) * 1000.0 }
    switch frame {
    case let .css(seq, key, css):
      key.withCString { keyPtr in
        css.withCString { cssPtr in
          _ = bake_doc_set_stylesheet(doc, keyPtr, strlen(keyPtr), cssPtr, strlen(cssPtr))
        }
      }
      commitForDev()
      client.send(BakeDevProtocol.applied(seq: seq, level: 0, ms: ms()))

    case let .js(seq, _, bytes):
      guard let rt = runtime else {
        // The patch is for a runtime that is not there yet: the bundle it starts from is the
        // old one, so only a reload brings this root to the new build.
        client.send(BakeDevProtocol.error(seq: seq, message: "the JS runtime has not started", needsReload: true))
        return
      }
      var errBuf = [CChar](repeating: 0, count: 4096)
      let rc: Int32 = bytes.withUnsafeBytes { raw -> Int32 in
        guard let ptr = raw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return -1 }
        return "hmr-\(seq).hbc".withCString { urlPtr in
          bake_jsi_eval_bundle(rt, ptr, raw.count, urlPtr, &errBuf, errBuf.count)
        }
      }
      // What the patch did is in the document, also when it threw part of the way: show it.
      commitForDev()
      guard rc == 0 else {
        let thrown = String(cString: errBuf)
        client.send(BakeDevProtocol.jsError(seq: seq, message: thrown.isEmpty ? "the update failed" : thrown))
        return
      }
      // The HMR runtime leaves the level it applied (1 a boundary took it, 2 the root rendered
      // again); a patch that does not say is a level 1.
      let left = "__bakeHmrLastLevel".withCString { bake_jsi_take_global_number(rt, $0, 1) }
      let level = (0.0...3.0).contains(left) ? Int(left) : 1
      client.send(BakeDevProtocol.applied(seq: seq, level: level, ms: ms()))

    case let .reload(seq, build, dir):
      let directory = URL(fileURLWithPath: dir, isDirectory: true)
      let hasBundle = ["app.hbc", "app.js"].contains { name in
        FileManager.default.fileExists(atPath: directory.appendingPathComponent(name).path)
      }
      guard hasBundle else {
        client.send(BakeDevProtocol.error(seq: seq, message: "no app.hbc or app.js in \(dir)", needsReload: false))
        return
      }
      devReloading = true
      resetDocument()
      loadBundle(
        at: directory,
        screen: bundleScreen,
        params: bundleParams,
        initialSize: bounds.width > 0 ? nil : bundleInitialSize,
        deferHermes: false
      )
      devReloading = false
      devBuild = build
      client.build = build
      let took = ms()
      client.send(BakeDevProtocol.applied(seq: seq, level: 3, ms: took))
      noteDevShown(phase: hermesStarted ? "hydrated" : "baked", ms: took)

    case .restart:
      client.close()
      devClient = nil
      exit(0)
    }
  }

  /// Empties this root for another bundle: the mounted document ends (`releaseDocument`) and an
  /// empty one starts on the same views. The root's observers and its window stay.
  private func resetDocument() {
    screenStack?.removeTabs()
    endEditing(true)
    uncaughtErrors.removeAll()
    uncaughtErrorPanel?.removeFromSuperview()
    uncaughtErrorPanel = nil
    releaseDocument()
    hermesStarted = false
    cssAutoLoaded = false
    pendingBundle = nil
    pendingHostEvents.removeAll()
    pendingPreHermesEvents.removeAll()
    metrics = BakeNativeMetrics()
    measuredContentHeight = 0
    lastVisualViewportSent = nil
    hoverPointerNode = nil
    lastDispatchedScrollX = -.greatestFiniteMagnitude
    lastDispatchedScrollY = -.greatestFiniteMagnitude
    devShown = nil
    let inset = pageScrollView.adjustedContentInset
    pageScrollView.setContentOffset(CGPoint(x: -inset.left, y: -inset.top), animated: false)
    // The new document has been told nothing yet: the environment and the safe area go again.
    lastEnvDark = nil
    lastEnvScale = 0
    lastEnvRtl = 255
    lastEnvFontScale = 0
    createDocument()
    if hasExplicitSafeAreaInsets, let doc {
      let insets = lastReportedCssSafeInsets
      bake_doc_set_root_insets(doc, Float(insets.top), Float(insets.right), Float(insets.bottom), Float(insets.left))
    } else {
      lastReportedCssSafeInsets = .zero
    }
  }
  #endif

  public func destroy() {
    screenStack?.removeTabs()
    pendingMount = nil
    #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
    devClient?.close()
    devClient = nil
    #endif
    restoreNavigationChrome(animated: false)
    keyboardLink?.invalidate()
    keyboardLink = nil
    keyboardMotion.removeFromSuperview()
    if let obs = keyboardChangeObserver {
      NotificationCenter.default.removeObserver(obs)
      keyboardChangeObserver = nil
    }
    if let obs = keyboardShowObserver {
      NotificationCenter.default.removeObserver(obs)
      keyboardShowObserver = nil
    }
    if let obs = keyboardHideObserver {
      NotificationCenter.default.removeObserver(obs)
      keyboardHideObserver = nil
    }
    for obs in editingBeganObservers {
      NotificationCenter.default.removeObserver(obs)
    }
    editingBeganObservers.removeAll()
    for obs in visibilityObservers {
      NotificationCenter.default.removeObserver(obs)
    }
    visibilityObservers.removeAll()
    if let token = linkingToken {
      BakeNativeLinking.unsubscribe(token)
      linkingToken = nil
    }
    releaseDocument()
  }

  /// Ends the mounted document: what it holds outside its own views (overlays, pinned chrome,
  /// timers), the JS runtime, then the document, whose views leave `pageContentView`.
  private func releaseDocument() {
    pendingDeferredHermes = false
    deferredHermesFallback?.cancel()
    deferredHermesFallback = nil
    deferredHermesDisplayLink?.invalidate()
    deferredHermesDisplayLink = nil
    teardownModalOverlay()
    teardownOpenSheet(animated: false)
    teardownOverlayBackdrop()
    teardownFixedOverlay()
    pinnedTabBar?.bakeIsPinnedChrome = false
    pinnedTabBar = nil
    pinnedTabBarOriginalParent = nil
    tabBarHostView = nil
    motionDisplayLink?.invalidate()
    motionDisplayLink = nil
    for subscription in moduleSubscriptions.values { subscription.cancel() }
    moduleSubscriptions.removeAll()
    host.cancelAllTimers()
    host.clearPendingCustomEvents()
    // Free Hermes runtime BEFORE doc so Hades GC finalizers push into live release_queue!
    if let rt = runtime {
      runtime = nil
      bake_jsi_runtime_free(rt)
    }
    if let d = doc {
      doc = nil
      host.docPtr = nil
      bake_apple_doc_release_extras(d)
      _ = bake_doc_drain_release_queue(d)
      bake_doc_free(d)
    }
  }
}

// MARK: - Hoisted Overlay Container

/// Holds the page's hoisted overlays (a fixed dialog over the navigation bar) outside the root
/// view; VoiceOver's escape inside it is the page's close request.
/// Transparent host wrapper that forwards hit-tests only to its subviews (never intercepting
/// touches itself when a hoisted scrim sets `pointer-events: none` while fading out).
@MainActor
private final class BakePassThroughContainerView: UIView {
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let hit = super.hitTest(point, with: event)
    return hit === self ? nil : hit
  }
}

@MainActor
final class BakeOverlayContainerView: UIView {
  var canPan: (() -> Bool)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    isMultipleTouchEnabled = true
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
    guard let pan = gesture as? UIPanGestureRecognizer else { return super.gestureRecognizerShouldBegin(gesture) }
    let velocity = pan.velocity(in: self)
    guard canPan?() == true, abs(velocity.y) > abs(velocity.x) else { return false }
    let hit = hitTest(pan.location(in: self), with: nil)
    guard bakeEffectiveTouchActionAxes(from: hit, stopAt: self).allowY else { return false }
    var current = hit
    while let view = current, view !== self {
      if let scroll = view as? UIScrollView, scroll.isScrollEnabled, scroll.contentSize.height > scroll.bounds.height {
        return false
      }
      current = view.superview
    }
    return true
  }

  var onAccessibilityEscape: (@MainActor () -> Bool)?

  override func accessibilityPerformEscape() -> Bool {
    onAccessibilityEscape?() ?? false
  }
}

// MARK: - Full-Screen Modal View Controller (`dialog.showModal()`)

@MainActor
final class BakeModalViewController: UIViewController {
  let scrimView = UIView()
  var onViewportChange: (@MainActor (CGSize, UIEdgeInsets) -> Void)?
  var onEscapeKey: (@MainActor () -> Void)?
  private var dismissKeyboardTap: BakeDismissKeyboardTapGesture?
  private var lastReportedSize: CGSize = .zero
  private var lastReportedInsets: UIEdgeInsets = .zero

  override init(nibName nibNameOrNil: String?, bundle nibBundleOrNil: Bundle?) {
    super.init(nibName: nibNameOrNil, bundle: nibBundleOrNil)
    modalPresentationStyle = .overFullScreen
    modalPresentationCapturesStatusBarAppearance = true
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override var preferredStatusBarStyle: UIStatusBarStyle {
    switch overrideUserInterfaceStyle {
    case .dark: return .lightContent
    case .light: return .darkContent
    default: return .default
    }
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .clear
    view.accessibilityViewIsModal = true
    scrimView.frame = view.bounds
    scrimView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    scrimView.isAccessibilityElement = false
    view.addSubview(scrimView)

    let dismissKb = BakeDismissKeyboardTapGesture { [weak self] _ in
      self?.view.endEditing(true)
    }
    view.addGestureRecognizer(dismissKb)
    dismissKeyboardTap = dismissKb
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    scrimView.frame = view.bounds
    reportViewportIfChanged()
  }

  override func viewSafeAreaInsetsDidChange() {
    super.viewSafeAreaInsetsDidChange()
    reportViewportIfChanged()
  }

  private func reportViewportIfChanged() {
    let sz = view.bounds.size
    let insets = view.safeAreaInsets
    guard sz.width > 0, sz.height > 0 else { return }
    let sizeChanged = abs(sz.width - lastReportedSize.width) > 0.5
      || abs(sz.height - lastReportedSize.height) > 0.5
    let insetsChanged = abs(insets.top - lastReportedInsets.top) > 0.5
      || abs(insets.right - lastReportedInsets.right) > 0.5
      || abs(insets.bottom - lastReportedInsets.bottom) > 0.5
      || abs(insets.left - lastReportedInsets.left) > 0.5
    guard sizeChanged || insetsChanged else { return }
    lastReportedSize = sz
    lastReportedInsets = insets
    onViewportChange?(sz, insets)
  }

  override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    if presses.contains(where: { $0.key?.keyCode == .keyboardEscape }) {
      onEscapeKey?()
      return
    }
    super.pressesBegan(presses, with: event)
  }

  /// VoiceOver's escape (the two-finger scrub) is the dialog's close request, as Escape is.
  override func accessibilityPerformEscape() -> Bool {
    guard let onEscapeKey else { return false }
    onEscapeKey()
    return true
  }
}

// MARK: - Content-Sized Sheet View Controller (`<dialog open>`)

@MainActor
final class BakeSheetViewController: UIViewController, UISheetPresentationControllerDelegate {
  private static let contentDetentId = UISheetPresentationController.Detent.Identifier("bakeSheetContent")
  private let scrollContainer = UIScrollView()
  private weak var hostedView: UIView?
  private var lastOpenSnapshot: UIView?
  private var snapshotScheduled: Bool = false
  private var contentHeight: CGFloat = 240
  private var sheetConfigured: Bool = false
  var onUserDismiss: (@MainActor () -> Void)?
  private var dismissKeyboardTap: BakeDismissKeyboardTapGesture?

  override init(nibName nibNameOrNil: String?, bundle nibBundleOrNil: Bundle?) {
    super.init(nibName: nibNameOrNil, bundle: nibBundleOrNil)
    modalPresentationStyle = .pageSheet
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override var preferredStatusBarStyle: UIStatusBarStyle {
    switch overrideUserInterfaceStyle {
    case .dark: return .lightContent
    case .light: return .darkContent
    default: return .default
    }
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    scrollContainer.frame = view.bounds
    scrollContainer.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    scrollContainer.alwaysBounceVertical = false
    view.addSubview(scrollContainer)

    let dismissKb = BakeDismissKeyboardTapGesture { [weak self] _ in
      self?.view.endEditing(true)
    }
    view.addGestureRecognizer(dismissKb)
    dismissKeyboardTap = dismissKb

    configureSheetIfNeeded()
  }

  private func configureSheetIfNeeded() {
    guard !sheetConfigured, let sheet = sheetPresentationController else { return }
    sheetConfigured = true
    sheet.delegate = self
    sheet.prefersGrabberVisible = true
    sheet.prefersScrollingExpandsWhenScrolledToEdge = true
    if #available(iOS 16.0, *) {
      let customDetent = UISheetPresentationController.Detent.custom(identifier: Self.contentDetentId) { [weak self] context in
        let targetH = max(120, self?.contentHeight ?? 240)
        return min(targetH, context.maximumDetentValue)
      }
      sheet.detents = [customDetent]
      sheet.selectedDetentIdentifier = Self.contentDetentId
    } else {
      sheet.detents = [.medium()]
    }
  }

  func attach(view contentView: UIView, frame: CGRect) {
    loadViewIfNeeded()
    configureSheetIfNeeded()
    hostedView = contentView
    let isScrollableContent = contentView is UIScrollView
    if isScrollableContent {
      scrollContainer.isHidden = true
      if contentView.superview !== view {
        contentView.removeFromSuperview()
        view.addSubview(contentView)
      }
    } else {
      scrollContainer.isHidden = false
      if contentView.superview !== scrollContainer {
        contentView.removeFromSuperview()
        scrollContainer.addSubview(contentView)
      }
    }
    let w = frame.width > 0 ? frame.width : max(view.bounds.width, 320)
    let h = max(frame.height, 1)
    let targetFrame = (isScrollableContent && !view.bounds.isEmpty)
      ? view.bounds
      : CGRect(x: 0, y: 0, width: w, height: h)
    contentView.bakeStickyOffset = .zero
    if let framed = contentView as? BakeFramedView {
      framed.applyFrame(targetFrame)
    } else {
      bakeApplyFrame(contentView, targetFrame)
    }
    if !isScrollableContent {
      scrollContainer.contentSize = CGSize(width: w, height: h)
    }
    if let bg = contentView.backgroundColor, bg != .clear {
      view.backgroundColor = bg
    }
    let effectiveH = (contentView as? UIScrollView).map { max(h, $0.contentSize.height) } ?? h
    let desiredH = max(120, effectiveH + 24)
    if abs(desiredH - contentHeight) > 1.0 {
      contentHeight = desiredH
      if #available(iOS 16.0, *), let sheet = sheetPresentationController {
        if isBeingPresented {
          if let tc = transitionCoordinator {
            tc.animate(alongsideTransition: nil) { [weak self] _ in
              guard let self, let s = self.sheetPresentationController else { return }
              s.animateChanges {
                s.invalidateDetents()
              }
            }
          }
        } else if presentingViewController != nil {
          sheet.animateChanges {
            sheet.invalidateDetents()
          }
        } else {
          sheet.invalidateDetents()
        }
      }
    }
    scheduleOpenSnapshot()
  }

  private func scheduleOpenSnapshot() {
    guard !snapshotScheduled else { return }
    snapshotScheduled = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.snapshotScheduled = false
      self.captureOpenSnapshot()
    }
  }

  private func makeSnapshotView() -> UIView? {
    if let snap = view.snapshotView(afterScreenUpdates: false) {
      return snap
    }
    let bounds = view.bounds
    guard !bounds.isEmpty else { return nil }
    let format = UIGraphicsImageRendererFormat(for: view.traitCollection)
    format.opaque = false
    let image = UIGraphicsImageRenderer(bounds: bounds, format: format).image { ctx in
      view.layer.render(in: ctx.cgContext)
    }
    let imageView = UIImageView(image: image)
    imageView.frame = bounds
    return imageView
  }

  func captureOpenSnapshot() {
    guard view.window != nil, !isBeingDismissed, !view.bounds.isEmpty else { return }
    guard let hosted = hostedView, !hosted.isHidden else { return }
    if isBeingPresented, let tc = transitionCoordinator {
      // Capture an immediate fallback snapshot so even a rapid tap mid-presentation freezes the
      // open content, then refresh once the presentation transition finishes.
      if lastOpenSnapshot == nil, let snap = makeSnapshotView() {
        lastOpenSnapshot = snap
      }
      tc.animate(alongsideTransition: nil) { [weak self] _ in
        self?.captureOpenSnapshot()
      }
      return
    }
    if let snap = makeSnapshotView() {
      lastOpenSnapshot = snap
    }
  }

  /// Replaces the live hosted view with the last open snapshot right before native sheet dismissal
  /// so closing state mutations (`open = false`, `product = null`) never swap or clear the sheet's
  /// contents mid-slide-down animation.
  func freezeForDismiss() -> Bool {
    guard let snap = lastOpenSnapshot else { return false }
    lastOpenSnapshot = nil
    hostedView?.isHidden = true
    scrollContainer.isHidden = true
    snap.frame = view.bounds
    snap.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(snap)
    return true
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    captureOpenSnapshot()
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    scrollContainer.frame = view.bounds
    if let hosted = hostedView, hosted is UIScrollView, hosted.superview === view {
      let targetFrame = view.bounds
      if hosted.frame != targetFrame {
        if let framed = hosted as? BakeFramedView {
          framed.applyFrame(targetFrame)
        } else {
          bakeApplyFrame(hosted, targetFrame)
        }
      }
    }
    if lastOpenSnapshot == nil && view.window != nil && !view.bounds.isEmpty && !isBeingDismissed {
      scheduleOpenSnapshot()
    }
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    onUserDismiss?()
  }
}
#endif
