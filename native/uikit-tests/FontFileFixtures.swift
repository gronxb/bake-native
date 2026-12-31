import CoreText
import Foundation
import XCTest

/// Font files of the repository, and a copy that only differs in how wide its letters are.
enum FontFileFixtures {
  private static let repository = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

  static func parity(_ script: String) throws -> Data {
    try Data(contentsOf: repository.appendingPathComponent("tests/e2e/parity5/fonts/BakeParity\(script)-Regular.ttf"))
  }

  static func geist(_ name: String) throws -> Data {
    try Data(contentsOf: repository.appendingPathComponent("examples/codex-relay/assets/fonts/\(name).ttf"))
  }

  /// The variable fonts that `@bake-native/core` ships.
  static func core(_ name: String) throws -> Data {
    try Data(contentsOf: repository.appendingPathComponent("packages/core/fonts/\(name).ttf"))
  }

  /// The same font with every advance width doubled. Its names stay as they are.
  static func doubledWidths(_ font: Data) throws -> Data {
    var bytes = [UInt8](font)
    func u16(_ at: Int) -> Int { Int(bytes[at]) << 8 | Int(bytes[at + 1]) }
    func u32(_ at: Int) -> Int { u16(at) << 16 | u16(at + 2) }
    var tables: [String: Int] = [:]
    for i in 0..<u16(4) {
      let entry = 12 + i * 16
      tables[String(decoding: bytes[entry..<entry + 4], as: UTF8.self)] = u32(entry + 8)
    }
    let hhea = try XCTUnwrap(tables["hhea"]), hmtx = try XCTUnwrap(tables["hmtx"])
    for i in 0..<u16(hhea + 34) {
      let doubled = UInt16(clamping: u16(hmtx + i * 4) * 2)
      bytes[hmtx + i * 4] = UInt8(doubled >> 8)
      bytes[hmtx + i * 4 + 1] = UInt8(doubled & 0xFF)
    }
    return Data(bytes)
  }

  static func width(_ text: String, _ font: CTFont) -> Double {
    let line = CTLineCreateWithAttributedString(
      NSAttributedString(string: text, attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font])
    )
    return CTLineGetTypographicBounds(line, nil, nil, nil)
  }
}
