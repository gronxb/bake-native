@_spi(Testing) @testable import BakeTextCoreText
import CoreText
import Testing

/// The search for the end of a line (`bake-text`, `line_search.rs`) takes a line to be at least half as wide as its
/// advances, and all that is negative in them, less 4 px. This holds Core Text to it.
@Suite struct LineWidthTests {
  static let texts = [
    "AVAVAVTo Ty. WAVE, LTLT Yo \"AV\" P.A.T.A.V.A.", "office affluent fjord first ffi fi fl ffl waffle",
    "السلام عليكم ورحمة الله لا إله محمد الكتاب", "بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ", "👩‍🚀👨‍👩‍👧‍👦🇰🇷🇯🇵👍🏽❤️🏳️‍🌈1️⃣ab👩‍🚀",
    "क्षत्रिय हिन्दी स्त्री สวัสดีครับ กำลัง", "안녕하세요, 세계 여러분! 「한글」",
  ]

  @Test func aLineIsClearlyWiderThanHalfOfItsAdvances() {
    var smallest = (ratio: Double.infinity, what: "")
    for family in ["system-ui", "Times New Roman", "Hoefler Text"] {
      for spacing in [0, -0.5, -3.0] {
        for text in Self.texts {
          let units = Array(text.utf16)
          let css = CStyle(style([family], letterSpacing: spacing))
          func shape(_ part: [UInt16]) -> (paragraph: BakeTextCoreText.Paragraph, advances: [Double]) {
            var advances = [Double](repeating: 0, count: part.count)
            var run = BakeTextRun(start: 0, length: part.count, style: css.style)
            let paragraph = BakeTextCoreText.shape(part, part.count, &run, 1, &advances)!
            return (Unmanaged<BakeTextCoreText.Paragraph>.fromOpaque(paragraph).takeRetainedValue(), advances)
          }
          let whole = shape(units)
          // Where the characters start, as a reader sees them: a line ends at no other place.
          let ends = text.indices.map { $0.utf16Offset(in: text) } + [units.count]
          for (at, start) in ends.enumerated() {
            for end in ends[(at + 1)...] {
              let advances = whole.advances[start..<end]
              let least = advances.reduce(0) { $0 + ($1 > 0 ? $1 / 2 : $1) }, sum = advances.reduce(0, +)
              let line = CTTypesetterCreateLine(whole.paragraph.typesetter, CFRange(location: start, length: end - start))
              let again = shape(Array(units[start..<end])).advances.reduce(0, +)
              for width in [CTLineGetTypographicBounds(line, nil, nil, nil), again] {
                let what = "\(text), \(family), letter-spacing \(spacing), \(start)..<\(end): \(width) of \(sum)"
                if width <= least - 4 { Issue.record("\(what)") }
                if sum >= 40, width / sum < smallest.ratio { smallest = (width / sum, what) }
              }
            }
          }
        }
      }
    }
    print("The narrowest line, as a part of its advances: \(smallest)")
    #expect(smallest.ratio > 0.6, "\(smallest.what)")
  }
}
