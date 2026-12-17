// The `Linking` system module on macOS: open URLs with the system, the launch URL. Contract: docs/content/docs/guides/system-modules.mdx.
// Spec: Linking.native.ts next to this file; bake build generates LinkingSpec. Copied into the app by
// `bake add linking` (registry/modules/linking); the app owns it.
// The async members are `@MainActor`: the generated glue calls them from a background task and
// Swift runs them on main; the result or error settles the JS promise once.
#if os(macOS)
#if canImport(BakeNativeApple)
import BakeNativeApple  // SwiftPM: the module's own target
#elseif canImport(BakeNativeKit)
import BakeNativeKit  // compiled into an app framework or package (bake build --xcframework, bake package)
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import AppKit

/// `native.Linking.openURL(url)`, `.canOpenURL(url)`, `.getInitialURL()`, `.openSettings()`,
/// `.openNotificationSettings()`; incoming URLs are the host event `url` (`BakeNativeLinking`).
public final class LinkingModule: LinkingSpec {

  /// Opens URLs with the system (tests replace it).
  public struct Opener: Sendable {
    public var open: @MainActor (URL, @escaping @MainActor (Error?) -> Void) -> Void
    public var canOpen: @MainActor (URL) -> Bool
    public init(open: @escaping @MainActor (URL, @escaping @MainActor (Error?) -> Void) -> Void,
                canOpen: @escaping @MainActor (URL) -> Bool) {
      self.open = open
      self.canOpen = canOpen
    }
    /// `NSWorkspace.open` / `urlForApplication(toOpen:)`.
    public static let system = Opener(
      open: { url, done in
        NSWorkspace.shared.open(url, configuration: NSWorkspace.OpenConfiguration()) { _, error in
          let box = ErrorBox(error)
          DispatchQueue.main.async { MainActor.assumeIsolated { done(box.error) } }
        }
      },
      canOpen: { NSWorkspace.shared.urlForApplication(toOpen: $0) != nil })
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
  private let initialURLOverride: String??
  public init(opener: Opener = .system) {
    self.opener = opener
    self.initialURLOverride = nil
  }

  public init(opener: Opener = .system, initialURL: String?) {
    self.opener = opener
    self.initialURLOverride = .some(initialURL)
  }

  @MainActor public func openURL(url: String) async throws {
    let link = try Self.validatedURL(url)
    guard opener.canOpen(link) else { throw BakeNativeModuleError(code: "E_UNAVAILABLE", "no app opens \(url)") }
    let error = await withCheckedContinuation { (done: CheckedContinuation<ErrorBox, Never>) in
      opener.open(link) { done.resume(returning: ErrorBox($0)) }
    }
    if let e = error.error { throw BakeNativeModuleError(code: "E_FAILED", "opening \(url): \(e.localizedDescription)") }
  }

  @MainActor public func canOpenURL(url: String) async throws -> Bool {
    guard let link = try? Self.validatedURL(url) else { return false }
    return opener.canOpen(link)
  }

  @MainActor public func getInitialURL() async throws -> String? {
    if let override = initialURLOverride { return override }
    return BakeNativeLinking.initialURL?.absoluteString
  }

  /// The URL the app was launched with, synchronously (a router picks its first screen from it).
  public func getInitialURLSync() -> String? {
    if let override = initialURLOverride { return override }
    return BakeNativeLinking.initialURLString.get()
  }

  /// System Settings URLs. macOS has no per-app settings page: permissions live under Privacy &
  /// Security, notifications under Notifications (both open the pane on macOS 13 and later).
  static let privacySettings = "x-apple.systempreferences:com.apple.preference.security"
  static let notificationSettings = "x-apple.systempreferences:com.apple.preference.notifications"

  /// System Settings at Privacy & Security, where the user grants this app its permissions.
  @MainActor public func openSettings() async throws {
    try await openSystem(Self.privacySettings)
  }

  /// System Settings at Notifications, where the app is listed once it has asked to notify.
  @MainActor public func openNotificationSettings() async throws {
    try await openSystem(Self.notificationSettings)
  }

  @MainActor private func openSystem(_ string: String) async throws {
    guard let link = URL(string: string) else { throw BakeNativeModuleError(code: "E_UNAVAILABLE", "no settings URL") }
    let error = await withCheckedContinuation { (done: CheckedContinuation<ErrorBox, Never>) in
      opener.open(link) { done.resume(returning: ErrorBox($0)) }
    }
    if let e = error.error { throw BakeNativeModuleError(code: "E_FAILED", "opening System Settings: \(e.localizedDescription)") }
  }
}

private struct ErrorBox: @unchecked Sendable {
  let error: Error?
  init(_ error: Error?) { self.error = error }
}
#endif
