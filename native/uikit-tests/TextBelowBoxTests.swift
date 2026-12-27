#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A text with more lines than its box is high. The lines below the box are drawn, unless the box clips them
/// (CSS Overflow 3 §2.2). The host breaks these lines, as the core does not measure the words of such a box.
@MainActor
final class TextBelowBoxTests: XCTestCase {
  private let terms = Array(repeating: "and more terms", count: 6).joined(separator: " ")
  private let line = 20

  /// The label of `text` in a box 120 px wide, in a root away from the window's corner. With `first`, the box
  /// shows that text before it gets `text`. With `then`, the box becomes 20 px high after `check`.
  private func withText(
    _ text: String, first: String? = nil, css: String, font: String = "font-family: system-ui;",
    check: (BakeText) throws -> Void,
    then: ((BakeText) throws -> Void)? = nil
  ) throws {
    try withBox(css: css, font: font) { root, _, node in
      for value in [first, text].compactMap({ $0 }) {
        bake_native_node_set_text(node, value, value.utf8.count)
        commit(root)
      }
      let label = try self.label(of: node)
      XCTAssertEqual(label.rawText, text)
      try check(label)
      guard let then else { return }
      bake_native_node_set_attr(node, "class", 5, "box then", 8)
      commit(root)
      try then(label)
    }
  }

  private func commit(_ root: BakeNativeRootView) {
    root.commitForTesting(width: 240, height: 220)
    root.layoutIfNeeded()
  }

  private func label(of node: OpaquePointer) throws -> BakeText {
    try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeText)
  }

  /// The empty box itself, for `body` to fill.
  private func withBox(
    css: String, font: String = "font-family: system-ui;",
    body: (_ root: BakeNativeRootView, _ doc: OpaquePointer, _ node: OpaquePointer) throws -> Void
  ) throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: CGRect(x: 60, y: 200, width: 240, height: 220))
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
    let sheet = """
      body { margin: 0 }
      .box {
        position: absolute; left: 60px; top: 20px; width: 120px; color: black;
        font-size: 15px; line-height: \(line)px; \(font) \(css)
      }
      .then { height: 20px }
      .part { color: red }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, sheet, sheet.utf8.count), 0)
    try body(root, doc, node)
    let word = try XCTUnwrap(root.wordWidthsForTesting(like: "box", width: 240, height: 220))
    XCTAssertEqual(word.core, word.label, accuracy: word.pixel, "SETUP: the core and the label have one font, \(font) \(css)")
  }

  /// How many pixels have ink in each of the first 12 lines from the top of `label`'s box: what UIKit shows, also
  /// below the box.
  private func ink(_ label: BakeText) throws -> [Int] {
    let format = UIGraphicsImageRendererFormat()
    // The scale of the views: at another one the same line has other pixels in a view of another height.
    format.scale = CGFloat(label.textScale)
    format.opaque = false
    label.layer.displayIfNeeded()
    for view in label.subviews { view.layer.displayIfNeeded() }
    let area = CGRect(x: 0, y: 0, width: 120, height: 12 * line)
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
    let (pixels, rows) = (alpha, height / 12)
    return (0..<12).map { index in
      pixels[(index * rows * width)..<((index + 1) * rows * width)].filter { $0 > 127 }.count
    }
  }

  /// The ink of each line of `terms` in a box as high as its text.
  private func wholeInk(font: String = "font-family: system-ui;") throws -> [Int] {
    var whole: [Int] = []
    try withText(terms, css: "", font: font) { label in
      whole = try ink(label)
      let lines = Int(label.bounds.height) / line
      XCTAssertGreaterThanOrEqual(lines, 4, "SETUP: more than one line below a box of one")
      XCTAssertLessThan(lines, 12, "SETUP: all lines are in the picture")
      XCTAssertEqual(whole.map { $0 > 50 }, (0..<12).map { $0 < lines }, "SETUP: \(lines) lines: \(whole)")
    }
    return whole
  }

  func testTheLinesBelowALowBoxAreDrawn() throws {
    let whole = try wholeInk()
    for height in [20, 50] {
      try withText(terms, css: "height: \(height)px;") { label in
        XCTAssertEqual(label.bounds.height, CGFloat(height))
        XCTAssertEqual(try ink(label), whole, "a box \(height) px high")
      }
    }
  }

  /// An app without a `font-family`: the core and the label both take the initial font.
  func testTheLinesBelowALowBoxAreDrawnInTheInitialFont() throws {
    let whole = try wholeInk(font: "")
    XCTAssertNotEqual(whole, try wholeInk(), "SETUP: another font")
    try withText(terms, css: "height: 20px;", font: "") { label in
      XCTAssertEqual(label.bounds.height, 20)
      XCTAssertEqual(try ink(label), whole)
    }
  }

  /// The core runs no layout for a new text in such a box.
  func testTheLinesOfANewTextBelowALowBoxAreDrawn() throws {
    let whole = try wholeInk()
    try withText(terms, first: "Terms", css: "height: 20px;") { label in
      XCTAssertEqual(label.bounds.height, 20)
      XCTAssertEqual(try ink(label), whole)
    }
    // The other way: nothing is left of the lines, and the label is as if it never had them.
    var fresh: (ink: [Int], room: CGRect?) = ([], nil)
    try withText("Terms", css: "height: 20px;") { fresh = (try ink($0), $0.overflowTextView?.frame) }
    XCTAssertEqual(fresh.ink.map { $0 > 0 }, [true] + Array(repeating: false, count: 11), "SETUP")
    try withText("Terms", first: terms, css: "height: 20px;") { label in
      XCTAssertEqual(try ink(label), fresh.ink)
      XCTAssertEqual(label.overflowTextView?.frame, fresh.room)
    }
  }

  func testALowBoxThatClipsCutsTheOtherLines() throws {
    let whole = try wholeInk()
    for first in [nil, "Terms"] {
      try withText(terms, first: first, css: "height: 20px; overflow: hidden;") { label in
        XCTAssertEqual(try ink(label), [whole[0]] + Array(repeating: 0, count: 11))
      }
    }
  }

  func testAClampedTextKeepsItsLines() throws {
    let css = "height: 40px; overflow: hidden; -webkit-line-clamp: 2; text-overflow: ellipsis;"
    try withText(terms, css: css) { label in
      XCTAssertEqual(try ink(label).map { $0 > 50 }, [true, true] + Array(repeating: false, count: 10))
      XCTAssertTrue(label.subviews.filter { $0 is BakeOverflowTextView }.isEmpty)
    }
  }

  /// A clamp cuts the lines after its last one. A visible `overflow` shows those before it, however low the box is.
  func testAClampedTextShowsItsLinesBelowALowBox() throws {
    for more in ["", "text-decoration: underline;"] {
      var whole: [Int] = []
      try withText(terms, css: "height: 40px; -webkit-line-clamp: 2;" + more) { label in
        XCTAssertNotNil(label.clampedPrefix, "SETUP: the text is cut, \(more)")
        whole = try ink(label)
        XCTAssertEqual(whole.map { $0 > 50 }, [true, true] + Array(repeating: false, count: 10), "SETUP: \(more)")
      }
      try withText(terms, css: "height: 20px; -webkit-line-clamp: 2;" + more) { label in
        XCTAssertNotNil(label.clampedPrefix, more)
        XCTAssertEqual(try ink(label), whole, "two lines and the ellipsis, \(more)")
      }
    }
    try withText(terms, css: "height: 20px; -webkit-line-clamp: 1;") { label in
      XCTAssertNil(label.overflowTextView, "the box holds the one line")
    }
  }

  /// A box that holds its lines makes no second view, whether its height is its own or that of the text.
  func testABoxThatHoldsItsLinesMakesNoSecondView() throws {
    for css in ["", "height: 200px;", "min-height: 30px;"] {
      try withText(terms, css: css) { label in
        XCTAssertTrue(label.subviews.filter { $0 is BakeOverflowTextView }.isEmpty, css)
      }
    }
  }

  /// A heading whose letters are higher than its line, at the top of a much higher box: its last line is far from the
  /// end of the box, so it needs no room there. The padding holds what is above the first line. A box that ends with
  /// the last line is the control.
  func testAHighBoxMakesNoRoomBelowALineThatIsNotThere() throws {
    let heading = "font-size: 29.12px; line-height: 14px; font-weight: 600; padding-top: 20px; box-sizing: content-box;"
    for more in ["", "text-decoration: underline;"] {
      try withText("Big gap now", css: heading + "height: 56px;" + more) { label in
        XCTAssertEqual(label.bounds.height, 76, "SETUP")
        XCTAssertEqual(try ink(label).map { $0 > 0 }, [true, true, true] + Array(repeating: false, count: 9), "SETUP")
        XCTAssertNil(label.overflowTextView, more)
      }
      try withText("Big gap now", css: heading + more) { label in
        XCTAssertEqual(label.bounds.height, 48, "SETUP: two lines")
        XCTAssertGreaterThan(label.computeTextOverflowPadding().bottom, 0, more)
        XCTAssertNotNil(label.overflowTextView, more)
      }
    }
  }

  /// The text is the same, so only the word of the core changes.
  func testABoxThatBecomesLowDrawsTheLinesBelowIt() throws {
    let whole = try wholeInk()
    try withText(terms, css: "height: 200px;") { label in
      XCTAssertNil(label.overflowTextView)
    } then: { label in
      XCTAssertEqual(label.bounds.height, 20)
      XCTAssertEqual(try self.ink(label), whole)
    }
  }

  /// The core says "no" for a text of several runs. The same label must not keep the "yes" of the text before.
  func testAParagraphForgetsTheLinesOfTheTextBefore() throws {
    func fill(_ doc: OpaquePointer, _ node: OpaquePointer) throws -> [OpaquePointer] {
      try [("Terms ", "plain"), ("apply", "part")].map { text, name in
        let child = try XCTUnwrap(bake_native_node_create(doc, 1))
        bake_native_node_set_attr(child, "class", 5, name, name.utf8.count)
        bake_native_node_set_text(child, text, text.utf8.count)
        bake_native_node_insert(node, child, nil)
        return child
      }
    }
    let whole = try wholeInk()
    var fresh: (ink: [Int], room: CGRect?) = ([], nil)
    try withBox(css: "") { root, doc, node in
      bake_native_node_set_attr(node, "class", 5, "box then", 8)
      _ = try fill(doc, node)
      commit(root)
      let label = try self.label(of: node)
      XCTAssertEqual(label.rawText, "Terms apply", "SETUP: one label for both runs")
      fresh = (try ink(label), label.overflowTextView?.frame)
      XCTAssertEqual(fresh.ink.map { $0 > 0 }, [true] + Array(repeating: false, count: 11), "SETUP")
    }
    try withBox(css: "") { root, doc, node in
      bake_native_node_set_attr(node, "class", 5, "box then", 8)
      bake_native_node_set_text(node, terms, terms.utf8.count)
      commit(root)
      let label = try self.label(of: node)
      XCTAssertTrue(label.runsOutBelow)
      XCTAssertEqual(try ink(label), whole)

      bake_native_node_set_text(node, "", 0)
      let children = try fill(doc, node)
      commit(root)
      XCTAssertIdentical(try self.label(of: node), label, "SETUP: the same label")
      XCTAssertEqual(label.rawText, "Terms apply", "SETUP")
      XCTAssertFalse(label.runsOutBelow)
      XCTAssertEqual(try ink(label), fresh.ink)
      XCTAssertEqual(label.overflowTextView?.frame, fresh.room)

      for child in children { bake_native_node_remove(node, child) }
      bake_native_node_set_attr(node, "class", 5, "box", 3)
      bake_native_node_set_text(node, terms, terms.utf8.count)
      commit(root)
      XCTAssertIdentical(try self.label(of: node), label, "SETUP: the same label")
      XCTAssertFalse(label.runsOutBelow)
      XCTAssertNil(label.overflowTextView)
      XCTAssertEqual(try ink(label), whole)
    }
  }

  func testOnlyATextThatMayRunOutIsCounted() throws {
    let lines = BakeTextLines.shared
    let before = lines.countedTexts
    for css in ["", "max-height: 200px;", "height: 20px; overflow: hidden;", "height: 20px; white-space: nowrap;"] {
      try withText(terms, css: css) { XCTAssertFalse($0.runsOutBelow, css) }
    }
    // The core measures no new price, so it says that five letters may be five lines. The label sees that they are one.
    for price in ["1", "12.5", "99.95"] {
      try withText(price, first: "0", css: "height: 20px;") { XCTAssertTrue($0.runsOutBelow, price) }
    }
    XCTAssertEqual(lines.countedTexts, before)
    try withText(terms, css: "height: 20px;") { XCTAssertTrue($0.runsOutBelow) }
    XCTAssertGreaterThan(lines.countedTexts, before)
  }

  /// Letters or an underline that need room below: the label counts the lines once, however often it takes the room.
  /// A box of fixed width and height costs one count for each text and width, also when the text fits: the core measures
  /// nothing there, and says that lines may be below when the box has no line for each byte.
  func testLinesThatNeedRoomBelowAreCountedOnce() throws {
    let lines = BakeTextLines.shared
    func counts(_ text: String, _ css: String) throws -> Int {
      let before = lines.countedTexts
      try withText(text, css: css) { label in
        let mounted = lines.countedTexts - before
        for _ in 0..<2 { _ = label.computeTextOverflowPadding() }
        XCTAssertEqual(lines.countedTexts - before, mounted, "\(css): a second read counts nothing")
        let frame = label.frame
        for height in [frame.height + 1, frame.height] {
          label.applyFrame(CGRect(x: frame.minX, y: frame.minY, width: frame.width, height: height))
        }
        XCTAssertEqual(lines.countedTexts - before, mounted, "\(css): a second layout counts nothing")
      }
      return lines.countedTexts - before
    }
    let high = "font-size: 29.12px; line-height: 14px;"
    XCTAssertEqual(try counts(terms, ""), 0, "ordinary text")
    XCTAssertEqual(try counts("Big", high), 0, "one line")
    XCTAssertEqual(try counts(terms, "min-height: 200px;"), 0, "a text that fits")
    XCTAssertEqual(try counts(terms, "height: 200px;"), 1, "a text that fits a box of fixed height")
    XCTAssertEqual(try counts("Big gap now", high), 1, "letters")
    XCTAssertEqual(try counts("Big gap now", high + "height: 56px;"), 1, "letters in a high box")
    XCTAssertEqual(try counts(terms, "text-decoration: underline; text-underline-offset: 12px;"), 1, "underline")
  }

  /// What the number of lines depends on changes: the label counts again.
  func testAnotherTextOrWidthIsCountedAgain() throws {
    try withText("Big gap now", css: "font-size: 29.12px; line-height: 14px;") { label in
      let two = label.computeTextOverflowPadding().bottom
      label.runsOutBelow = true
      XCTAssertEqual(label.computeTextOverflowPadding().bottom, two, "SETUP: the box holds both lines")
      label.bounds.size.width = 1
      XCTAssertGreaterThan(label.computeTextOverflowPadding().bottom, two + 14, "narrower")
      label.bounds.size.width = 120
      XCTAssertEqual(label.computeTextOverflowPadding().bottom, two, "wide again")
      // Two times "Big gap now" is only one line more, "Big gap / now Big / gap now", so exactly `two + 14`.
      label.rawText = "Big gap now Big gap now Big gap now"
      XCTAssertGreaterThan(label.computeTextOverflowPadding().bottom, two + 14, "longer")
    }
  }

  /// Each thing that the lines depend on: with another one the label counts again, and then not again.
  func testEachInputOfTheLinesIsCountedAgain() throws {
    let lines = BakeTextLines.shared
    let changes: [(String, (BakeText) -> Void)] = [
      ("text", { $0.rawText = "Big gap now or later or never" }),
      ("font", { $0.font = .systemFont(ofSize: 24) }),
      ("size", { $0.lastMeta?.font_size = 24 }),
      ("family", { $0.customFontFamilyCSV = "Helvetica Neue" }),
      ("weight", { $0.lastMeta?.weight = 700 }),
      ("slant", { $0.lastMeta?.italic = 1 }),
      ("synthesis", { $0.fontSynthesis = 0 }),
      ("spacing", { $0.lastMeta?.letter_spacing = 2 }),
      ("numerals", { $0.fontVariantNumeric = BakeFontVariantNumeric.tabularNums }),
      ("direction", { $0.lastMeta?.direction = 1 }),
      ("width", { $0.bounds.size.width = 90 }),
      ("scale", { $0.contentScaleFactor = $0.contentScaleFactor == 2 ? 3 : 2 }),
      ("limit", { $0.lastMaxLines = 2 }),
      ("fonts of the app", { _ in lines.clear() }),
    ]
    for (name, change) in changes {
      let label = BakeText(frame: CGRect(x: 0, y: 0, width: 120, height: 14))
      var meta = bake_text_meta()
      (meta.argb, meta.font_size, meta.line_height, meta.weight) = (0xFF00_0000, 29.12, 14, 600)
      label.applyText("Big gap now Big gap now", meta: meta)
      label.runsOutBelow = true
      let counted = { () -> Int in
        let before = lines.countedTexts
        _ = label.computeTextOverflowPadding()
        return lines.countedTexts - before
      }
      _ = counted()
      XCTAssertEqual(counted(), 0, "SETUP: \(name)")
      change(label)
      XCTAssertEqual(counted(), 1, name)
      XCTAssertEqual(counted(), 0, "once, \(name)")
    }
  }

  /// A padding below the text shows lines too, so only what is lower than it needs room.
  func testTheRoomBeginsBelowThePadding() throws {
    try withText(terms, css: "box-sizing: border-box; height: 60px; padding-top: 10px; padding-bottom: 30px;") { label in
      let lines = try XCTUnwrap(wholeLines())
      let below = label.computeTextOverflowPadding().bottom
      XCTAssertGreaterThanOrEqual(below, CGFloat(10 + lines * line - 60))
      XCTAssertLessThan(below, CGFloat(10 + lines * line - 60 + 4))
    }
  }

  private func wholeLines() throws -> Int? {
    var lines: Int?
    try withText(terms, css: "") { lines = Int($0.bounds.height) / self.line }
    return lines
  }

  /// A view above a certain height stays empty, so a very long text loses its last lines and not its first ones.
  func testAVeryLongTextDrawsItsFirstLines() throws {
    let long = Array(repeating: terms, count: 400).joined(separator: " ")
    try withText(long, css: "height: 20px;") { label in
      let view = try XCTUnwrap(label.overflowTextView)
      let highest = BakeTextOverflowPadding.highestView / CGFloat(label.textScale)
      XCTAssertLessThanOrEqual(view.bounds.height, highest)
      XCTAssertGreaterThan(view.bounds.height, highest - 2)
      XCTAssertEqual(try ink(label).map { $0 > 50 }, Array(repeating: true, count: 12))
    }
  }

  func testTheRoomBelowEndsAtTheHighestView() {
    func capped(_ bottom: CGFloat, box: CGFloat, top: CGFloat = 0) -> CGFloat {
      BakeTextOverflowPadding(left: 0, top: top, right: 0, bottom: bottom, forceOverlay: false)
        .cappedBelow(boxHeight: box, scale: 1).bottom
    }
    let highest = BakeTextOverflowPadding.highestView
    XCTAssertEqual(capped(100, box: 20), 100)
    XCTAssertEqual(capped(highest - 20, box: 20), highest - 20)
    XCTAssertEqual(capped(highest, box: 20), highest - 20)
    XCTAssertEqual(capped(highest, box: 20, top: 5), highest - 25)
    XCTAssertEqual(capped(3, box: highest + 1), 3)
  }
}
#endif
