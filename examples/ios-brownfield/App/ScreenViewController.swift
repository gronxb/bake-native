import BakeNativeKit
import BrownfieldModules
#if DEBUG
import notify
#endif
import UIKit

/// Hosts a full-screen Signal Engine `BakeNativeRootView` for a catalog entry or gallery route.
/// Clean full-screen by default: no debug HUD strip unless explicitly enabled in Settings
/// AND `entry.promo != true`.
@MainActor
final class ScreenViewController: UIViewController {
  private let bundleDir: URL
  private var haptics = false
  private var imageAttachments = false
  var receivesPush: Bool { bundleDir.lastPathComponent == CatalogModel.pushEntry?.bundleName }
  private let edgeToEdge: Bool
  private let promo: Bool
  private let initialProps: [String: Any]?
  private let screenOverride: String?
  private let paramsOverride: [String: String]?
  private let holdHydrationOverride: Bool?
  private let galleryRoute: String?
  private let galleryPhotoId: String?

  private let rootView = BakeNativeRootView()
  private var debugBar: UIView?
  private var debugLabel: UILabel?
  private var didLoadBundle = false
  private var savedBarClipping: Bool?
  #if DEBUG
  private var hydrateNotifyToken: Int32 = 0
  private var dumpNotifyToken: Int32 = 0
  private var innerScrollNotifyToken: Int32 = 0
  private var a11yNotifyToken: Int32 = 0
  private var escapeNotifyToken: Int32 = 0
  private var innerScrollSeq: Int = 0
  #endif

  func transitionSource(id: String) -> UIView? {
    rootView.transitionSource(id: id)
  }

  private var showsDebugStrip: Bool {
    DevSettings.debugStrip && !DevSettings.ignored && !promo && !edgeToEdge
  }

  init(
    entry: CatalogModel.Entry,
    initialProps: [String: Any]? = nil,
    screenOverride: String? = nil,
    paramsOverride: [String: String]? = nil,
    holdHydrationOverride: Bool? = nil
  ) {
    self.bundleDir = CatalogModel.bundleDirectory(for: entry)
    self.edgeToEdge = entry.edgeToEdge == true
    self.haptics = entry.haptics == true
    self.imageAttachments = entry.imageAttachments == true
    self.promo = entry.promo == true
    self.initialProps = initialProps
    self.screenOverride = screenOverride
    self.paramsOverride = paramsOverride
    self.holdHydrationOverride = holdHydrationOverride
    self.galleryRoute = nil
    self.galleryPhotoId = nil
    super.init(nibName: nil, bundle: nil)
    title = entry.title
    navigationItem.largeTitleDisplayMode = .never
  }

  init(bundleDir: URL, title screenTitle: String, edgeToEdge: Bool = false, initialProps: [String: Any]? = nil) {
    self.bundleDir = bundleDir
    self.edgeToEdge = edgeToEdge
    self.promo = false
    self.initialProps = initialProps
    self.screenOverride = nil
    self.paramsOverride = nil
    self.holdHydrationOverride = nil
    self.galleryRoute = nil
    self.galleryPhotoId = nil
    super.init(nibName: nil, bundle: nil)
    title = screenTitle
    navigationItem.largeTitleDisplayMode = .never
  }

  init(galleryBundleDir: URL, route: String, photoId: String?) {
    self.bundleDir = galleryBundleDir
    self.edgeToEdge = route == "photo"
    self.promo = true
    self.initialProps = nil
    self.screenOverride = nil
    self.paramsOverride = nil
    self.holdHydrationOverride = nil
    self.galleryRoute = route
    self.galleryPhotoId = photoId
    super.init(nibName: nil, bundle: nil)
    navigationItem.largeTitleDisplayMode = .never
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  deinit {
    #if DEBUG
    if hydrateNotifyToken != 0 { notify_cancel(hydrateNotifyToken) }
    if dumpNotifyToken != 0 { notify_cancel(dumpNotifyToken) }
    if innerScrollNotifyToken != 0 { notify_cancel(innerScrollNotifyToken) }
    if a11yNotifyToken != 0 { notify_cancel(a11yNotifyToken) }
    if escapeNotifyToken != 0 { notify_cancel(escapeNotifyToken) }
    #endif
    MainActor.assumeIsolated { rootView.destroy() }
  }

  override var preferredStatusBarStyle: UIStatusBarStyle {
    edgeToEdge ? rootView.preferredStatusBarStyle : .default
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground

    rootView.translatesAutoresizingMaskIntoConstraints = false
    rootView.initialProps = initialProps
    rootView.ignoresSafeArea = edgeToEdge
    rootView.onPreferredChromeStyleChanged = { [weak self] in
      guard let self else { return }
      if self.edgeToEdge, let bg = self.rootView.backgroundColor {
        self.view.backgroundColor = bg
      }
      self.setNeedsStatusBarAppearanceUpdate()
    }
    if bundleDir.lastPathComponent == CatalogModel.nativeModulesEntry?.bundleName { rootView.installRegistryModules() }
    if haptics { rootView.installRegistryModules(only: ["Haptics"]) }
    if imageAttachments {
      rootView.installImageAttachments()
    }
    if receivesPush && Bundle.main.object(forInfoDictionaryKey: "BakePushEnabled") as? Bool == true {
      rootView.installRegistryModules(only: ["Notifications", "Permissions"])
    }
    if galleryRoute == "gallery" {
      title = "Library"
      navigationItem.hidesBackButton = true
      navigationItem.rightBarButtonItem = UIBarButtonItem(primaryAction: UIAction(title: "Close") { [weak self] _ in
        guard let self else { return }
        if self.navigationController?.viewControllers.first === self {
          self.dismiss(animated: true)
        } else {
          self.navigationController?.popViewController(animated: true)
        }
      })
      let appearance = UINavigationBarAppearance()
      appearance.configureWithTransparentBackground()
      navigationItem.standardAppearance = appearance
      navigationItem.scrollEdgeAppearance = appearance
    }
    registerScreenModules()

    view.addSubview(rootView)

    if showsDebugStrip {
      let bar = UIView()
      bar.backgroundColor = UIColor(red: 15.0 / 255.0, green: 23.0 / 255.0, blue: 42.0 / 255.0, alpha: 0.94)
      bar.translatesAutoresizingMaskIntoConstraints = false

      let lbl = UILabel()
      lbl.font = AppFont.font(11, .regular, mono: true)
      lbl.textColor = UIColor(red: 226.0 / 255.0, green: 232.0 / 255.0, blue: 240.0 / 255.0, alpha: 1.0)
      lbl.numberOfLines = 1
      lbl.text = "Signal Engine · loading…"
      lbl.translatesAutoresizingMaskIntoConstraints = false
      bar.addSubview(lbl)
      view.addSubview(bar)

      debugBar = bar
      debugLabel = lbl

      rootView.onHydrated = { [weak self] m in
        self?.updateDebugStrip(m)
      }

      NSLayoutConstraint.activate([
        bar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
        bar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
        bar.trailingAnchor.constraint(equalTo: view.trailingAnchor),

        lbl.topAnchor.constraint(equalTo: bar.topAnchor, constant: 4),
        lbl.bottomAnchor.constraint(equalTo: bar.bottomAnchor, constant: -4),
        lbl.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 12),
        lbl.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -12),

        rootView.topAnchor.constraint(equalTo: bar.bottomAnchor),
        rootView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
        rootView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        rootView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      ])
    } else {
      // Pin edge-to-edge to view.topAnchor (standard for UIScrollView/WKWebView/UIHostingController)
      // so rootView.backgroundColor (painted synchronously on frame 0 from .baked) fills seamlessly
      // behind the transparent navigation bar from y = 0, while BakeNativeRootView's
      // effectiveLayoutSafeInsets() keeps page content inset cleanly below safeAreaInsets.top.
      NSLayoutConstraint.activate([
        rootView.topAnchor.constraint(equalTo: view.topAnchor),
        rootView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
        rootView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        rootView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      ])
    }
  }

  override func viewWillAppear(_ animated: Bool) {
    super.viewWillAppear(animated)
    if edgeToEdge {
      view.backgroundColor = rootView.backgroundColor ?? .systemBackground
    } else {
      view.backgroundColor = .systemBackground
    }
    // Keep the glass back button's shadow inside the navigation bar on inset screens.
    if !edgeToEdge, galleryRoute == nil, let bar = navigationController?.navigationBar {
      savedBarClipping = bar.clipsToBounds
      bar.clipsToBounds = true
    }
    if edgeToEdge || galleryRoute != nil {
      navigationController?.setNavigationBarHidden(galleryRoute != "gallery", animated: animated)
      navigationController?.interactivePopGestureRecognizer?.delegate = nil
    }
    if rootView.bounds.isEmpty {
      view.layoutIfNeeded()
    }
    loadBundleIfNeeded()
  }

  override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    if let savedBarClipping {
      navigationController?.navigationBar.clipsToBounds = savedBarClipping
      self.savedBarClipping = nil
    }
    if isMovingFromParent {
      rootView.restoreNavigationChrome(animated: animated)
      navigationController?.navigationBar.tintColor = nil
      if edgeToEdge || galleryRoute != nil {
        navigationController?.setNavigationBarHidden(false, animated: animated)
      }
    }
  }

  private func syncSafeAreaInsets() {
    #if DEBUG
    if E2E.zeroSafeArea {
      rootView.setSafeAreaInsets(.zero)
      return
    }
    #endif
    guard edgeToEdge else { return }
    rootView.setSafeAreaInsets(view.safeAreaInsets)
  }

  override func viewSafeAreaInsetsDidChange() {
    super.viewSafeAreaInsetsDidChange()
    syncSafeAreaInsets()
  }

  private func loadBundleIfNeeded() {
    guard !didLoadBundle, rootView.bounds.width > 0, rootView.bounds.height > 0 else { return }
    didLoadBundle = true

    syncSafeAreaInsets()
    let hbcURL = bundleDir.appending(path: "app.hbc")
    let jsURL = bundleDir.appending(path: "app.js")
    guard FileManager.default.fileExists(atPath: hbcURL.path)
      || FileManager.default.fileExists(atPath: jsURL.path) else {
      debugLabel?.text = "Missing bundle at \(bundleDir.lastPathComponent)/app.hbc — run build-octane.sh"
      return
    }
    #if DEBUG
    if E2E.open != nil {
      installParity5Hooks()
    } else if E2E.report {
      reportAfterHydration()
    }
    #endif
    if holdHydrationOverride == true || E2E.hydration == "manual" {
      rootView.holdHydration = true
    }
    if E2E.allowHttpPrefetch {
      rootView.allowHttpPrefetch = true
    }
    if let fontScale = E2E.fontScale {
      rootView.fontScaleOverride = fontScale
    }
    if E2E.clearScreen {
      UserDefaults.standard.removeObject(forKey: "bakenative.screenGroup.\(bundleDir.lastPathComponent)")
      let suite = "\(Bundle.main.bundleIdentifier ?? "bakenative.app").bakenative.kv.default"
      UserDefaults(suiteName: suite)?.removePersistentDomain(forName: suite)
    }
    rootView.loadBundle(
      at: bundleDir,
      screen: screenOverride ?? E2E.screen,
      params: paramsOverride ?? E2E.screenParams,
      initialSize: rootView.bounds.size,
      deferHermes: galleryRoute != "photo"
    )
    updateDebugStrip(rootView.metrics)
    #if DEBUG
    if E2E.open != nil {
      writeE2EState(phase: rootView.isSnapshotHeld ? "frame" : (rootView.isHydrated ? "adopted" : "loading"))
    }
    #endif
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    loadBundleIfNeeded()
  }

  #if DEBUG
  private func e2eDocsDir() -> URL {
    FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
  }

  private func writeE2EState(
    phase: String,
    cache: String? = nil,
    innerScrolled: [String: [Double]]? = nil,
    innerScrollMissing: [String]? = nil
  ) {
    let m = rootView.metrics
    var payload: [String: Any] = [
      "hook": 1,
      "phase": phase,
      "viewsCreatedOnAdopt": m.viewsCreatedOnAdopt,
      "adoptedNodes": m.adoptedNodes,
      "innerScrollSeq": innerScrollSeq,
      // The bundle file the baked first screen came from (tests/e2e/locales/locales.e2e.ts).
      "bundleFrame": m.bakedFrameFile,
      "bundle": bundleDir.lastPathComponent,
    ]
    // How far adopting the baked first screen moved a view (tests/e2e/locales, react-shadcn).
    if m.firstCommitShift >= 0 { payload["firstCommitShift"] = m.firstCommitShift }
    if let cache { payload["cache"] = cache }
    if let innerScrolled { payload["innerScrolled"] = innerScrolled }
    if let innerScrollMissing { payload["innerScrollMissing"] = innerScrollMissing }
    if let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted, .sortedKeys]) {
      let url = e2eDocsDir().appending(path: "bake-e2e.json")
      let tmp = e2eDocsDir().appending(path: "bake-e2e.json.tmp")
      try? data.write(to: tmp, options: .atomic)
      _ = try? FileManager.default.replaceItemAt(url, withItemAt: tmp)
    }
  }

  /// The report of a screen opened from the catalog (tests/e2e/first-frame/stale-snapshot.e2e.ts). It waits
  /// half a second, so the write is not in the frames that test records.
  private func reportAfterHydration() {
    let prevOnHydrated = rootView.onHydrated
    rootView.onHydrated = { [weak self] m in
      prevOnHydrated?(m)
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
        self?.writeE2EState(phase: m.bakedLoaded ? "adopted" : "mounted")
      }
    }
  }

  private func installParity5Hooks() {
    if E2E.zeroSafeArea {
      rootView.setSafeAreaInsets(.zero)
    }
    let fontsDir = bundleDir.appending(path: "fonts")
    let hasParityFont = ((try? FileManager.default.contentsOfDirectory(atPath: fontsDir.path)) ?? [])
      .contains { $0.hasPrefix("BakeParitySans") && $0.lowercased().hasSuffix(".ttf") }
    if hasParityFont {
      BakeNativeRootView.setDefaultFontFamily("Bake Parity Sans")
    }
    if E2E.hydration == "manual" {
      rootView.holdHydration = true
    }
    let prevOnHydrated = rootView.onHydrated
    rootView.onHydrated = { [weak self] m in
      prevOnHydrated?(m)
      guard let self else { return }
      let phase = m.bakedLoaded ? "adopted" : "mounted"
      self.writeE2EState(phase: phase, cache: "stored")
    }
    if hydrateNotifyToken == 0 {
      notify_register_dispatch("com.bakenative.hydrate", &hydrateNotifyToken, .main) { [weak self] _ in
        MainActor.assumeIsolated {
          self?.rootView.startHermesIfNeeded()
        }
      }
    }
    if dumpNotifyToken == 0 {
      notify_register_dispatch("com.bakenative.e2e.dump", &dumpNotifyToken, .main) { [weak self] _ in
        MainActor.assumeIsolated {
          self?.performParity5Dump()
        }
      }
    }
    if innerScrollNotifyToken == 0 {
      notify_register_dispatch("com.bakenative.e2e.innerscroll", &innerScrollNotifyToken, .main) { [weak self] _ in
        MainActor.assumeIsolated {
          self?.performParity5InnerScroll()
        }
      }
    }
    // `notifyutil -p com.bakenative.e2e.a11y` -> <Documents>/bake-e2e-a11y.json: the core's
    // accessibility tree and the UIKit elements VoiceOver reads (tests/e2e/react-shadcn, parity5).
    if a11yNotifyToken == 0 {
      notify_register_dispatch("com.bakenative.e2e.a11y", &a11yNotifyToken, .main) { [weak self] _ in
        MainActor.assumeIsolated {
          self?.performA11yDump()
        }
      }
    }
    // `notifyutil -p com.bakenative.e2e.escape`: VoiceOver's escape (the two-finger scrub).
    if escapeNotifyToken == 0 {
      notify_register_dispatch("com.bakenative.e2e.escape", &escapeNotifyToken, .main) { [weak self] _ in
        MainActor.assumeIsolated {
          self?.performAccessibilityEscape()
        }
      }
    }
  }

  private func performA11yDump() {
    let core = rootView.e2eA11yJSON()
      .flatMap { $0.data(using: .utf8) }
      .flatMap { try? JSONSerialization.jsonObject(with: $0) }
    let window = view.window
    let d: [String: Any] = [
      "core": core ?? NSNull(),
      "host": window.map { E2EAccessibility.elements(in: $0) } ?? [],
      "dumpedAtMs": (Date().timeIntervalSince1970 * 1000).rounded(),
    ]
    if let data = try? JSONSerialization.data(withJSONObject: d, options: [.prettyPrinted, .sortedKeys]) {
      try? data.write(to: e2eDocsDir().appending(path: "bake-e2e-a11y.json"), options: .atomic)
    }
  }

  /// What UIKit does with VoiceOver's escape: `accessibilityPerformEscape` on the focused
  /// element, then on each next responder until one handles it. Without VoiceOver running there
  /// is no focused element: the walk starts where VoiceOver's focus would be, the first element
  /// it can reach (inside an open modal view, whose siblings it does not reach).
  private func performAccessibilityEscape() {
    guard let window = view.window else { return }
    var responder: UIResponder? = UIAccessibility.focusedElement(using: .notificationVoiceOver) as? UIResponder
      ?? E2EAccessibility.firstElement(in: window)
    while let r = responder {
      if r.accessibilityPerformEscape() { return }
      responder = r.next
    }
  }

  private func performParity5Dump() {
    let docs = e2eDocsDir()
    // With native bars the scroll view extends behind them. Its adjusted insets delimit
    // the visible page, which is the viewport Chromium must render.
    let viewportRect: CGRect = if let pageView = rootView.subviews.first,
                                  pageView.frame.width > 0,
                                  pageView.frame.height > 0 {
      pageView.frame.inset(by: (pageView as? UIScrollView)?.adjustedContentInset ?? .zero)
    } else {
      rootView.bounds
    }
    // Render in 8-bit sRGB (`preferredRange = .standard`) so saturated colors match Chromium's
    // sRGB output instead of being converted to 16-bit Display P3 on wide-gamut simulators.
    let format = UIGraphicsImageRendererFormat()
    format.scale = traitCollection.displayScale
    format.preferredRange = .standard
    let renderer = UIGraphicsImageRenderer(size: viewportRect.size, format: format)
    let img = renderer.image { ctx in
      // Fixed overlays can live on the navigation controller without presenting a controller.
      // Crop the window to the page so the dump includes everything drawn over that viewport.
      if let win = view.window {
        let originInWin = rootView.convert(viewportRect.origin, to: win)
        ctx.cgContext.translateBy(x: -originInWin.x, y: -originInWin.y)
        win.drawHierarchy(in: win.bounds, afterScreenUpdates: true)
      } else {
        ctx.cgContext.translateBy(x: -viewportRect.origin.x, y: -viewportRect.origin.y)
        rootView.drawHierarchy(in: rootView.bounds, afterScreenUpdates: true)
      }
    }
    if let png = img.pngData() {
      try? png.write(to: docs.appending(path: "bake-e2e-view.png"), options: .atomic)
    }
    let m = rootView.metrics
    let phase = rootView.isSnapshotHeld ? "frame" : (m.bakedLoaded ? "adopted" : "mounted")
    let winSize = view.window?.bounds.size ?? view.bounds.size
    let appStyle = view.window?.traitCollection.userInterfaceStyle ?? traitCollection.userInterfaceStyle
    let r3: (CGFloat) -> Double = { (Double($0) * 1000.0).rounded() / 1000.0 }
    // The held frame has no tree in the saved capture, but uses the same layout environment.
    guard let tree = rootView.e2eLayoutDump(), let fontScale = tree["fontScale"] as? Double else { return }
    var dumpObj: [String: Any] = [
      "dump": 1,
      "fontScale": fontScale,
      "phase": phase,
      "viewport": [r3(viewportRect.width), r3(viewportRect.height)],
      "window": [r3(winSize.width), r3(winSize.height)],
      "scale": Double(traitCollection.displayScale),
      "colorScheme": appStyle == .dark ? "dark" : "light",
      "contentSize": traitCollection.preferredContentSizeCategory.rawValue,
      "os": UIDevice.current.systemVersion,
      "errors": [] as [String],
    ]
    if !rootView.isSnapshotHeld {
      dumpObj["tree"] = tree
      if let window = view.window {
        func rect(_ frame: CGRect) -> [Double] {
          [r3(frame.minX), r3(frame.minY), r3(frame.width), r3(frame.height)]
        }
        dumpObj["viewportInWindow"] = rect(rootView.convert(viewportRect, to: window))
        let bar = navigationController?.navigationBar
        var parts: [[String: Any]] = []
        var glass: [[String: Any]] = []
        // On some devices the back button's platter lives outside the navigation bar.
        func scan(_ v: UIView, inBar: Bool) {
          guard !v.isHidden, v.alpha > 0.01 else { return }
          let inside = inBar || v === bar
          let name = NSStringFromClass(type(of: v))
          let isGlass = name.localizedCaseInsensitiveContains("glass")
          if inside || isGlass || v is UITabBar {
            let frame = rect(v.convert(v.bounds, to: window))
            let item: [String: Any] = ["class": name, "frame": frame]
            if inside { parts.append(item) }
            if isGlass { glass.append(item) }
            if v is UITabBar { dumpObj["tabBar"] = frame }
          }
          for child in v.subviews { scan(child, inBar: inside) }
        }
        scan(window, inBar: false)
        dumpObj["glassViews"] = glass
        if let bar {
          dumpObj["navigationBar"] = ["frame": rect(bar.convert(bar.bounds, to: window)), "views": parts]
        }
      }
    }
    if let data = try? JSONSerialization.data(withJSONObject: dumpObj, options: [.prettyPrinted, .sortedKeys]) {
      let url = docs.appending(path: "bake-e2e-dump.json")
      let tmp = docs.appending(path: "bake-e2e-dump.json.tmp")
      try? data.write(to: tmp, options: .atomic)
      _ = try? FileManager.default.replaceItemAt(url, withItemAt: tmp)
    }
  }

  private func performParity5InnerScroll() {
    let docs = e2eDocsDir()
    let reqURL = docs.appending(path: "bake-e2e-inner-scroll.json")
    var scrolled: [String: [Double]] = [:]
    var missing: [String] = []
    if let data = try? Data(contentsOf: reqURL),
       let map = (try? JSONSerialization.jsonObject(with: data)) as? [String: [NSNumber]] {
      for (id, xy) in map where xy.count >= 2 {
        let x = CGFloat(xy[0].doubleValue)
        let y = CGFloat(xy[1].doubleValue)
        if let got = rootView.scrollContainerForTest(testId: id == "root" ? nil : id, x: x, y: y) {
          scrolled[id] = [Double(got.x), Double(got.y)]
        } else {
          missing.append(id)
        }
      }
    }
    innerScrollSeq += 1
    let phase = rootView.metrics.bakedLoaded ? "adopted" : "mounted"
    writeE2EState(phase: phase, innerScrolled: scrolled, innerScrollMissing: missing)
  }
  #endif

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    if isMovingFromParent || isBeingDismissed {
      rootView.destroy()
    }
  }

  private func updateDebugStrip(_ m: BakeNativeMetrics) {
    guard let debugLabel else { return }
    debugLabel.text = String(
      format: "Signal · commit=%.2fms adopted=%d new=%d layout=%.2fms",
      m.firstCommitMs,
      m.adoptedNodes,
      m.viewsCreatedOnAdopt,
      m.lastLayoutMs
    )
  }

  private func registerScreenModules() {
    // 1. NorrowShare: presents native UIActivityViewController share sheet
    rootView.registerAsyncModule("NorrowShare") { [weak self] method, args, completion in
      guard method == "share" else {
        completion(.success(nil))
        return
      }
      var items: [Any] = []
      for raw in args {
        if let s = raw as? String, !s.isEmpty {
          if let u = URL(string: s), u.scheme != nil { items.append(u) } else { items.append(s) }
        }
      }
      guard !items.isEmpty, let self else {
        completion(.success(["action": "dismissed"]))
        return
      }
      let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
      if let pop = sheet.popoverPresentationController {
        pop.sourceView = self.view
        pop.sourceRect = CGRect(x: self.view.bounds.midX, y: self.view.bounds.midY, width: 1, height: 1)
      }
      sheet.completionWithItemsHandler = { _, completed, _, err in
        DispatchQueue.main.async {
          if let err {
            completion(.failure(err))
          } else {
            completion(.success(["action": completed ? "shared" : "dismissed"]))
          }
        }
      }
      self.present(sheet, animated: true)
    }

    if galleryRoute == nil {
      rootView.installScreenStack(in: self)
      return
    }

    // 2. BakeNativeScreen: native navigation stack push / pop for gallery & screen transitions
    rootView.registerModule("BakeNativeScreen") { [weak self] method, args in
      guard let self else { return nil }
      switch method {
      case "push":
        if let route = args.first as? String {
          let template = args.count >= 2 ? (args[1] as? String) : nil
          let screenArgs = args.count >= 3 ? (args[2] as? [String: Any]) : nil
          let params = screenArgs?["params"] as? [String: Any]
          let photoId = params?["photoId"] as? String
          let ctx = screenArgs?["context"] as? [String: Any]
          let sourceId = ctx?["sourceId"] as? String
          let destId = ctx?["destinationId"] as? String
          if let nav = self.navigationController, nav.topViewController === self {
            let dest = GalleryScreenHost.screen(route: route, photoId: photoId)
            if !E2E.noTransitions,
               template == "zoom",
               let sourceId,
               #available(iOS 18.0, *),
               self.rootView.transitionSource(id: sourceId) != nil {
              let options = UIViewController.Transition.ZoomOptions()
              if let destId {
                options.alignmentRectProvider = { [weak dest] context in
                  guard let dest,
                        let target = dest.transitionSource(id: destId),
                        let container = context.zoomedViewController.viewIfLoaded else { return nil }
                  return target.convert(target.bounds, to: container)
                }
              }
              dest.preferredTransition = .zoom(options: options) { [weak self] _ in
                self?.rootView.transitionSource(id: sourceId)
              }
            }
            nav.pushViewController(dest, animated: !E2E.noTransitions)
          }
        }
      case "pop":
        if let nav = self.navigationController, nav.topViewController === self {
          if nav.viewControllers.first === self {
            nav.dismiss(animated: true)
          } else {
            nav.popViewController(animated: true)
          }
        } else {
          self.dismiss(animated: true)
        }
      case "postponeEnterTransition", "startPostponedEnterTransition":
        break
      default:
        break
      }
      return nil
    }

    // 3. GalleryScreen constants (only registered when presenting a gallery route so `hasNative('GalleryScreen')` is accurate)
    if let route = galleryRoute {
      var consts: [String: Any] = ["route": route]
      if let photoId = galleryPhotoId {
        consts["photoId"] = photoId
      } else {
        consts["photoId"] = NSNull()
      }
      rootView.registerModuleConstants("GalleryScreen", constants: consts)
    }
  }
}

@MainActor
enum GalleryScreenHost {
  static func screen(route: String, photoId: String? = nil) -> ScreenViewController {
    let dir: URL
    if let entry = CatalogModel.galleryEntry {
      dir = CatalogModel.bundleDirectory(for: entry)
    } else {
      dir = CatalogModel.Renderer.octane.root.appending(path: "brownfield-embed")
    }
    return ScreenViewController(galleryBundleDir: dir, route: route, photoId: photoId)
  }

  static func present(from presenter: UIViewController) {
    let nav = AppNavigationController(rootViewController: screen(route: "gallery"))
    nav.modalPresentationStyle = .fullScreen
    nav.setNavigationBarHidden(true, animated: false)
    presenter.present(nav, animated: true)
  }
}

#if DEBUG
/// The accessibility elements UIKit exposes in a window (what VoiceOver and XCUITest read), as
/// JSON for the E2E dump: nested `{kind, containerType, label, value, identifier, traits,
/// children}`, where `kind` is `element` (an accessibility element) or `container` (a view with an
/// accessibility container type, e.g. a dialog's semantic group). A view that is neither passes
/// its children up; a view with `accessibilityViewIsModal` hides its siblings, as in VoiceOver.
@MainActor
enum E2EAccessibility {
  static func elements(in window: UIWindow) -> [[String: Any]] {
    children(of: window)
  }

  /// The first view VoiceOver reaches in the window (the same walk as `elements`).
  static func firstElement(in v: UIView) -> UIView? {
    if v.isHidden || v.alpha <= 0.01 || v.accessibilityElementsHidden { return nil }
    if v.isAccessibilityElement, !(v is UIWindow) { return v }
    let visible = v.subviews.filter { !$0.isHidden && $0.alpha > 0.01 }
    let subs = visible.last(where: \.accessibilityViewIsModal).map { [$0] } ?? visible
    for s in subs { if let hit = firstElement(in: s) { return hit } }
    return nil
  }

  private static func children(of v: UIView) -> [[String: Any]] {
    if let custom = v.accessibilityElements {
      return custom.flatMap { e -> [[String: Any]] in
        if let view = e as? UIView { return nodes(view) }
        if let obj = e as? NSObject { return [describe(obj, kind: "element", children: [])] }
        return []
      }
    }
    let visible = v.subviews.filter { !$0.isHidden && $0.alpha > 0.01 }
    let subs = visible.last(where: \.accessibilityViewIsModal).map { [$0] } ?? visible
    return subs.flatMap(nodes)
  }

  private static func nodes(_ v: UIView) -> [[String: Any]] {
    if v.isHidden || v.alpha <= 0.01 || v.accessibilityElementsHidden { return [] }
    if v.isAccessibilityElement { return [describe(v, kind: "element", children: [])] }
    let kids = children(of: v)
    if v.accessibilityContainerType != .none {
      return [describe(v, kind: "container", children: kids)]
    }
    return kids
  }

  private static func describe(_ o: NSObject, kind: String, children: [[String: Any]]) -> [String: Any] {
    let traits: [(UIAccessibilityTraits, String)] = [
      (.button, "button"), (.link, "link"), (.header, "header"), (.image, "image"), (.staticText, "staticText"),
      (.searchField, "searchField"), (.selected, "selected"), (.notEnabled, "notEnabled"),
      (.adjustable, "adjustable"), (.updatesFrequently, "updatesFrequently"), (.tabBar, "tabBar"),
    ]
    var d: [String: Any] = ["kind": kind, "traits": traits.filter { o.accessibilityTraits.contains($0.0) }.map(\.1)]
    if kind == "container", let v = o as? UIView {
      d["containerType"] = switch v.accessibilityContainerType {
      case .dataTable: "dataTable"
      case .list: "list"
      case .landmark: "landmark"
      case .semanticGroup: "semanticGroup"
      default: "none"
      }
    }
    if let l = o.accessibilityLabel { d["label"] = l }
    if let label = o.accessibilityAttributedLabel, label.length > 0,
       let level = label.attribute(.accessibilityTextHeadingLevel, at: 0, effectiveRange: nil) as? NSNumber {
      d["level"] = level
    }
    if let v = o.accessibilityValue { d["value"] = v }
    if let i = (o as? UIAccessibilityIdentification)?.accessibilityIdentifier, !i.isEmpty { d["identifier"] = i }
    if !children.isEmpty { d["children"] = children }
    return d
  }
}
#endif
