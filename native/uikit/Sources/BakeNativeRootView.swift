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
  let host = BakeUIKitHost()
  var moduleSubscriptions = [String: BakeNativeSubscription]()
  var screenStack: BakeScreenStack?
  var isContainerMounted = false
  var pendingMount: (@MainActor (BakeNativeRootView, CGSize) -> Void)?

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

  let pageScrollView: BakeScrollView = {
    let scroll = BakeScrollView()
    scroll.isPageRootScroll = true
    return scroll
  }()
  // A positioned child can be attached directly to the page. Keep the same overflow
  // accessibility and z-ordered touch dispatch as nested layout containers.
  let pageContentView: UIView = {
    let view = BakeView(frame: .zero)
    view.isRootContainer = true
    return view
  }()
  var hasExplicitScrollsPage: Bool = false
  var usesPageScrollView: Bool {
    fitsContent || (scrollsPage && (hasExplicitScrollsPage || !host.hasSafeAreaSwiftUIScene))
  }
  var doc: OpaquePointer?
  var runtime: OpaquePointer?
  var viewportSize: CGSize = .zero
  var pendingBundle: Data?
  var pendingHostEvents: [(String, Any?)] = []
  var pendingPreHermesEvents: [(BakeUIKitHost.HandlerBinding, String, Double, Any?)] = []
  var hermesStarted = false
  var cssAutoLoaded = false
  var motionDisplayLink: BakeNativeDisplayLink?
  var dismissKeyboardTap: BakeDismissKeyboardTapGesture?
  var linkingToken: UUID?
  var measuredContentHeight: CGFloat = 0
  var intrinsicCommitScheduled = false
  var isSettlingLayoutUpdates = false

  // What the last `loadBundle` asked for: a dev reload opens the new build the same way.
  var bundleScreen: String?
  var bundleParams: [String: String]?
  var bundleInitialSize: CGSize?

  #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
  // `bake dev` (BakeDevClient): the build on screen, and the `shown` frame that says so.
  var devClient: BakeDevClient?
  var devBuild: UInt32 = 0
  var devShown: Data?
  var devReloading = false
  let createdAt = CFAbsoluteTimeGetCurrent()
  #endif

  nonisolated(unsafe) var keyboardChangeObserver: NSObjectProtocol?
  nonisolated(unsafe) var keyboardShowObserver: NSObjectProtocol?
  nonisolated(unsafe) var keyboardHideObserver: NSObjectProtocol?
  /// Text field and text view focus, to bring a field focused with the keyboard up into view.
  var editingBeganObservers: [NSObjectProtocol] = []
  var keyboardBottomInset: CGFloat = 0
  /// The keyboard's frame on screen (window coordinates) while it is up, and its animation.
  var keyboardScreenRect: CGRect?
  var keyboardAnimation: (duration: Double, curve: UIView.AnimationOptions) = (0.25, [])
  /// How far the page is panned up (the root's bounds origin) to keep a field in a
  /// `position: fixed` box above the keyboard: Safari's visual viewport offsetTop.
  var keyboardPan: CGFloat = 0
  var overlayKeyboardPan: CGFloat = 0 {
    didSet {
      guard oldValue != overlayKeyboardPan else { return }
      hoistedOverlayView?.bakeStickyOffset = CGPoint(x: 0, y: -overlayKeyboardPan)
      emitVisualViewportIfChanged()
    }
  }
  var resolvedScreen: String?
  var resolvedScreenGroup: String?
  var resolvedScreenParamsJson: String?
  var screenGroupDefaultsKey: String = "bakenative.screenGroup.default"

  var keyboardOverlap: CGFloat = 0
  var keyboardAvoidanceMode: String = "auto"
  var keyboardLink: BakeNativeDisplayLink?
  let keyboardMotion = UIView()
  var keyboardAnimTargetH: CGFloat = 0
  var keyboardCurrentRenderedH: CGFloat = 0

  var lastVisualViewportSent: BakeVisualViewportSnapshot?

  var lastVisibilitySent: String = "visible"
  nonisolated(unsafe) var visibilityObservers: [NSObjectProtocol] = []

  weak var pinnedTabBar: BakeTabBarView?
  weak var pinnedTabBarOriginalParent: UIView?
  var pinnedTabBarOriginalIndex: Int = 0
  weak var tabBarHostView: UIView?
  var tabBarBottomInset: CGFloat = 0

  var overlayContainerView: UIView?
  var scrimView: UIView?
  var scrimTapGesture: BakeNativeTapGesture?
  var overlayDismissKeyboardTap: BakeDismissKeyboardTapGesture?
  weak var hoistedOverlayView: UIView?
  weak var hoistedOverlayOriginalParent: UIView?
  var hoistedOverlayOriginalIndex: Int = 0
  var hoistedOverlayPrevA11yModal: Bool = false

  struct HoistedFixedEntry {
    weak var view: UIView?
    weak var originalParent: UIView?
    var originalIndex: Int
  }

  struct PendingSheetDismiss {
    weak var vc: BakeSheetViewController?
    weak var view: UIView?
    weak var originalParent: UIView?
    var originalIndex: Int
  }

  var fixedOverlayContainer: UIView?
  var fixedOverlayDismissKeyboardTap: BakeDismissKeyboardTapGesture?
  var fixedWrapperBackdropView: UIView?
  var savedWrapperScrimBg: UIColor?
  weak var activeFixedScrimView: UIView?
  weak var activeFixedScrimOriginalParent: UIView?
  var activeFixedScrimOriginalIndex: Int = 0
  var hoistedFixedForegroundViews: [HoistedFixedEntry] = []

  var presentedModalVC: BakeModalViewController?
  weak var hoistedModalView: UIView?
  weak var hoistedModalOriginalParent: UIView?
  var hoistedModalOriginalIndex: Int = 0
  var hoistedModalPrevA11yModal: Bool = false
  var modalViewportActive: Bool = false
  var lastModalViewportSize: CGSize = .zero
  var lastModalSafeInsets: UIEdgeInsets = .zero

  var presentedSheetVC: BakeSheetViewController?
  weak var hoistedSheetView: UIView?
  weak var hoistedSheetOriginalParent: UIView?
  var hoistedSheetOriginalIndex: Int = 0
  var pendingSheetDismiss: PendingSheetDismiss?

  struct SavedNavBarState {
    var title: String?
    var largeDisplayMode: UINavigationItem.LargeTitleDisplayMode
    var tintColor: UIColor?
    var prefersLargeTitles: Bool
    var hidden: Bool
  }

  struct SavedSystemChrome {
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

  var savedNavBar: SavedNavBarState?
  var savedSystemChrome: SavedSystemChrome?
  var windowTraitObservation: AnyObject?
  weak var observedTraitWindow: UIWindow?
  var chromeSyncSuspended: Bool = false
  var lastAppliedHeaderSpec: BakeHeaderSpec?
  /// Whether the header's bar last followed a dark page background.
  var lastAppliedHeaderDarkPage: Bool = false
  weak var observedHeaderView: BakeHeaderView?
  var isHostingExternalHeader: Bool = false
  var hasExplicitSafeAreaInsets: Bool = false
  var appliedLayoutSafeInsets: UIEdgeInsets = .zero
  var lastReportedCssSafeInsets: UIEdgeInsets = .zero
  var pendingDeferredHermes: Bool = false
  var deferredHermesFallback: DispatchWorkItem?
  var deferredHermesDisplayLink: BakeNativeDisplayLink?
  var chromeSyncScheduled: Bool = false
  var lastSystemBarBgArgb: UInt32 = 0
  var lastSystemBarBg: UIColor?
  var lastSystemBarIsDark: Bool?
  var lastSystemBarExternalHeader: Bool = false
  var lastSystemBarNavVisible: Bool = false
  var systemBarSyncedWithVC: Bool = false
  var lastEnvDark: UInt8?
  var lastEnvScale: Float = 0
  var lastEnvRtl: UInt8 = 255
  var lastEnvFontScale: Float = 0
  static let cachedLocaleIdentifier: String = Locale.current.identifier

  var lastDispatchedScrollX: CGFloat = -.greatestFiniteMagnitude
  var lastDispatchedScrollY: CGFloat = -.greatestFiniteMagnitude
  var lastDispatchedScrollH: CGFloat = -.greatestFiniteMagnitude

  /// The nearest node with pointer handlers last reported under the hovering pointer.
  var hoverPointerNode: OpaquePointer?
  lazy var activePressGesture = BakeActivePressGesture { [weak self] point in
    self?.updateActivePress(at: point)
  }
  lazy var hoverTarget = BakeNativeTargetAction { [weak self] sender in
    if let g = sender as? UIHoverGestureRecognizer { self?.handleHover(g) }
  }

  // The overlay lives outside the page scroll view. Pan it within the keyboard inset
  // without scrolling the locked document or moving its full-window backdrop.
  lazy var overlayPanTarget = BakeNativeTargetAction { [weak self] sender in
    guard let self, let pan = sender as? UIPanGestureRecognizer,
          pan.state == .began || pan.state == .changed else { return }
    let dy = pan.translation(in: pan.view).y
    pan.setTranslation(.zero, in: pan.view)
    overlayKeyboardPan = min(keyboardOverlap, max(0, overlayKeyboardPan - dy))
  }

  /// The popover a press would close as the current press began (HTML's pointerdown record).
  var lightDismissOpenAtStart: OpaquePointer?

  public internal(set) var bundleDirectory: URL?
  public internal(set) var metrics = BakeNativeMetrics()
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
  public internal(set) var preferredStatusBarStyle: UIStatusBarStyle = .default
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
  var uncaughtErrorPanel: UILabel?
  var uncaughtErrors: [String] = []

  // MARK: - Init / Deinit / Lifecycle Overrides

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

  public override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    updateSafeAreaAndLayoutIfNeeded()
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
    return bakeZOrderedHitTest(
      container: self,
      point: point,
      with: event,
      passesPointerThrough: false,
      isRootContainer: true
    )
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

  /// VoiceOver's escape (the two-finger scrub) is a close request, as Escape and Android's Back
  /// are. The hoisted overlay container (outside this view) forwards it here.
  override public func accessibilityPerformEscape() -> Bool {
    dispatchCloseRequest() || super.accessibilityPerformEscape()
  }

  // MARK: - Transition & Teardown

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

  #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
  /// Empties this root for another bundle: the mounted document ends (`releaseDocument`) and an
  /// empty one starts on the same views. The root's observers and its window stay.
  func resetDocument() {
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
  func releaseDocument() {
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

  // MARK: - Coordinate & Testing Hooks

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
}
#endif
