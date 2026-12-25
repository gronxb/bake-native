#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// The number of a Markdown list stands on the same baseline as the first line beside it, also when that line has a
/// word of inline code (#1170). `UILabel` put a line with two styles about 2 pt lower than a line with one.
///
/// Chromium 159.0.8154.6 drew this page, with the three font files beside it. The row starts 70 px below the top:
///
///     <!doctype html><meta charset="utf-8"><style>
///     @font-face{font-family:Probe;src:url(BakeFace-Regular.ttf);font-weight:400}
///     @font-face{font-family:Probe;src:url(BakeFace-Bold.ttf);font-weight:500}
///     @font-face{font-family:Mono;src:url(GeistMono-Regular.ttf)}
///     body{margin:0;background:#fff}.row{display:flex;position:absolute;left:8px;top:70px}
///     .text{font:16px/23px Probe;color:#111111}.number{color:#0000cc;font-weight:500}
///     .code{font-size:14.4px;font-family:Mono;color:#cc0000}</style>
///     <div class="row"><div class="text number">1.</div>
///     <div class="text">The cookie uses <span class="code">node</span></div></div>
///
///     chrome-headless-shell --headless=new --hide-scrollbars --no-first-run --user-data-dir=<dir> --force-device-scale-factor=<2 or 3>
///       --window-size=400,500 --virtual-time-budget=3000 --screenshot=<file> file://<dir>/list.html
///
/// The ink of the number, of the words and of the code all end 34 device rows below the top of the row at scale 2, and
/// 52 at scale 3. That is the same with `font-weight: 400` for the number, and with `node` as plain text. With the code
/// the row is 23.5 px high at scale 2 and 24 px at scale 3, without it 23 px.
///
/// The font needs room above and below its letters in the line, or both ways to place them give the same picture:
/// Bake Face has 3.6 px here, the system font of the phone 4.2 px.
@MainActor
final class NumberedListBaselineTests: XCTestCase {
  private static let feet = [(scale: 2, foot: 34, height: 23.5), (scale: 3, foot: 52, height: 24.0)]

  func testTheNumberStandsBesideALineWithInlineCodeAsInChromium() throws { try check(code: true) }

  /// The control: two texts of one style each.
  func testTheNumberStandsBesideAPlainLineAsInChromium() throws { try check(code: false) }

  private func check(code: Bool) throws {
    BakeBundleFonts.use(try fonts())
    defer { BakeBundleFonts.use(BakeBundleFonts(rules: [])) }
    for weight in [400, 500] {
      for (scale, foot, height) in Self.feet {
        let name = "number \(weight), scale \(scale)"
        let found = try drawnFeet(weight: weight, code: code, scale: scale, height: code ? height : 23)
        // One device row: Core Text and Skia smooth the edge of a letter differently.
        XCTAssertEqual(try XCTUnwrap(found.number, "SETUP: blue ink"), foot, accuracy: 1, "\(name): the number")
        XCTAssertEqual(try XCTUnwrap(found.words, "SETUP: dark ink"), foot, accuracy: 1, "\(name): the words")
        if code {
          XCTAssertEqual(try XCTUnwrap(found.code, "SETUP: red ink"), foot, accuracy: 1, "\(name): the code")
        }
      }
    }
  }

  /// The device rows from the top of the row to the end of the ink of each part.
  private func drawnFeet(
    weight: Int, code: Bool, scale: Int, height: Double
  ) throws -> (number: Int?, words: Int?, code: Int?) {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    // Smaller than the window and away from its corner.
    let root = BakeNativeRootView(frame: CGRect(x: 60, y: 200, width: 240, height: 120))
    root.ignoresSafeArea = true
    owner.view.addSubview(root)
    root.layoutIfNeeded()
    defer {
      root.destroy()
      window.isHidden = true
    }
    let doc = try XCTUnwrap(root.core)
    root.host.textScale = CGFloat(scale)
    bake_native_doc_set_environment(doc, 0, Float(scale), 0, "en", 2)
    let css = """
      body { margin: 0 }
      .row { flex-direction: row }
      .text { font-family: Probe; font-size: 16px; line-height: 23px; color: #111111 }
      .number { color: #0000cc; font-weight: \(weight) }
      .code { font-size: 14.4px; font-family: Mono; color: #cc0000 }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0, "SETUP: the styles")

    func add(_ tag: UInt32, _ name: String?, _ text: String?, to parent: OpaquePointer?) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, tag))
      if let name {
        bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
      } else {
        bake_native_node_set_attr(node, "data-bake-text", 14, "1", 1)
      }
      if let text { bake_native_node_set_text(node, text, text.utf8.count) }
      bake_native_node_insert(parent, node, nil)
      return node
    }
    let row = try add(0, "row", nil, to: bake_native_doc_root(doc))
    let number = try add(1, "text number", "1.", to: row)
    let line = try add(1, "text", code ? nil : "The cookie uses node", to: row)
    if code {
      _ = try add(1, nil, "The cookie uses ", to: line)
      _ = try add(1, "code", "node", to: line)
    }
    _ = bake_native_doc_commit(doc, 240, 120)
    // The app does this after every commit. It gives a text of one style its font.
    root.host.applyEffects(doc: root.doc)

    func label(_ node: OpaquePointer) throws -> BakeText {
      let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeText)
      label.layoutIfNeeded()
      let top = label.convert(CGPoint.zero, to: nil).y
      XCTAssertEqual(top, 200, accuracy: 0.01, "SETUP: both texts start at the top of the row, away from the window's corner")
      XCTAssertEqual(Double(label.bounds.height), height, accuracy: 0.01, "SETUP: one line, as high as in Chromium")
      return label
    }
    let (first, second) = (try label(number), try label(line))
    XCTAssertEqual(first.resolvedFontFamily, "Probe", "SETUP: the number has its font")
    let numberFoot = try foot(of: first, scale: scale) { $2 > 150 && $0 < 61 && $1 < 61 }
    let wordsFoot = try foot(of: second, scale: scale) { max($0, $1, $2) < 61 }
    let codeFoot = try foot(of: second, scale: scale) { $0 > 150 && $1 < 61 && $2 < 61 }
    print("NumberedList, \(weight), code \(code), scale \(scale): number \(numberFoot ?? -1), words \(wordsFoot ?? -1), code \(codeFoot ?? -1)")
    return (numberFoot, wordsFoot, codeFoot)
  }

  /// The device rows from the top of `label` to the end of its ink of one color.
  private func foot(of label: BakeText, scale: Int, _ isInk: (UInt8, UInt8, UInt8) -> Bool) throws -> Int? {
    let empty = try picture(of: label, scale: scale, withText: false)
    XCTAssertTrue(empty.bytes.allSatisfy { $0 == 255 }, "SETUP: a picture without the text is white to its edges")
    let (bytes, width, height) = try picture(of: label, scale: scale, withText: true)
    let last = (0..<height).last { row in
      (0..<width).contains { column in
        let at = (row * width + column) * 4
        return isInk(bytes[at], bytes[at + 1], bytes[at + 2])
      }
    }
    if let last {
      func columns(_ row: Int) -> [Int] {
        (0..<width).filter { column in
          let at = (row * width + column) * 4
          return isInk(bytes[at], bytes[at + 1], bytes[at + 2])
        }
      }
      let inside = (0..<height).last { row in columns(row).contains { $0 < width - 1 } }
      let blank = (0..<width).filter { column in empty.bytes[column * 4] != 255 }
      print("NumberedListColumns, scale \(scale): label \(label.bounds.width) pt, picture \(width) x \(height), ink ends \(last + 1), columns there \(columns(last)), without the last column ink ends \((inside ?? -1) + 1), columns not white without the text \(blank)")
    }
    return last.map { $0 + 1 }
  }

  /// The pixels of `label` on white, four bytes each.
  private func picture(
    of label: BakeText, scale: Int, withText: Bool
  ) throws -> (bytes: [UInt8], width: Int, height: Int) {
    label.contentScaleFactor = CGFloat(scale)
    let format = UIGraphicsImageRendererFormat()
    format.scale = CGFloat(scale)
    format.opaque = true
    let image = UIGraphicsImageRenderer(size: label.bounds.size, format: format).image { context in
      UIColor.white.setFill()
      // Past the edges too. A width of 500/3 is a little more than 500 px as a `Float`, so the picture gets one more
      // column. It stays black where the white ends at the label, and black counts as ink down to the last row.
      context.fill(label.bounds)
      if withText { label.drawText(in: label.bounds) }
    }
    let picture = try XCTUnwrap(image.cgImage)
    let (width, height) = (picture.width, picture.height)
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    let context = try XCTUnwrap(CGContext(
      data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    context.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
    return (bytes, width, height)
  }

  /// The three files, read as in a packaged app.
  private func fonts() throws -> BakeBundleFonts {
    let files = FileManager.default
    let dir = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try files.createDirectory(at: dir, withIntermediateDirectories: true)
    addTeardownBlock { try FileManager.default.removeItem(at: dir) }
    let repository = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    var entries: [[String: Any]] = []
    for (family, weight, path) in [
      ("Probe", "400", "native/rust/crates/bake-text/corpus/fonts/face/BakeFace-Regular.ttf"),
      ("Probe", "500", "native/rust/crates/bake-text/corpus/fonts/face/BakeFace-Bold.ttf"),
      ("Mono", "400", "examples/codex-relay/assets/fonts/GeistMono-Regular.ttf"),
    ] {
      let file = repository.appendingPathComponent(path)
      try files.copyItem(at: file, to: dir.appendingPathComponent(file.lastPathComponent))
      entries.append(["family": family, "weight": weight, "sources": [["url": file.lastPathComponent]]])
    }
    try JSONSerialization.data(withJSONObject: ["fonts": entries]).write(to: dir.appendingPathComponent("manifest.json"))
    return BakeBundleFontsTable().open(dir)
  }
}
#endif
