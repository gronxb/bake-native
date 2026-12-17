// Tests for Crypto.swift: RFC/NIST digest vectors, HMAC vectors, CSPRNG randomBytes bounds,
// encoding formats, and fail-closed argument/RNG error handling via invokeAsync.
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

final class CryptoTests: XCTestCase {
  private let m = CryptoModule()

  private func code(_ call: () async throws -> Any?) async -> String? {
    do {
      _ = try await call()
      return nil
    } catch {
      return (error as? BakeNativeModuleError)?.code ?? "\(error)"
    }
  }

  func testDigestKnownVectorsHexAndBase64() async throws {
    let cases: [(String, String, String?, String)] = [
      ("SHA-256", "", nil, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"),
      ("SHA-256", "", "base64", "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="),
      ("SHA-256", "abc", "hex", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"),
      ("SHA-256", "abc", "base64", "ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0="),
      ("SHA-384", "abc", nil, "cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7"),
      ("SHA-384", "abc", "base64", "ywB1P0WjXou1oD1pmsZQBycsMqsO3tFjGotgWkP/W+2AhgcroefMI1i67KE0yCWn"),
      ("SHA-512", "abc", nil, "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f"),
      ("SHA-512", "abc", "base64", "3a81oZNherrMQXNJriBBMRLm+k6JqX6iCp7u5ktV05ohkpkqJ0/BqDa6PCOj/uu9RU1EI2Q86A4qmslPpUyknw=="),
      ("SHA-1", "abc", nil, "a9993e364706816aba3e25717850c26c9cd0d89d"),
      ("SHA-1", "abc", "base64", "qZk+NkcGgWq6PiVxeFDCbJzQ2J0="),
      ("MD5", "", nil, "d41d8cd98f00b204e9800998ecf8427e"),
      ("MD5", "abc", nil, "900150983cd24fb0d6963f7d28e17f72"),
      ("MD5", "abc", "base64", "kAFQmDzST7DWlj99KOF/cg=="),
    ]

    for (alg, input, enc, expected) in cases {
      let args: [Any] = enc.map { [alg, input, $0] } ?? [alg, input]
      let actual = try await m.invokeAsync("digestString", args) as? String
      XCTAssertEqual(actual, expected, "\(alg) (\(enc ?? "default")) for \(input)")
    }
  }

  func testHmacKnownVectorsHexAndBase64() async throws {
    let msg = "The quick brown fox jumps over the lazy dog"
    let cases: [(String, String?, String)] = [
      ("SHA-256", nil, "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8"),
      ("SHA-256", "base64", "97yD9DBThCSxMpjmqm+xQ+9NWaFJRhdZl0edvC0aPNg="),
      ("SHA-384", nil, "d7f4727e2c0b39ae0f1e40cc96f60242d5b7801841cea6fc592c5d3e1ae50700582a96cf35e1e554995fe4e03381c237"),
      ("SHA-384", "base64", "1/RyfiwLOa4PHkDMlvYCQtW3gBhBzqb8WSxdPhrlBwBYKpbPNeHlVJlf5OAzgcI3"),
      ("SHA-512", nil, "b42af09057bac1e2d41708e48a902e09b5ff7f12ab428a4fe86653c73dd248fb82f948a549f7b791a5b41915ee4d1ec3935357e4e2317250d0372afa2ebeeb3a"),
      ("SHA-512", "base64", "tCrwkFe6weLUFwjkipAuCbX/fxKrQopP6GZTxz3SSPuC+UilSfe3kaW0GRXuTR7Dk1NX5OIxclDQNyr6Lr7rOg=="),
      ("SHA-1", nil, "de7c9b85b8b78aa6bc8a7a36f70a90701c9db4d9"),
      ("MD5", nil, "80070713463e7749b90c2dc24911e275"),
    ]

    for (alg, enc, expected) in cases {
      var opts: [String: Any] = ["algorithm": alg, "key": "key", "data": msg]
      if let enc { opts["encoding"] = enc }
      let actual = try await m.invokeAsync("hmac", [opts]) as? String
      XCTAssertEqual(actual, expected, "HMAC-\(alg) (\(enc ?? "default"))")
    }
  }

  func testRandomBytesLengthsEncodingAndUniqueness() async throws {
    let rawHex1 = try await m.invokeAsync("randomBytes", [1])
    let hex1 = try XCTUnwrap(rawHex1 as? String)
    XCTAssertEqual(hex1.count, 2)
    XCTAssertTrue(hex1.allSatisfy { ("0"..."9").contains($0) || ("a"..."f").contains($0) })

    let rawHex32A = try await m.invokeAsync("randomBytes", [32, "hex"])
    let rawHex32B = try await m.invokeAsync("randomBytes", [32, "hex"])
    let hex32A = try XCTUnwrap(rawHex32A as? String)
    let hex32B = try XCTUnwrap(rawHex32B as? String)
    XCTAssertEqual(hex32A.count, 64)
    XCTAssertEqual(hex32B.count, 64)
    XCTAssertNotEqual(hex32A, hex32B)

    let rawB64 = try await m.invokeAsync("randomBytes", [16, "base64"])
    let b64 = try XCTUnwrap(rawB64 as? String)
    let decoded = try XCTUnwrap(Data(base64Encoded: b64))
    XCTAssertEqual(decoded.count, 16)
  }

  func testFailClosedBadArgumentsAndRngFailure() async {
    let emptyKeyCode = await code {
      try await self.m.invokeAsync("hmac", [["algorithm": "SHA-256", "key": "", "data": "hello"]])
    }
    XCTAssertEqual(emptyKeyCode, "E_ARGUMENT")

    for badCount in [0, -1, -64, 1_048_577] {
      let c = await code { try await self.m.invokeAsync("randomBytes", [badCount]) }
      XCTAssertEqual(c, "E_ARGUMENT", "byteCount=\(badCount)")
    }

    let floatCount = await code { try await self.m.invokeAsync("randomBytes", [1.5]) }
    XCTAssertEqual(floatCount, "E_ARGUMENT")

    let badAlg = await code { try await self.m.invokeAsync("digestString", ["SHA-999", "abc"]) }
    XCTAssertEqual(badAlg, "E_ARGUMENT")

    let badEnc = await code { try await self.m.invokeAsync("digestString", ["SHA-256", "abc", "utf8"]) }
    XCTAssertEqual(badEnc, "E_ARGUMENT")

    let failing = CryptoModule { _ in (errSecParam, []) }
    let rngErr = await code { try await failing.invokeAsync("randomBytes", [16]) }
    XCTAssertEqual(rngErr, "E_FAILED")
  }
}
