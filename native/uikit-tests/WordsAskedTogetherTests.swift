#if canImport(UIKit)
@testable import BakeNativeKit
import CoreText
import UIKit
import XCTest

/// The core asks for many words at once, one on each line (`widest_word.rs` in bake-core). The answer may not be narrower
/// than one of the words alone, or a word that is too wide would count as one that fits. The words are those of
/// `words_asked_together.rs` on Windows and `WordsAskedTogetherDeviceTest` on Android.
@MainActor
final class WordsAskedTogetherTests: XCTestCase {
  /// Arabic, Hebrew, Thai, Hindi, emoji, marks and mixed ones. Each has a character whose width the core does not know.
  private let words = [
    "سلام", "مُحَمَّد", "لا", "الله", "ﷺ", "﷽", "كـتـاب", "مستشفيات", "שָׁלוֹם", "ישראל", "צ", "สวัสดีครับ", "ที่", "น้ำ", "क्षत्रिय", "हिन्दी",
    "र्", "سلام😀", "👨‍👩‍👧שלום", "ب\u{301}", "e\u{301}ก", "abcب", "AVAVAVש", "10\u{A0}km", "(سلام)", "١٢٣٤",
  ]

  /// The width as the core gets it: the styled measure when the text names a family, as the host's callback does.
  private func width(
    _ text: String, _ families: String, _ size: Float, _ weight: UInt16, lines: UInt8, host: BakeUIKitHost
  ) -> Float {
    if !families.isEmpty, let styled = BakeBundleFonts.current.measureStyledText(
      familiesCSV: families, text: text, fontSize: CGFloat(size), weight: weight, italic: false, maxLines: Int(lines),
      maxW: .infinity, scale: Double(host.textScale), defaultFamily: BakeFontRegistry.defaultFamily,
      fallbackFont: bakeFont(size: CGFloat(size), weight: weight, italic: false) as CTFont
    ) {
      return styled.0
    }
    return host.measureDefaultFontText(
      text, fontSize: size, weight: weight, italic: false, maxLines: lines, maxW: .infinity, fontVariantNumeric: 0
    ).0
  }

  func testWordsAskedTogetherAreAsWideAsAlone() {
    let host = BakeUIKitHost()
    var wrong: [String] = []
    for scale in [1, 2, 3] as [CGFloat] {
      host.textScale = scale
      // What the core adds to a joined answer: one step of its rounding.
      let step = 1 / (64 * Float(scale))
      for families in ["", "serif", "monospace", "Georgia", "system-ui", "No Such Family"] {
        for (size, weight) in [(15, 400), (13.3, 400), (22, 700)] as [(Float, UInt16)] {
          let alone = words.map { width($0, families, size, weight, lines: 1, host: host) }
          // Each word after and before each other one: a neighbour may not change it.
          let all = Array(words.indices)
          let groups = [all] + all.flatMap { first in all.map { [first, $0] } }
          for group in groups {
            let text = group.map { words[$0] }.joined(separator: "\n")
            let together = width(text, families, size, weight, lines: 0, host: host)
            let widest = group.map { alone[$0] }.max() ?? 0
            if together + step < widest {
              wrong.append("\(text) '\(families)' \(size) \(weight) @\(scale)x: \(together), alone \(widest)")
            }
          }
        }
      }
    }
    XCTAssertEqual(wrong.count, 0, wrong.prefix(20).joined(separator: "\n"))
    // The check sees a word that is missing from the joined text.
    XCTAssertLessThan(
      width("لا\nצ", "", 15, 400, lines: 0, host: host) + 1, width("مستشفيات", "", 15, 400, lines: 1, host: host)
    )
  }
}
#endif
