#if canImport(UIKit)
import UIKit
import XCTest
@testable import BakeNativeKit

/// Ink outside a label's box, through the real core. Chromium draws it on every side, and none of it
/// with `overflow: hidden`. Only a label with such ink may cost more than before.
final class Ink514Tests: XCTestCase {
  @MainActor private func labels(in view: UIView) -> [BakeText] {
    (view as? BakeText).map { [$0] } ?? view.subviews.flatMap { labels(in: $0) }
  }

  @MainActor private func withRoot<T>(_ source: String, _ body: (BakeNativeRootView, CGFloat) throws -> T) throws -> T {
    let box = CGRect(x: 0, y: 0, width: 320, height: 640)
    let window = UIWindow(frame: box)
    let vc = UIViewController()
    window.rootViewController = vc
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: box)
    vc.view.addSubview(root)
    defer { root.destroy(); root.removeFromSuperview(); window.isHidden = true }
    root.loadBundle(baked: nil, bundle: Data(source.utf8), initialSize: box.size, deferHermes: false)
    root.layoutIfNeeded()
    return try body(root, window.screen.scale)
  }

  @MainActor private func withLabel<T>(
    _ text: String, css: String, _ body: (BakeText, CGFloat) throws -> T
  ) throws -> T {
    let source = """
    (function () {
      var n = __bn, host = n.create(0), label = n.create(1);
      n.stylesheet(".t { white-space: pre-line; \(css) }", "t.css");
      n.className(label, "t");
      n.style(host, 3, 310, 0);
      n.style(host, 4, 200, 0);
      n.text(label, "\(text.replacingOccurrences(of: "\n", with: "\\n"))");
      n.insert(host, label, null);
      n.insert(n.root(), host, null);
      n.commit();
    })();
    """
    return try withRoot(source) { root, scale in try body(XCTUnwrap(labels(in: root).first), scale) }
  }

  /// Gray pixels of the label and `margin` points around it, as the screen shows them.
  @MainActor private func shown(_ label: BakeText, scale: CGFloat, size: CGSize, margin: CGFloat) throws -> [UInt8] {
    let w = Int((size.width + 2 * margin) * scale), h = Int((size.height + 2 * margin) * scale)
    let ctx = try XCTUnwrap(CGContext(
      data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
    ))
    ctx.setFillColor(gray: 1, alpha: 1)
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.translateBy(x: 0, y: CGFloat(h))
    ctx.scaleBy(x: scale, y: -scale)
    ctx.translateBy(x: margin, y: margin)
    label.layer.displayIfNeeded()
    label.overflowTextView?.layer.displayIfNeeded()
    label.layer.render(in: ctx)
    let gray = try XCTUnwrap(ctx.data).assumingMemoryBound(to: UInt8.self)
    return Array(UnsafeBufferPointer(start: gray, count: w * h))
  }

  private static let accents = "\u{c5}\u{c9}\u{1ebe} wraps\ngjpq\u{c7}"

  /// The same text with 20 px of padding above and below has all of its ink inside the box.
  @MainActor private func checkTopAndBottom(hidden: Bool) throws {
    var wrong: [String] = []
    for lineHeight in [12, 16, 20, 28] {
      let css = "width: 200px; font-size: 20px; line-height: \(lineHeight)px;"
      let box = CGSize(width: 200, height: CGFloat(2 * lineHeight))
      let wanted = try withLabel(Self.accents, css: css + " padding: 20px 0;") { label, scale in
        XCTAssertEqual(label.bounds.height, box.height + 40)
        return try shown(label, scale: scale, size: CGSize(width: 200, height: box.height + 40), margin: 0)
      }
      try withLabel(Self.accents, css: css + (hidden ? " overflow: hidden;" : "")) { label, scale in
        XCTAssertEqual(label.bounds.size, box)
        let row = Int(240 * scale), side = Int(20 * scale)
        let pixels = try shown(label, scale: scale, size: box, margin: 20)
        var above = 0, below = 0, different = 0
        for i in wanted.indices {
          let y = i / Int(200 * scale), x = i % Int(200 * scale)
          let outside = y < side || y >= side + Int(box.height * scale)
          if wanted[i] < 224 { above += y < side ? 1 : 0; below += outside && y >= side ? 1 : 0 }
          let expected = hidden && outside ? 255 : Int(wanted[i])
          if abs(Int(pixels[y * row + side + x]) - expected) > 24 { different += 1 }
        }
        print("INK514 hidden=\(hidden) line-height=\(lineHeight) above=\(above) below=\(below) wrong=\(different)")
        if lineHeight == 12 { XCTAssertTrue(above > 0 && below > 0, "no ink outside, so this proves nothing") }
        if different > 0 { wrong.append("\(lineHeight)") }
      }
    }
    XCTAssertEqual(wrong, [], "line heights with wrong pixels")
  }

  @MainActor func testVisibleOverflowDrawsAccentsAndDescenders() throws { try checkTopAndBottom(hidden: false) }
  @MainActor func testHiddenOverflowCutsAccentsAndDescenders() throws { try checkTopAndBottom(hidden: true) }
}
#endif
