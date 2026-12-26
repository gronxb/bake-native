import CoreGraphics
import Foundation

/// The word a piece of text is a part of. A letter of a joined script takes its form from the letters beside it, also
/// when those have another color or are on another line, so the piece is shaped as a part of the whole word.
struct BakeJoinedWord: Equatable {
  let text: String
  /// The UTF-16 units of `text` that the piece draws.
  let part: Range<Int>

  /// The part from `start` to `end` of run `index`, whose word is made of the runs that join each other. The end can be
  /// in the next run: a mark, or the second letter of a ligature, is drawn with the letter before it. `nil` when the run
  /// joins no other one, or does not have the part.
  static func of(
    run index: Int, from start: Int, to end: Int, count: Int, text: (Int) -> String, joinsPrevious: (Int) -> Bool
  ) -> BakeJoinedWord? {
    var first = index
    while first > 0, joinsPrevious(first) { first -= 1 }
    var last = index
    while last + 1 < count, joinsPrevious(last + 1) { last += 1 }
    guard first < last, start >= 0, end > start else { return nil }
    var before = 0
    var word = ""
    for i in first...last {
      if i == index { before = word.utf16.count }
      word += text(i)
    }
    guard before + end <= word.utf16.count else { return nil }
    return BakeJoinedWord(text: word, part: before + start..<before + end)
  }

  /// Where the glyphs of the piece go, from its left edge. `x`: their places in the line of the whole word, from left
  /// to right. `edge`: the place in that line where the first letter of the piece starts, its right side in
  /// right-to-left text. The core gave the piece its place and its `width`, with `spacing` behind each glyph.
  static func places(_ x: [CGFloat], edge: CGFloat, width: CGFloat, spacing: CGFloat, rtl: Bool) -> [CGFloat] {
    let shift = rtl ? width - CGFloat(x.count) * spacing - edge : -edge
    return x.enumerated().map { $1 + shift + CGFloat($0) * spacing }
  }
}

#if canImport(UIKit)
import CoreText

extension BakeJoinedWord {
  /// The glyphs of the piece, from the line of the whole word. A glyph belongs to its first letter.
  func glyphs(in line: CTLine, width: CGFloat, spacing: CGFloat, rtl: Bool) -> [BakePreparedGlyphRun] {
    var found: [(font: CTFont, glyphs: [CGGlyph], positions: [CGPoint])] = []
    for ctRun in (CTLineGetGlyphRuns(line) as? [CTRun]) ?? [] {
      let count = CTRunGetGlyphCount(ctRun)
      guard count > 0, let font = (CTRunGetAttributes(ctRun) as NSDictionary)[kCTFontAttributeName as String]
      else { continue }
      let all = CFRange(location: 0, length: count)
      var glyphs = [CGGlyph](repeating: 0, count: count)
      var positions = [CGPoint](repeating: .zero, count: count)
      var letters = [CFIndex](repeating: 0, count: count)
      CTRunGetGlyphs(ctRun, all, &glyphs)
      CTRunGetPositions(ctRun, all, &positions)
      CTRunGetStringIndices(ctRun, all, &letters)
      let own = (0..<count).filter { part.contains(letters[$0]) }
      if !own.isEmpty { found.append((font as! CTFont, own.map { glyphs[$0] }, own.map { positions[$0] })) }
    }
    let places = Self.places(
      found.flatMap { $0.positions.map(\.x) },
      edge: CTLineGetOffsetForStringIndex(line, part.lowerBound, nil),
      width: width, spacing: spacing, rtl: rtl
    )
    var at = 0
    return found.map { run in
      defer { at += run.positions.count }
      let positions = run.positions.enumerated().map { CGPoint(x: places[at + $0], y: $1.y) }
      return BakePreparedGlyphRun(font: run.font, glyphs: run.glyphs, positions: positions)
    }
  }
}
#endif
