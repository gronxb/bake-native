#if canImport(UIKit)
@testable import BakeNativeKit
import Foundation
import UIKit
import XCTest

/// A one-line field with `line-height: 1` is as high as a normal line of its font, as in Chromium (#1159), and UIKit
/// draws all of its letters in that height. The page has a `<Text>` with `line-height: normal` to compare the height
/// with, and a high field to compare the letters with.
@MainActor
final class FieldLineHeightTests: XCTestCase {
  func testALineHeightOfTheFontSizeGivesTheNormalLineAndCutsNoLetter() throws {
    let js = """
      var css = '.line { font-size: 40px; color: #000; width: 280px; border-width: 0; padding: 0; ' +
        'background-color: transparent; flex-shrink: 0 } ' +
        '.normal { line-height: normal } .one { line-height: 1 } .high { height: 100px }';
      if (!__bn.stylesheet(css, 'app.css')) throw new Error('SETUP: the style sheet was refused');
      [[1, 'line normal'], [5, 'line one'], [5, 'line high']].forEach(function (one) {
        var node = __bn.create(one[0]);
        __bn.className(node, one[1]);
        __bn.insert(__bn.root(), node, null);
        if (one[0] === 1) __bn.text(node, 'Hg'); else __bn.attr(node, 'value', 'Hg');
      });
      __bn.commit();
    """
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    // An embedded root: smaller than the window, and not at its corner.
    let root = BakeNativeRootView(frame: CGRect(x: 30, y: 120, width: 300, height: 300))
    try XCTUnwrap(window.rootViewController?.view).addSubview(root)
    defer {
      root.destroy()
      window.isHidden = true
    }
    var logs: [String] = []
    root.onJsLog = { _, message in logs.append(message) }
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    root.layoutIfNeeded()

    let views = all(root)
    let text = try XCTUnwrap(views.compactMap { $0 as? BakeText }.first, "no text, log: \(logs)")
    let fields = views.compactMap { $0 as? BakeTextInput }
    XCTAssertEqual(fields.count, 2, "log: \(logs)")
    let (one, high) = (try XCTUnwrap(fields.first), try XCTUnwrap(fields.last))
    XCTAssertGreaterThan(text.bounds.height, 42, "SETUP: a normal line is higher than the font size")
    let devicePixel = 1 / window.screen.scale
    XCTAssertEqual(one.bounds.height, text.bounds.height, accuracy: devicePixel + 0.01)

    let whole = inkRows(high)
    XCTAssertGreaterThan(whole, 20 * Self.scale, "SETUP: the letters are drawn")
    XCTAssertLessThan(whole, 95 * Self.scale, "SETUP: nothing but the letters is drawn")
    // The two fields may centre their letters at another part of a pixel, which can give one more soft row.
    XCTAssertEqual(Double(inkRows(one)), Double(whole), accuracy: 1, "the rows of the letters")
  }

  private func all(_ view: UIView) -> [UIView] {
    [view] + view.subviews.flatMap(all)
  }

  private static let scale = 3

  /// The rows with ink, at `scale` pixels per point.
  private func inkRows(_ view: UIView) -> Int {
    let (width, height) = (
      Int(view.bounds.width) * Self.scale, Int((view.bounds.height * CGFloat(Self.scale)).rounded(.up))
    )
    var pixels = [UInt8](repeating: 0, count: width * height * 4)
    pixels.withUnsafeMutableBytes { bytes in
      let context = CGContext(
        data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
      context.scaleBy(x: CGFloat(Self.scale), y: CGFloat(Self.scale))
      view.layoutIfNeeded()
      view.layer.render(in: context)
    }
    return (0..<height).filter { y in (0..<width).contains { pixels[(y * width + $0) * 4 + 3] > 64 } }.count
  }
}
#endif
