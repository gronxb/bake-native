// Crypto on iOS and macOS: CryptoKit (SHA256/384/512, Insecure.SHA1/MD5, HMAC) and
// Security.framework SecRandomCopyBytes. Spec: Crypto.native.ts next to this file; bake build
// generates CryptoSpec. Copied into the app by `bake add crypto` (registry/modules/crypto);
// the app owns it.
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import CryptoKit
import Foundation
import Security

/// `native.Crypto`: hashing, HMAC, and secure random bytes via CryptoKit and Security.
public final class CryptoModule: CryptoSpec, @unchecked Sendable {
  internal typealias RandomBytesProvider = @Sendable (Int) -> (OSStatus, [UInt8])

  private let randomBytesProvider: RandomBytesProvider

  public convenience init() {
    self.init(randomBytesProvider: Self.systemRandomBytes)
  }

  internal init(randomBytesProvider: @escaping RandomBytesProvider) {
    self.randomBytesProvider = randomBytesProvider
  }

  private static func systemRandomBytes(_ count: Int) -> (OSStatus, [UInt8]) {
    var bytes = [UInt8](repeating: 0, count: count)
    let status = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
    return (status, bytes)
  }

  public func digestString(algorithm: DigestAlgorithm, data: String, encoding: DigestEncoding?) async throws -> String {
    let bytes = Data(data.utf8)
    let digest: Data
    switch algorithm {
    case .sha256:
      digest = Data(SHA256.hash(data: bytes))
    case .sha384:
      digest = Data(SHA384.hash(data: bytes))
    case .sha512:
      digest = Data(SHA512.hash(data: bytes))
    case .sha1:
      digest = Data(Insecure.SHA1.hash(data: bytes))
    case .md5:
      digest = Data(Insecure.MD5.hash(data: bytes))
    }
    return Self.encode(digest, encoding: encoding ?? .hex)
  }

  public func hmac(options: HmacOptions) async throws -> String {
    guard !options.key.isEmpty else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Crypto.hmac: key must not be empty")
    }
    let symKey = SymmetricKey(data: Data(options.key.utf8))
    let msg = Data(options.data.utf8)
    let mac: Data
    switch options.algorithm {
    case .sha256:
      mac = Data(HMAC<SHA256>.authenticationCode(for: msg, using: symKey))
    case .sha384:
      mac = Data(HMAC<SHA384>.authenticationCode(for: msg, using: symKey))
    case .sha512:
      mac = Data(HMAC<SHA512>.authenticationCode(for: msg, using: symKey))
    case .sha1:
      mac = Data(HMAC<Insecure.SHA1>.authenticationCode(for: msg, using: symKey))
    case .md5:
      mac = Data(HMAC<Insecure.MD5>.authenticationCode(for: msg, using: symKey))
    }
    return Self.encode(mac, encoding: options.encoding ?? .hex)
  }

  public func randomBytes(byteCount: Int, encoding: DigestEncoding?) async throws -> String {
    guard byteCount >= 1 && byteCount <= 1_048_576 else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Crypto.randomBytes: byteCount must be between 1 and 1048576")
    }
    let (status, bytes) = randomBytesProvider(byteCount)
    guard status == errSecSuccess && bytes.count == byteCount else {
      throw BakeNativeModuleError(code: "E_FAILED", "SecRandomCopyBytes failed with status \(status)")
    }
    return Self.encode(Data(bytes), encoding: encoding ?? .hex)
  }

  private static func encode(_ data: Data, encoding: DigestEncoding) -> String {
    switch encoding {
    case .hex:
      return data.map { String(format: "%02x", $0) }.joined()
    case .base64:
      return data.base64EncodedString()
    }
  }
}
