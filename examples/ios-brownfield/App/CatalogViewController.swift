import UIKit

/// Native UIKit catalog listing the React & Octane Signal Engine catalog from
/// `App/ReactBundle/examples.json` and `App/OctaneBundle/examples.json`, plus the
/// dedicated Native Modules verification tab.
@MainActor
final class CatalogViewController: UITableViewController {
  private struct NativeModuleItem: Sendable {
    let slug: String
    let title: String
    let subtitle: String
    let icon: String
  }

  private struct NativeModuleGroup: Sendable {
    let header: String
    let items: [NativeModuleItem]
  }

  private static let nativeModuleGroups: [NativeModuleGroup] = [
    NativeModuleGroup(
      header: "Verify all 19 first-party modules",
      items: [
        NativeModuleItem(
          slug: "all",
          title: "Run all 19 modules",
          subtitle: "Execute the full first-party module verification suite",
          icon: "play.circle.fill"
        ),
      ]
    ),
    NativeModuleGroup(
      header: "System (7)",
      items: [
        NativeModuleItem(slug: "app-info", title: "AppInfo", subtitle: "App version, bundle ID, platform, and device info", icon: "info.circle.fill"),
        NativeModuleItem(slug: "clipboard", title: "Clipboard", subtitle: "Copy and paste text via the system pasteboard", icon: "doc.on.clipboard.fill"),
        NativeModuleItem(slug: "haptics", title: "Haptics", subtitle: "Impact, notification, and selection tactile feedback", icon: "iphone.radiowaves.left.and.right"),
        NativeModuleItem(slug: "linking", title: "Linking", subtitle: "Open URLs, check schemes, and handle deep links", icon: "link"),
        NativeModuleItem(slug: "share", title: "Share", subtitle: "Present the native system share sheet", icon: "square.and.arrow.up.fill"),
        NativeModuleItem(slug: "store-review", title: "StoreReview", subtitle: "Request an in-app App Store rating prompt", icon: "star.bubble.fill"),
        NativeModuleItem(slug: "secure-storage", title: "SecureStorage", subtitle: "Store and read secrets in the iOS Keychain", icon: "key.fill"),
      ]
    ),
    NativeModuleGroup(
      header: "Behavior Primitives (4)",
      items: [
        NativeModuleItem(slug: "permissions", title: "Permissions", subtitle: "Query and request runtime OS permissions", icon: "checkmark.shield.fill"),
        NativeModuleItem(slug: "activity-result", title: "ActivityResult", subtitle: "Pick photos, files, and documents from the OS", icon: "folder.badge.plus"),
        NativeModuleItem(slug: "file-system", title: "FileSystem", subtitle: "Read, write, list, and manage sandboxed files", icon: "doc.text.fill"),
        NativeModuleItem(slug: "lifecycle", title: "Lifecycle", subtitle: "Observe app foreground, background, and memory events", icon: "arrow.triangle.2.circlepath"),
      ]
    ),
    NativeModuleGroup(
      header: "Device & Hardware (6)",
      items: [
        NativeModuleItem(slug: "biometrics", title: "Biometrics", subtitle: "Authenticate with Face ID, Touch ID, or passcode", icon: "faceid"),
        NativeModuleItem(slug: "network", title: "Network", subtitle: "Inspect connectivity type and online status", icon: "wifi"),
        NativeModuleItem(slug: "notifications", title: "Notifications", subtitle: "Schedule and manage local user notifications", icon: "bell.badge.fill"),
        NativeModuleItem(slug: "location", title: "Location", subtitle: "Read current coordinates and permission state", icon: "location.fill"),
        NativeModuleItem(slug: "audio", title: "Audio", subtitle: "Configure audio session, playback, and recording", icon: "waveform"),
        NativeModuleItem(slug: "screen-utils", title: "ScreenUtils", subtitle: "Brightness, orientation lock, and keep-awake controls", icon: "sun.max.fill"),
      ]
    ),
    NativeModuleGroup(
      header: "Storage & Security (2)",
      items: [
        NativeModuleItem(slug: "crypto", title: "Crypto", subtitle: "Random bytes, SHA hashes, HMAC, and AES-GCM", icon: "lock.shield.fill"),
        NativeModuleItem(slug: "sqlite", title: "Sqlite", subtitle: "Open SQLite databases and run SQL statements", icon: "cylinder.split.1x2.fill"),
      ]
    ),
  ]

  static let bakeNativeTint = UIColor.systemIndigo

  private let rows: [CatalogModel.Row]
  private let isRoot: Bool
  private var homeTab: CatalogModel.HomeTab

  init(title: String = "Brownfield", rows: [CatalogModel.Row]? = nil) {
    isRoot = rows == nil
    homeTab = rows == nil ? E2E.homeTab ?? .examples : .examples
    self.rows = rows ?? CatalogModel.homeRows(renderer: E2E.tab)
    super.init(style: .insetGrouped)
    self.title = title
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func viewDidLoad() {
    super.viewDidLoad()

    let standardAppearance = UINavigationBarAppearance()
    standardAppearance.configureWithDefaultBackground()
    standardAppearance.titleTextAttributes = [
      .font: AppFont.font(17, .semibold, scaledAs: .headline),
      .foregroundColor: UIColor.label,
    ]
    standardAppearance.largeTitleTextAttributes = [
      .font: AppFont.font(34, .bold, scaledAs: .largeTitle),
      .foregroundColor: UIColor.label,
    ]
    let scrollEdgeAppearance = UINavigationBarAppearance()
    scrollEdgeAppearance.configureWithTransparentBackground()
    scrollEdgeAppearance.titleTextAttributes = standardAppearance.titleTextAttributes
    scrollEdgeAppearance.largeTitleTextAttributes = standardAppearance.largeTitleTextAttributes
    navigationItem.standardAppearance = standardAppearance
    navigationItem.scrollEdgeAppearance = scrollEdgeAppearance

    guard isRoot else { return }
    let gear = UIBarButtonItem(image: UIImage(systemName: "gearshape"), primaryAction: UIAction { [weak self] _ in
      let nav = UINavigationController(rootViewController: DevSettingsViewController())
      if let sheet = nav.sheetPresentationController { sheet.detents = [.large()] }
      self?.present(nav, animated: true)
    })
    gear.accessibilityLabel = "Developer settings"
    gear.accessibilityIdentifier = "dev-settings"
    navigationItem.rightBarButtonItem = gear

    tableView.tableHeaderView = makeTabBar()
  }

  /// Resolves an example ref (`<renderer>/<name>` or bare `<name>`) into its destination view controller.
  static func screen(for ref: String) -> UIViewController? {
    if ref == "gallery" {
      return GalleryScreenHost.screen(route: "gallery")
    }
    if let entry = CatalogModel.find(ref) {
      if entry.isEmbedded {
        switch entry.name {
        case "order": return EmbeddedOrderViewController(entry: entry)
        case "home": return EmbeddedActivityViewController(entry: entry)
        case "offset-card": return EmbeddedOffsetCardViewController(entry: entry)
        case "embedded-overlays": return EmbeddedOffsetCardViewController(entry: entry)
        default: break
        }
      }
      return ScreenViewController(entry: entry, initialProps: initialProps(for: entry.name))
    }
    if let dir = CatalogModel.directBundleDirectory(for: ref) {
      let bareName = ref.split(separator: "/").last.map(String.init) ?? ref
      return ScreenViewController(
        bundleDir: dir,
        title: bareName,
        edgeToEdge: bareName == "safe-area",
        initialProps: initialProps(for: bareName)
      )
    }
    return nil
  }

  /// Parses a deep link `bakebrownfield://screen/<bundle>/<screen>?title=...&imageUrl=...` using
  /// standard `URLComponents` into structured `(screen, params)` and opens the target screen.
  static func deepLinkScreen(for url: URL) -> UIViewController? {
    guard url.scheme?.lowercased() == "bakebrownfield",
          url.host?.lowercased() == "screen",
          let comps = URLComponents(url: url, resolvingAgainstBaseURL: false)
    else { return nil }
    let segs = url.pathComponents.filter { $0 != "/" && !$0.isEmpty }
    let ref: String
    let launchScreen: String?
    if segs.count >= 3 {
      ref = "\(segs[0])/\(segs[1])"
      launchScreen = "/" + segs.dropFirst(2).joined(separator: "/")
    } else if segs.count == 2 {
      ref = segs[0]
      launchScreen = "/" + segs[1]
    } else if segs.count == 1 {
      ref = segs[0]
      launchScreen = nil
    } else {
      return nil
    }
    guard let entry = CatalogModel.find(ref) else { return nil }
    var params: [String: String] = [:]
    var holdHydration = false
    for item in comps.queryItems ?? [] where !item.name.isEmpty {
      let val = item.value ?? ""
      if item.name == "holdHydration" {
        let lower = val.lowercased()
        if lower == "1" || lower == "true" || lower == "manual" {
          holdHydration = true
        }
      } else {
        params[item.name] = val
      }
    }
    return ScreenViewController(
      entry: entry,
      screenOverride: launchScreen,
      paramsOverride: params.isEmpty ? nil : params,
      holdHydrationOverride: holdHydration
    )
  }

  private static func initialProps(for name: String) -> [String: Any]? {
    var props: [String: Any] = E2E.props
    if name == "video", let src = E2E.videoSrc {
      props["src"] = src
    }
    if let mod = E2E.module {
      props["module"] = mod
    }
    return props.isEmpty ? nil : props
  }

  private func makeTabBar() -> UIView {
    let items: [CatalogModel.HomeTab] = [E2E.tab == nil ? .examples : homeTab, .nativeModules]
    let tabs = UISegmentedControl(items: items.map(\.label))
    tabs.selectedSegmentIndex = items.firstIndex(of: homeTab) ?? 0
    tabs.apportionsSegmentWidthsByContent = true
    tabs.accessibilityIdentifier = "renderer-tabs"
    tabs.setTitleTextAttributes([.font: AppFont.font(14, .medium, scaledAs: .subheadline)], for: .normal)
    tabs.addAction(UIAction { [weak self] action in
      guard let self, let control = action.sender as? UISegmentedControl else { return }
      self.homeTab = items[control.selectedSegmentIndex]
      self.tableView.reloadData()
    }, for: .valueChanged)
    tabs.translatesAutoresizingMaskIntoConstraints = false

    let gap: CGFloat = 16
    let header = UIView(frame: CGRect(x: 0, y: 0, width: 0, height: 34 + 2 * gap))
    header.addSubview(tabs)
    NSLayoutConstraint.activate([
      tabs.leadingAnchor.constraint(equalTo: header.layoutMarginsGuide.leadingAnchor),
      tabs.trailingAnchor.constraint(equalTo: header.layoutMarginsGuide.trailingAnchor),
      tabs.topAnchor.constraint(equalTo: header.topAnchor, constant: gap),
      tabs.heightAnchor.constraint(equalToConstant: 34),
    ])
    header.preservesSuperviewLayoutMargins = true
    return header
  }

  override func numberOfSections(in tableView: UITableView) -> Int {
    if homeTab == .nativeModules {
      return Self.nativeModuleGroups.count
    }
    return 1
  }

  override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
    if homeTab == .nativeModules {
      return Self.nativeModuleGroups[section].items.count
    }
    return rows.count
  }

  override func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
    if homeTab == .nativeModules { return Self.nativeModuleGroups[section].header }
    return isRoot && homeTab == .examples ? "Browse by interest" : nil
  }

  override func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
    if homeTab == .nativeModules {
      if section != 0 || CatalogModel.nativeModulesEntry != nil { return nil }
      return "No Native Modules bundle found: run examples/ios-brownfield/build-octane.sh"
    }
    return rows.isEmpty ? "No bundles found: run examples/ios-brownfield/build-octane.sh" : nil
  }

  override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
    let cell = UITableViewCell(style: .subtitle, reuseIdentifier: nil)
    var c = cell.defaultContentConfiguration()

    if homeTab == .nativeModules {
      let item = Self.nativeModuleGroups[indexPath.section].items[indexPath.row]
      c.text = item.title
      c.secondaryText = item.subtitle
      c.image = Self.tile(item.icon, Self.bakeNativeTint)
      cell.accessibilityIdentifier = "nm-\(item.slug)"
    } else {
      let row = rows[indexPath.row]
      c.text = row.title
      c.secondaryText = row.subtitle
      c.image = Self.tile(row.icon, Self.bakeNativeTint)
      if isRoot { c.secondaryTextProperties.numberOfLines = 2 }
    }

    c.imageProperties.reservedLayoutSize = CGSize(width: 30, height: 30)
    c.textProperties.font = AppFont.font(17, .medium, scaledAs: .body)
    c.secondaryTextProperties.font = AppFont.font(13, .regular, scaledAs: .subheadline)
    c.secondaryTextProperties.color = .secondaryLabel
    cell.accessoryType = .disclosureIndicator
    cell.contentConfiguration = c
    return cell
  }

  override func tableView(_ tableView: UITableView, willDisplayHeaderView view: UIView, forSection section: Int) {
    Self.applyHeaderFooterFont(view, AppFont.font(13, .medium, scaledAs: .footnote))
  }

  override func tableView(_ tableView: UITableView, willDisplayFooterView view: UIView, forSection section: Int) {
    Self.applyHeaderFooterFont(view, AppFont.font(13, .regular, scaledAs: .footnote))
  }

  private static func applyHeaderFooterFont(_ view: UIView, _ font: UIFont) {
    guard let header = view as? UITableViewHeaderFooterView,
          var c = header.contentConfiguration as? UIListContentConfiguration else { return }
    c.textProperties.font = font
    header.contentConfiguration = c
  }

  override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
    tableView.deselectRow(at: indexPath, animated: true)
    if homeTab == .nativeModules {
      let item = Self.nativeModuleGroups[indexPath.section].items[indexPath.row]
      guard let entry = CatalogModel.nativeModulesEntry else {
        let alert = UIAlertController(
          title: "Native Modules bundle missing",
          message: "Run examples/ios-brownfield/build-octane.sh to build the Native Modules verification suite.",
          preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        present(alert, animated: true)
        return
      }
      let vc = ScreenViewController(entry: entry, initialProps: ["module": item.slug])
      navigationController?.pushViewController(vc, animated: true)
      return
    }
    let row = rows[indexPath.row]
    switch row.destination {
    case .list(let children):
      navigationController?.pushViewController(CatalogViewController(title: row.title, rows: children), animated: true)
    case .gallery:
      GalleryScreenHost.present(from: self)
    case .screen(let entry):
      if let presets = entry.screenPresets, !presets.isEmpty {
        navigationController?.pushViewController(ScreenLauncherViewController(entry: entry, presets: presets), animated: true)
      } else if let vc = Self.screen(for: entry.renderer.rawValue + "/" + entry.name) {
        navigationController?.pushViewController(vc, animated: true)
      }
    }
  }

  private static var tiles: [String: UIImage] = [:]

  static func tile(_ symbol: String, _ color: UIColor) -> UIImage {
    let key = "\(symbol)|\(color.hash)"
    if let image = tiles[key] { return image }
    let size = CGSize(width: 30, height: 30)
    let glyph = UIImage(
      systemName: symbol,
      withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold)
    )?.withTintColor(.white, renderingMode: .alwaysOriginal)
    let image = UIGraphicsImageRenderer(size: size).image { _ in
      color.setFill()
      UIBezierPath(roundedRect: CGRect(origin: .zero, size: size), cornerRadius: 7).fill()
      if let glyph {
        let g = glyph.size
        glyph.draw(in: CGRect(x: (size.width - g.width) / 2, y: (size.height - g.height) / 2, width: g.width, height: g.height))
      }
    }.withRenderingMode(.alwaysOriginal)
    tiles[key] = image
    return image
  }
}

// MARK: - Developer Settings Sheet

@MainActor
final class DevSettingsViewController: UITableViewController {
  private enum Section: Int, CaseIterable {
    case display
    case diagnostics
    case build
    case reset

    var header: String? {
      switch self {
      case .display: "Display"
      case .diagnostics: "Diagnostics"
      case .build: "Build"
      case .reset: nil
      }
    }
  }

  init() { super.init(style: .insetGrouped) }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Developer settings"
    navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak self] _ in
      self?.dismiss(animated: true)
    })
  }

  override func numberOfSections(in tableView: UITableView) -> Int { Section.allCases.count }

  override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
    switch Section(rawValue: section)! {
    case .display: 3
    #if DEBUG
    case .diagnostics: 2
    #else
    case .diagnostics: 1
    #endif
    case .build: 2
    case .reset: 1
    }
  }

  override func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
    Section(rawValue: section)!.header
  }

  override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
    let cell = UITableViewCell(style: .value1, reuseIdentifier: nil)
    var c = UIListContentConfiguration.valueCell()
    cell.selectionStyle = .none

    switch (Section(rawValue: indexPath.section)!, indexPath.row) {
    case (.display, 0):
      c.text = "Appearance"
      cell.accessoryView = makeSegmented(["System", "Light", "Dark"], selected: DevSettings.appearance.rawValue, id: "appearance") { [weak self] idx in
        DevSettings.appearance = DevSettings.Appearance(rawValue: idx) ?? .system
        DevSettings.apply(to: self?.view.window)
      }
    case (.display, 1):
      c.text = "Text size"
      if #available(iOS 17.0, *) {
        cell.accessoryView = makeSegmented(["System", "Smaller", "Larger"], selected: DevSettings.textSize.rawValue, id: "text-size") { [weak self] idx in
          DevSettings.textSize = DevSettings.TextSize(rawValue: idx) ?? .system
          DevSettings.apply(to: self?.view.window)
        }
      } else {
        c.secondaryText = "iOS 17 or later"
      }
    case (.display, 2):
      c.text = "Full-width back swipe"
      if #available(iOS 26.0, *) {
        cell.accessoryView = makeToggle(DevSettings.fullWidthBackSwipe, id: "full-width-back-swipe") { [weak self] on in
          DevSettings.fullWidthBackSwipe = on
          DevSettings.applyBackSwipe(to: self?.view.window)
        }
      } else {
        c.secondaryText = "iOS 26 or later"
      }
    #if DEBUG
    case (.diagnostics, 1):
      c.text = "Perf monitor"
      cell.accessoryView = makeToggle(DevSettings.perfMonitor, id: "perf-monitor-toggle") { [weak self] on in
        DevSettings.perfMonitor = on
        (self?.view.window as? BakePerfWindow)?.monitorEnabled = on
      }
    #endif
    case (.diagnostics, 0):
      c.text = "Debug strip"
      cell.accessoryView = makeToggle(DevSettings.debugStrip, id: "debug-strip") { on in
        DevSettings.debugStrip = on
      }
    case (.build, 0):
      c.text = "Engine"
      c.secondaryText = "Signal Engine"
    case (.build, 1):
      c.text = "Commit"
      c.secondaryText = CatalogModel.buildCommit()
      c.secondaryTextProperties.font = AppFont.font(14, .regular, mono: true)
    case (.reset, _):
      c = UIListContentConfiguration.cell()
      c.text = "Reset all settings"
      c.textProperties.color = .systemRed
      c.textProperties.alignment = .center
      cell.selectionStyle = .default
    default:
      break
    }

    cell.contentConfiguration = c
    return cell
  }

  override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
    tableView.deselectRow(at: indexPath, animated: true)
    guard Section(rawValue: indexPath.section) == .reset else { return }
    DevSettings.resetAll()
    #if DEBUG
    (view.window as? BakePerfWindow)?.monitorEnabled = false
    #endif
    DevSettings.apply(to: view.window)
    DevSettings.applyBackSwipe(to: view.window)
    tableView.reloadData()
  }

  private func makeToggle(_ on: Bool, id: String, _ changed: @escaping (Bool) -> Void) -> UISwitch {
    let s = UISwitch()
    s.isOn = on
    s.accessibilityIdentifier = id
    s.addAction(UIAction { action in
      guard let sw = action.sender as? UISwitch else { return }
      changed(sw.isOn)
    }, for: .valueChanged)
    return s
  }

  private func makeSegmented(_ items: [String], selected: Int, id: String, _ changed: @escaping (Int) -> Void) -> UISegmentedControl {
    let s = UISegmentedControl(items: items)
    s.selectedSegmentIndex = selected
    s.accessibilityIdentifier = id
    s.addAction(UIAction { action in
      guard let seg = action.sender as? UISegmentedControl else { return }
      changed(seg.selectedSegmentIndex)
    }, for: .valueChanged)
    s.setContentHuggingPriority(.required, for: .horizontal)
    s.sizeToFit()
    return s
  }
}
