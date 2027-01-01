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
  var destroying = false
  var moduleSubscriptions = [String: BakeNativeSubscription]()
  let installedModules = InstalledModules { module, error in
    NSLog("[BakeNative] native module %@ failed to release: %@", module.name, String(describing: error))
  }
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

  let pageScrollView = BakeScrollView()
  let pageContentView: UIView = BakeView(frame: .zero)
  var hasExplicitScrollsPage: Bool = false
  var usesPageScrollView: Bool {
    fitsContent || (scrollsPage && (hasExplicitScrollsPage || !host.hasSafeAreaSwiftUIScene))
  }
  var doc: BakeDocument? {
    didSet {
      pageLooks = BakePageLooks()
      readHostBarAgain()
    }
  }
  var pageLooks = BakePageLooks()
  /// Rises when the host's bar is to be read again, also with everything else as it was.
  var hostBarReads = 0
  /// What the bars were last made for.
  var syncedBars: BakeBarInputs?
  /// Incremented only when the core is asked about a page (tests: zero on other commits).
  var pageLookCalls = 0
  /// How often the core was told the page's light or dark style, scale and direction.
  var environmentCalls = 0
  /// Incremented when the look of a bar is worked out (tests: zero on commits that change none).
  var barLookCalls = 0
  let touchStream = BakeTouchStream()
  var runtime: BakeRuntime?
  var viewportSize: CGSize = .zero
  var pendingBundle: Data?
  var pendingHostEvents: [(String, Any?)] = []
  var pendingPreHermesEvents: [(BakeUIKitHost.HandlerBinding, String, Double, Any?)] = []
  var hermesStarted = false
  /// From just before a bundle's first screen goes into the document until `createDocument` makes an empty one.
  var documentHasBundle = false
  var saidOneBundle = false
  /// Where a warning for the host app goes.
  var warn: (String) -> Void = { NSLog("[BakeNative] %@", $0) }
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
  var keyboardAnimation: (duration: Double, curve: UIView.AnimationOptions) = (0.25, [])
  var resolvedScreen: String?
  var resolvedScreenGroup: String?
  var resolvedScreenParamsJson: String?
  var screenGroupDefaultsKey: String = "bakenative.screenGroup.default"

  var keyboardOverlap: CGFloat = 0
  /// Where the keyboard is or moves to, in the window. `nil` after a hide.
  var keyboardWindowRect: CGRect?
  var keyboardLink: BakeNativeDisplayLink?
  var keyboardFrameDriver: ((@escaping (TimeInterval) -> Void) -> Void)?
  let keyboardMotion = UIView()
  var keyboardAnimTargetH: CGFloat = 0
  var keyboardCurrentRenderedH: CGFloat = 0


  /// Set before loading only for the standalone application's root.
  public var isAppRoot = false
  var lastVisibilitySent: String = "visible"
  var lifecycleBackground = false
  var detachedFromWindow = false

  // UIKit window and application notifications do not cover hiding an individual card.
  public override var isHidden: Bool {
    didSet { updateRootVisibility() }
  }
  nonisolated(unsafe) var visibilityObservers: [NSObjectProtocol] = []

  weak var pinnedTabBar: BakeTabBarView?
  weak var tabBarHostView: UIView?
  var tabBarBottomInset: CGFloat = 0

  struct ResolvedOverlayEntry {
    let view: UIView
    let rect: CGRect
    let isModal: Bool
    let explicit: Bool
    let trapFocus: Bool
    /// The core's `in_window`: a modal or a layer above one. Its rect is in the window's coordinates.
    let inWindow: Bool
  }

  struct HoistedOverlayRecord {
    weak var view: UIView?
    weak var originalParent: UIView?
    var originalIndex: Int
    var prevA11yModal: Bool
    var prevA11yElementsHidden: Bool
    var lastRect: CGRect = .null
    var lastIsModal: Bool = false
    var lastExplicit: Bool = false
    var lastTrapFocus: Bool = false
    var lastAppliedFrame: CGRect = .null
    var lastAppliedA11yHidden: Bool = false
    var lastAppliedA11yModal: Bool = false
  }

  var overlayContainerView: BakeOverlayContainerView?
  var scrimView: UIView?
  var overlayDismissKeyboardTap: BakeDismissKeyboardTapGesture?
  var hoistedOverlays: [HoistedOverlayRecord] = []
  var hoistedOverlayView: UIView? { hoistedOverlays.last?.view }
  var activeOverlayScratch: [ResolvedOverlayEntry] = []
  var retainedOverlayScratch: [HoistedOverlayRecord] = []
  var lastOverlayBackdropArgb: UInt32 = 0
  var lastOverlayBackdropValid: Bool = false
  var lastOverlayPassThrough: Bool = false
  var lastOverlayScrimHidden: Bool = true
  var lastOverlayRootOrigin: CGPoint = .zero
  var lastOverlayViewportHeight: CGFloat = 0
  var lastOverlayContainerBounds: CGRect = .zero
  var lastModalBackdropArgb: UInt32 = 0
  var lastModalBackdropValid: Bool = false
  var overlayReparentCount: Int = 0
  var overlayReorderCount: Int = 0
  var overlaySyncMutationCount: Int = 0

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
  /// Makes the controller that UIKit presents for a `<Modal>`. A test gives one that needs no scene.
  var makeModalController: @MainActor () -> BakeModalViewController = { BakeModalViewController() }
  var hoistedModals: [HoistedOverlayRecord] = []
  var hoistedModalView: UIView? {
    get { hoistedModals.last?.view }
    set {
      if let view = newValue {
        if let idx = hoistedModals.firstIndex(where: { $0.view === view }) {
          let rec = hoistedModals.remove(at: idx)
          hoistedModals.append(rec)
        } else {
          hoistedModals = [HoistedOverlayRecord(
            view: view,
            originalParent: view.superview,
            originalIndex: view.superview?.subviews.firstIndex(of: view) ?? 0,
            prevA11yModal: view.accessibilityViewIsModal,
            prevA11yElementsHidden: view.accessibilityElementsHidden
          )]
        }
      } else {
        hoistedModals.removeAll()
      }
    }
  }
  var hoistedModalOriginalParent: UIView? {
    get { hoistedModals.last?.originalParent }
    set {
      if !hoistedModals.isEmpty {
        hoistedModals[hoistedModals.count - 1].originalParent = newValue
      }
    }
  }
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
    var prefersLargeTitles: Bool
    var hidden: Bool
  }

  struct SavedSystemChrome {
    weak var viewController: UIViewController?
    var vcBackgroundColor: UIColor?
    var didMutateVcBackgroundColor: Bool
  }

  var savedNavBar: SavedNavBarState?
  var savedSystemChrome: SavedSystemChrome?
  /// The style the host gave this view, while a dark page makes it dark (`setDarkTraits`).
  var styleBeforeDarkPage: UIUserInterfaceStyle?
  let windowWatch = BakeTraitWatch()
  let aboveWatch = BakeTraitWatch()
  var chromeSyncSuspended: Bool = false
  var lastAppliedHeaderSpec: BakeHeaderSpec?
  var lastAppliedHeaderStyle: BakeBarStyle = .system
  /// The system mode it was applied in: the host's look is read again when that changes.
  var lastAppliedHeaderEnvDark: UInt8?
  weak var observedHeaderView: BakeHeaderView?
  var isHostingExternalHeader: Bool = false
  var viewportCommitGate = BakeViewportCommitGate()
  /// Asked for while the core applied a commit. It runs once, after that.
  var viewportCommitAfterPatch: (scrollSettled: Bool, notifySafeAreaChange: Bool)?
  var hasExplicitSafeAreaInsets: Bool = false
  var hasExplicitIgnoresSafeArea = false
  var appliedLayoutSafeInsets: UIEdgeInsets = .zero
  var lastReportedCssSafeInsets: UIEdgeInsets = .zero
  var pendingDeferredHermes: Bool = false
  var deferredHermesFallback: DispatchWorkItem?
  var deferredHermesDisplayLink: BakeNativeDisplayLink?
  var chromeSyncScheduled: Bool = false
  var lastSystemBarBg: UIColor?
  /// Whether the background is one this view painted, or the host app's.
  var background = BakeRootBackground()
  var lastSystemBarStyle: BakeBarStyle?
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
  lazy var hoverTarget = BakeNativeTargetAction { [weak self] sender in
    if let g = sender as? UIHoverGestureRecognizer { self?.handleHover(g) }
  }

  public internal(set) var bundleDirectory: URL?
  public internal(set) var metrics = BakeNativeMetrics()
  public var initialProps: [String: Any]?
  /// The language this app gives the root, for example `"ko"`. It comes before the choice the bundle
  /// saved (`setLocale`) and the system's languages. Set it before the bundle opens; nil: those decide.
  public var language: String? {
    get { locale.given }
    set {
      let tag = newValue?.trimmingCharacters(in: .whitespacesAndNewlines)
      locale.given = (tag?.isEmpty ?? true) ? nil : tag
      warnIfLanguageIsLate()
    }
  }
  var locale = BakeRootLocale()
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

  /// A font by its family in `@font-face`, or by the family, full or PostScript name inside its file. The bundle's
  /// fonts come first, then the installed ones. Without a `weight`, a family is regular, and a full or PostScript
  /// name keeps its own weight. Nil when there is no such font, and for a font of the bundle before a bundle is
  /// loaded and after `destroy()`.
  public func font(
    family: String, size: CGFloat, weight: UIFont.Weight? = nil, italic: Bool = false
  ) -> UIFont? {
    let css = weight.map { BakeBundleFontFiles.cssWeight(trait: Double($0.rawValue)) }
    return host.fonts.font(family: family, size: size, weight: css, italic: italic)
  }

  /// The root that `view` belongs to, also for a view inside a native view of the app and in a `<Modal>`.
  /// Nil until the view is in its place, so ask in `didMoveToWindow` and not in `init`.
  public static func root(of view: UIView) -> BakeNativeRootView? {
    var next: UIView? = view
    while let current = next {
      if let root = current as? BakeNativeRootView ?? BakeCustomViewRoot.root(of: current) { return root }
      next = current.superview
    }
    return nil
  }

  /// The fallback after the named families. Each root looks in its own bundle, then in the installed fonts.
  /// An explicit `system-ui` continues to use the system font.
  public static func setDefaultFontFamily(_ family: String?) {
    if BakeFontRegistry.setDefaultFamily(family) { layOutOpenRootsWithNewFonts() }
  }

  public var fitsContent: Bool = false {
    didSet {
      guard fitsContent != oldValue else { return }
      if fitsContent {
        backgroundColor = .clear
        invalidateIntrinsicContentSize()
      }
      syncPageContainerHierarchy()
      guard doc != nil else { return updateSafeAreaAndLayoutIfNeeded() }
      // The size of the root may stay the same, and no layout would follow.
      layOutAgain { root, doc in
        let fits = root.fitsContent
        doc.use { core in bake_native_doc_set_external_chrome(core, fits ? 0 : 1, fits ? 0 : 1) }
        doc.use { core in bake_native_doc_set_wraps_content(core, fits ? 1 : 0) }
        root.updateSafeAreaAndLayoutIfNeeded()
      }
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
  /// The page fills the root and reads all four `env(safe-area-inset-*)`. A value set here wins over
  /// the app's own `viewportFit` (bake.config.ts), which only an app root reads.
  public var ignoresSafeArea: Bool = false {
    didSet {
      hasExplicitIgnoresSafeArea = true
      guard oldValue != ignoresSafeArea else { return }
      if pinnedTabBar != nil { layoutPinnedTabBarIfNeeded() }
      updateSafeAreaAndLayoutIfNeeded()
    }
  }
  public var syncsHostSystemChrome: Bool = false {
    didSet {
      guard oldValue != syncsHostSystemChrome else { return }
      invalidateSystemBarCache()
      // An open `Header` is styled by the same rule.
      lastAppliedHeaderSpec = nil
      schedulePostCommitChromeSync()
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
  /// Show uncaught errors over the page. The default is on only in a debug build of this framework.
  /// The published one is a release build, so an app sets this itself under its own `#if DEBUG`.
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
    // (matching Chromium and `bake_native_doc_canvas_argb`; syncSystemBarsToPageBackground updates it
    // whenever the page paints its own background).
    backgroundColor = .white
    background = BakeRootBackground(painted: backgroundColor)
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
    detachedFromWindow = window == nil
    updateRootVisibility()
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
      askStyleAroundAgain()
      handleEnvironmentFontScaleChange()
      updateSafeAreaAndLayoutIfNeeded()
      if bounds.width > 0 && pendingDeferredHermes {
        scheduleHermesAfterFirstFrame()
      }
      schedulePostCommitChromeSync()
    } else {
      // Under a pushed page of ours the root leaves the window too. The bar is that page's then.
      let front = hostViewController()?.navigationController?.topViewController as? BakePageController
      restoreSavedSystemChrome(keepsBar: front?.isPage(of: self) == true)
    }
  }

  public override func didMoveToSuperview() {
    super.didMoveToSuperview()
    if window != nil { askStyleAroundAgain() }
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
        let locked = doc.use { core in bake_native_doc_root_scroll_locked(core) } != 0
        let extent = doc.use { core in bake_native_doc_page_extent(core) }
        let safeFrame = effectiveSafeFrame()
        let vpH = safeFrame.height > 0 ? safeFrame.height : viewportSize.height
        let visVpH = max(1, vpH - pageScrollView.adjustedContentInset.top - pageScrollView.adjustedContentInset.bottom)
        let vpW = safeFrame.width > 0 ? safeFrame.width : viewportSize.width
        let want = !locked && BakeRootLayoutLogic.pageScrolls(
          content: CGSize(width: CGFloat(extent.width), height: CGFloat(extent.height)),
          visible: CGSize(width: vpW, height: visVpH), sideways: extent.scrolls_sideways, down: scrollsPage)
        if pageScrollView.isScrollEnabled != want {
          pageScrollView.isScrollEnabled = want
        }
      }
    }
    let hit = bakeHitTest(
      container: self,
      point: point,
      with: event,
      passesPointerThrough: false
    )
    return hit != nil && BakeCoasting.takesAround(self, event) ? self : hit
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    if let load = pendingMount, superview != nil, bounds.width > 0, bounds.height > 0 {
      pendingMount = nil
      load(self, bounds.size)
    }
    let effInsets = effectiveLayoutSafeInsets()
    appliedLayoutSafeInsets = effInsets
    let safeFrame = effectiveSafeFrame(insets: effInsets)
    applyPageContainerFrames(safeFrame: safeFrame)
    syncPageScrollBottomInset()
    commitViewportIfNeeded()
    layoutUncaughtErrorPanel()
  }

  override public func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    noteKeyDown(presses)
    super.pressesBegan(presses, with: event)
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
        doc.use { core in bake_native_doc_view_by_id(core, cPtr, buf.count) }
      }
    }
    guard let raw else { return nil }
    return bakeMountedView(raw)
  }

  /// Ends the mounted document: what it holds outside its own views (overlays, pinned chrome,
  /// timers), the JS runtime, then the document, whose views leave `pageContentView`. Code that the
  /// document or the runtime called can call this too: then both are freed when that code has returned.
  func releaseDocument() {
    // First, so that a dismiss or blur callback of what closes below does not start JavaScript again.
    runtime?.close()
    touchStream.close()
    host.dismissDialogs()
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
    tabBarHostView = nil
    motionDisplayLink?.invalidate()
    motionDisplayLink = nil
    for subscription in moduleSubscriptions.values { subscription.cancel() }
    moduleSubscriptions.removeAll()
    host.cancelAllTimers()
    host.clearPendingCustomEvents()
    if runtime != nil {
      runtime = nil
      updateAppRootBinding()
      lastVisibilitySent = "visible"
    }
    weak var ended = doc
    host.docPtr = nil
    doc = nil
    installedModules.releaseAll()
    if let ended {
      // Called from inside the document: the page leaves the screen now, the rest follows. `self` can be in its
      // `deinit` here, so the closure must not take it.
      pageContentView.removeFromSuperview()
      ended.whenFreed = { [installedModules] in installedModules.releaseUsedSinceTheEnd() }
    }
  }
}
#endif
