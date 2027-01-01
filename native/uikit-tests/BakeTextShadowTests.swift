#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// `text-shadow` (#965). The rule is the browser's: the shadow has its own colour, whatever the colour of the text, and
/// lies under the text. The text is painted once. Most shadows here are far away, so that text and shadow are read apart.
@MainActor
final class BakeTextShadowTests: XCTestCase {
  private let red: UInt32 = 0xffff_0000
  private let blue: UInt32 = 0xff00_00ff
  private let halfBlack: UInt32 = 0x8000_0000

  /// What was drawn on white, in device pixels.
  private struct Picture {
    let width: Int
    let height: Int
    let scale: Int
    let bytes: [UInt8]

    func color(_ x: Int, _ y: Int) -> [Int] {
      (0..<3).map { Int(bytes[(y * width + x) * 4 + $0]) }
    }

    /// The darkest pixel in the columns `points`: one that the text covers completely.
    func darkest(_ points: Range<Int>) -> (x: Int, y: Int) {
      var best = (x: 0, y: 0), sum = Int.max
      for y in 0..<height {
        for x in points.lowerBound * scale..<points.upperBound * scale {
          let now = color(x, y).reduce(0, +)
          if now < sum { (best, sum) = ((x, y), now) }
        }
      }
      return best
    }

    /// The first pixel in the columns `points` with only fully covered pixels around it, two in each direction. In a
    /// picture drawn larger, the pixels at an edge mix with their neighbours.
    func inside(_ points: Range<Int>) throws -> (x: Int, y: Int) {
      let dark = darkest(points), full = color(dark.x, dark.y)
      for y in 2..<height - 2 {
        for x in points.lowerBound * scale + 2..<points.upperBound * scale - 2
        where (y - 2...y + 2).allSatisfy({ y in (x - 2...x + 2).allSatisfy { color($0, y) == full } }) {
          return (x, y)
        }
      }
      return try XCTUnwrap(nil, "no pixel of the text lies two pixels inside it")
    }
  }

  private func spec(_ shadows: [(dx: Int, dy: Int, blur: Int, argb: UInt32)]) -> String {
    shadows.map { "\($0.dx),\($0.dy),\($0.blur),\($0.argb)" }.joined(separator: ";")
  }

  private func label(_ text: String, argb: UInt32, shadow: String, letterSpacing: Float = 0) -> BakeText {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 200, height: 100))
    var meta = bake_text_meta()
    meta.font_size = 24
    meta.weight = 700
    meta.line_height = 30
    meta.letter_spacing = letterSpacing
    meta.argb = argb
    label.applyText(text, meta: meta)
    label.applyTextExtras(fontFamilyCSV: "", fontSynthesis: bakeFontSynthesisAll, textShadowSpec: shadow)
    return label
  }

  /// Draws the label as UIKit does: the overlay paints for it when there is one. `zoom` is the scale of a parent, and
  /// `pixels` the scale of the picture, by default that of the screen.
  private func picture(_ label: BakeText, zoom: CGFloat = 1, pixels: CGFloat? = nil) throws -> Picture {
    try picture(size: label.bounds.size, pixels: pixels ?? CGFloat(label.textScale)) { context in
      context.scaleBy(x: zoom, y: zoom)
      label.draw(label.bounds)
      if let overlay = label.overflowTextView {
        context.translateBy(x: overlay.frame.minX, y: overlay.frame.minY)
        overlay.draw(overlay.bounds)
      }
    }
  }

  private func picture(size: CGSize, pixels: CGFloat, _ draw: (CGContext) -> Void) throws -> Picture {
    let format = UIGraphicsImageRendererFormat()
    format.scale = pixels
    format.preferredRange = .standard
    let image = UIGraphicsImageRenderer(size: size, format: format).image { renderer in
      UIColor.white.setFill()
      renderer.fill(CGRect(origin: .zero, size: size))
      draw(renderer.cgContext)
    }
    let source = try XCTUnwrap(image.cgImage)
    var bytes = [UInt8](repeating: 0, count: source.width * source.height * 4)
    let copy = try XCTUnwrap(CGContext(
      data: &bytes, width: source.width, height: source.height, bitsPerComponent: 8, bytesPerRow: source.width * 4,
      space: try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB)), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    copy.draw(source, in: CGRect(x: 0, y: 0, width: source.width, height: source.height))
    return Picture(width: source.width, height: source.height, scale: Int(pixels), bytes: bytes)
  }

  private func assertColor(
    _ got: [Int], _ want: [Int], _ message: String, tolerance: Int = 2, file: StaticString = #filePath, line: UInt = #line
  ) {
    XCTAssertTrue(zip(got, want).allSatisfy { abs($0 - $1) <= tolerance }, "\(message): \(got), expected \(want)", file: file, line: line)
  }

  /// The largest difference of a channel in the columns `points`.
  private func difference(_ a: Picture, _ b: Picture, _ points: Range<Int>) -> Int {
    var most = 0
    for y in 0..<a.height {
      for x in points.lowerBound * a.scale..<points.upperBound * a.scale {
        for (p, q) in zip(a.color(x, y), b.color(x, y)) { most = max(most, abs(p - q)) }
      }
    }
    return most
  }

  func testAHalfTransparentTextIsPaintedOnceAndItsShadowKeepsItsOwnColour() throws {
    let plain = try picture(label("H", argb: halfBlack, shadow: ""))
    let got = try picture(label("H", argb: halfBlack, shadow: spec([(60, 40, 0, red)])))
    let at = plain.darkest(0..<50)
    assertColor(plain.color(at.x, at.y), [127, 127, 127], "the text without a shadow")
    assertColor(got.color(at.x, at.y), [127, 127, 127], "the text")
    assertColor(got.color(at.x + 60 * got.scale, at.y + 40 * got.scale), [255, 0, 0], "its shadow")
  }

  func testAHalfTransparentTextLetsTheShadowUnderItShowThrough() throws {
    let at = try picture(label("H", argb: halfBlack, shadow: "")).darkest(0..<50)
    let got = try picture(label("H", argb: halfBlack, shadow: spec([(0, 0, 0, red)])))
    assertColor(got.color(at.x, at.y), [127, 0, 0], "text over its shadow")
  }

  /// Also the soft edges, where an opaque text painted twice is too dark.
  func testATextLooksTheSameWithAndWithoutAShadowBesideIt() throws {
    for (name, text, argb, spacing) in [
      ("opaque", "Hag", 0xff00_0000, 0), ("half transparent", "Hag", halfBlack, 0),
      ("with letter spacing", "Hag", 0xff00_0000, 2), ("emoji", "😀", 0xff00_0000, 0),
    ] as [(String, String, UInt32, Float)] {
      let plain = try picture(label(text, argb: argb, shadow: "", letterSpacing: spacing))
      let got = try picture(label(text, argb: argb, shadow: spec([(90, 0, 0, red)]), letterSpacing: spacing))
      XCTAssertLessThanOrEqual(difference(plain, got, 0..<80), 2, name)
    }
  }

  func testSeveralShadowsEachKeepTheirColourAndTheFirstLiesOnTop() throws {
    let at = try picture(label("H", argb: halfBlack, shadow: "")).darkest(0..<40)
    let got = try picture(label("H", argb: halfBlack, shadow: spec([(50, 0, 0, red), (50, 0, 0, blue), (100, 0, 0, blue)])))
    assertColor(got.color(at.x, at.y), [127, 127, 127], "the text")
    assertColor(got.color(at.x + 50 * got.scale, at.y), [255, 0, 0], "the first shadow")
    assertColor(got.color(at.x + 100 * got.scale, at.y), [0, 0, 255], "the last shadow")
  }

  func testABlurredShadowDoesNotDependOnTheColourOfTheText() throws {
    let shadow = spec([(90, 0, 4, red)])
    let opaque = try picture(label("Hag", argb: 0xff00_0000, shadow: shadow))
    XCTAssertGreaterThan(difference(opaque, try picture(label("Hag", argb: 0xff00_0000, shadow: "")), 90..<140), 100, "there is a shadow")
    for (name, argb) in [("half transparent", halfBlack), ("transparent", 0x0000_0000)] as [(String, UInt32)] {
      let got = try picture(label("Hag", argb: argb, shadow: shadow))
      XCTAssertLessThanOrEqual(difference(opaque, got, 82..<200), 2, name)
    }
  }

  func testTheShadowOfAnEmojiIsAFilledShape() throws {
    let got = try picture(label("😀", argb: 0xff00_0000, shadow: spec([(60, 0, 0, blue)])))
    // The middle of the emoji: about half its size from the left, in the middle of the first line.
    assertColor(got.color(75 * got.scale, 15 * got.scale), [0, 0, 255], "the shadow of the emoji")
  }

  func testInlineRunsKeepTheirColoursAndShareTheShadowsColour() throws {
    func inline(_ shadow: String) throws -> Picture {
      let label = BakeText(frame: CGRect(x: 0, y: 0, width: 200, height: 40))
      label.applyTextExtras(fontFamilyCSV: "", fontSynthesis: bakeFontSynthesisAll, textShadowSpec: shadow)
      let fragments = [CGFloat(4), 44].enumerated().map { index, x in
        BakeInlineTextFragment(
          rect: CGRect(x: x, y: 4, width: 30, height: 24), runIndex: index, rtl: false, isEllipsis: false,
          baseline: 26, ascent: 18, descent: 5, utf16Start: 0, utf16End: 1, line: 0
        )
      }
      label.applyInlinePaint(boxes: [], fragments: fragments)
      label.applyInlineRuns([halfBlack, 0x8000_00ff].map {
        BakeInlineRun(
          text: "H", fontFamily: "", argb: $0, fontSize: 24, weight: 700, italic: false, textDecoration: 0,
          letterSpacing: 0, lineHeight: 26
        )
      })
      return try picture(label)
    }
    let plain = try inline("")
    let got = try inline(spec([(90, 0, 0, red)]))
    XCTAssertLessThanOrEqual(difference(plain, got, 0..<84), 2, "both runs")
    for (points, want) in [(0..<40, [127, 127, 127]), (40..<80, [127, 127, 255])] {
      let at = plain.darkest(points)
      assertColor(got.color(at.x, at.y), want, "the run")
      assertColor(got.color(at.x + 90 * got.scale, at.y), [255, 0, 0], "its shadow")
    }
  }

  // MARK: A shadow without a colour has the colour of its text (#1721). The core sends `c1` for it.

  func testTheSpecSaysWhichShadowsHaveTheColourOfTheText() {
    let got = parseBakeTextShadows("1,2,3,c1;1,2,3,c0.5;1,2,3,4278255360;1,2,3,cx")
    XCTAssertEqual(got.map(\.textAlpha), [1, 0.5, nil])
    XCTAssertEqual(got.last?.argb, 0xff00_ff00)
  }

  func testAShadowWithoutAColourHasTheColourAndTheAlphaOfTheText() throws {
    let at = try picture(label("H", argb: 0xff00_0000, shadow: "")).darkest(0..<50)
    for (name, argb, shadow, want) in [
      ("red", red, "60,40,0,c1", [255, 0, 0]), ("half transparent", halfBlack, "60,40,0,c1", [127, 127, 127]),
      ("half of an opaque text", 0xff00_0000, "60,40,0,c0.5", [127, 127, 127]),
      ("half of a half transparent text", halfBlack, "60,40,0,c0.5", [191, 191, 191]),
      ("transparent", 0x0000_0000, "60,40,0,c1", [255, 255, 255]),
    ] as [(String, UInt32, String, [Int])] {
      let got = try picture(label("H", argb: argb, shadow: shadow))
      assertColor(got.color(at.x + 60 * got.scale, at.y + 40 * got.scale), want, name)
    }
  }

  func testANewTextColourAloneDrawsTheShadowAgainInThatColour() throws {
    let label = self.label("H", argb: red, shadow: "60,40,0,c1;120,40,0,\(red)")
    let at = try picture(label).darkest(0..<50)
    let overlay = try XCTUnwrap(label.overflowTextView, "the shadow is outside of the box")
    overlay.layer.displayIfNeeded()
    XCTAssertFalse(overlay.layer.needsDisplay())
    var meta = try XCTUnwrap(label.lastMeta)
    meta.argb = blue
    label.applyText("H", meta: meta)
    XCTAssertTrue(overlay.layer.needsDisplay(), "the shadow is drawn again")
    let got = try picture(label)
    assertColor(got.color(at.x, at.y), [0, 0, 255], "the text")
    assertColor(got.color(at.x + 60 * got.scale, at.y + 40 * got.scale), [0, 0, 255], "the shadow without a colour")
    assertColor(got.color(at.x + 120 * got.scale, at.y + 40 * got.scale), [255, 0, 0], "the red shadow")
  }

  func testEachInlineRunHasAShadowInItsOwnColour() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 200, height: 40))
    label.applyTextExtras(fontFamilyCSV: "", fontSynthesis: bakeFontSynthesisAll, textShadowSpec: "90,0,0,c1")
    let fragments = [CGFloat(4), 44].enumerated().map { index, x in
      BakeInlineTextFragment(
        rect: CGRect(x: x, y: 4, width: 30, height: 24), runIndex: index, rtl: false, isEllipsis: false,
        baseline: 26, ascent: 18, descent: 5, utf16Start: 0, utf16End: 1, line: 0
      )
    }
    label.applyInlinePaint(boxes: [], fragments: fragments)
    func show(_ colours: [UInt32]) {
      label.applyInlineRuns(colours.map {
        BakeInlineRun(
          text: "H", fontFamily: "", argb: $0, fontSize: 24, weight: 700, italic: false, textDecoration: 0,
          letterSpacing: 0, lineHeight: 26
        )
      })
    }
    func assertShadows(_ want: [[Int]], _ state: String) throws {
      let got = try picture(label)
      for (points, want) in zip([0..<40, 40..<80], want) {
        let at = got.darkest(points)
        assertColor(got.color(at.x + 90 * got.scale, at.y), want, "\(state), the shadow of \(points)")
      }
    }
    show([red, blue])
    try assertShadows([[255, 0, 0], [0, 0, 255]], "at first")
    let overlay = label.overflowTextView
    overlay?.layer.displayIfNeeded()
    show([red, 0xff00_0000])
    if let overlay { XCTAssertTrue(overlay.layer.needsDisplay(), "the shadow is drawn again") }
    try assertShadows([[255, 0, 0], [0, 0, 0]], "after a new colour")
  }

  func testAScreenOfAnotherScaleHasTheSameColours() throws {
    for scale in [CGFloat(2), 3] {
      func drawn(_ shadow: String) throws -> Picture {
        let label = self.label("H", argb: halfBlack, shadow: shadow)
        label.contentScaleFactor = scale
        label.overflowTextView?.contentScaleFactor = scale
        return try picture(label)
      }
      let at = try drawn("").darkest(0..<50)
      let got = try drawn(spec([(60, 40, 0, red)]))
      XCTAssertEqual(got.scale, Int(scale))
      assertColor(got.color(at.x, at.y), [127, 127, 127], "the text at \(scale)x")
      assertColor(got.color(at.x + 60 * got.scale, at.y + 40 * got.scale), [255, 0, 0], "its shadow at \(scale)x")
    }
  }

  /// A picture of a page, as an app and `backdrop-filter` take it, has the drawing that each text made for the screen.
  /// The screen has 3x. In a picture of 1x or 2x Core Graphics resizes that drawing, and the pixels at an edge get a little
  /// darker or lighter, with and without a shadow. There the page without a shadow gives the colour of the text.
  func testAPictureOfAPageHasTheShadowInItsPlace() throws {
    for (pixels, zoom) in [(CGFloat(1), CGFloat(1)), (2, 1), (3, 1), (1, 2), (3, 2)] {
      func page(_ shadow: String) throws -> Picture {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 400, height: 400))
        window.isHidden = false
        defer { window.isHidden = true }
        let page = UIView(frame: CGRect(x: 0, y: 0, width: 400, height: 200))
        page.backgroundColor = .white
        window.addSubview(page)
        let parent = UIView(frame: page.bounds)
        parent.layer.anchorPoint = .zero
        parent.layer.position = .zero
        parent.transform = CGAffineTransform(scaleX: zoom, y: zoom)
        page.addSubview(parent)
        parent.addSubview(label("H", argb: halfBlack, shadow: shadow))
        return try picture(size: page.bounds.size, pixels: pixels) { page.layer.render(in: $0) }
      }
      let name = "at \(pixels)x in a parent scaled by \(zoom)"
      let plain = try page("")
      let at = plain.darkest(0..<50 * Int(zoom)), text = plain.color(at.x, at.y)
      let got = try page(spec([(60, 40, 0, red)]))
      let step = Int(pixels * zoom)
      XCTAssertLessThanOrEqual(try XCTUnwrap(text.max()), 129, "there is a text \(name)")
      assertColor(got.color(at.x, at.y), pixels == 3 ? [127, 127, 127] : text, "the text \(name)")
      assertColor(got.color(at.x + 60 * step, at.y + 40 * step), [255, 0, 0], "its shadow \(name)")
    }
  }

  /// Under a transform that is not the layer's scale, a shadow may stand in the wrong place. No picture of a page that was
  /// measured draws a text that way.
  func testUnderAnotherTransformTheShadowMayBeMisplacedButNotLost() throws {
    for (zoom, pixels) in [(CGFloat(1), CGFloat(1)), (2, 3), (2, 1)] {
      let got = try picture(label("H", argb: 0xff00_0000, shadow: spec([(40, 20, 0, red)])), zoom: zoom, pixels: pixels)
      let shadow = (0..<got.width * got.height).filter { got.color($0 % got.width, $0 / got.width) == [255, 0, 0] }
      XCTAssertGreaterThan(shadow.count, 20, "scaled by \(zoom) in a picture of \(pixels)x")
    }
  }

  func testAShadowFollowsNegativeOffsets() throws {
    let label = self.label("H", argb: halfBlack, shadow: spec([(-60, -40, 0, red)]))
    var meta = try XCTUnwrap(label.lastMeta)
    (meta.inset_left, meta.inset_top) = (80, 50)
    label.applyText("H", meta: meta)
    let got = try picture(label)
    let text = got.scale * 80..<got.scale * 130
    let shadow = try XCTUnwrap(text.lazy.flatMap { x in (got.scale * 50..<got.height).lazy.map { (x, $0) } }
      .first { got.color($0.0, $0.1).allSatisfy { abs($0 - 127) <= 2 } }, "the text")
    assertColor(got.color(shadow.0 - 60 * got.scale, shadow.1 - 40 * got.scale), [255, 0, 0], "its shadow")
  }

  /// The same shadow as the browser's rule gives it: far away and soft, it is as strong as the near one.
  func testAFarAndWideShadowIsNotCut() throws {
    let near = try picture(label("H", argb: 0x0000_0000, shadow: spec([(60, 30, 12, red)])))
    let far = try picture(label("H", argb: 0x0000_0000, shadow: spec([(130, 60, 12, red)])))
    let dx = 70 * near.scale, dy = 30 * near.scale
    var most = 0, seen = 0
    for y in 0..<near.height - dy {
      for x in 0..<near.width - dx {
        let a = near.color(x, y), b = far.color(x + dx, y + dy)
        most = max(most, zip(a, b).map { abs($0 - $1) }.max() ?? 0)
        if a[1] < 250 { seen += 1 }
      }
    }
    XCTAssertGreaterThan(seen, 1000, "there is a shadow")
    XCTAssertLessThanOrEqual(most, 2)
  }

  /// The lines are painted from the first to the last, so the shadow of a line lies over the lines before it.
  func testTheShadowOfALineReachesOverTheNextOne() throws {
    let at = try picture(label("H\nH", argb: halfBlack, shadow: "")).darkest(0..<50)
    let one = try picture(label("H\nH", argb: halfBlack, shadow: spec([(0, 30, 0, red)])))
    let next = at.y + 30 * one.scale
    assertColor(one.color(at.x, at.y), [127, 127, 127], "the first line has no shadow under it")
    assertColor(one.color(at.x, next), [127, 0, 0], "the second line, over the shadow of the first")
    assertColor(one.color(at.x, next + 30 * one.scale), [255, 0, 0], "the shadow of the second line")
  }
}
#endif
