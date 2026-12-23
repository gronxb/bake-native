#if canImport(UIKit)
import CoreText
import UIKit
import XCTest
@testable import BakeNativeKit

/// `letter-spacing` follows every character, the last one of a line too, and decides where lines
/// break, as in Chromium. These tests go through the real core and UIKit's fonts. The expected
/// width does not use Core Text's own spacing: it is the plain advance without ligatures, plus one
/// spacing for each character a reader sees.
final class LetterSpacingLinesTests: XCTestCase {
  private struct Script {
    var name: String
    var line: String
    var family = ""
    var css = ""
  }

  private static let size: CGFloat = 20
  private static let lineHeight: CGFloat = 30
  private static let scripts = [
    Script(name: "latin", line: "after a forced break"),
    Script(name: "korean", line: "가나다라마바사아자차"),
    Script(name: "right to left", line: "שלום עולם שלום", css: "direction: rtl;"),
    Script(name: "emoji", line: "a family \u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}"),
    Script(name: "combining mark", line: "after e\u{301}e\u{301}e\u{301}e\u{301}"),
    Script(name: "font family", line: "after a forced break", family: "Courier New"),
    Script(name: "ligature", line: "fifi fifi fifi", family: "Hoefler Text"),
  ]

  @MainActor private func font(_ family: String) -> UIFont {
    if family.isEmpty { return bakeFont(size: Self.size, weight: 400) }
    return UIFont(descriptor: UIFontDescriptor(fontAttributes: [.family: family]), size: Self.size)
  }

  @MainActor private func shaped(_ script: Script, ligatures: Bool) -> CTLine {
    CTLineCreateWithAttributedString(NSAttributedString(
      string: script.line, attributes: [.font: font(script.family), .ligature: ligatures ? 1 : 0]))
  }

  @MainActor private func label(in view: UIView) -> BakeText? {
    if let found = view as? BakeText { return found }
    for child in view.subviews {
      if let found = label(in: child) { return found }
    }
    return nil
  }

  @MainActor private func mount<T>(
    _ text: String, script: Script, spacing: CGFloat, width: CGFloat?, css: String = "", _ body: (BakeText) throws -> T
  ) throws -> T {
    // Without `font-family` the label draws Times, and not the font that `font` gives.
    let family = "font-family: \(script.family.isEmpty ? "system-ui" : "'\(script.family)'");"
    let box = width.map { "width: \(Double($0))px;" } ?? ""
    let source = """
    (function () {
      var n = __bn, host = n.create(0), label = n.create(1);
      n.stylesheet(".host { display: flex; flex-direction: column; align-items: flex-start; width: 700px } "
        + ".t { white-space: pre-line; font-size: 20px; line-height: 30px; letter-spacing: \(Double(spacing))px; "
        + "\(script.css) \(family) \(box) \(css) }", "t.css");
      n.className(host, "host");
      n.className(label, "t");
      n.text(label, "\(text.replacingOccurrences(of: "\n", with: "\\n"))");
      n.insert(host, label, null);
      n.insert(n.root(), host, null);
      n.commit();
    })();
    """
    let frame = CGRect(x: 0, y: 0, width: 720, height: 640)
    let window = UIWindow(frame: frame)
    let vc = UIViewController()
    window.rootViewController = vc
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: frame)
    vc.view.addSubview(root)
    defer {
      root.destroy()
      root.removeFromSuperview()
      window.isHidden = true
    }
    root.loadBundle(baked: nil, bundle: Data(source.utf8), initialSize: frame.size, deferHermes: false)
    root.layoutIfNeeded()
    return try body(XCTUnwrap(label(in: root)))
  }

  /// The number of lines with ink, whatever the height of the label is.
  @MainActor private func drawnLines(_ label: BakeText) throws -> Int {
    let w = Int(ceil(label.bounds.width)), h = Int(Self.lineHeight) * 6
    let ctx = try XCTUnwrap(CGContext(
      data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
    ))
    ctx.setFillColor(gray: 1, alpha: 1)
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.translateBy(x: 0, y: CGFloat(h))
    ctx.scaleBy(x: 1, y: -1)
    UIGraphicsPushContext(ctx)
    label.draw(label.bounds)
    UIGraphicsPopContext()
    let gray = try XCTUnwrap(ctx.data).assumingMemoryBound(to: UInt8.self)
    let line = w * Int(Self.lineHeight)
    // The middle of a line, so that a descender of the line above does not count.
    return (0..<6).filter { row in (line / 3..<line * 3 / 4).contains { gray[row * line + $0] < 140 } }.count
  }

  /// The width of the line with `spacing`.
  @MainActor private func natural(_ script: Script, spacing: CGFloat) -> CGFloat {
    CGFloat(CTLineGetTypographicBounds(shaped(script, ligatures: false), nil, nil, nil))
      + CGFloat(script.line.count) * spacing
  }

  @MainActor private func expectSpacedLines(_ spacing: CGFloat) throws {
    for script in Self.scripts {
      let width = natural(script, spacing: spacing)
      let measured = try mount(script.line, script: script, spacing: spacing, width: nil) { $0.bounds.width }
      XCTAssertEqual(measured, width, accuracy: 0.6, "\(script.name): natural width")
      // The line twice. It just fits, or it is one point too wide and breaks once.
      for (room, lines) in [(CGFloat(0.5), 2), (-1, 4)] {
        try mount(script.line + "\n" + script.line, script: script, spacing: spacing, width: width + room) { label in
          let boxLines = Int((label.bounds.height / Self.lineHeight).rounded())
          XCTAssertEqual(boxLines, lines, "\(script.name), \(room) pt room: lines of the box")
          XCTAssertEqual(try drawnLines(label), lines, "\(script.name), \(room) pt room: drawn lines")
        }
      }
    }
  }

  @MainActor func testTheLigatureFontHasLigatures() throws {
    let script = try XCTUnwrap(Self.scripts.last)
    XCTAssertEqual(font(script.family).familyName, script.family)
    XCTAssertLessThan(CTLineGetGlyphCount(shaped(script, ligatures: true)), script.line.count)
    XCTAssertEqual(CTLineGetGlyphCount(shaped(script, ligatures: false)), script.line.count)
  }

  /// The control: without spacing the expected lines are those of today.
  @MainActor func testWithoutSpacing() throws {
    for script in Self.scripts where script.name != "ligature" {
      let width = natural(script, spacing: 0)
      for (room, lines) in [(CGFloat(0.5), 2), (-1, 4)] {
        try mount(script.line + "\n" + script.line, script: script, spacing: 0, width: width + room) { label in
          XCTAssertEqual(Int((label.bounds.height / Self.lineHeight).rounded()), lines, "\(script.name), \(room) pt")
          XCTAssertEqual(try drawnLines(label), lines, "\(script.name), \(room) pt: drawn lines")
        }
      }
    }
  }

  @MainActor func testPositiveSpacing() throws {
    try expectSpacedLines(1)
  }

  @MainActor func testNegativeSpacing() throws {
    try expectSpacedLines(-0.5)
  }

  /// Two lines fit a limit of two. One point less, and the host must end the second one in "…".
  @MainActor func testLineLimit() throws {
    let clamp = "display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden;"
    for script in Self.scripts where script.name == "latin" || script.name == "font family" {
      for spacing in [CGFloat(1), -0.5] {
        let width = natural(script, spacing: spacing), text = script.line + "\n" + script.line
        for (room, cuts) in [(CGFloat(0.5), false), (-1, true)] {
          try mount(text, script: script, spacing: spacing, width: width + room, css: clamp) { label in
            let name = "\(script.name), \(spacing) pt spacing, \(room) pt room"
            XCTAssertEqual(label.bounds.height, 2 * Self.lineHeight, accuracy: 0.5, name)
            XCTAssertEqual(label.clampedPrefix != nil, cuts, name)
          }
        }
      }
    }
  }
}
#endif
