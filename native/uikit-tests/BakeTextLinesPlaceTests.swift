#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// The pixel rows of an underline and a line-through are the ones Chromium drew at the same scale (#442, #1007).
@MainActor
final class BakeTextLinesPlaceTests: XCTestCase {
  /// In device px: from the baseline to the top of the line, and its thickness.
  private struct Line: Equatable { let top: Int, thickness: Int }
  private enum Kind { case plain, cut, inline }

  private let size = CGSize(width: 200, height: 60)
  private let family = "Bake Parity Sans"
  private static let letters = "H\u{a0}\u{a0}\u{a0}H"

  /// `offset`, scale, font size and ascent, as `text-lines.tsv` has them. A line-through has the offset "-".
  private static let rows: [String: Line] = {
    let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
      .appendingPathComponent("rust/crates/bake-text/corpus/text-lines.tsv")
    let lines = (try? String(contentsOf: file, encoding: .utf8))?.split(separator: "\n") ?? []
    return Dictionary(uniqueKeysWithValues: lines.filter { !$0.hasPrefix("#") }.dropFirst().map {
      let cell = $0.split(separator: "\t").map(String.init)
      return (cell[1...4].joined(separator: " "), Line(top: Int(cell[5])!, thickness: Int(cell[6])!))
    })
  }()

  private struct Picture {
    let width: Int, height: Int
    let bytes: [UInt8]
    func ink(_ x: Int, _ y: Int) -> Bool { bytes[(y * width + x) * 4] < 250 }
    func black(_ x: Int, _ y: Int) -> Bool { bytes[(y * width + x) * 4] < 5 }
  }

  private let fonts = BakeRootFonts()
  override func setUp() async throws { fonts.open(try fontManifestDirectory([(family, "400")])) }
  override func tearDown() async throws { fonts.close() }

  func testALineOfTextIsWhereChromiumDrawsIt() throws { try check(.plain) }
  func testALineOfACutTextIsWhereChromiumDrawsIt() throws { try check(.cut) }
  func testALineOfAnInlinePieceIsWhereChromiumDrawsIt() throws { try check(.inline) }

  func testAPlainLineAtHalfADevicePixel() throws {
    let (got, scale) = try drawn(.plain, fontSize: 16, offset: "auto", halfPixel: true)
    let ascent = Int((Double(16 * scale) * 2376 / 2048).rounded())
    let want = try XCTUnwrap(Self.rows["auto \(scale) 16 \(ascent)"])
    XCTAssertEqual(got, want)
  }

  /// `offset`: nil is a line-through, "auto" and numbers are underlines.
  private func check(_ kind: Kind) throws {
    var wrong: [String] = []
    for fontSize in [13, 16, 20, 32] {
      for offset in [nil, "auto", "-1.5", "0", "1.5", "3"] {
        let (got, scale) = try drawn(kind, fontSize: fontSize, offset: offset)
        let ascent = Int((Double(fontSize * scale) * 2376 / 2048).rounded())
        let row = "\(offset ?? "-") \(scale) \(fontSize) \(ascent)"
        let want = try XCTUnwrap(Self.rows[row], "Chromium's line was not measured: \(row)")
        if got != want { wrong.append("\(row): \(got), Chromium \(want)") }
      }
    }
    XCTAssertEqual(wrong, [], "offset, scale, font size, ascent")
  }

  private func drawn(_ kind: Kind, fontSize: Int, offset: String?, halfPixel: Bool = false) throws -> (Line, Int) {
    let (plain, scale) = try picture(kind, fontSize: fontSize, decoration: 0, offset: offset, halfPixel: halfPixel)
    let ink = (0..<plain.width).filter { x in (0..<plain.height).contains { plain.ink(x, $0) } }
    // The first gap wider than the space between letters is the one of "H   H".
    let gap = try XCTUnwrap(zip(ink, ink.dropFirst()).first { $1 - $0 > fontSize * scale / 2 }, "no gap in the text")
    func glyphBaseline(_ b: Picture) throws -> Int {
      try XCTUnwrap((0..<b.height).last { y in (0...gap.0).contains { b.ink($0, y) } }) + 1
    }
    let baseline = try glyphBaseline(plain)
    if halfPixel {
      let zero = try picture(kind, fontSize: fontSize, decoration: 0, offset: offset).0
      XCTAssertEqual(baseline, try glyphBaseline(zero) + 1, "the glyph also moves one row")
    }
    let lined = try picture(
      kind, fontSize: fontSize, decoration: offset == nil ? 2 : 1, offset: offset, halfPixel: halfPixel
    ).0
    let column = (gap.0 + gap.1) / 2
    let rows = (0..<lined.height).filter { lined.ink(column, $0) }
    let first = try XCTUnwrap(rows.first, "\(fontSize) px, \(offset ?? "line-through"): no line was drawn")
    XCTAssertTrue(rows.allSatisfy { lined.black(column, $0) }, "\(fontSize) px, \(offset ?? "line-through"): full rows")
    if halfPixel {
      let lastInk = try XCTUnwrap((0..<first).last { y in (0...gap.0).contains { lined.ink($0, y) } })
      XCTAssertEqual(lastInk + 1, baseline, "glyph in the underlined image")
    }
    return (Line(top: first - baseline, thickness: rows.last! - first + 1), scale)
  }

  private func picture(
    _ kind: Kind, fontSize: Int, decoration: UInt8, offset: String?, halfPixel: Bool = false
  ) throws -> (Picture, Int) {
    let label = BakeText(frame: CGRect(origin: .zero, size: size))
    label.fonts = fonts
    let scale = Int(label.textScale)
    var meta = bake_text_meta()
    meta.font_size = Float(fontSize)
    meta.weight = 400
    if halfPixel { meta.inset_top = 0.5 / Float(scale) }
    meta.line_height = Float(size.height)
    meta.argb = 0xff00_0000
    meta.text_decoration = decoration
    if kind == .cut {
      meta.max_lines = 1
      meta.text_overflow = 1
    }
    label.applyTextExtras(
      fontFamilyCSV: family, fontSynthesis: bakeFontSynthesisAll, textShadowSpec: "",
      underlineOffset: offset.flatMap(Double.init).map { CGFloat($0) }
    )
    let text = Self.letters + (kind == .cut ? " and more than there is room for" : "")
    label.applyText(text, meta: meta)
    if kind == .cut { XCTAssertNotNil(label.clampedPrefix, "SETUP: the text ends in an ellipsis") }
    if kind == .inline {
      label.applyInlinePaint(boxes: [], fragments: [BakeInlineTextFragment(
        rect: CGRect(x: 0, y: 0, width: 150, height: size.height), runIndex: 0, rtl: false, isEllipsis: false,
        baseline: 40, ascent: Float((Double(fontSize * scale) * 2376 / 2048).rounded()) / Float(scale), descent: 10,
        utf16Start: 0, utf16End: (text as NSString).length, line: 0
      )])
      label.applyInlineRuns([BakeInlineRun(
        text: text, fontFamily: family, argb: 0xff00_0000, fontSize: Float(fontSize), weight: 400, italic: false,
        textDecoration: decoration, letterSpacing: 0, lineHeight: Float(size.height)
      )])
    }
    let format = UIGraphicsImageRendererFormat()
    format.scale = CGFloat(scale)
    format.preferredRange = .standard
    let image = UIGraphicsImageRenderer(size: size, format: format).image { renderer in
      UIColor.white.setFill()
      renderer.fill(CGRect(origin: .zero, size: size))
      // As on the screen: a text with room around it is drawn by its overlay.
      if let overlay = label.overflowTextView {
        renderer.cgContext.translateBy(x: overlay.frame.minX, y: overlay.frame.minY)
        overlay.draw(overlay.bounds)
      } else {
        label.draw(label.bounds)
      }
    }
    let source = try XCTUnwrap(image.cgImage)
    var bytes = [UInt8](repeating: 0, count: source.width * source.height * 4)
    let copy = try XCTUnwrap(CGContext(
      data: &bytes, width: source.width, height: source.height, bitsPerComponent: 8, bytesPerRow: source.width * 4,
      space: try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB)), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    copy.draw(source, in: CGRect(x: 0, y: 0, width: source.width, height: source.height))
    return (Picture(width: source.width, height: source.height, bytes: bytes), scale)
  }
}
#endif
