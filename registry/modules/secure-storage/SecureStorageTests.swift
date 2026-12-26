// Tests for SecureStorage.swift: the members as JS calls them (invoke / invokeAsync) over an
// in-memory Keychain that answers like SecItem* (a hostless test bundle has no keychain access).
// The expo-secure-store tests write items with the exact query expo-secure-store's
// SecureStoreModule.swift uses, then read them with the module.
import Foundation
import Security
import XCTest
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
@testable import BakeNativeAppModules

/// Generic passwords keyed by service, account and access group, as SecItem* matches them.
final class FakeKeychain: @unchecked Sendable {
  struct Item { var attributes: [String: Any]; var data: Data }
  private let lock = NSLock()
  private var items: [String: Item] = [:]

  private func id(_ q: [String: Any]) -> String {
    let account = (q[kSecAttrAccount as String] as? Data).map { $0.base64EncodedString() } ?? "-"
    return "\(q[kSecAttrService as String] as? String ?? "-")|\(account)|\(q[kSecAttrAccessGroup as String] as? String ?? "-")"
  }

  func item(service: String, key: String) -> Item? {
    lock.withLock { items["\(service)|\(Data(key.utf8).base64EncodedString())|-"] }
  }

  var services: [String] { lock.withLock { items.keys.map { String($0.split(separator: "|")[0]) }.sorted() } }

  var keychain: SecureStorageModule.Keychain {
    .init(
      add: { q in
        self.lock.withLock {
          let k = self.id(q)
          if self.items[k] != nil { return errSecDuplicateItem }
          guard let data = q[kSecValueData as String] as? Data else { return errSecParam }
          self.items[k] = Item(attributes: q, data: data)
          return errSecSuccess
        }
      },
      update: { q, attrs in
        self.lock.withLock {
          let k = self.id(q)
          guard var item = self.items[k] else { return errSecItemNotFound }
          if let data = attrs[kSecValueData as String] as? Data { item.data = data }
          for (name, value) in attrs where name != kSecValueData as String { item.attributes[name] = value }
          self.items[k] = item
          return errSecSuccess
        }
      },
      copy: { q in
        self.lock.withLock {
          guard let item = self.items[self.id(q)] else { return (errSecItemNotFound, nil) }
          // A query attribute the item does not have (kSecAttrGeneric) must match too.
          if let generic = q[kSecAttrGeneric as String] as? Data, item.attributes[kSecAttrGeneric as String] as? Data != generic { return (errSecItemNotFound, nil) }
          return (errSecSuccess, item.data)
        }
      },
      delete: { q in
        self.lock.withLock { self.items.removeValue(forKey: self.id(q)) == nil ? errSecItemNotFound : errSecSuccess }
      })
  }

  /// What expo-secure-store's setItemAsync(key, value, { keychainService }) adds (SecureStoreModule.swift:
  /// service "<keychainService>:no-auth", or the bare service for an item older versions wrote).
  func addAsExpo(key: String, value: String, service: String) {
    let q: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrGeneric as String: Data(key.utf8),
      kSecAttrAccount as String: Data(key.utf8),
      kSecValueData as String: value.data(using: .utf8)!,
      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlocked,
    ]
    XCTAssertEqual(keychain.add(q), errSecSuccess)
  }
}

final class SecureStorageTests: XCTestCase {
  private let expo: [String: Any] = ["format": "expo-secure-store"]

  /// Where a value goes that names no service. A Mac has one keychain for all apps, a phone one for each.
  private var ownService: String {
    #if os(macOS)
    return "bakenative.secure-storage.\(AppDirectories.appID ?? "no id")"
    #else
    return "bakenative.secure-storage"
    #endif
  }

  #if os(macOS)
  /// The entry that all apps shared before is not read, unless the app names it.
  func testAValueOfTheOldSharedServiceIsReadOnlyByName() async throws {
    let m = SecureStorageModule(keychain: FakeKeychain().keychain)
    let old = SecureStorageOptions(service: "bakenative.secure-storage")
    try await m.setItem(key: "session", value: "of another app", options: old)
    XCTAssertNil(try m.getItemSync(key: "session", options: nil))
    try await m.setItem(key: "session", value: "own", options: nil)
    try await m.deleteItem(key: "session", options: nil)
    XCTAssertEqual(try m.getItemSync(key: "session", options: old), "of another app")
  }
  #endif

  func testSetGetDelete() async throws {
    let fake = FakeKeychain()
    let m = SecureStorageModule(keychain: fake.keychain)
    let r1 = try await m.invokeAsync("getItem", ["token"])
    XCTAssertTrue(r1 is NSNull)
    _ = try await m.invokeAsync("setItem", ["token", "s3cr3t ✓"])
    let r2 = try await m.invokeAsync("getItem", ["token"])
    XCTAssertEqual(r2 as? String, "s3cr3t ✓")
    XCTAssertEqual(try m.invoke("getItemSync", ["token"]) as? String, "s3cr3t ✓")
    _ = try await m.invokeAsync("setItem", ["token", "second"])
    XCTAssertEqual(try m.invoke("getItemSync", ["token"]) as? String, "second")
    XCTAssertEqual(fake.services, [ownService])
    _ = try await m.invokeAsync("deleteItem", ["token"])
    XCTAssertTrue(try m.invoke("getItemSync", ["token"]) is NSNull)
    _ = try await m.invokeAsync("deleteItem", ["token"])  // absent: not an error
  }

  func testServicesAreSeparate() async throws {
    let fake = FakeKeychain()
    let m = SecureStorageModule(keychain: fake.keychain)
    _ = try await m.invokeAsync("setItem", ["k", "a", ["service": "one"]])
    _ = try await m.invokeAsync("setItem", ["k", "b", ["service": "two"]])
    XCTAssertEqual(try m.invoke("getItemSync", ["k", ["service": "one"]]) as? String, "a")
    XCTAssertEqual(try m.invoke("getItemSync", ["k", ["service": "two"]]) as? String, "b")
    XCTAssertTrue(try m.invoke("getItemSync", ["k"]) is NSNull)
  }

  func testAccessibilityGoesOnTheItem() async throws {
    let fake = FakeKeychain()
    let m = SecureStorageModule(keychain: fake.keychain)
    _ = try await m.invokeAsync("setItem", ["a", "1"])
    XCTAssertEqual(fake.item(service: ownService, key: "a")?.attributes[kSecAttrAccessible as String] as? String,
                   kSecAttrAccessibleWhenUnlocked as String)
    _ = try await m.invokeAsync("setItem", ["b", "2", ["accessible": "afterFirstUnlockThisDeviceOnly"]])
    XCTAssertEqual(fake.item(service: ownService, key: "b")?.attributes[kSecAttrAccessible as String] as? String,
                   kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String)
    // A later write with another accessibility moves the item.
    _ = try await m.invokeAsync("setItem", ["a", "3", ["accessible": "afterFirstUnlock"]])
    XCTAssertEqual(fake.item(service: ownService, key: "a")?.attributes[kSecAttrAccessible as String] as? String,
                   kSecAttrAccessibleAfterFirstUnlock as String)
  }

  func testAccessGroupsAreSeparate() async throws {
    let fake = FakeKeychain()
    let m = SecureStorageModule(keychain: fake.keychain)
    _ = try await m.invokeAsync("setItem", ["k", "shared-a", ["accessGroup": "group.a"]])
    _ = try await m.invokeAsync("setItem", ["k", "shared-b", ["accessGroup": "group.b"]])
    XCTAssertEqual(try m.invoke("getItemSync", ["k", ["accessGroup": "group.a"]]) as? String, "shared-a")
    XCTAssertEqual(try m.invoke("getItemSync", ["k", ["accessGroup": "group.b"]]) as? String, "shared-b")
    XCTAssertTrue(try m.invoke("getItemSync", ["k"]) is NSNull)
    _ = try await m.invokeAsync("deleteItem", ["k", ["accessGroup": "group.a"]])
    XCTAssertTrue(try m.invoke("getItemSync", ["k", ["accessGroup": "group.a"]]) is NSNull)
    XCTAssertEqual(try m.invoke("getItemSync", ["k", ["accessGroup": "group.b"]]) as? String, "shared-b")
  }

  func testAllAccessibilityMappings() {
    XCTAssertEqual(SecureStorageModule.accessible(nil) as String, kSecAttrAccessibleWhenUnlocked as String)
    XCTAssertEqual(SecureStorageModule.accessible(.whenUnlocked) as String, kSecAttrAccessibleWhenUnlocked as String)
    XCTAssertEqual(SecureStorageModule.accessible(.whenUnlockedThisDeviceOnly) as String, kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String)
    XCTAssertEqual(SecureStorageModule.accessible(.afterFirstUnlock) as String, kSecAttrAccessibleAfterFirstUnlock as String)
    XCTAssertEqual(SecureStorageModule.accessible(.afterFirstUnlockThisDeviceOnly) as String, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String)
    XCTAssertEqual(SecureStorageModule.accessible(.whenPasscodeSetThisDeviceOnly) as String, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly as String)
  }

  func testEmptyKeyBadArgsAndKeychainErrors() async throws {
    let m = SecureStorageModule(keychain: FakeKeychain().keychain)
    XCTAssertThrowsError(try m.invoke("getItemSync", [""])) { XCTAssertEqual(($0 as? BakeNativeModuleError)?.code, "E_ARGUMENT") }
    for (name, args) in [
      ("getItem", [""] as [Any]),
      ("setItem", ["", "v"] as [Any]),
      ("deleteItem", [""] as [Any]),
      ("getItem", [123] as [Any]),
      ("setItem", ["k", 123] as [Any]),
      ("setItem", ["k"] as [Any]),
      ("getItem", ["k", ["format": "invalid"]] as [Any]),
      ("setItem", ["k", "v", ["accessible": "bogus"]] as [Any]),
    ] {
      do {
        _ = try await m.invokeAsync(name, args)
        XCTFail("\(name)(\(args)) resolved")
      } catch {
        XCTAssertEqual((error as? BakeNativeModuleError)?.code, "E_ARGUMENT", "\(name)(\(args))")
      }
    }
    XCTAssertThrowsError(try m.invoke("noSuchMember", [])) {
      XCTAssertEqual(($0 as? BakeNativeModuleError)?.code, "E_UNKNOWN_FUNCTION")
    }

    let failing = SecureStorageModule(keychain: .init(add: { _ in errSecInteractionNotAllowed }, update: { _, _ in errSecInteractionNotAllowed },
                                                      copy: { _ in (errSecInteractionNotAllowed, nil) }, delete: { _ in errSecInteractionNotAllowed }))
    XCTAssertThrowsError(try failing.invoke("getItemSync", ["k"])) { XCTAssertEqual(($0 as? BakeNativeModuleError)?.code, "E_FAILED") }
    for (name, args) in [("getItem", ["k"] as [Any]), ("setItem", ["k", "v"] as [Any]), ("deleteItem", ["k"] as [Any])] {
      do {
        _ = try await failing.invokeAsync(name, args)
        XCTFail("\(name) resolved on failing keychain")
      } catch {
        XCTAssertEqual((error as? BakeNativeModuleError)?.code, "E_FAILED", name)
      }
    }
  }

  // expo-secure-store compatibility

  func testReadsWhatExpoSecureStoreWrote() async throws {
    let fake = FakeKeychain()
    fake.addAsExpo(key: "session", value: "from-expo", service: "app:no-auth")
    fake.addAsExpo(key: "legacy", value: "from-old-expo", service: "app")
    fake.addAsExpo(key: "custom", value: "own-service", service: "auth-tokens:no-auth")
    fake.addAsExpo(key: "bio", value: "biometric-only", service: "app:auth")
    let m = SecureStorageModule(keychain: fake.keychain)
    let r3 = try await m.invokeAsync("getItem", ["session", expo])
    XCTAssertEqual(r3 as? String, "from-expo")
    XCTAssertEqual(try m.invoke("getItemSync", ["legacy", expo]) as? String, "from-old-expo")
    XCTAssertEqual(try m.invoke("getItemSync", ["custom", ["format": "expo-secure-store", "service": "auth-tokens"]]) as? String, "own-service")
    // Authenticated expo items are never read (would prompt biometrics).
    XCTAssertTrue(try m.invoke("getItemSync", ["bio", expo]) is NSNull)
    // The module's own layout does not see expo's items.
    XCTAssertTrue(try m.invoke("getItemSync", ["session"]) is NSNull)
  }

  /// A write of a key that exists is two Keychain calls, "add" and then "update". A delete waits for both.
  func testADeleteDuringAWriteDoesNotBreakTheWrite() async throws {
    let fake = FakeKeychain()
    _ = try await SecureStorageModule(keychain: fake.keychain).invokeAsync("setItem", ["token", "old"])
    var keychain = fake.keychain
    let add = keychain.add
    keychain.add = { query in
      let status = add(query)
      guard status == errSecDuplicateItem else { return status }
      let deleted = DispatchSemaphore(value: 0)
      Task.detached {
        // Another screen: it has its own module over the same Keychain.
        _ = try? await SecureStorageModule(keychain: fake.keychain).invokeAsync("deleteItem", ["token"])
        deleted.signal()
      }
      _ = deleted.wait(timeout: .now() + 1)
      return status
    }
    _ = try await SecureStorageModule(keychain: keychain).invokeAsync("setItem", ["token", "new"])
  }

  func testWritesWhatExpoSecureStoreReads() async throws {
    let fake = FakeKeychain()
    fake.addAsExpo(key: "session", value: "old", service: "app")
    fake.addAsExpo(key: "session", value: "bio-old", service: "app:auth")
    let m = SecureStorageModule(keychain: fake.keychain)
    _ = try await m.invokeAsync("setItem", ["session", "new", expo])
    // expo-secure-store's getItemAsync looks in "app:no-auth" first, with account and generic = the key.
    let item = try XCTUnwrap(fake.item(service: "app:no-auth", key: "session"))
    XCTAssertEqual(String(data: item.data, encoding: .utf8), "new")
    XCTAssertEqual(item.attributes[kSecAttrGeneric as String] as? Data, Data("session".utf8))
    XCTAssertEqual(item.attributes[kSecAttrAccessible as String] as? String, kSecAttrAccessibleWhenUnlocked as String)
    XCTAssertNil(fake.item(service: "app", key: "session"), "the legacy item goes, as expo-secure-store removes it")
    XCTAssertNil(fake.item(service: "app:auth", key: "session"), "the authenticated item goes on overwrite")
    _ = try await m.invokeAsync("deleteItem", ["session", expo])
    XCTAssertEqual(fake.services, [])
  }
}
