// KvStorage on iOS and macOS: UserDefaults, one suite per store id. Spec: KvStorage.native.ts next
// to this file; bake build generates KvStorageSpec. Copied into the app by `bake add kv-storage`
// (registry/modules/kv-storage); the app owns it.
//
// Store `id` is the suite "<app id>.bakenative.kv.<id>": a plist of its own in the app's
// Library/Preferences, kept across launches and app updates (removed with the app). The app id
// keeps two apps' stores apart on macOS, where unsandboxed apps share ~/Library/Preferences.
// Values are read from the suite's own domain only, so getAllKeys never returns the
// registration or global domains' keys, and a value that is not a string (written by other code)
// reads as null rather than being converted.
//
// Every member is synchronous and runs on the JS thread (UserDefaults is thread safe); nothing
// waits for the main thread. UserDefaults writes to disk on its own schedule; the system flushes
// pending writes when the app goes to the background or exits.
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import Foundation

/// `native.KvStorage`.
public final class KvStorageModule: KvStorageSpec {
  /// The suite names' prefix: "<bundle id>.bakenative.kv." (tests pass one of their own).
  let suitePrefix: String

  public init(suitePrefix: String? = nil) {
    self.suitePrefix = suitePrefix ?? "\(Self.appID).bakenative.kv."
  }

  /// A packaged app has the same id in its bundle. `bake dev` runs all apps in one program, so there the bundle
  /// does not tell them apart.
  private static var appID: String {
    #if os(macOS)
    if let id = AppDirectories.appID { return id }
    #endif
    return Bundle.main.bundleIdentifier ?? "bakenative.app"
  }

  public func getString(key: String, options: KvStorageOptions?) throws -> String? {
    let store = try Store(self, options)
    return store.value(try Self.checked(key)) as? String
  }

  public func set(key: String, value: String, options: KvStorageOptions?) throws {
    let store = try Store(self, options)
    try store.defaults().set(value, forKey: try Self.checked(key))
  }

  public func delete(key: String, options: KvStorageOptions?) throws {
    let store = try Store(self, options)
    try store.defaults().removeObject(forKey: try Self.checked(key))
  }

  public func contains(key: String, options: KvStorageOptions?) throws -> Bool {
    let store = try Store(self, options)
    return store.value(try Self.checked(key)) is String
  }

  public func getAllKeys(options: KvStorageOptions?) throws -> [String] {
    let store = try Store(self, options)
    return try store.domain().compactMap { $0.value is String ? $0.key : nil }.sorted()
  }

  public func clearAll(options: KvStorageOptions?) throws {
    let store = try Store(self, options)
    try store.defaults().removePersistentDomain(forName: store.suite)
  }

  static func checked(_ key: String) throws -> String {
    guard !key.isEmpty else { throw BakeNativeModuleError(code: "E_ARGUMENT", "the key is empty") }
    return key
  }

  /// A store id: 1 to 64 characters of A-Z a-z 0-9 . _ - (the same rule on every platform).
  static func validID(_ id: String) -> Bool {
    (1...64).contains(id.utf8.count) && id.utf8.allSatisfy { c in
      (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A) || c == 0x2E || c == 0x5F || c == 0x2D
    }
  }

  /// The suite of one store.
  struct Store {
    let suite: String

    init(_ module: KvStorageModule, _ options: KvStorageOptions?) throws {
      let id = options?.id ?? "default"
      guard KvStorageModule.validID(id) else {
        throw BakeNativeModuleError(code: "E_ARGUMENT", "the id must be 1 to 64 characters of A-Z a-z 0-9 . _ -, got \"\(id)\"")
      }
      suite = module.suitePrefix + id
    }

    /// The suite's UserDefaults, for writes (reads go to the suite's domain directly).
    func defaults() throws -> UserDefaults {
      guard let defaults = UserDefaults(suiteName: suite) else {
        throw BakeNativeModuleError(code: "E_FAILED", "UserDefaults refused the suite \"\(suite)\"")
      }
      return defaults
    }

    /// The suite's own value of `key` (not the registration or global domains, which
    /// `defaults.object(forKey:)` would also search). Same cache as UserDefaults (cfprefsd).
    func value(_ key: String) -> Any? {
      CFPreferencesCopyValue(key as CFString, suite as CFString, kCFPreferencesCurrentUser, kCFPreferencesAnyHost)
    }

    /// The suite's own values.
    func domain() throws -> [String: Any] { try defaults().persistentDomain(forName: suite) ?? [:] }
  }
}
