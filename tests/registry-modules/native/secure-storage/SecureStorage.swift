// SecureStorage on iOS and macOS: Keychain generic passwords. Spec: SecureStorage.native.ts next to
// this file; bake build generates SecureStorageSpec. Copied into the app by `bake add
// secure-storage` (registry/modules/secure-storage); the app owns it.
//
// Every member calls the Keychain on the thread it is called on (the Keychain is thread safe):
// getItemSync on the JS thread, the async members on the glue's background task. Nothing waits for
// the main thread. On macOS the items go to the login keychain (no data protection keychain, which
// needs a signed app with a keychain access group).
//
// Layouts (`format`):
//   bake               service = options.service ?? "bakenative.secure-storage" (on macOS
//                      "bakenative.secure-storage.<app id>"), account = the key's UTF-8 bytes.
//   expo-secure-store  expo-secure-store's: service = options.service ?? "app". Written to
//                      "<service>:no-auth" with account and generic attribute = the key's UTF-8
//                      bytes; read from "<service>:no-auth", then the bare "<service>" (what older
//                      expo versions wrote). Items under "<service>:auth" (requireAuthentication)
//                      are not read: reading them shows a biometric prompt.
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import Foundation
import Security

/// `native.SecureStorage`.
public final class SecureStorageModule: SecureStorageSpec {
  /// The Keychain calls (tests pass an in-memory one: a hostless test bundle has no keychain).
  public struct Keychain: Sendable {
    public var add: @Sendable ([String: Any]) -> OSStatus
    public var update: @Sendable ([String: Any], [String: Any]) -> OSStatus
    public var copy: @Sendable ([String: Any]) -> (OSStatus, Data?)
    public var delete: @Sendable ([String: Any]) -> OSStatus
    public init(add: @escaping @Sendable ([String: Any]) -> OSStatus,
                update: @escaping @Sendable ([String: Any], [String: Any]) -> OSStatus,
                copy: @escaping @Sendable ([String: Any]) -> (OSStatus, Data?),
                delete: @escaping @Sendable ([String: Any]) -> OSStatus) {
      self.add = add
      self.update = update
      self.copy = copy
      self.delete = delete
    }

    public static let system = Keychain(
      add: { SecItemAdd($0 as CFDictionary, nil) },
      update: { SecItemUpdate($0 as CFDictionary, $1 as CFDictionary) },
      copy: { query in
        var out: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &out)
        return (status, out as? Data)
      },
      delete: { SecItemDelete($0 as CFDictionary) })
  }

  /// The service without `options.service`. An iPhone app has a keychain of its own. A Mac has one for all apps, so
  /// there the service has the app id. An app reads a value that an earlier version wrote by naming the service
  /// "bakenative.secure-storage".
  static func defaultService() throws -> String {
    let name = "bakenative.secure-storage"
    #if os(macOS)
    guard let id = AppDirectories.appID else {
      throw BakeNativeModuleError(code: "E_FAILED", "SecureStorage: this program has no app id, so pass options.service")
    }
    return "\(name).\(id)"
    #else
    return name
    #endif
  }
  /// expo-secure-store's default `keychainService` on iOS.
  public static let expoService = "app"

  /// A write and a delete are several Keychain calls each, so one waits for the other. One lock for the
  /// process: each root has its own module, but they share the Keychain.
  private static let changes = NSLock()

  private let keychain: Keychain
  public init(keychain: Keychain = .system) { self.keychain = keychain }

  public func getItem(key: String, options: SecureStorageOptions?) async throws -> String? {
    try read(key, options)
  }

  public func getItemSync(key: String, options: SecureStorageOptions?) throws -> String? {
    try read(key, options)
  }

  public func setItem(key: String, value: String, options: SecureStorageOptions?) async throws {
    try Self.changes.withLock { try write(key, value, options) }
  }

  private func write(_ key: String, _ value: String, _ options: SecureStorageOptions?) throws {
    let layout = try Layout(key, options)
    let query = layout.query(service: layout.writeService)
    let data = Data(value.utf8)
    var add = query
    add[kSecValueData as String] = data
    add[kSecAttrAccessible as String] = Self.accessible(options?.accessible)
    var status = keychain.add(add)
    if status == errSecDuplicateItem {
      var attributes: [String: Any] = [kSecValueData as String: data]
      if let a = options?.accessible { attributes[kSecAttrAccessible as String] = Self.accessible(a) }
      status = keychain.update(query, attributes)
    }
    try check(status, "write \"\(key)\"")
    // expo-secure-store keeps one item per key: the legacy and authenticated ones go.
    if layout.expo {
      for service in layout.otherServices { _ = keychain.delete(layout.query(service: service)) }
    }
  }

  public func deleteItem(key: String, options: SecureStorageOptions?) async throws {
    let layout = try Layout(key, options)
    try Self.changes.withLock {
      for service in [layout.writeService] + layout.otherServices {
        let status = keychain.delete(layout.query(service: service))
        if status != errSecItemNotFound { try check(status, "delete \"\(key)\"") }
      }
    }
  }

  private func read(_ key: String, _ options: SecureStorageOptions?) throws -> String? {
    let layout = try Layout(key, options)
    for service in layout.readServices {
      var query = layout.query(service: service)
      query[kSecReturnData as String] = true
      query[kSecMatchLimit as String] = kSecMatchLimitOne
      let (status, data) = keychain.copy(query)
      if status == errSecItemNotFound { continue }
      try check(status, "read \"\(key)\"")
      guard let data else { continue }
      return String(data: data, encoding: .utf8)
    }
    return nil
  }

  private func check(_ status: OSStatus, _ what: String) throws {
    guard status != errSecSuccess else { return }
    let text = (SecCopyErrorMessageString(status, nil) as String?) ?? "OSStatus \(status)"
    throw BakeNativeModuleError(code: "E_FAILED", "SecureStorage could not \(what): \(text) (\(status))")
  }

  static func accessible(_ a: SecureStorageAccessible?) -> CFString {
    switch a ?? .whenUnlocked {
    case .whenUnlocked: kSecAttrAccessibleWhenUnlocked
    case .whenUnlockedThisDeviceOnly: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    case .afterFirstUnlock: kSecAttrAccessibleAfterFirstUnlock
    case .afterFirstUnlockThisDeviceOnly: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    case .whenPasscodeSetThisDeviceOnly: kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
    }
  }

  /// The Keychain services and attributes of one key in one format.
  struct Layout {
    let key: Data
    let expo: Bool
    let service: String
    let accessGroup: String?

    init(_ key: String, _ options: SecureStorageOptions?) throws {
      guard !key.isEmpty else { throw BakeNativeModuleError(code: "E_ARGUMENT", "SecureStorage: the key is empty") }
      self.key = Data(key.utf8)
      expo = options?.format == .expoSecureStore
      service = try options?.service ?? (expo ? SecureStorageModule.expoService : SecureStorageModule.defaultService())
      accessGroup = options?.accessGroup
    }

    /// Where a write goes.
    var writeService: String { expo ? "\(service):no-auth" : service }
    /// Where a read looks, in order.
    var readServices: [String] { expo ? ["\(service):no-auth", service] : [service] }
    /// expo-secure-store's other items of the key, removed on write and delete.
    var otherServices: [String] { expo ? [service, "\(service):auth", "\(service):auth-deviceCredentials"] : [] }

    func query(service: String) -> [String: Any] {
      var q: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecAttrAccount as String: key,
      ]
      if expo { q[kSecAttrGeneric as String] = key }
      if let accessGroup { q[kSecAttrAccessGroup as String] = accessGroup }
      return q
    }
  }
}
