#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreText
import UIKit
import XCTest

/// A text field draws its value and its placeholder with the fonts of `font-family`, as a text does (#458). The expected
/// width is the one of the attributed string that `BakeText` draws for the same list. The Korean font of the test has a
/// larger em, so its characters are narrower than those of every other font. It has 한, 국 and 규 and no other syllable.
@MainActor
final class TextFieldFontTests: XCTestCase {
  private static let repository = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
  private static let fonts = repository.appendingPathComponent("native/rust/crates/bake-text/corpus/fonts")
  private static let mixed = "HI 국규"
  private let size: CGFloat = 40
  private var folder: URL!
  private var before: BakeBundleFonts!
  private var pages: [Page] = []

  override func setUp() async throws {
    folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    before = BakeBundleFonts.current
    BakeBundleFonts.use(BakeBundleFonts(rules: [try rule("Latin", latin, 0), try rule("Korean", korean(), 1)]))
  }

  override func tearDown() async throws {
    pages.forEach { $0.close() }
    pages = []
    BakeBundleFonts.use(before)
    try FileManager.default.removeItem(at: folder)
  }

  private var latin: URL { Self.fonts.appendingPathComponent("face/BakeFace-Regular.ttf") }

  /// The Korean font with 4096 units in its em.
  private func korean() throws -> URL {
    var bytes = [UInt8](try Data(contentsOf: Self.fonts.appendingPathComponent("BakeCorpusSans-Regular.ttf")))
    let tables = Int(bytes[4]) << 8 | Int(bytes[5])
    let head = try XCTUnwrap((0..<tables).map { 12 + 16 * $0 }.first { bytes[$0..<($0 + 4)].elementsEqual("head".utf8) })
    let offset = bytes[(head + 8)..<(head + 12)].reduce(0) { $0 << 8 | Int($1) }
    bytes[offset + 18] = 0x10
    bytes[offset + 19] = 0
    let file = folder.appendingPathComponent("korean.ttf")
    try Data(bytes).write(to: file)
    return file
  }

  private func rule(
    _ family: String, _ file: URL, _ order: Int, _ ranges: [ClosedRange<UInt32>] = []
  ) throws -> BakeFontFaceRule {
    BakeFontFaceRule(
      family: family, familyLower: family.lowercased(), weightMin: 400, weightMax: 400, italic: false,
      unicodeRanges: ranges, fileURL: file, isVariable: false, order: order
    )
  }

  private struct Field {
    let name: String
    let view: UIView & UITextInput
    let node: OpaquePointer
  }

  /// A document with an input and a text area. They ask for the fonts of the box around them, as many style sheets do:
  /// without `inherit` a field has a font of its own, as in a browser; here it is `system-ui`.
  @MainActor
  private final class Page {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 400, height: 200))
    private let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 400, height: 300))
    private let doc: OpaquePointer
    private(set) var fields: [Field] = []

    init(_ families: String, css extra: String = "") throws {
      doc = try XCTUnwrap(root.core)
      root.ignoresSafeArea = true
      window.addSubview(root)
      window.makeKeyAndVisible()
      try load("page", """
        .field { width: 400px; height: 80px; flex-shrink: 0; font-family: inherit; font-size: 40px; color: #000;
          border-width: 0; padding: 0; background-color: transparent; \(extra) }
        .field::placeholder { color: #000 }
        """)
      let box = try add(0, "box", to: XCTUnwrap(bake_native_doc_root(doc)))
      let nodes = try [add(5, "field", to: box), add(5, "field", to: box)]
      set("multiline", "true", on: nodes[1])
      try use(families)
      for (name, node) in zip(["input", "textarea"], nodes) {
        let view = bakeMountedView(try XCTUnwrap(bake_native_node_view(node)))
        fields.append(Field(name: name, view: try XCTUnwrap(view as? UIView & UITextInput), node: node))
      }
    }

    func use(_ families: String) throws {
      try load("fonts", ".box { font-family: \(families) }")
      commit()
    }

    /// Sets the value or the placeholder of both fields; nil removes it.
    func set(_ name: String, _ value: String?) {
      for field in fields { set(name, value, on: field.node) }
      commit()
    }

    func commit() {
      _ = bake_native_doc_commit(doc, 400, 200)
      root.host.applyEffects(doc: root.doc)
    }

    func close() {
      root.destroy()
      window.isHidden = true
    }

    private func load(_ key: String, _ css: String) throws {
      XCTAssertEqual(bake_native_doc_set_stylesheet(doc, key, key.utf8.count, css, css.utf8.count), 0)
    }

    /// JS sends the placeholder also in the payload of the field, and leaves it out there once the app removed it.
    func setPlaceholder(_ text: String?) throws {
      let payload = String(decoding: try JSONEncoder().encode(text.map { ["placeholder": $0] } ?? [:]), as: UTF8.self)
      for field in fields {
        (field.view as? BakeTextInput)?.applyPayload(payload)
        (field.view as? BakeTextArea)?.applyPayload(payload)
      }
      set("placeholder", text)
    }

    private func set(_ name: String, _ value: String?, on node: OpaquePointer) {
      bake_native_node_set_attr(node, name, name.utf8.count, value, value?.utf8.count ?? 0)
    }

    private func add(_ tag: UInt32, _ name: String, to parent: OpaquePointer) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, tag))
      set("class", name, on: node)
      bake_native_node_insert(parent, node, nil)
      return node
    }
  }

  private func open(_ families: String, css: String = "") throws -> Page {
    let page = try Page(families, css: css)
    pages.append(page)
    return page
  }

  /// From the first to the last column with ink, pt. A border or a background of the view would count as ink too.
  private func inkWidth(_ view: UIView) -> CGFloat {
    view.setNeedsLayout()
    view.layoutIfNeeded()
    return inkWidth(view.bounds.size) { view.layer.render(in: $0) }
  }

  private func inkWidth(_ size: CGSize, _ draw: (CGContext) -> Void) -> CGFloat {
    let scale: CGFloat = 2
    let width = Int(size.width * scale), height = Int(size.height * scale)
    var pixels = [UInt8](repeating: 0, count: width * height * 4)
    pixels.withUnsafeMutableBytes { bytes in
      let context = CGContext(
        data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      )!
      context.translateBy(x: 0, y: CGFloat(height))
      context.scaleBy(x: scale, y: -scale)
      UIGraphicsPushContext(context)
      draw(context)
      UIGraphicsPopContext()
    }
    let columns = (0..<width).filter { x in (0..<height).contains { pixels[($0 * width + x) * 4 + 3] > 64 } }
    guard let first = columns.first, let last = columns.last else { return 0 }
    return CGFloat(last - first + 1) / scale
  }

  private func textWidth(_ families: String, _ text: String, italic: Bool = false) throws -> CGFloat {
    let fallback = bakeFont(size: size, weight: 400, italic: italic)
    let string = BakeBundleFonts.current.buildAttributedString(
      text: text, familiesCSV: families, size: size, weight: 400, italic: italic, synthesis: bakeFontSynthesisAll,
      fallbackFont: fallback as CTFont
    )?.attributed ?? NSMutableAttributedString(string: text, attributes: [.font: fallback])
    return inkWidth(CGSize(width: 400, height: 80)) { _ in string.draw(at: .zero) }
  }

  private func assertDrawnAsText(
    _ what: String, _ families: String, _ text: String, _ field: UIView, line: UInt = #line
  ) throws {
    XCTAssertEqual(inkWidth(field), try textWidth(families, text), accuracy: 1, what, line: line)
  }

  /// The control of the tests below: another font gives another width.
  func testTheFontsAreToldApart() throws {
    let own = try textWidth("Latin, Korean", Self.mixed)
    for other in ["Latin", "Korean", "system-ui"] {
      XCTAssertGreaterThan(abs(own - (try textWidth(other, Self.mixed))), 3, other)
    }
  }

  func testTheValueAndThePlaceholderTakeTheFontsOfTheList() throws {
    for name in ["value", "placeholder"] {
      let page = try open("Latin, Korean")
      for text in ["HI", "국규", Self.mixed, "국 HI 규"] {
        page.set(name, text)
        for field in page.fields {
          try assertDrawnAsText("\(field.name) \(name) \(text)", "Latin, Korean", text, field.view)
        }
      }
    }
  }

  /// A removed placeholder is gone, and with it the name it gave the field. The font is the one of the system, so nothing
  /// here depends on the list.
  func testThePlaceholderIsTheOneTheAppHasNow() throws {
    for css in ["", "line-height: 50px"] {
      let page = try open("system-ui", css: css)
      for (step, placeholder, value, drawn) in [
        ("set", "HI HI", "", "HI HI"), ("changed", "H", "", "H"), ("removed", nil, "", ""), ("set again", "HI", "", "HI"),
        ("behind a value", "HI", "HHHH", "HHHH"), ("removed behind a value", nil, "HHHH", "HHHH"),
        ("the value cleared", nil, "", ""),
      ] as [(String, String?, String, String)] {
        page.set("value", value)
        try page.setPlaceholder(placeholder)
        for field in page.fields {
          let what = "\(field.name) \(step) \(css)"
          try assertDrawnAsText(what, "system-ui", drawn, field.view)
          XCTAssertEqual(field.view.accessibilityLabel ?? "", placeholder ?? "", what)
        }
      }
    }
  }

  /// The file of the first font has no Korean characters. UIKit draws a field in one font, and CoreText ignores a character
  /// set on a font or on its fallbacks (`kCTFontCharacterSetAttribute`), so a field would also draw the characters outside
  /// `unicode-range` that the file has. `testATextDrawsOnlyItsUnicodeRange` has the rule without this limit.
  func testACharacterTheFirstFileLacksTakesTheNextFont() throws {
    BakeBundleFonts.use(BakeBundleFonts(rules: [try rule("Wide", latin, 0, [0x0...0x24F]), try rule("Korean", korean(), 1)]))
    for name in ["value", "placeholder"] {
      let page = try open("Wide, Korean")
      page.set(name, Self.mixed)
      for field in page.fields {
        try assertDrawnAsText("\(field.name) \(name)", "Wide, Korean", Self.mixed, field.view)
      }
    }
  }

  /// `unicode-range` keeps a character of a text from a font that has it. The Korean font has narrower characters.
  func testATextDrawsOnlyItsUnicodeRange() throws {
    let wide = Self.fonts.appendingPathComponent("BakeCorpusSans-Regular.ttf")
    let text = "국규국규"
    BakeBundleFonts.use(BakeBundleFonts(rules: [
      try rule("Ranged", wide, 0, [0x0...0x24F]), try rule("Whole", wide, 1), try rule("Korean", korean(), 2),
    ]))
    let korean = try textWidth("Korean", text)
    XCTAssertGreaterThan((try textWidth("Whole, Korean", text)) - korean, 3, "SETUP: the file has the characters")
    XCTAssertEqual(try textWidth("Ranged, Korean", text), korean, accuracy: 1)
  }

  /// Neither font has an italic file, so both are drawn slanted.
  func testBothFontsAreSlanted() throws {
    let page = try open("Latin, Korean", css: "font-style: italic")
    // The last character decides the width: its top moves to the right.
    for text in ["H국", "국H"] {
      let slanted = try textWidth("Latin, Korean", text, italic: true)
      let slant = slanted - (try textWidth("Latin, Korean", text))
      print("slant of \(text): \(slant) pt wider")
      XCTAssertGreaterThan(slant, 1, "SETUP: the slant of \(text) is \(slant) pt, more than the accuracy below")
      page.set("value", text)
      for field in page.fields { XCTAssertEqual(inkWidth(field.view), slanted, accuracy: 1, "\(field.name) \(text)") }
    }
  }

  func testAnotherFamilyIsUsedAtOnce() throws {
    for name in ["value", "placeholder"] {
      let page = try open("Latin")
      page.set(name, Self.mixed)
      for families in ["Latin, Korean", "Korean", "Latin, Korean", "system-ui", "Latin"] {
        try page.use(families)
        for field in page.fields {
          try assertDrawnAsText("\(field.name) \(name) in \(families)", families, Self.mixed, field.view)
        }
      }
    }
  }

  func testTypingKeepsEachCharacterInItsFont() throws {
    for field in try open("Latin, Korean").fields {
      XCTAssertTrue(field.view.becomeFirstResponder())
      var typed = ""
      for key in ["H", "국", "규", "I", " ", "국"] {
        field.view.insertText(key)
        typed += key
      }
      field.view.resignFirstResponder()
      try assertDrawnAsText("\(field.name) \(typed)", "Latin, Korean", typed, field.view)
    }
  }

  /// 한 in its steps, back and again. The test font has 한 but not ㅎ and 하, so the font changes inside the syllable.
  /// The page commits after each step, as an app does that keeps the value.
  func testAnOpenSyllableStaysOpenWhenItsFontChanges() throws {
    let page = try open("Latin, Korean")
    for field in page.fields {
      let view = field.view
      XCTAssertTrue(view.becomeFirstResponder())
      view.insertText("HI ")
      for step in ["ㅎ", "하", "한", "하", "ㅎ", "하", "한"] {
        view.setMarkedText(step, selectedRange: NSRange(location: 1, length: 0))
        page.commit()
        let marked = try XCTUnwrap(view.markedTextRange, "\(field.name): \(step) is open")
        XCTAssertEqual(view.text(in: marked), step, field.name)
        XCTAssertEqual(value(of: view), "HI " + step, field.name)
      }
      view.unmarkText()
      XCTAssertEqual(value(of: view), "HI 한", field.name)
      view.resignFirstResponder()
      try assertDrawnAsText(field.name, "Latin, Korean", "HI 한", view)
    }
  }

  /// Another list while a syllable is open: the syllable stays open and is drawn in the new font after it ends.
  func testAnotherFamilyDoesNotEndAnOpenSyllable() throws {
    let page = try open("Latin")
    for field in page.fields {
      let view = field.view
      try page.use("Latin")
      XCTAssertTrue(view.becomeFirstResponder())
      view.insertText("HI ")
      view.setMarkedText("한", selectedRange: NSRange(location: 1, length: 0))
      try page.use("Latin, Korean")
      let marked = try XCTUnwrap(view.markedTextRange, "\(field.name): the syllable is open")
      XCTAssertEqual(view.text(in: marked), "한", field.name)
      view.unmarkText()
      view.resignFirstResponder()
      try assertDrawnAsText(field.name, "Latin, Korean", "HI 한", view)
    }
  }

  private func value(of field: UIView) -> String? { (field as? BakeTextInput)?.text ?? (field as? BakeTextArea)?.text }

  /// The lines have the height of the first font, whatever fonts are in them, as in a text.
  func testASecondFontDoesNotMoveTheLines() throws {
    for css in ["", "line-height: 50px"] {
      let tops = try ["HI\nH\nHI", "HI\n국\nH국"].map { text in
        let page = try open("Latin, Korean", css: css)
        page.set("value", text)
        let area = page.fields[1].view
        return try [0, 3, 5].map { offset in
          area.caretRect(for: try XCTUnwrap(area.position(from: area.beginningOfDocument, offset: offset))).minY
        }
      }
      for (latin, mixed) in zip(tops[0], tops[1]) { XCTAssertEqual(latin, mixed, accuracy: 0.5, css) }
    }
  }
}
#endif
