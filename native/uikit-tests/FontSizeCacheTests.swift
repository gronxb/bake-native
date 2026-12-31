#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreText
import UIKit
import XCTest

/// CSS `font-size` is exact (#620). The width, the lines and the ink of a text must not depend on which sizes were used
/// before it. "Alone" is the same text in a new document after the font caches were emptied.
@MainActor
final class FontSizeCacheTests: XCTestCase {
  /// No letter has a dot or a descender, so each drawn line is one band of ink.
  private static let text = Array(repeating: "mmm", count: 12).joined(separator: " ")
  /// Both sizes are nearest to 13.25, so they share a key.
  private static let sizes = [13.2, 13.3]
  private static let orders = [sizes, sizes.reversed()]
  private static let system = "font-family: system-ui"
  /// No font has this name, so the text is in the app's default font, and in the system's when the app sets none.
  private static let missing = "font-family: No Such Font"

  override func setUp() async throws { BakeFontRegistry.setDefaultFamily(nil) }
  override func tearDown() async throws { BakeFontRegistry.setDefaultFamily(nil) }

  // MARK: The two caches

  private static let near: [CGFloat] = [16.125, 16.2, 16.25, 16.3]

  func testEachSizeIsExactInAnyOrder() {
    for sizes in [Self.near, Self.near.reversed()] {
      BakeFontRegistry.setDefaultFamily(nil)
      for size in sizes {
        XCTAssertEqual(BakeRootFonts.unopened.font(size: size, weight: 400).pointSize, size, accuracy: 0.001, "order \(sizes)")
      }
    }
  }

  func testMeasuringAttributesKeepTheirSize() {
    for sizes in [Self.near, Self.near.reversed()] {
      BakeFontRegistry.setDefaultFamily(nil)
      for size in sizes {
        XCTAssertEqual(measuringSize(size), size, accuracy: 0.001, "order \(sizes)")
      }
    }
  }

  /// Calibration: the cache still works, and sizes a quarter point apart were always separate.
  func testTheSameSizeIsTheSameFont() {
    XCTAssertTrue(BakeRootFonts.unopened.font(size: 16.25, weight: 400) === BakeRootFonts.unopened.font(size: 16.25, weight: 400))
    XCTAssertEqual(BakeRootFonts.unopened.font(size: 16.5, weight: 400).pointSize, 16.5)
    XCTAssertEqual(BakeRootFonts.unopened.font(size: 16.75, weight: 400).pointSize, 16.75)
  }

  private func measuringSize(_ size: CGFloat) -> CGFloat {
    let attributes = BakeRootFonts.unopened.ctAttributes(size: size, weight: 400).1 as NSDictionary
    return CTFontGetSize(attributes[kCTFontAttributeName as String] as! CTFont)
  }

  // MARK: A text on a page

  private struct Look: CustomStringConvertible {
    /// The box, from the core.
    let width: Double, lines: Double
    /// The right edge of the ink, and its bands, from the picture.
    let ink: Double, drawn: Int
    let fontSize: Double
    var description: String { "box \(width), \(lines) lines; ink to \(ink), \(drawn) lines, font of \(fontSize)pt" }
  }

  private func page(
    _ family: String, width: String = "max-content", sizes: [Double] = FontSizeCacheTests.sizes
  ) throws -> BakeNativeRootView {
    let root = BakeNativeRootView(frame: .zero)
    let doc = try XCTUnwrap(root.core)
    bake_native_doc_set_environment(doc, 0, Float(root.host.textScale), 0, "en", 2)
    let rules = sizes.map { ".s\(Int(($0 * 10).rounded())) { font-size: \($0)px }" }.joined(separator: " ")
    let css = """
      bake-container { position: absolute; display: flex; flex-direction: column; align-items: flex-start }
      bake-text { width: \(width); line-height: 20px; color: black; \(family) } \(rules)
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    let column = try XCTUnwrap(bake_native_node_create(doc, 0))
    bake_native_node_insert(bake_native_doc_root(doc), column, nil)
    return root
  }

  /// Adds the text to the page as an app does, and reads its box and its picture.
  private func add(_ size: Double, to root: BakeNativeRootView) throws -> (look: Look, label: BakeText) {
    let doc = try XCTUnwrap(root.core)
    let node = try XCTUnwrap(bake_native_node_create(doc, 1))
    let name = "s\(Int((size * 10).rounded()))"
    bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
    bake_native_node_set_text(node, Self.text, Self.text.utf8.count)
    let column = try XCTUnwrap(bake_native_node_first_child(bake_native_doc_root(doc)))
    bake_native_node_insert(column, node, nil)
    try commit(root)
    return try look(node)
  }

  private func commit(_ root: BakeNativeRootView) throws {
    _ = bake_native_doc_commit(try XCTUnwrap(root.core), 1000, 800)
    root.host.applyEffects(doc: try XCTUnwrap(root.doc))
  }

  private func look(_ node: OpaquePointer) throws -> (look: Look, label: BakeText) {
    var box = bake_frame()
    bake_native_node_get_rect(node, &box)
    let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeText)
    label.layoutIfNeeded()
    let (ink, drawn) = try picture(label)
    XCTAssertGreaterThan(drawn, 0, "SETUP: the text has no ink")
    return (Look(width: Double(box.w), lines: Double(box.h) / 20, ink: ink, drawn: drawn,
                 fontSize: Double(label.font.pointSize)), label)
  }

  /// The right edge of the ink in points, and the number of its bands, with room under the box for a line too many.
  private func picture(_ label: BakeText) throws -> (Double, Int) {
    let scale = 3
    let width = (Int(label.bounds.width) + 40) * scale, height = (Int(label.bounds.height) + 60) * scale
    let context = try XCTUnwrap(CGContext(
      data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    context.translateBy(x: 0, y: CGFloat(height))
    context.scaleBy(x: CGFloat(scale), y: -CGFloat(scale))
    label.layer.render(in: context)
    let pixels = try XCTUnwrap(context.data).assumingMemoryBound(to: UInt8.self)
    var right = 0, bands = 0, inBand = false
    for y in 0..<height {
      let last = (0..<width).last { pixels[(y * width + $0) * 4 + 3] > 80 }
      right = max(right, last.map { $0 + 1 } ?? 0)
      if last != nil, !inBand { bands += 1 }
      inBand = last != nil
    }
    return (Double(right) / Double(scale), bands)
  }

  private func clear(_ defaultFamily: String?) { BakeNativeRootView.setDefaultFontFamily(defaultFamily) }

  private func alone(_ size: Double, _ family: String, _ defaultFamily: String?) throws -> Look {
    clear(defaultFamily)
    let root = try page(family)
    defer { root.destroy(); clear(defaultFamily) }
    let look = try add(size, to: root).look
    XCTAssertEqual(look.lines, 1, "SETUP: one line in layout")
    XCTAssertEqual(look.drawn, 1, "SETUP: one line in the picture")
    return look
  }

  private func compare(_ look: Look, _ alone: Look, _ name: String, line: UInt = #line) {
    print("FONT KEY", name, "|", look, "| alone:", alone)
    XCTAssertEqual(look.width, alone.width, accuracy: 0.02, "\(name): the width of the box", line: line)
    XCTAssertEqual(look.ink, alone.ink, accuracy: 0.7, "\(name): the right edge of the ink", line: line)
    XCTAssertEqual(look.lines, alone.lines, "\(name): the lines in layout", line: line)
    XCTAssertEqual(look.drawn, alone.drawn, "\(name): the drawn lines", line: line)
  }

  // MARK: Two sizes, one after the other

  private func checkOrders(_ family: String, defaultFamily: String? = nil, line: UInt = #line) throws {
    let expected = try Dictionary(uniqueKeysWithValues: Self.sizes.map { ($0, try alone($0, family, defaultFamily)) })
    let widths = Self.sizes.compactMap { expected[$0]?.width }
    XCTAssertGreaterThan(widths[1] - widths[0], 2.6, "SETUP: the text is long enough to tell the sizes apart", line: line)
    for order in Self.orders {
      clear(defaultFamily)
      let root = try page(family)
      defer { root.destroy() }
      for size in order {
        compare(try add(size, to: root).look, try XCTUnwrap(expected[size]), "\(size)px of \(order)", line: line)
      }
    }
  }

  func testTheOrderOfTwoSizesDoesNotChangeATextInTheSystemFont() throws { try checkOrders(Self.system) }

  func testTheOrderOfTwoSizesDoesNotChangeATextInTheDefaultFontOfAnApp() throws {
    try checkOrders(Self.missing, defaultFamily: "Helvetica Neue")
  }

  /// Control: a font that the page names has its exact size.
  func testTheOrderOfTwoSizesDoesNotChangeATextInANamedFont() throws { try checkOrders("font-family: Helvetica Neue") }

  // MARK: The drawing cache empties itself, the one for measuring does not

  private func checkSplit(_ family: String = FontSizeCacheTests.system, defaultFamily: String? = nil, line: UInt = #line) throws {
    for order in Self.orders {
      let expected = try alone(order[1], family, defaultFamily)
      let root = try page(family)
      defer { root.destroy() }
      _ = try add(order[0], to: root)
      // Fonts that are only drawn, or only asked for as the fallback of a named one, come into this cache alone.
      for step in 0..<600 { _ = BakeRootFonts.unopened.font(size: 40 + CGFloat(step) / 4, weight: 400) }
      let look = try add(order[1], to: root).look
      print("FONT KEY split: measured at \(measuringSize(order[1])), drawn at \(BakeRootFonts.unopened.font(size: order[1], weight: 400).pointSize)")
      compare(look, expected, "\(order[1])px, \(order[0])px came before 600 other fonts", line: line)
    }
  }

  func testATextIsDrawnInTheFontItWasMeasuredWithInTheSystemFont() throws { try checkSplit() }

  func testATextIsDrawnInTheFontItWasMeasuredWithInTheDefaultFontOfAnApp() throws {
    try checkSplit(Self.missing, defaultFamily: "Helvetica Neue")
  }

  // MARK: Both caches are emptied, the widths in the core are not

  private func checkCleared(_ family: String = FontSizeCacheTests.system, defaultFamily: String? = nil, line: UInt = #line) throws {
    for order in Self.orders {
      let expected = try alone(order[1], family, defaultFamily)
      let root = try page(family)
      defer { root.destroy() }
      for size in order { _ = try add(size, to: root) }
      clear(defaultFamily)
      compare(try add(order[1], to: root).look, expected, "\(order[1])px again, after \(order) and empty caches", line: line)
    }
  }

  func testAWidthMeasuredBeforeTheCachesWereEmptiedFitsInTheSystemFont() throws { try checkCleared() }

  func testAWidthMeasuredBeforeTheCachesWereEmptiedFitsInTheDefaultFontOfAnApp() throws {
    try checkCleared(Self.missing, defaultFamily: "Helvetica Neue")
  }

  // MARK: The number of cached fonts

  /// 600 sizes are more than the cache keeps. Each one is still exact, for layout and for drawing.
  func testEverySizeIsExactWhenTheCacheIsFull() {
    for _ in 0..<2 {
      for step in 0..<600 {
        let size = CGFloat(Float(13 + Double(step) / 100))
        XCTAssertEqual(BakeRootFonts.unopened.font(size: size, weight: 400).pointSize, size)
        XCTAssertEqual(measuringSize(size), size)
        XCTAssertLessThanOrEqual(BakeFontRegistry.cachedFonts, 512)
      }
    }
  }

  /// What a full cache means for an app: 10 seconds of an animated `font-size` beside 40 texts with sizes of their own.
  func testATenSecondAnimationEmptiesTheCacheOnceOrTwice() {
    for (frames, wanted) in [(600, 1), (1200, 2)] {
      BakeFontRegistry.setDefaultFamily(nil)
      for text in 0..<40 { _ = BakeRootFonts.unopened.font(size: 100 + CGFloat(text), weight: 400) }
      var emptied = 0, last = BakeFontRegistry.cachedFonts
      for frame in 0..<frames {
        _ = BakeRootFonts.unopened.font(size: 13 + CGFloat(frame) / 100, weight: 400)
        if BakeFontRegistry.cachedFonts < last { emptied += 1 }
        last = BakeFontRegistry.cachedFonts
      }
      XCTAssertEqual(emptied, wanted, "\(frames) frames")
    }
  }

  /// The fonts that one commit makes while a `font-size` is animated beside 40 still texts with sizes of their own:
  /// right after the cache emptied itself, and in a normal commit. `remeasure` changes the 40 texts in the same commit.
  /// A commit adds each font that it makes to the cache, so the count of the cache tells how many it made.
  private func fontsMade(remeasure: Bool) throws -> (afterEmptying: [Int], normal: [Int]) {
    clear(nil)
    let root = try page(Self.system, sizes: (0..<40).map { 30 + Double($0) / 10 })
    defer { root.destroy(); clear(nil) }
    let moving = try XCTUnwrap(root.host.findNode(for: try add(30, to: root).label))
    let stills = try (0..<40).map { try XCTUnwrap(root.host.findNode(for: try add(30 + Double($0) / 10, to: root).label)) }
    var last = BakeFontRegistry.cachedFonts, emptied = false, after: [Int] = [], normal: [Int] = []
    XCTAssertGreaterThanOrEqual(last, stills.count, "SETUP: one font for each still text")
    for frame in 1...1100 {
      // Never a size of a still text.
      let style = "font-size: \(13 + Double(frame) / 100)px"
      bake_native_node_set_attr(moving, "style", 5, style, style.utf8.count)
      let counted = emptied || frame % 100 == 50
      if remeasure, counted {
        let text = "\(Self.text) \(frame)"
        for still in stills { bake_native_node_set_text(still, text, text.utf8.count) }
      }
      try commit(root)
      let count = BakeFontRegistry.cachedFonts
      if emptied { after.append(count - last) } else if counted { normal.append(count - last) }
      emptied = count < last
      last = count
    }
    return (after, normal)
  }

  /// The cache drops all its fonts at once. The next commit of an animation makes no more of them than any other one.
  func testTheCommitAfterTheCacheEmptiedMakesOneFont() throws {
    let made = try fontsMade(remeasure: false)
    XCTAssertEqual(made.afterEmptying, [1, 1])
    XCTAssertEqual(Set(made.normal), [1])
  }

  /// The most that an emptied cache can cost here: each still text needs its font again, once, and the animated one is new.
  func testTheCommitAfterTheCacheEmptiedMakesEachFontOnceWhenAllTextsChange() throws {
    let made = try fontsMade(remeasure: true)
    XCTAssertEqual(made.afterEmptying, [41, 41])
    XCTAssertEqual(Set(made.normal), [1])
  }

  /// Layout and drawing share one entry for each size, and a page that shows a size again makes no font.
  func testAPageKeepsOneFontForEachSize() throws {
    let sizes = (0..<40).map { 12 + Double($0) / 10 }
    let root = try page(Self.system, sizes: sizes)
    defer { root.destroy() }
    _ = try add(sizes[0], to: root)
    let first = BakeFontRegistry.cachedFonts
    for size in sizes { _ = try add(size, to: root) }
    XCTAssertEqual(BakeFontRegistry.cachedFonts, first + sizes.count - 1)
    for size in sizes.reversed() { _ = try add(size, to: root) }
    XCTAssertEqual(BakeFontRegistry.cachedFonts, first + sizes.count - 1, "the same sizes again")
  }

  /// A `font-size` that changes in each of 100 frames beside a text that stays as it is.
  func testAnAnimatedSizeMakesOneFontInAFrame() throws {
    let root = try page(Self.system)
    defer { root.destroy() }
    let still = try add(13.2, to: root).label
    let (_, moving) = try add(13.3, to: root)
    let node = try XCTUnwrap(root.host.findNode(for: moving))
    let first = BakeFontRegistry.cachedFonts, stillFont = still.font
    for frame in 1...100 {
      let size = 14 + Double(frame) / 100, style = "font-size: \(size)px"
      bake_native_node_set_attr(node, "style", 5, style, style.utf8.count)
      try commit(root)
      XCTAssertEqual(moving.font.pointSize, CGFloat(Float(size)), "frame \(frame)")
      XCTAssertEqual(BakeFontRegistry.cachedFonts, first + frame, "frame \(frame)")
    }
    XCTAssertTrue(still.font === stillFont)
  }

  // MARK: The app changes its default font while a page is open

  private func checkFamilyChange(width: String, _ change: (BakeNativeRootView) -> Void) throws {
    let other = "Helvetica Neue"
    clear(other)
    let expected = try { let root = try page(Self.missing, width: width); defer { root.destroy() }; return try add(13.2, to: root).look }()
    clear(nil)
    let root = try page(Self.missing, width: width)
    defer { root.destroy(); clear(nil) }
    root.viewportSize = CGSize(width: 1000, height: 800)
    let (before, label) = try add(13.2, to: root)
    XCTAssertNotEqual(label.font.familyName, other, "SETUP: another font first")
    // In 200px the ends of the longest lines are closer than that.
    if width == "max-content" { XCTAssertGreaterThan(abs(before.ink - expected.ink), 2, "SETUP: the two fonts look different") }
    change(root)
    // No commit of the test: the root does it.
    let node = try XCTUnwrap(root.host.findNode(for: label))
    compare(try look(node).look, expected, "after the change, \(width)")
    XCTAssertEqual(label.font.familyName, other)
  }

  func testAnOpenPageTakesANewDefaultFont() throws {
    for width in ["max-content", "200px"] {
      try checkFamilyChange(width: width) { _ in clear("Helvetica Neue") }
    }
  }

  /// The app can do it from code that the core calls. The page then changes when the core has returned.
  func testAnOpenPageTakesADefaultFontThatIsSetDuringACommit() throws {
    try checkFamilyChange(width: "max-content") { root in
      root.doc?.use { _ in clear("Helvetica Neue") }
      let later = expectation(description: "the next turn of the main queue")
      DispatchQueue.main.async { later.fulfill() }
      wait(for: [later], timeout: 5)
    }
  }

  func testATextFieldTakesANewDefaultFont() throws {
    let root = try page(Self.system)
    defer { root.destroy(); clear(nil) }
    root.viewportSize = CGSize(width: 1000, height: 800)
    let doc = try XCTUnwrap(root.core)
    let node = try XCTUnwrap(bake_native_node_create(doc, 5))
    bake_native_node_set_attr(node, "placeholder", 11, "Name", 4)
    bake_native_node_set_attr(node, "style", 5, Self.missing, Self.missing.utf8.count)
    bake_native_node_insert(try XCTUnwrap(bake_native_node_first_child(bake_native_doc_root(doc))), node, nil)
    try commit(root)
    let field = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeTextInput)
    XCTAssertNotEqual(field.font?.familyName, "Helvetica Neue", "SETUP: another font first")
    clear("Helvetica Neue")
    XCTAssertEqual(field.font?.familyName, "Helvetica Neue")
  }

  /// The user composes a syllable while the font changes, and the syllable goes on. A field of one line takes the font
  /// at once. One of several lines takes it when the syllable is done: another font there can end the composition.
  func testANewDefaultFontDoesNotEndASyllable() throws {
    for multiline in [false, true] {
      let bounds = CGRect(x: 0, y: 0, width: 390, height: 800)
      let window = UIWindow(frame: bounds), root = BakeNativeRootView(frame: bounds)
      window.rootViewController = UIViewController()
      window.rootViewController?.view.addSubview(root)
      window.makeKeyAndVisible()
      defer { root.destroy(); clear(nil); window.isHidden = true }
      let doc = try XCTUnwrap(root.core), node = try XCTUnwrap(bake_native_node_create(doc, 5))
      if multiline { bake_native_node_set_attr(node, "multiline", 9, "true", 4) }
      bake_native_node_set_attr(node, "style", 5, Self.missing, Self.missing.utf8.count)
      bake_native_node_insert(bake_native_doc_root(doc), node, nil)
      root.viewportSize = bounds.size
      root.simulateCommitForTesting()
      let view = bakeMountedView(try XCTUnwrap(bake_native_node_view(node)))
      XCTAssertEqual(view is BakeTextArea, multiline, "SETUP")
      let field = try XCTUnwrap(view as? UIView & UITextInput)
      func font() -> UIFont? { (view as? BakeTextInput)?.font ?? (view as? BakeTextArea)?.font }
      func state() -> String {
        let all = field.textRange(from: field.beginningOfDocument, to: field.endOfDocument).flatMap(field.text(in:))
        let marked = field.markedTextRange.flatMap(field.text(in:))
        let caret = field.selectedTextRange.map { field.offset(from: field.beginningOfDocument, to: $0.start) }
        return "first=\(view.isFirstResponder) text=\(all ?? "nil") marked=\(marked ?? "nil") caret=\(caret ?? -1)"
      }
      XCTAssertTrue(view.becomeFirstResponder())
      field.insertText("abc")
      field.setMarkedText("하", selectedRange: NSRange(location: 1, length: 0))
      let before = state()
      XCTAssertEqual(before, "first=true text=abc하 marked=하 caret=4", "multiline \(multiline)")
      let old = font()?.familyName
      XCTAssertNotEqual(old, "Helvetica Neue", "SETUP: another font first, multiline \(multiline)")
      clear("Helvetica Neue")
      XCTAssertEqual(font()?.familyName, multiline ? old : "Helvetica Neue", "multiline \(multiline)")
      XCTAssertEqual(state(), before, "multiline \(multiline)")
      field.setMarkedText("한", selectedRange: NSRange(location: 1, length: 0))
      field.unmarkText()
      XCTAssertEqual(state(), "first=true text=abc한 marked=nil caret=4", "multiline \(multiline)")
      XCTAssertEqual(font()?.familyName, "Helvetica Neue", "after the syllable, multiline \(multiline)")
    }
  }

  /// The same family again costs an open page nothing.
  func testTheSameDefaultFontAgainLaysNothingOut() {
    XCTAssertTrue(BakeFontRegistry.setDefaultFamily("Helvetica Neue"))
    XCTAssertFalse(BakeFontRegistry.setDefaultFamily("Helvetica Neue"))
    XCTAssertTrue(BakeFontRegistry.setDefaultFamily(nil))
  }

  // MARK: No `font-family`

  /// The initial family is Times, as in Chromium, in layout and in the picture.
  func testATextWithoutAFontFamilyIsTimesInLayoutAndInThePicture() throws {
    for width in ["max-content", "200px"] {
      func show(_ family: String) throws -> (look: Look, label: BakeText) {
        let root = try page(family, width: width)
        defer { root.destroy() }
        return try add(13.2, to: root)
      }
      let (look, label) = try show("")
      let named = try show("font-family: Times New Roman").look, system = try show(Self.system).look
      print("FONT KEY no family, \(width):", look, "| named:", named, "| system:", system,
        "| given: \(label.customFontFamilyCSV), drawn in: \(label.resolvedFontFamily ?? "the default font")")
      XCTAssertEqual(label.customFontFamilyCSV, "Times")
      XCTAssertEqual(label.resolvedFontFamily, "Times")
      XCTAssertEqual(look.width, named.width, accuracy: 0.02, "\(width): the box")
      XCTAssertEqual(look.ink, named.ink, accuracy: 0.4, "\(width): the ink")
      XCTAssertEqual(look.lines, Double(look.drawn), "\(width): the lines in layout and in the picture")
      XCTAssertLessThanOrEqual(look.ink, look.width + 1, "\(width): the ink is in the box")
      if width == "max-content" { XCTAssertGreaterThan(abs(system.ink - look.ink), 2, "SETUP: the system font looks different") }
    }
    let font = try XCTUnwrap(UIFont(name: "TimesNewRomanPSMT", size: 13.2), "SETUP: Times is installed")
    let want = NSAttributedString(string: Self.text, attributes: [.font: font]).size().width
    let root = try page("")
    defer { root.destroy() }
    XCTAssertEqual(try add(13.2, to: root).look.width, Double(want), accuracy: 0.5, "the width of the font itself")
  }
}
#endif
