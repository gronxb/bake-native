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
  private var before: BakeBundleFonts!

  override func setUp() async throws {
    before = BakeBundleFonts.current
    let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent()
      .appendingPathComponent("native/rust/crates/bake-text/corpus/fonts/face/BakeFace-Regular.ttf")
    XCTAssertTrue(FileManager.default.fileExists(atPath: file.path), "SETUP: the font")
    BakeBundleFonts.use(BakeBundleFonts(rules: [
      BakeFontFaceRule(
        family: "Field line", familyLower: "field line", weightMin: 400, weightMax: 400, italic: false,
        unicodeRanges: [], fileURL: file, isVariable: false, order: 0
      )
    ]))
  }

  override func tearDown() async throws {
    BakeBundleFonts.use(before)
  }

  func testALineHeightOfTheFontSizeGivesTheNormalLineAndCutsNoLetter() throws {
    let js = """
      var css = '.line { font-size: 40px; color: #000; width: 280px; border-width: 0; padding: 0; ' +
        'font-family: "Field line"; background-color: transparent; flex-shrink: 0 } ' +
        '.normal { line-height: normal } .one { line-height: 1 } .high { height: 100px } ' +
        '.higher { height: 160px; line-height: normal }';
      if (!__bn.stylesheet(css, 'app.css')) throw new Error('SETUP: the style sheet was refused');
      [[1, 'line normal'], [5, 'line one'], [5, 'line high'], [5, 'line normal'], [5, 'line normal', 2],
       [5, 'line higher', 2]].forEach(function (one) {
        var node = __bn.create(one[0]);
        __bn.className(node, one[1]);
        __bn.insert(__bn.root(), node, null);
        if (one[0] === 1) return __bn.text(node, 'Hg');
        if (one[2]) { __bn.attr(node, 'multiline', 'true'); __bn.attr(node, 'rows', '2'); }
        __bn.attr(node, 'value', one[2] ? 'Hg\\nHg' : 'Hg');
      });
      __bn.commit();
    """
    let (window, root) = try page(js)
    defer {
      root.destroy()
      window.isHidden = true
    }

    let views = all(root)
    let text = try XCTUnwrap(views.compactMap { $0 as? BakeText }.first, "no text")
    let fields = views.compactMap { $0 as? BakeTextInput }
    guard fields.count == 3 else { return XCTFail("SETUP: \(fields.count) fields") }
    let (one, high, normal) = (fields[0], fields[1], fields[2])
    XCTAssertGreaterThan(text.bounds.height, 42, "SETUP: a normal line is higher than the font size")
    let devicePixel = 1 / window.screen.scale
    XCTAssertEqual(one.bounds.height, text.bounds.height, accuracy: devicePixel + 0.01)
    XCTAssertEqual(normal.bounds.height, text.bounds.height, accuracy: devicePixel + 0.01, "line-height: normal")

    let whole = inkRows(high)
    XCTAssertGreaterThan(whole, 20 * Self.scale, "SETUP: the letters are drawn")
    XCTAssertLessThan(whole, 95 * Self.scale, "SETUP: nothing but the letters is drawn")
    // The fields may centre their letters at another part of a pixel, which can give one more soft row.
    XCTAssertEqual(Double(inkRows(one)), Double(whole), accuracy: 1, "the rows of the letters")
    XCTAssertEqual(Double(inkRows(normal)), Double(whole), accuracy: 1, "the rows of the letters, line-height: normal")

    let areas = views.compactMap { $0 as? BakeTextArea }
    guard areas.count == 2 else { return XCTFail("SETUP: \(areas.count) fields with several lines") }
    let (two, higher) = (areas[0], areas[1])
    XCTAssertEqual(two.bounds.height, text.bounds.height * 2, accuracy: devicePixel + 0.01, "two normal lines")
    let wholeTwo = inkRows(higher)
    XCTAssertGreaterThan(Double(wholeTwo), Double(whole) * 1.5, "SETUP: two lines are drawn")
    XCTAssertLessThan(wholeTwo, 155 * Self.scale, "SETUP: nothing but the letters is drawn")
    XCTAssertEqual(Double(inkRows(two)), Double(wholeTwo), accuracy: 1, "the rows of two lines of letters")
  }

  /// Six fields below each other: each is a whole number of device pixels high, and so is their sum, so no part of a
  /// pixel is rounded away when the views get their frames.
  func testAFieldWithANormalLineIsAWholeNumberOfDevicePixelsHigh() throws {
    let js = """
      var css = 'input { width: 200px; border-width: 0; padding: 0; line-height: normal; flex-shrink: 0 }';
      if (!__bn.stylesheet(css, 'app.css')) throw new Error('SETUP: the style sheet was refused');
      for (var size = 13; size <= 18; size++) {
        var node = __bn.create(5);
        __bn.attr(node, 'style', 'font-size: ' + size + 'px');
        __bn.attr(node, 'value', 'Hg');
        __bn.insert(__bn.root(), node, null);
      }
      __bn.commit();
    """
    let (window, root) = try page(js)
    defer {
      root.destroy()
      window.isHidden = true
    }
    let fields = all(root).compactMap { $0 as? BakeTextInput }.sorted { $0.frame.minY < $1.frame.minY }
    XCTAssertEqual(fields.count, 6)
    let scale = window.screen.scale
    for field in fields {
      let pixels = field.bounds.height * scale
      XCTAssertGreaterThan(pixels, 13 * scale, "SETUP: the field has a line")
      XCTAssertEqual(pixels, pixels.rounded(), accuracy: 0.01)
    }
    let sum = fields.reduce(0) { $0 + $1.bounds.height }
    let (first, last) = (try XCTUnwrap(fields.first), try XCTUnwrap(fields.last))
    XCTAssertEqual(last.frame.maxY - first.frame.minY, sum, accuracy: 0.01, "the heights add up")
  }

  /// A page in an embedded root: smaller than the window, and not at its corner.
  private func page(_ js: String) throws -> (UIWindow, BakeNativeRootView) {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: CGRect(x: 30, y: 120, width: 300, height: 560))
    try XCTUnwrap(window.rootViewController?.view).addSubview(root)
    root.onJsLog = { _, message in print("js:", message) }
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    root.layoutIfNeeded()
    return (window, root)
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
