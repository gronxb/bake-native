#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import UIKit

/// The app's language on iOS: what the system and the saved choice say, handed to `bake-core`, which
/// decides (`bake_resolve_screen`), and the answer handed to the document and to JS.
struct BakeRootLocale {
  /// The property an embedding app gives the language with, as `setLocale` names it.
  static let hostProperty = "BakeNativeRootView.language"

  /// The language of the embedding app, or nil.
  var given: String?
  /// The language of the open screen; nil before a bundle with a directory opened.
  var open: bake_app_locale?
  /// The key `setLocale` saves under; nil when there is nothing to save.
  var savedKey: String?

  /// From the language of the open screen, never from the device.
  var isRightToLeft: Bool {
    // `dir` is "rtl" or "ltr".
    open.map { UInt8(bitPattern: $0.dir.0) == UInt8(ascii: "r") } ?? false
  }

  /// UIKit's own controls follow the language of the screen as its layout does. Pages and dialogs
  /// are outside the root's view, so they need it too.
  @MainActor
  func applyDirection(to view: UIView) {
    if #available(iOS 17.0, *) { view.traitOverrides.layoutDirection = isRightToLeft ? .rightToLeft : .leftToRight }
  }

  @MainActor
  func applyDirection(to controller: UIViewController) {
    if #available(iOS 17.0, *) { controller.traitOverrides.layoutDirection = isRightToLeft ? .rightToLeft : .leftToRight }
  }
}

/// The saved choices this process has read. A choice counts from the next launch on, so every root
/// of one launch opens in the same language.
struct BakeSavedLocales {
  private var seen: [String: String?] = [:]

  mutating func value(for key: String, read: (String) -> String?) -> String? {
    if let known = seen[key] { return known }
    let value = read(key)
    seen[key] = .some(value)
    return value
  }
}

extension BakeNativeRootView {
  private static var savedLocales = BakeSavedLocales()

  /// This root's languages for the bundle of `manifestData`.
  func languages(manifestData: Data?) -> BakeLanguages {
    locale.savedKey = BakeManifestBridge.savedLocaleKey(manifestData: manifestData)
    let saved = locale.savedKey.flatMap { key in
      Self.savedLocales.value(for: key) { UserDefaults.standard.string(forKey: $0) }
    }
    return BakeLanguages(host: locale.given, saved: saved, system: Locale.preferredLanguages)
  }

  /// Keep the language `bake_resolve_screen` chose, and let `setLocale` save the next one.
  func openLocale(_ chosen: bake_app_locale) {
    locale.open = chosen
    host.onSaveLocale = { [key = locale.savedKey] tag in
      guard let key else { return }
      if tag.isEmpty {
        UserDefaults.standard.removeObject(forKey: key)
      } else {
        UserDefaults.standard.set(tag, forKey: key)
      }
    }
    locale.applyDirection(to: self)
    syncEnvironment()
  }

  /// Hand the language to JS, before the bundle runs.
  func giveLocale(to runtime: BakeRuntime) {
    guard var open = locale.open else { return }
    BakeManifestBridge.withOptionalCString(locale.given == nil ? nil : BakeRootLocale.hostProperty) { property in
      runtime.use { js in bake_jsi_set_locale(js, &open, property, locale.savedKey == nil ? 0 : 1) }
    }
  }

  func warnIfLanguageIsLate() {
    #if DEBUG
    guard locale.open != nil else { return }
    NSLog("[BakeNative] %@ was set after the bundle opened. The open screen keeps its language.", BakeRootLocale.hostProperty)
    #endif
  }
}
#endif
