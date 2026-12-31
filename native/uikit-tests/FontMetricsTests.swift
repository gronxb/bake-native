@testable import BakeNativeKit
import CoreText
import Foundation
import XCTest

extension XCTestCase {
  /// Exercise the same manifest reader as a packaged app.
  @MainActor
  func loadFontManifest(_ families: [(String, String)]) throws -> BakeBundleFonts {
    BakeBundleFontsTable().open(try fontManifestDirectory(families))
  }

  func fontManifestDirectory(_ families: [(String, String)]) throws -> URL {
    let files = FileManager.default
    let dir = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try files.createDirectory(at: dir, withIntermediateDirectories: true)
    addTeardownBlock { try FileManager.default.removeItem(at: dir) }
    try files.copyItem(at: FontMetricsTests.fontURL, to: dir.appendingPathComponent("face.ttf"))
    let entries: [[String: Any]] = families.map { family, weight in
      ["family": family, "weight": weight, "sources": [["url": "face.ttf"]]]
    }
    let manifest = try JSONSerialization.data(withJSONObject: ["fonts": entries])
    try manifest.write(to: dir.appendingPathComponent("manifest.json"))
    return dir
  }
}

/// The font metrics the UIKit host gives the core (`BakeCHostVTable.measure_text`) against Chromium.
/// Expected values are what Chromium 1255 on macOS reports for Bake Parity Sans
/// (tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf), launched as parity5 launches it
/// (`--force-device-scale-factor=<scale>`, tests/e2e/parity5/web.ts): a span's content area split
/// at its baseline (a zero-size inline-block), and its block's height (`line-height: normal`).
final class FontMetricsTests: XCTestCase {
  static let fontURL = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    .appendingPathComponent("tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf")

  private func parityFont(_ size: CGFloat) throws -> CTFont {
    let descs = try XCTUnwrap(CTFontManagerCreateFontDescriptorsFromURL(Self.fontURL as CFURL) as? [CTFontDescriptor])
    return CTFontCreateWithFontDescriptor(try XCTUnwrap(descs.first), size, nil)
  }

  /// Chromium: (scale, font size, ascent, descent, line-height: normal).
  static let chromium: [(Double, Float, Double, Double, Double)] = [
    (1, 12, 14, 3, 17), (1, 14, 16, 4, 20), (1, 15, 17, 4, 21), (1, 16, 19, 5, 24), (1, 20, 23, 6, 29),
    (2, 12, 14, 3.5, 17.5), (2, 14, 16, 4, 20), (2, 15, 17.5, 4.5, 22), (2, 16, 18.5, 4.5, 23), (2, 20, 23, 6, 29),
    (3, 12, 14, 3.3333, 17.3333), (3, 14, 16.3333, 4, 20.3333), (3, 15, 17.3333, 4.3333, 21.6667),
    (3, 16, 18.6667, 4.6667, 23.3333), (3, 20, 23.3333, 5.6667, 29),
  ]

  func testMetricsMatchChromium() throws {
    for (scale, size, a, d, n) in Self.chromium {
      let m = BakeTextMeasure.metrics(try parityFont(CGFloat(size)), scale: scale)
      XCTAssertEqual(m.ascent, a, accuracy: 0.001, "\(size)px @\(scale)x ascent")
      XCTAssertEqual(m.descent, d, accuracy: 0.001, "\(size)px @\(scale)x descent")
      XCTAssertEqual(m.normalLineHeight, n, accuracy: 0.001, "\(size)px @\(scale)x line-height: normal")
      // measure_text's line is the same line-height: normal.
      XCTAssertEqual(BakeTextMeasure.lineHeight(try parityFont(CGFloat(size)), scale: scale), m.normalLineHeight)
    }
  }

  /// Calibration: WebKit's iOS rule (ceil each metric) is not what Chromium reports, so the check
  /// above must reject it: 12px's descent ceils to 4, Chromium's is 3.
  func testCeiledMetricsAreRejected() throws {
    let descent = Double(CTFontGetDescent(try parityFont(12)))
    XCTAssertNotEqual(descent.rounded(.up), 3)
    XCTAssertEqual(BakeTextMeasure.metrics(try parityFont(12), scale: 1).descent, 3)
  }
}

#if canImport(UIKit)
import UIKit
import CBakeNativeRust

/// The host measures a line with the default font metrics at the current screen scale.
@MainActor
final class HostFontMetricsTests: XCTestCase {
  override func setUp() async throws {
    var error: Unmanaged<CFError>?
    _ = CTFontManagerRegisterFontsForURL(FontMetricsTests.fontURL as CFURL, .process, &error)
    BakeFontRegistry.setDefaultFamily("Bake Parity Sans")
  }

  override func tearDown() async throws {
    BakeFontRegistry.setDefaultFamily(nil)
  }

  func testNativeLayoutAlignsCustomAndDefaultBaselinesAndMeasuresTabularDigits() throws {
    BakeFontRegistry.setDefaultFamily(nil)
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    root.host.fonts.open(try fontManifestDirectory([("Probe", "400")]))
    let doc = try XCTUnwrap(root.core)
    root.host.textScale = 1
    bake_native_doc_set_environment(doc, 0, 1, 0, "en", 2)
    let css = """
      bake-container { flex-direction:row; align-items:baseline }
      bake-text { font-family:MissingProbe; font-size:12px; font-variant-numeric:tabular-nums }
      .custom { font-family:Probe; font-size:20px }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    let row = try XCTUnwrap(bake_native_node_create(doc, 0))
    let custom = try XCTUnwrap(bake_native_node_create(doc, 1))
    let small = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_set_attr(custom, "class", 5, "custom", 6)
    bake_native_node_insert(bake_native_doc_root(doc), row, nil)
    for node in [custom, small] {
      bake_native_node_set_text(node, "11111111", 8)
      bake_native_node_insert(row, node, nil)
    }
    _ = bake_native_doc_commit(doc, 320, 480)
    var a = bake_frame(), b = bake_frame()
    bake_native_node_get_rect(custom, &a)
    bake_native_node_get_rect(small, &b)
    // Chromium at 1x, from the same reference measurements as testMetricsMatchChromium.
    XCTAssertEqual(a.h, 29, accuracy: 0.01)
    let fallback = BakeTextMeasure.metrics(root.host.fonts.font(size: 12, weight: 400) as CTFont, scale: 1)
    XCTAssertEqual(b.h, Float(fallback.normalLineHeight), accuracy: 0.01)
    let leading = fallback.normalLineHeight - fallback.ascent - fallback.descent
    XCTAssertEqual(a.y + 23, b.y + Float(fallback.ascent + floor(leading / 2)), accuracy: 0.01)
    // Compare the laid-out width with CoreText for the requested numeric feature.
    let (tabularWidth, _) = root.host.measureDefaultFontText(
      "11111111", fontSize: 12, weight: 400, italic: false, maxLines: 1,
      maxW: .infinity, fontVariantNumeric: BakeFontVariantNumeric.tabularNums
    )
    XCTAssertEqual(b.w, tabularWidth, accuracy: 1.0)
  }

  /// The width Chromium gives an `<input>` in Bake Parity Sans at 3x, with 8px of padding and border.
  /// From the rounded advance of 'x' the 15px field was 167.667 and the 19.07px one 213.667.
  func testDefaultFieldWidthsMatchChromium() throws {
    // The default font of this class is the same file, and would hide that the field's own family is not used.
    BakeFontRegistry.setDefaultFamily(nil)
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    root.host.fonts.open(try fontManifestDirectory([("Probe", "400")]))
    let doc = try XCTUnwrap(root.core)
    root.host.textScale = 3
    bake_native_doc_set_environment(doc, 0, 3, 0, "en", 2)
    let chromium: [(String, Float)] = [
      ("13.7", 153.667), ("14", 157.333), ("15", 167.333), ("16", 178.667), ("18", 200),
      ("19.07", 210.667), ("23", 252.333), ("23.75", 260.667),
    ]
    let rules = chromium.enumerated().map { ".f\($0.offset) { font-size:\($0.element.0)px }" }
    let css = "bake-container { display:flex; flex-direction:column; align-items:flex-start } "
      + "input { font-family:Probe } " + rules.joined(separator: " ")
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    let column = try XCTUnwrap(bake_native_node_create(doc, 0))
    bake_native_node_insert(bake_native_doc_root(doc), column, nil)
    let fields = try chromium.indices.map { index in
      let field = try XCTUnwrap(bake_native_node_create(doc, 5))
      let name = "f\(index)"
      bake_native_node_set_attr(field, "class", 5, name, name.utf8.count)
      bake_native_node_insert(column, field, nil)
      return field
    }
    _ = bake_native_doc_commit(doc, 320, 640)
    for (field, (size, width)) in zip(fields, chromium) {
      var frame = bake_frame()
      bake_native_node_get_rect(field, &frame)
      XCTAssertEqual(frame.w, width, accuracy: 0.01, "\(size)px")
    }
  }

  func testMissingFamilyMeasuresWithTheSameDefaultFaceAsDrawing() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    root.host.textScale = 3
    bake_native_doc_set_environment(doc, 0, 3, 0, "en", 2)
    let css = "bake-text { position:absolute; font-size:14px; font-family:MissingProbe }"
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    let label = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_set_text(label, "Enabled", 7)
    bake_native_node_insert(bake_native_doc_root(doc), label, nil)
    _ = bake_native_doc_commit(doc, 320, 480)
    var frame = bake_frame()
    bake_native_node_get_rect(label, &frame)
    let (width, height) = root.host.measureDefaultFontText(
      "Enabled", fontSize: 14, weight: 400, italic: false, maxLines: 0, maxW: .infinity, fontVariantNumeric: 0
    )
    XCTAssertEqual(frame.w, width, accuracy: 0.01)
    XCTAssertEqual(frame.h, height, accuracy: 0.01)
  }

  func testHostReportsChromiumsMetricsForItsMeasureFont() throws {
    let host = BakeUIKitHost()
    let cb = host.nativeHost.makeVTable()
    defer { withExtendedLifetime(host) {} }
    let measure = try XCTUnwrap(cb.measure_text)
    for scale in [1.0, 3.0] {
      host.textScale = CGFloat(scale)
      for (s, size, a, d, n) in FontMetricsTests.chromium where s == scale {
        let metrics = BakeTextMeasure.metrics(host.fonts.font(size: CGFloat(size), weight: 400) as CTFont, scale: scale)
        let (asc, desc, line) = (metrics.ascent, metrics.descent, Float(metrics.normalLineHeight))
        XCTAssertEqual(Double(asc), a, accuracy: 0.001, "\(size)px @\(scale)x ascent")
        XCTAssertEqual(Double(desc), d, accuracy: 0.001, "\(size)px @\(scale)x descent")
        XCTAssertEqual(Double(line), n, accuracy: 0.001, "\(size)px @\(scale)x line-height: normal")
        // The line measure_text gives one line of text in the same font.
        var req = BakeTextMeasureReq()
        req.font_size = size
        req.weight = 400
        req.max_width = .infinity
        let h = measure(cb.ctx, &req).height
        XCTAssertEqual(h, line, "\(size)px @\(scale)x measure_text line")
      }
    }
  }
}
#endif
