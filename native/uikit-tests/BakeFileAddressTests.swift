@testable import BakeNativeKit
import Foundation
import XCTest

final class BakeFileAddressTests: XCTestCase {
  private struct Case: Decodable {
    let os: String
    let address: String
    let path: String?
    let error: String?
  }

  func testEveryCaseOfThisSystem() throws {
    let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .appendingPathComponent("tests/conformance/file-address/cases.json")
    let cases = try JSONDecoder().decode([String: Table].self, from: Data(contentsOf: file))["read"]?.cases ?? []
    let mine = cases.filter { $0.os == "posix" }
    XCTAssertGreaterThan(mine.count, 60)
    for one in mine {
      // Outside the assertion: XCTAssertEqual reports an error itself and does not pass it on.
      let path: String
      do {
        path = try BakeFileAddress.path(of: one.address)
      } catch let refused as BakeFileAddress.Refused {
        XCTAssertTrue(one.error.map(refused.message.contains) ?? false, "\(one.address) gave \(refused.message)")
        continue
      }
      XCTAssertEqual(path, one.path, one.address)
    }
  }

  /// The file also has a text about the cases; only a list is a table.
  private struct Table: Decodable {
    let cases: [Case]
    init(from decoder: Decoder) throws { cases = (try? [Case](from: decoder)) ?? [] }
  }

  func testOtherSourcesAreNoFileAddresses() {
    for source in ["", "file", "/r/a#b", "asset://a.png", "é한:a", "files:/a"] {
      XCTAssertFalse(BakeFileAddress.isOne(source), source)
    }
    XCTAssertTrue(BakeFileAddress.isOne("FILE:/r/a"))
  }
}
