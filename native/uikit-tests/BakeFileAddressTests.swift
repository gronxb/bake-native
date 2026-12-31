@testable import BakeNativeKit
import Foundation
import XCTest

final class BakeFileAddressTests: XCTestCase {
  private struct Case: Decodable {
    let os: String
    let address: String?
    let insert: [Int]?
    let path: String?
    let error: String?
  }

  func testEveryCaseOfThisSystem() throws {
    let mine = try cases("read")
    XCTAssertGreaterThan(mine.count, 60)
    for one in mine {
      var units = Array(try XCTUnwrap(one.address).utf16)
      // As text of JS reaches Swift: a `String` cannot hold half of a surrogate pair.
      if let insert = one.insert { units.insert(UInt16(insert[1]), at: insert[0]) }
      let address = String(decoding: units, as: UTF16.self)
      // Outside the assertion: XCTAssertEqual reports an error itself and does not pass it on.
      let path: String
      do {
        path = try BakeFileAddress.path(of: address)
      } catch let refused as BakeFileAddress.Refused {
        XCTAssertTrue(one.error.map(refused.message.contains) ?? false, "\(address) gave \(refused.message)")
        continue
      }
      XCTAssertEqual(path, one.path, address)
    }
  }

  func testEveryPathGetsItsAddressAndTheAddressIsThePathAgain() throws {
    let mine = try cases("write")
    XCTAssertGreaterThan(mine.count, 30)
    for one in mine {
      let path = try XCTUnwrap(one.path)
      let address: String
      do {
        address = try BakeFileAddress.address(of: path)
      } catch {
        XCTAssertTrue(one.error.map(error.localizedDescription.contains) ?? false, "\(path) gave \(error.localizedDescription)")
        continue
      }
      XCTAssertEqual(address, one.address, path)
      // Byte for byte: two Swift strings are also equal when only their é is written in two ways.
      if one.address != nil { XCTAssertEqual(Array(try BakeFileAddress.path(of: address).utf8), Array(path.utf8), path) }
    }
  }

  func testAPathWithoutAnAddressIsGivenAsItIs() {
    XCTAssertEqual(BakeFileAddress.addressOrPath(of: "/r/../a#b"), "/r/../a#b")
    XCTAssertEqual(BakeFileAddress.addressOrPath(of: "/r/a#b"), "file:///r/a%23b")
  }

  func testAURLHasTheBytesOfThePath() throws {
    for one in try cases("write") {
      let path = try XCTUnwrap(one.path)
      let url = BakeFileAddress.url(of: path)
      XCTAssertTrue(url.isFileURL, path)
      guard one.address != nil, path.count > 1 else { continue }
      XCTAssertEqual(Array(url.path.utf8), Array((path.hasSuffix("/") ? String(path.dropLast()) : path).utf8), path)
      XCTAssertEqual(url.hasDirectoryPath, path.hasSuffix("/"), path)
    }
    XCTAssertEqual(BakeFileAddress.url(of: "/r/../a#b").path, URL(fileURLWithPath: "/r/../a#b").path)
  }

  /// `Share` and other code outside the core give an address to `URL(string:)`, which has to name the same file.
  func testTheSystemReadsAnAddressAsItsPath() throws {
    for one in try cases("write") {
      guard let path = one.path, one.address != nil, path.count > 1 else { continue }
      let url = try XCTUnwrap(URL(string: BakeFileAddress.address(of: path)), path)
      XCTAssertEqual(Array(url.path.utf8), Array((path.hasSuffix("/") ? String(path.dropLast()) : path).utf8), path)
    }
  }

  private func cases(_ part: String) throws -> [Case] {
    try (tables()[part]?.cases ?? []).filter { $0.os == "posix" }
  }

  private func tables() throws -> [String: Table] {
    let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .appendingPathComponent("tests/conformance/file-address/cases.json")
    return try JSONDecoder().decode([String: Table].self, from: Data(contentsOf: file))
  }

  /// The file also has a text about the cases; only a list is a table.
  private struct Table: Decodable {
    let cases: [Case]
    let texts: [String]
    init(from decoder: Decoder) throws {
      cases = (try? [Case](from: decoder)) ?? []
      texts = (try? [String](from: decoder)) ?? []
    }
  }

  func testOtherSourcesAreNoFileAddresses() throws {
    let others = try XCTUnwrap(tables()["other"]).texts
    XCTAssertGreaterThan(others.count, 5)
    for source in others { XCTAssertFalse(BakeFileAddress.isAddress(source), source) }
    XCTAssertTrue(BakeFileAddress.isAddress("FILE:/r/a"))
  }
}
