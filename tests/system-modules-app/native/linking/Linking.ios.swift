// The `Linking` system module on iOS: open URLs with the system, the launch URL. Contract: docs/content/docs/guides/system-modules.mdx.
// Spec: Linking.native.ts next to this file; bake build generates LinkingSpec. Copied into the app by
// `bake add linking` (registry/modules/linking); the app owns it.
// The async members are `@MainActor`: the generated glue calls them from a background task and
// Swift runs them on main; the result or error settles the JS promise once.
#if canImport(UIKit)
#if canImport(BakeNativeApple)
import BakeNativeApple  // SwiftPM: the module's own target
#elseif canImport(BakeNativeKit)
import BakeNativeKit  // compiled into an app framework or package (bake build --xcframework, bake package)
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import UIKit

/// `native.Linking.openURL(url)`, `.canOpenURL(url)`, `.getInitialURL()`, `.openSettings()`,
/// `.openNotificationSettings()`; incoming URLs are the host event `url` (`BakeNativeLinking`).
public final class LinkingModule: LinkingSpec, Sendable {

  /// Opens URLs with the system (tests replace it).
  public struct Opener: Sendable {
    public var open: @MainActor (URL, @escaping @MainActor (Bool) -> Void) -> Void
    public var canOpen: @MainActor (URL) -> Bool
    public init(open: @escaping @MainActor (URL, @escaping @MainActor (Bool) -> Void) -> Void,
                canOpen: @escaping @MainActor (URL) -> Bool) {
      self.open = open
      self.canOpen = canOpen
    }
    /// `UIApplication.open` / `canOpenURL`. Another app's scheme answers `canOpenURL` only when it
    /// is listed in the app's `LSApplicationQueriesSchemes` (Info.plist); http(s) always does.
    public static let system = Opener(
      open: { url, done in UIApplication.shared.open(url, options: [:]) { ok in MainActor.assumeIsolated { done(ok) } } },
      canOpen: { UIApplication.shared.canOpenURL($0) })
  }

  private static let blockedSchemes: Set<String> = ["javascript", "data", "blob", "about"]

  /// Validates an absolute URL and refuses script/inline schemes (`javascript:`, `data:`, `blob:`, `about:`).
  static func validatedURL(_ raw: String) throws -> URL {
    guard !raw.isEmpty,
          raw.first?.isWhitespace != true,
          let link = URL(string: raw),
          let scheme = link.scheme?.lowercased(),
          let first = scheme.utf8.first,
          (first >= 0x61 && first <= 0x7A),
          scheme.utf8.allSatisfy({ c in
            (c >= 0x61 && c <= 0x7A) || (c >= 0x30 && c <= 0x39) || c == 0x2B || c == 0x2D || c == 0x2E
          }) else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "\"\(raw)\" is not an absolute URL")
    }
    if blockedSchemes.contains(scheme) {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "\(scheme): URLs cannot be opened")
    }
    return link
  }

  private let opener: Opener
  private let initialURL: String?
  @MainActor public init(opener: Opener = .system) {
    self.opener = opener
    self.initialURL = BakeNativeLinking.initialURL
  }

  @MainActor public init(opener: Opener = .system, initialURL: String?) {
    self.opener = opener
    self.initialURL = initialURL
  }

  @MainActor public func openURL(url: String) async throws {
    let link = try Self.validatedURL(url)
    let ok = await withCheckedContinuation { (done: CheckedContinuation<Bool, Never>) in
      opener.open(link) { done.resume(returning: $0) }
    }
    if !ok { throw BakeNativeModuleError(code: "E_UNAVAILABLE", "no app opens \(url)") }
  }

  @MainActor public func canOpenURL(url: String) async throws -> Bool {
    guard let link = try? Self.validatedURL(url) else { return false }
    return opener.canOpen(link)
  }

  @MainActor public func getInitialURL() async throws -> String? {
    initialURL
  }

  /// The URL the app was launched with, synchronously (a router picks its first screen from it).
  public func getInitialURLSync() -> String? { initialURL }

  /// The app's page in Settings (`UIApplication.openSettingsURLString`).
  @MainActor public func openSettings() async throws {
    try await openSystem(UIApplication.openSettingsURLString)
  }

  /// The app's notification settings (`UIApplication.openNotificationSettingsURLString`).
  @MainActor public func openNotificationSettings() async throws {
    try await openSystem(UIApplication.openNotificationSettingsURLString)
  }

  @MainActor private func openSystem(_ string: String) async throws {
    guard let link = URL(string: string) else { throw BakeNativeModuleError(code: "E_UNAVAILABLE", "no settings URL") }
    let ok = await withCheckedContinuation { (done: CheckedContinuation<Bool, Never>) in
      opener.open(link) { done.resume(returning: $0) }
    }
    if !ok { throw BakeNativeModuleError(code: "E_FAILED", "Settings did not open") }
  }
}
#endif
