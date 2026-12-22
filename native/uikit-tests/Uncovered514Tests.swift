#if canImport(UIKit)
import CoreText
import UIKit
import XCTest
@testable import BakeNativeKit

/// Shows which kinds of text still lose their last word to snapping (#514), through the real core.
/// Each kind has 16 fresh documents, one for each 1/16 device pixel of offset. `plain` calibrates
/// the check: variant B loses the word at some positions, C at none.
final class Uncovered514Tests: XCTestCase {
  private static let phrase = "after a forced break"

  @MainActor private func label(in view: UIView) -> BakeText? {
    if let found = view as? BakeText { return found }
    for child in view.subviews {
      if let found = label(in: child) { return found }
    }
    return nil
  }

  /// Gray pixels of the second 24 pt line, `width` pixels wide.
  @MainActor private func secondLine(_ label: BakeText, scale: CGFloat, width: Int) throws -> [UInt8] {
    let format = UIGraphicsImageRendererFormat()
    format.scale = scale
    format.opaque = false
    let size = CGSize(width: CGFloat(width) / scale, height: 48)
    let cg = try XCTUnwrap(UIGraphicsImageRenderer(size: size, format: format).image { _ in
      label.draw(label.bounds)
    }.cgImage)
    let h = Int(48 * scale)
    let ctx = try XCTUnwrap(CGContext(
      data: nil, width: width, height: h, bitsPerComponent: 8, bytesPerRow: width,
      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
    ))
    ctx.setFillColor(gray: 1, alpha: 1)
    ctx.fill(CGRect(x: 0, y: 0, width: width, height: h))
    ctx.draw(cg, in: CGRect(x: 0, y: 0, width: cg.width, height: cg.height))
    let gray = try XCTUnwrap(ctx.data).assumingMemoryBound(to: UInt8.self)
    return Array(UnsafeBufferPointer(start: gray + width * (h / 2), count: width * (h - h / 2)))
  }

  /// The positions without the last word.
  @MainActor private func lost(
    _ name: String, tracking: CGFloat = 0, text: String, wide: String? = nil, style: String = "", css: String = "",
    nested: Bool = false
  ) throws -> [Int] {
    let box = CGRect(x: 0, y: 0, width: 320, height: 640)
    let window = UIWindow(frame: box)
    let vc = UIViewController()
    window.rootViewController = vc
    window.makeKeyAndVisible()
    defer { window.isHidden = true }
    let scale = window.screen.scale
    var size: CGFloat = 16, advance: CGFloat = 0
    for i in 0..<64 {
      size = 16 + CGFloat(i) / 32
      var attrs: [NSAttributedString.Key: Any] = [.font: bakeFont(size: size, weight: 400)]
      if tracking != 0 { attrs[.tracking] = tracking }
      let line = CTLineCreateWithAttributedString(NSAttributedString(string: Self.phrase, attributes: attrs))
      advance = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil)) * scale
      if (0.4...0.8).contains(advance - floor(advance)) { break }
    }
    XCTAssertTrue((0.4...0.8).contains(advance - floor(advance)), name)

    @MainActor func draw<T>(_ text: String, width: CGFloat, x: CGFloat, _ body: (BakeText) throws -> T) throws -> T {
      let part = nested ? String(text.dropLast("break".count)) : text
      let literal = "\"" + part.replacingOccurrences(of: "\n", with: "\\n") + "\""
      let content = nested ? """
        var lead = n.create(1), last = n.create(1);
        n.attr(lead, "data-bake-text", "1");
        n.text(lead, \(literal));
        n.attr(last, "style", "color: #000040");
        n.text(last, "break");
        n.insert(label, lead, null);
        n.insert(label, last, null);
        """ : "n.text(label, \(literal));"
      let source = """
      (function () {
        var n = __bn, host = n.create(0), label = n.create(1);
        n.stylesheet(".t { \(css) }", "t.css");
        n.className(label, "t");
        n.style(host, 3, 310, 0);
        n.style(host, 4, 96, 0);
        n.style(label, 3, \(Double(width)), 0);
        n.style(label, 33, \(Double(x)), 0);
        n.style(label, 96, \(Double(size)), 0);
        n.style(label, 99, 24, 0);
        \(text.contains("\n") ? "n.style(label, 104, 3, 0);" : "")
        \(style)
        \(content)
        n.insert(host, label, null);
        n.insert(n.root(), host, null);
        n.commit();
      })();
      """
      let root = BakeNativeRootView(frame: box)
      vc.view.addSubview(root)
      defer { root.destroy(); root.removeFromSuperview() }
      root.loadBundle(baked: nil, bundle: Data(source.utf8), initialSize: box.size, deferHermes: false)
      root.layoutIfNeeded()
      return try body(XCTUnwrap(label(in: root), name))
    }

    // The same second line in a wide box. Compare only the part that holds the last word.
    let columns = Int(floor(advance))
    let wanted = try draw(wide ?? text, width: 300, x: 0) { try secondLine($0, scale: scale, width: columns) }
    let word = wanted.indices.filter { $0 % columns >= columns * 4 / 5 && wanted[$0] < 160 }
    XCTAssertGreaterThan(word.count, 20, "\(name): the wide box shows no last word")
    var missing: [Int] = []
    var shrank = 0
    for i in 0...15 {
      try draw(text, width: ceil(advance * 64) / (64 * scale), x: CGFloat(i) / (16 * scale)) { label in
        XCTAssertEqual(label.bounds.height, 48, accuracy: 1 / scale, "\(name) x=\(i)")
        if label.bounds.width * scale < advance { shrank += 1 }
        let pixels = try secondLine(label, scale: scale, width: columns)
        if word.filter({ pixels[$0] < 200 }).count * 4 < word.count * 3 { missing.append(i) }
      }
    }
    XCTAssertGreaterThan(shrank, 0, "\(name): no box was narrower than its text")
    print("UNCOVERED514 \(name) lost=\(missing.count)/16 narrower=\(shrank) x=\(missing)")
    return missing
  }

  @MainActor func testPlain() throws {
    XCTAssertEqual(try lost("plain", text: "wraps\n" + Self.phrase), [])
  }

  @MainActor func testLetterSpacing() throws {
    XCTAssertEqual(try lost("spacing", tracking: 0.5, text: "wraps\n" + Self.phrase,
                            style: "n.style(label, 100, 0.5, 0);"), [])
  }

  @MainActor func testLineLimit() throws {
    XCTAssertEqual(try lost("limit", text: Self.phrase + " " + Self.phrase,
                            wide: Self.phrase + "\n" + Self.phrase,
                            style: "n.style(label, 107, 1, 0); n.style(label, 108, 2, 0);"), [])
  }

  @MainActor func testBalanced() throws {
    XCTAssertEqual(try lost("balanced", text: Self.phrase + " " + Self.phrase,
                            wide: Self.phrase + "\n" + Self.phrase, css: "text-wrap: balance;"), [])
  }

  @MainActor func testMixedStyles() throws {
    XCTAssertEqual(try lost("mixed", text: "wraps\n" + Self.phrase, nested: true), [])
  }

  /// CSS `text-align: justify` is not supported. Only the direct style number reaches this path.
  @MainActor func testJustified() throws {
    XCTAssertEqual(try lost("justified", text: "wraps\n" + Self.phrase,
                            style: "n.style(label, 101, 3, 0);"), [])
  }
}
#endif
