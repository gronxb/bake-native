#if canImport(UIKit)
@testable import BakeNativeKit
import CoreText
import UIKit
import XCTest

/// A measurement, not a test for `main`: what this host needs to give the core the advances of a string that holds all
/// pairs of some characters, and what one measure of a short text costs. Without the C call around them.
/// `AdvanceTableCostDeviceTest.kt` has the same rows.
@MainActor
final class AdvanceTableCostTests: XCTestCase {
  private struct Row {
    let name: String
    let newFont: Bool
    let run: @MainActor (_ round: Int, _ size: Float) -> Float
  }

  private let start = "0123456789$,.%+-"

  /// Each pair of `text` in both orders, and each character twice in a row.
  private func allPairs(_ text: String) -> String {
    let chars = Array(text)
    var out = ""
    for i in chars.indices {
      out.append(chars[i])
      for other in chars[(i + 1)...] {
        out.append(chars[i])
        out.append(other)
      }
    }
    out.append(chars[0])
    return out
  }

  /// The pairs of `new` with itself and with each of `known`, in both orders.
  private func added(_ new: Character, _ known: String) -> String {
    var out = String([new, new])
    for c in known {
      out.append(c)
      out.append(new)
    }
    return out
  }

  /// Two words that no other round has.
  private func words(_ round: Int) -> String {
    let parts = ["ba", "co", "di", "fu", "ge", "ha", "ki", "lo", "mu", "ne"]
    let word = parts[round / 100 % 10] + parts[round / 10 % 10] + parts[round % 10]
    return "B\(word)n C\(word)h"
  }

  private func pairs(_ text: String) -> Set<String> {
    Set(zip(text, text.dropFirst()).map { String([$0, $1]) })
  }

  /// The advance of each UTF-16 unit, from the same shaped line that `measureDefaultFontText` takes a width from.
  private func advances(_ text: String, size: Float) -> [Float] {
    let (_, attrs) = bakeCTFontAttrs(size: CGFloat(size), weight: 600)
    let attributed = CFAttributedStringCreate(nil, text as CFString, attrs)!
    let line = BakeTextLines.Paragraph(attributed as NSAttributedString).line
    var out = [Float](repeating: 0, count: text.utf16.count)
    for run in CTLineGetGlyphRuns(line) as! [CTRun] {
      let count = CTRunGetGlyphCount(run)
      var widths = [CGSize](repeating: .zero, count: count)
      var places = [CFIndex](repeating: 0, count: count)
      CTRunGetAdvances(run, CFRange(location: 0, length: 0), &widths)
      CTRunGetStringIndices(run, CFRange(location: 0, length: 0), &places)
      for glyph in 0..<count { out[places[glyph]] += Float(widths[glyph].width) }
    }
    return out
  }

  func testTheStringsHoldAllPairs() {
    XCTAssertEqual(allPairs(start).count, 257)
    XCTAssertEqual(pairs(allPairs(start)).count, 256)
    let won = added("원", start)
    XCTAssertEqual(won.count, 34)
    for c in start { XCTAssertTrue(pairs(won).isSuperset(of: [String(["원", c]), String([c, "원"])]), "\(c)") }
    XCTAssertTrue(pairs(won).contains("원원"))
    XCTAssertEqual(Set((0..<400).map(words)).count, 400)
  }

  /// The numbers of the timed call are the ones of the line.
  func testTheAdvancesAddUpToTheLine() {
    for text in [allPairs(start), added("원", start)] {
      let (_, attrs) = bakeCTFontAttrs(size: 11, weight: 600)
      let line = CTLineCreateWithAttributedString(CFAttributedStringCreate(nil, text as CFString, attrs)!)
      let sum = advances(text, size: 11).reduce(0) { $0 + Double($1) }
      XCTAssertEqual(sum, BakeTextMeasure.advance(line), accuracy: 0.01)
    }
  }

  func testTheCostOfAFill() {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let host = root.host
    let startSet = allPairs(start)
    let won = added("원", start)
    // The table at its limit of 64 characters: the last one is paired with the 63 before it.
    let syllables = (0..<47).map { Character(UnicodeScalar(UInt32(0xAC00 + 28 * $0))!) }
    let last = added("힣", start + String(syllables))
    XCTAssertEqual(last.count, 128)
    @MainActor func width(_ text: String, _ size: Float) -> Float {
      host.measureDefaultFontText(
        text, fontSize: size, weight: 600, italic: false, maxLines: 1, maxW: .infinity, fontVariantNumeric: 0
      ).0
    }
    let rows = [
      Row(name: "advances, start set, 257 characters", newFont: true) { self.advances(startSet, size: $1)[0] },
      Row(name: "advances, one syllable after it, 34", newFont: true) { self.advances(won, size: $1)[0] },
      Row(name: "advances, the last of 64 characters, 128", newFont: true) { self.advances(last, size: $1)[0] },
      Row(name: "measure, first price of a font", newFont: true) { width("$\(1000 + $0).56", $1) },
      Row(name: "measure, a new price", newFont: false) { width("$\(1000 + $0).56", $1) },
      Row(name: "measure, a new price in won", newFont: false) { width("\(1000 + $0)원", $1) },
      Row(name: "measure, a new name", newFont: false) { width(self.words($0), $1) },
    ]
    let rounds = 400
    let warm = 200
    var times = [[Double]](repeating: [], count: rows.count)
    var newSize: Float = 12
    var sum: Float = 0
    for round in 0..<rounds {
      for (i, row) in rows.enumerated() {
        // A new size is a new font: nothing shaped before can be used again.
        if row.newFont { newSize += 0.015625 }
        let size = row.newFont ? newSize : 11
        let from = DispatchTime.now().uptimeNanoseconds
        let answer = row.run(round, size)
        times[i].append(Double(DispatchTime.now().uptimeNanoseconds - from) / 1000)
        sum += answer
      }
    }
    XCTAssertGreaterThan(sum, 0, "SETUP: the host gave widths")
    print("ADVANCE COST on iOS \(UIDevice.current.systemVersion)")
    for (i, row) in rows.enumerated() {
      let sorted = times[i].dropFirst(warm).sorted()
      print(String(
        format: "ADVANCE COST %@: first %.1f us, median %.1f us, p95 %.1f us",
        row.name, times[i][0], sorted[sorted.count / 2], sorted[sorted.count * 95 / 100]
      ))
    }
  }
}
#endif
