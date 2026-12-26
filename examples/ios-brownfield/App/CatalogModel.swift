import Foundation
import UIKit

/// Signal Engine catalog model reading `ReactBundle/examples.json` and `OctaneBundle/examples.json`
/// generated from `examples/brownfield-catalog.json` via `examples/brownfield-catalog.ts`.
enum CatalogModel {
  enum Renderer: String, CaseIterable, Sendable {
    case react
    case octane

    var label: String {
      switch self {
      case .react: "React"
      case .octane: "Octane"
      }
    }

    var folderName: String {
      switch self {
      case .react: "ReactBundle"
      case .octane: "OctaneBundle"
      }
    }

    var root: URL {
      Bundle.main.url(forResource: folderName, withExtension: nil)
        ?? Bundle.main.bundleURL.appending(path: folderName)
    }
  }

  enum HomeTab: String, Sendable {
    case examples
    case react
    case octane
    case nativeModules

    var label: String {
      switch self {
      case .examples: "Examples"
      case .react: "React"
      case .octane: "Octane"
      case .nativeModules: "Native Modules"
      }
    }

    var renderer: Renderer? {
      switch self {
      case .react: .react
      case .octane: .octane
      case .examples, .nativeModules: nil
      }
    }
  }

  struct ScreenPreset: Decodable, Sendable {
    let title: String
    let subtitle: String?
    let screen: String
    let params: [String: String]?
    let holdHydration: Bool?
  }

  struct Entry: Decodable, Sendable {
    let name: String
    let category: String
    let categoryOrder: Int
    let group: String
    let title: String
    let subtitle: String
    var section: String?
    var bundle: String?
    var edgeToEdge: Bool?
    var promo: Bool?
    var gallery: Bool?
    var nativeModules: Bool?
    var pushNotifications: Bool?
    var haptics: Bool?
    var imageAttachments: Bool?
    var screenPresets: [ScreenPreset]?
    var icon: String?
    var renderer: Renderer = .octane

    var isEmbedded: Bool { section == "embedded" }
    var bundleName: String { isEmbedded ? (bundle ?? name) : name }

    private enum CodingKeys: String, CodingKey {
      case category, categoryOrder, group
      case name, title, subtitle, section, bundle, edgeToEdge, promo, gallery, nativeModules, pushNotifications, haptics, imageAttachments, screenPresets, icon
    }
  }

  struct Row {
    enum Destination {
      case list([Row])
      case screen(Entry)
      case gallery
    }

    let title: String
    let subtitle: String
    let icon: String
    let destination: Destination
  }

  static func homeRows(renderer: Renderer?) -> [Row] {
    let gallery = Row(title: "BakeNative Navigation", subtitle: "Open a photo library with native transitions",
                      icon: "photo.on.rectangle.angled", destination: .gallery)
    func screen(_ entry: Entry, chooseRenderer: Bool = false) -> Row {
      Row(title: chooseRenderer ? entry.renderer.label : entry.title, subtitle: entry.subtitle,
          icon: entry.icon ?? "square.stack.3d.up.fill", destination: .screen(entry))
    }
    // Explicit renderer launches keep direct rows for first-frame timing tests.
    if let renderer {
      return (galleryEntry == nil ? [] : [gallery]) + entries(for: renderer).map { screen($0) }
    }

    let all = Renderer.allCases.flatMap { entries(for: $0) }
    let categories = Dictionary(grouping: all, by: \.categoryOrder)
    return categories.keys.sorted().compactMap { key in
      guard let entries = categories[key], let first = entries.first else { return nil }
      let groups = Dictionary(grouping: entries, by: \.group)
      var examples = entries.compactMap { entry -> Row? in
        guard let choices = groups[entry.group], choices.first?.renderer == entry.renderer else { return nil }
        if choices.count == 1 { return screen(entry) }
        return Row(title: entry.title, subtitle: choices.map { $0.renderer.label }.joined(separator: " · "),
                   icon: entry.icon ?? "square.stack.3d.up.fill",
                   destination: .list(choices.map { screen($0, chooseRenderer: true) }))
      }
      if entries.contains(where: { $0.gallery == true }) { examples.append(gallery) }
      return Row(title: first.category, subtitle: examples.map(\.title).joined(separator: " · "),
                 icon: first.icon ?? "square.grid.2x2.fill", destination: .list(examples))
    }
  }

  static func entries(for renderer: Renderer) -> [Entry] {
    let url = renderer.root.appending(path: "examples.json")
    guard let data = try? Data(contentsOf: url),
          let decoded = try? JSONDecoder().decode([Entry].self, from: data)
    else { return [] }
    return decoded.map { item in
      var copy = item
      copy.renderer = renderer
      return copy
    }
  }

  static func screens(for renderer: Renderer) -> [Entry] {
    entries(for: renderer).filter { !$0.isEmbedded }
  }

  static func embedded(for renderer: Renderer) -> [Entry] {
    entries(for: renderer).filter(\.isEmbedded)
  }

  static var galleryEntry: Entry? {
    for r in Renderer.allCases {
      if let found = embedded(for: r).first(where: { $0.gallery == true }) {
        return found
      }
    }
    return nil
  }

  static var pushEntry: Entry? {
    Renderer.allCases.lazy.compactMap { screens(for: $0).first { $0.pushNotifications == true } }.first
  }

  static var nativeModulesEntry: Entry? {
    for r in Renderer.allCases {
      if let found = screens(for: r).first(where: { $0.nativeModules == true }) {
        return found
      }
    }
    return nil
  }

  static func bundleDirectory(for entry: Entry) -> URL {
    entry.renderer.root.appending(path: entry.bundleName)
  }

  /// Resolves an example reference: `<renderer>/<name>` (e.g. `react/coin-list`, `octane/text-onchange`)
  /// or bare `<name>` (searching the active tab's renderer first, then the other).
  static func find(_ ref: String) -> Entry? {
    let parts = ref.split(separator: "/", maxSplits: 1).map(String.init)
    if parts.count == 2, let r = Renderer(rawValue: parts[0].lowercased()) {
      let target = parts[1]
      return entries(for: r).first { $0.name == target || $0.bundle == target }
    }
    let order: [Renderer] = E2E.tab == .react ? [.react, .octane] : [.octane, .react]
    for r in order {
      if let found = entries(for: r).first(where: { $0.name == ref || $0.bundle == ref }) {
        return found
      }
    }
    return nil
  }

  /// Resolves a direct bundle directory for a ref not listed in `examples.json` (e.g. test bundles).
  static func directBundleDirectory(for ref: String) -> URL? {
    let parts = ref.split(separator: "/", maxSplits: 1).map(String.init)
    let candidates: [URL]
    if parts.count == 2, let r = Renderer(rawValue: parts[0].lowercased()) {
      candidates = [r.root.appending(path: parts[1])]
    } else {
      candidates = [Renderer.octane.root.appending(path: ref), Renderer.react.root.appending(path: ref)]
    }
    for dir in candidates {
      let hbc = dir.appending(path: "app.hbc")
      let js = dir.appending(path: "app.js")
      if FileManager.default.fileExists(atPath: hbc.path) || FileManager.default.fileExists(atPath: js.path) {
        return dir
      }
    }
    return nil
  }

  static func buildCommit(for renderer: Renderer = .octane) -> String {
    let candidates = [renderer.root.appending(path: "build.json"), Renderer.react.root.appending(path: "build.json")]
    for url in candidates {
      if let data = try? Data(contentsOf: url),
         let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
         let commit = obj["commit"] as? String,
         !commit.isEmpty {
        return commit
      }
    }
    return "local"
  }
}

/// Launch-argument E2E controls (read from `UserDefaults.standard` argument domain or `ProcessInfo.arguments`).
enum E2E {
  private static func argValue(_ keys: [String]) -> String? {
    for key in keys {
      if let s = UserDefaults.standard.string(forKey: key), !s.isEmpty {
        return s
      }
    }
    let args = ProcessInfo.processInfo.arguments
    for key in keys {
      let flag = "-\(key)"
      if let idx = args.firstIndex(of: flag), idx + 1 < args.count {
        let val = args[idx + 1]
        if !val.isEmpty { return val }
      }
    }
    return nil
  }

  private static func boolFlag(_ keys: [String]) -> Bool {
    guard let raw = argValue(keys)?.lowercased() else { return false }
    return raw == "1" || raw == "yes" || raw == "true"
  }

  /// Target example ref to open directly (`-BakeE2EOpen` or `-BakeOpen` alias).
  static var open: String? { argValue(["BakeE2EOpen", "BakeOpen"]) }

  /// Initial home tab (`-BakeE2ETab` or `-BakeTab` alias): `react`, `octane`, or `native-modules`.
  static var homeTab: CatalogModel.HomeTab? {
    guard let raw = argValue(["BakeE2ETab", "BakeTab"])?.lowercased() else { return nil }
    switch raw {
    case "react": return .react
    case "octane": return .octane
    case "native-modules", "nativemodules": return .nativeModules
    default: return nil
    }
  }

  /// Initial catalog renderer tab (`-BakeE2ETab` or `-BakeTab` alias).
  static var tab: CatalogModel.Renderer? {
    homeTab?.renderer
  }

  /// Optional native module slug for the verification suite (`-BakeModule` or `-BakeE2EModule`).
  static var module: String? { argValue(["BakeModule", "BakeE2EModule"]) }

  /// Root props a test gives the example (`-BakeE2EProps <percent-encoded JSON object>`).
  static var props: [String: Any] {
    guard let raw = argValue(["BakeE2EProps"])?.removingPercentEncoding,
          let data = raw.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else { return [:] }
    return obj
  }

  /// Disable UIKit transitions (`-BakeE2ENoTransitions 1`).
  static var noTransitions: Bool { boolFlag(["BakeE2ENoTransitions"]) }

  /// Write `Documents/bake-e2e.json` for a screen opened from the catalog too (`-BakeE2EReport 1`).
  static var report: Bool { boolFlag(["BakeE2EReport"]) }

  /// Exercise native animation when opening a scenario directly.
  static var animations: Bool { boolFlag(["BakeE2EAnimations"]) }

  /// Allow landscape rotation (`-BakeE2ERotates YES`).
  static var rotates: Bool { boolFlag(["BakeE2ERotates"]) }

  /// Show the opened screen as the window's own controller, without a navigation controller (`-BakeE2EPlainHost 1`).
  static var plainHost: Bool { boolFlag(["BakeE2EPlainHost"]) }

  /// Optional video source prop for `video` (`-BakeVideoSrc <src>`).
  static var videoSrc: String? { argValue(["BakeVideoSrc"]) }

  /// Optional hydration mode (`-BakeHydration manual|load`).
  static var hydration: String? { argValue(["BakeHydration"])?.lowercased() }

  /// Allow cleartext `http://` Frame-0 prefetches for LAN E2E servers (`-BakeAllowHttpPrefetch 1`).
  static var allowHttpPrefetch: Bool { boolFlag(["BakeAllowHttpPrefetch"]) }

  /// Explicit launch screen override (`-BakeE2EScreen <name>` or `-BakeScreen <name>`).
  static var screen: String? { argValue(["BakeE2EScreen", "BakeScreen"]) }

  /// Optional JSON object of frame-0 screen launch parameters (`-BakeE2EScreenParams <json>`).
  static var screenParams: [String: String]? {
    let encoded = argValue(["BakeE2EScreenParamsEncoded"])
    guard let raw = encoded?.removingPercentEncoding ?? argValue(["BakeE2EScreenParams", "BakeScreenParams"]),
          let data = raw.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else { return nil }
    var out: [String: String] = [:]
    for (k, v) in obj where !k.isEmpty {
      if let s = v as? String { out[k] = s }
      else if let b = v as? Bool { out[k] = b ? "true" : "false" }
      else if let n = v as? NSNumber { out[k] = n.stringValue }
    }
    return out.isEmpty ? nil : out
  }

  /// Clear persisted `bakenative.screen` before loading (`-BakeE2EClearScreen 1`).
  static var clearScreen: Bool { boolFlag(["BakeE2EClearScreen"]) }

  /// Report zero safe-area insets to the document (`-BakeE2EZeroSafeArea 1`), used by parity5
  /// so iOS compares apples-to-apples against Chromium's 0 safe-area inset.
  static var zeroSafeArea: Bool { boolFlag(["BakeE2EZeroSafeArea"]) }

  /// A Modal has a controller of its own, which takes the window's insets: takes them off again.
  @MainActor
  static func clearSafeArea(of modal: UIViewController, in window: UIWindow?) {
    guard zeroSafeArea, modal.modalPresentationStyle == .overFullScreen, let insets = window?.safeAreaInsets else { return }
    modal.additionalSafeAreaInsets = UIEdgeInsets(
      top: -insets.top, left: -insets.left, bottom: -insets.bottom, right: -insets.right)
  }

  /// Hide the navigation bar, so that the root is as large as the window (`-BakeE2EFullWindow 1`).
  static var fullWindow: Bool { boolFlag(["BakeE2EFullWindow"]) }

  /// Explicit text-size multiplier override (`-BakeE2EFontScale <float>`).
  static var fontScale: Float? {
    guard let raw = argValue(["BakeE2EFontScale"]), let val = Float(raw), val.isFinite, val > 0 else { return nil }
    return val
  }
}

/// Developer settings persisted in `UserDefaults`. Every diagnostic toggle defaults to OFF.
@MainActor
enum DevSettings {
  enum Appearance: Int, CaseIterable { case system, light, dark }
  enum TextSize: Int, CaseIterable { case system, smaller, larger }

  private static let appearanceKey = "DevAppearance"
  private static let textSizeKey = "DevTextSize"
  #if DEBUG
  static var perfMonitor: Bool {
    get { UserDefaults.standard.bool(forKey: "BakePerfMonitor") }
    set { UserDefaults.standard.set(newValue, forKey: "BakePerfMonitor") }
  }
  #endif
  private static let debugStripKey = "DevDebugStrip"
  private static let fullWidthBackKey = "DevFullWidthBackSwipe"

  static var ignored: Bool { E2E.open != nil }

  static var appearance: Appearance {
    get { Appearance(rawValue: UserDefaults.standard.integer(forKey: appearanceKey)) ?? .system }
    set { UserDefaults.standard.set(newValue.rawValue, forKey: appearanceKey) }
  }

  static var textSize: TextSize {
    get { TextSize(rawValue: UserDefaults.standard.integer(forKey: textSizeKey)) ?? .system }
    set { UserDefaults.standard.set(newValue.rawValue, forKey: textSizeKey) }
  }

  /// Debug Strip is OFF by default and is never shown on promo entries or E2E launches.
  static var debugStrip: Bool {
    get { UserDefaults.standard.bool(forKey: debugStripKey) }
    set { UserDefaults.standard.set(newValue, forKey: debugStripKey) }
  }

  /// iOS 26 full-width content back swipe (OFF by default: edge-only back swipe).
  static var fullWidthBackSwipe: Bool {
    get { UserDefaults.standard.bool(forKey: fullWidthBackKey) }
    set { UserDefaults.standard.set(newValue, forKey: fullWidthBackKey) }
  }

  static func apply(to window: UIWindow?) {
    guard let window, !ignored else { return }
    window.overrideUserInterfaceStyle = switch appearance {
    case .system: .unspecified
    case .light: .light
    case .dark: .dark
    }
    if #available(iOS 17.0, *) {
      switch textSize {
      case .system: window.traitOverrides.remove(UITraitPreferredContentSizeCategory.self)
      case .smaller: window.traitOverrides.preferredContentSizeCategory = .small
      case .larger: window.traitOverrides.preferredContentSizeCategory = .extraExtraLarge
      }
    }
  }

  /// Also on a screen opened for E2E (`ignored` keeps leftover appearance and text size from
  /// changing what a screen draws; the back swipe draws nothing, and its spec turns it on).
  static func applyBackSwipe(to window: UIWindow?) {
    guard #available(iOS 26.0, *), let nav = window?.rootViewController as? UINavigationController else { return }
    nav.interactiveContentPopGestureRecognizer?.isEnabled = fullWidthBackSwipe
  }

  static func resetAll() {
    UserDefaults.standard.removeObject(forKey: appearanceKey)
    UserDefaults.standard.removeObject(forKey: textSizeKey)
    #if DEBUG
    UserDefaults.standard.removeObject(forKey: "BakePerfMonitor")
    #endif
    UserDefaults.standard.removeObject(forKey: debugStripKey)
    UserDefaults.standard.removeObject(forKey: fullWidthBackKey)
  }
}
