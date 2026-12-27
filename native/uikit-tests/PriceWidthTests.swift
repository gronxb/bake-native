#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreText
import UIKit
import XCTest

/// Run only (#532): which width the core gets for "$121.42", which one the label draws it with, and how many lines are
/// drawn. It prints and judges nothing but its own set-up.
@MainActor
final class PriceWidthTests: XCTestCase {
  private let word = "$121.42"

  func testWhichWidthAPriceHas() throws {
    for (family, weight) in [("system-ui", 600), ("system-ui", 400), ("Times", 600)] {
      for (size, line) in [(29.12, 14), (29.12, 40)] {
        let font = "font-family: \(family); font-size: \(size)px; line-height: \(line)px; font-weight: \(weight); text-align: right;"
        // Without a width the box is as wide as the core takes the word to be.
        try show("own width", font)
        for width in [96, 98, 200] {
          try show("\(width) wide", font + "width: \(width)px;")
          try show("\(width) wide, 60 high at least", font + "width: \(width)px; min-height: 60px;")
          try show("\(width) wide, fixed height", font + "width: \(width)px; height: \(line)px;")
        }
      }
    }
  }

  private func show(_ name: String, _ css: String) throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: CGRect(x: 60, y: 200, width: 240, height: 200))
    root.ignoresSafeArea = true
    owner.view.addSubview(root)
    root.layoutIfNeeded()
    defer {
      root.destroy()
      window.isHidden = true
    }
    let doc = try XCTUnwrap(root.core)
    let node = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_set_attr(node, "class", 5, "box", 3)
    bake_native_node_insert(bake_native_doc_root(doc), node, nil)
    bake_native_node_set_text(node, word, word.utf8.count)
    let sheet = "body { margin: 0 } .box { position: absolute; left: 20px; top: 20px; color: black; \(css) }"
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, sheet, sheet.utf8.count), 0)
    _ = bake_native_doc_commit(doc, 240, 200)
    root.host.applyEffects(doc: try XCTUnwrap(root.doc))
    let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeText)
    let meta = try XCTUnwrap(label.lastMeta)

    print("PRICEWIDTH == \(name) | \(css)")
    print("PRICEWIDTH box \(label.bounds.size) insets \(label.contentInsets) text \(label.rawText.debugDescription)",
      "clamped \(label.clampedPrefix.debugDescription) pieces \(label.inlinePaint?.fragments.map(\.rect).description ?? "none")")
    // The core's side: the callback that it measures a text without a family with.
    let (measuring, _) = bakeCTFontAttrs(size: CGFloat(meta.font_size), weight: meta.weight)
    for room in [Float.infinity, Float(label.bounds.width)] {
      let (w, h) = root.host.measureDefaultFontText(
        word, fontSize: meta.font_size, weight: meta.weight, italic: false, maxLines: 0, maxW: room, fontVariantNumeric: 0
      )
      print("PRICEWIDTH core in \(room): \(w) x \(h)")
    }
    print("PRICEWIDTH core font \(describe(measuring))")
    // The label's side: the line that `drawCoreText` shapes, and where Core Text breaks it.
    let drawing = try XCTUnwrap(label.font)
    let shaped = BakeTextLines.shared.paragraph(
      NSAttributedString(string: label.rawText, attributes: [.font: drawing]), scale: label.textScale
    )
    let length = (label.rawText as NSString).length
    let first = CTTypesetterSuggestLineBreak(shaped.typesetter, 0, Double(label.bounds.width) + 0.05)
    print("PRICEWIDTH label width \(CTLineGetTypographicBounds(shaped.line, nil, nil, nil)),",
      "first line \(first) of \(length) units, scale \(label.textScale), weight \(meta.weight), size \(meta.font_size),",
      "line-height \(meta.line_height), max lines \(meta.max_lines), align \(meta.text_align)")
    let own = label.makeCoreTextAttributedString(word, meta: meta, fallbackFont: drawing, baseAttrs: [.font: drawing]).attr
    print("PRICEWIDTH label draws \(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(own), nil, nil, nil)) wide")
    print("PRICEWIDTH label font \(describe(drawing))")
    print("PRICEWIDTH second view \(label.overflowTextView?.frame.debugDescription ?? "none")")
    print("PRICEWIDTH rows with ink \(try inkRows(label))")
  }

  private func describe(_ font: UIFont) -> String {
    let ct = font as CTFont
    return "\(CTFontCopyPostScriptName(ct)) \(CTFontGetSize(ct)) ascent \(CTFontGetAscent(ct)) descent \(CTFontGetDescent(ct))"
      + " variation \((CTFontCopyVariation(ct) as NSDictionary?)?.description.replacingOccurrences(of: "\n", with: " ") ?? "none")"
  }

  /// The rows with ink in points from the top of the box, and for each group of rows the columns: what UIKit draws.
  private func inkRows(_ label: BakeText) throws -> String {
    let scale = 3, left: CGFloat = 40, above: CGFloat = 30
    let format = UIGraphicsImageRendererFormat()
    format.scale = CGFloat(scale)
    format.opaque = false
    label.layer.displayIfNeeded()
    label.overflowTextView?.layer.displayIfNeeded()
    let area = CGRect(x: -left, y: -above, width: 300, height: 140)
    let image = UIGraphicsImageRenderer(bounds: area, format: format).image { label.layer.render(in: $0.cgContext) }
    let picture = try XCTUnwrap(image.cgImage)
    let (width, height) = (picture.width, picture.height)
    var alpha = [UInt8](repeating: 0, count: width * height)
    try alpha.withUnsafeMutableBytes { bytes in
      let ctx = try XCTUnwrap(CGContext(
        data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.alphaOnly.rawValue
      ))
      ctx.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
    }
    let pixels = alpha
    let rows: [(Int, Int, Int)] = (0..<height).compactMap { y in
      let inked = (0..<width).filter { pixels[y * width + $0] > 127 }
      guard let first = inked.first, let last = inked.last else { return nil }
      return (y, first, last)
    }
    XCTAssertFalse(rows.isEmpty, "SETUP: no ink")
    // Each fifth row is enough to see a second line: its columns are others.
    return rows.enumerated().filter { $0.offset % 5 == 0 || $0.offset == rows.count - 1 }.map { _, row in
      let point = { (value: Int, start: CGFloat) in String(format: "%.1f", Double(CGFloat(value) / CGFloat(scale) - start)) }
      return "\(point(row.0, above)):\(point(row.1, left))-\(point(row.2, left))"
    }.joined(separator: " ")
  }
}
#endif
