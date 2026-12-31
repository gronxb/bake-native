#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreText
import UIKit
import XCTest

/// Each root draws with the fonts of its own bundle, also when another bundle gives a different file
/// the same family name (#564).
@MainActor
final class RootFontsTests: XCTestCase {

  /// What a user sees of the text: the box the core gave it, and its pixels.
  private struct Look: Equatable {
    let size: CGSize
    let pixels: Data
  }

  override func tearDown() async throws {
    BakeFontRegistry.setDefaultFamily(nil)
  }

  func testATextChangeAfterAnotherRootLoadedUsesTheRootsOwnFont() throws {
    let first = try bundle(font: FontFileFixtures.parity("Sans"))
    let second = try bundle(font: FontFileFixtures.geist("GeistMono-Regular"))
    let sansAlone = try changedAlone(first)
    let monoAlone = try changedAlone(second)
    XCTAssertNotEqual(sansAlone.size, monoAlone.size, "The two files must measure differently")
    XCTAssertNotEqual(sansAlone.pixels, monoAlone.pixels, "The two files must draw differently")

    let one = load(first)
    defer { one.destroy() }
    let two = load(second)
    defer { two.destroy() }
    one.sendEvent("change")
    let changed = try look(one)

    XCTAssertEqual(changed.size, sansAlone.size, "Root 1 measures with another font. Root 2's font gives \(monoAlone.size)")
    XCTAssertTrue(
      changed.pixels == sansAlone.pixels,
      "Root 1 draws with another font. The same pixels as with root 2's font: \(changed.pixels == monoAlone.pixels)"
    )
  }

  /// Two bundles with different files that have the same names inside, as two versions of one brand font.
  func testFilesWithEqualNamesInsideAreNotMixedUp() throws {
    let file = try FontFileFixtures.geist("GeistMono-Regular")
    // By the CSS name, and by the name inside the file.
    for css in ["Shared Face", "Geist Mono"] {
      let narrow = try bundle(font: file, css: css)
      let wide = try bundle(font: try FontFileFixtures.doubledWidths(file), css: css)
      let one = load(narrow)
      defer { one.destroy() }
      let two = load(wide)
      defer { two.destroy() }
      one.sendEvent("change")
      two.sendEvent("change")
      let first = try look(one), second = try look(two)
      XCTAssertGreaterThan(first.size.width, 1)
      XCTAssertEqual(second.size.width, first.size.width * 2, accuracy: 1, css)
      XCTAssertNotEqual(first.pixels, second.pixels, css)
    }
  }

  /// The name of a bundle's font means nothing in another root and in the app around it.
  func testAnotherRootAndTheHostAppDoNotSeeTheFonts() throws {
    let empty = try bundle(font: nil, css: "Geist Mono")
    let alone = try changedAlone(empty)
    let two = load(try bundle(font: try FontFileFixtures.geist("GeistMono-Regular"), css: "Geist Mono"))
    defer { two.destroy() }
    two.sendEvent("change")
    XCTAssertNotEqual(try look(two), alone, "The bundle's font must look different from the system's")
    XCTAssertEqual(try changedAlone(empty), alone, "A root without fonts uses the font of another root")
    XCTAssertNil(UIFont(name: "GeistMono-Regular", size: 12), "The host app can use a font of the bundle")
  }

  /// A font that the app registered itself is still found, also by a root with fonts of its own.
  func testAFontOfTheHostAppIsFound() throws {
    let data = try FontFileFixtures.geist("Geist-Bold")
    let font = try XCTUnwrap(CGDataProvider(data: data as CFData).flatMap { CGFont($0) })
    let page = try bundle(font: try FontFileFixtures.geist("GeistMono-Regular"), css: "Geist")
    let before = try changedAlone(page)
    XCTAssertTrue(CTFontManagerRegisterGraphicsFont(font, nil), "SETUP: the app cannot register the font")
    defer { CTFontManagerUnregisterGraphicsFont(font, nil) }
    XCTAssertNotEqual(try changedAlone(page), before)
  }

  func testClosingAndReloadingRootsLeavesTheOthersAlone() throws {
    let first = try bundle(font: try FontFileFixtures.parity("Sans"))
    let second = try bundle(font: try FontFileFixtures.geist("GeistMono-Regular"))
    let sans = try changedAlone(first), mono = try changedAlone(second)
    let one = load(first)
    defer { one.destroy() }
    load(second).destroy()
    one.sendEvent("change")
    XCTAssertEqual(try look(one), sans, "after another root was closed")

    let two = load(first)
    defer { two.destroy() }
    // As a restart by the dev server does it.
    two.resetDocument()
    two.loadBundle(at: second, initialSize: two.bounds.size, deferHermes: false)
    two.sendEvent("change")
    XCTAssertEqual(try look(two), mono, "another bundle in the same root")
    let three = load(first)
    defer { three.destroy() }
    three.sendEvent("change")
    XCTAssertEqual(try look(three), sans, "the first bundle again")
  }

  /// The same fallback name resolves to a different file in each root. A font absent from the list
  /// must not be used for missing characters, even when its file is in the bundle.
  func testTheDefaultFamilyComesFromTheRootsBundle() throws {
    let system = try changedAlone(try bundle(font: nil, css: "Missing Family"))
    BakeNativeRootView.setDefaultFontFamily("Geist Mono")
    let mono = try FontFileFixtures.geist("GeistMono-Regular"), hebrew = try FontFileFixtures.parity("Hebrew")
    let one = load(try bundle(font: mono, css: "Missing Family", others: ["hebrew.ttf": hebrew]))
    defer { one.destroy() }
    let two = load(try bundle(
      font: try FontFileFixtures.doubledWidths(mono), css: "Missing Family",
      others: ["hebrew.ttf": try FontFileFixtures.doubledWidths(hebrew)]
    ))
    defer { two.destroy() }
    one.sendEvent("change")
    two.sendEvent("change")
    XCTAssertEqual(try look(two).size.width, try look(one).size.width * 2, accuracy: 1)

    // A root without the file gets the system's font, until the app registers the font itself.
    XCTAssertNotEqual(try look(one), system, "The bundle's font must look different from the system's")
    XCTAssertEqual(try changedAlone(try bundle(font: nil, css: "Missing Family")), system)
    let font = try XCTUnwrap(CGDataProvider(data: mono as CFData).flatMap { CGFont($0) })
    XCTAssertTrue(CTFontManagerRegisterGraphicsFont(font, nil), "SETUP: the app cannot register the font")
    defer { CTFontManagerUnregisterGraphicsFont(font, nil) }
    XCTAssertEqual(try changedAlone(try bundle(font: nil, css: "Missing Family")).size, try look(one).size)

    let text = "\u{5D0}\u{5D1}\u{5D2}"
    func width(_ root: BakeNativeRootView) -> Double {
      FontFileFixtures.width(text, root.host.fonts.font(size: 40, weight: 400) as CTFont)
    }
    XCTAssertGreaterThan(width(one), 1)
    XCTAssertEqual(width(two), width(one), accuracy: 0.5, "an unnamed Hebrew font must not be used")
    let namedOne = try XCTUnwrap(one.font(family: "Bake Parity Hebrew", size: 40))
    let namedTwo = try XCTUnwrap(two.font(family: "Bake Parity Hebrew", size: 40))
    XCTAssertEqual(FontFileFixtures.width(text, namedTwo as CTFont),
                   FontFileFixtures.width(text, namedOne as CTFont) * 2, accuracy: 0.5)
    XCTAssertEqual(try changedAlone(try bundle(font: mono, css: "system-ui")), system)
  }

  /// An app may delete an old update while it runs. The next update is a folder of its own.
  func testTheNextUpdateKeepsItsDefaultFontWhenTheOldOneIsDeleted() throws {
    let system = try changedAlone(try bundle(font: nil, css: "Missing Family"))
    BakeNativeRootView.setDefaultFontFamily("Geist Mono")
    let mono = try FontFileFixtures.geist("GeistMono-Regular")
    let old = try bundle(font: mono, css: "Missing Family")
    let next = try bundle(font: try FontFileFixtures.doubledWidths(mono), css: "Missing Family")
    let oldAlone = try changedAlone(old), nextAlone = try changedAlone(next)
    XCTAssertNotEqual(oldAlone, system, "SETUP: the old default font looks like the system's")
    XCTAssertEqual(nextAlone.size.width, oldAlone.size.width * 2, accuracy: 1, "SETUP: the next default font is not twice as wide")

    let one = load(old)
    defer { one.destroy() }
    try FileManager.default.removeItem(at: old)
    let two = load(next)
    defer { two.destroy() }
    two.sendEvent("change")
    XCTAssertEqual(try look(two), nextAlone)
    // The root that is still open keeps the font it loaded.
    one.sendEvent("change")
    XCTAssertEqual(try look(one), oldAlone)
  }

  /// What happens today: `:root` has `font-family: Times`, as in Chromium, so the default family is not asked.
  func testTextWithoutAFontFamilyIsTimesAlsoWithADefaultFamily() throws {
    BakeNativeRootView.setDefaultFontFamily("Geist Mono")
    let mono = try FontFileFixtures.geist("GeistMono-Regular")
    let none = try changedAlone(try bundle(font: mono, css: nil))
    XCTAssertEqual(none, try changedAlone(try bundle(font: mono, css: "Times")))
    XCTAssertNotEqual(none, try changedAlone(try bundle(font: mono, css: "system-ui")))
  }

  /// UIKit draws these itself, so they get the font and not its name.
  func testFieldsAndHeadersUseTheRootsFonts() throws {
    BakeNativeRootView.setDefaultFontFamily("Geist Mono")
    let mono = try FontFileFixtures.geist("GeistMono-Regular")
    let one = load(try bundle(font: mono)), two = load(try bundle(font: try FontFileFixtures.doubledWidths(mono)))
    defer {
      one.destroy()
      two.destroy()
    }
    var meta = bake_text_meta()
    meta.font_size = 20
    meta.weight = 400
    func widths(_ root: BakeNativeRootView) throws -> [String: CGFloat] {
      let unbounded = CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude)
      let field = try XCTUnwrap(root.host.createView(kind: BAKE_VIEW_KIND_INPUT) as? BakeTextInput)
      field.applyTextStyle(meta)
      field.text = "WiWiWi"
      let area = try XCTUnwrap(root.host.createView(kind: BAKE_VIEW_KIND_TEXTAREA) as? BakeTextArea)
      area.frame = CGRect(x: 0, y: 0, width: 1_000, height: 100)
      area.applyTextStyle(meta)
      area.text = "WiWiWi"
      let header = try XCTUnwrap(root.host.createView(kind: BAKE_VIEW_KIND_HEADER) as? BakeHeaderView)
      header.applyPayload(#"{"title":"WiWiWi","subtitle":"WiWiWi"}"#)
      let labels = header.subviews.compactMap { ($0 as? UILabel)?.intrinsicContentSize.width }
      XCTAssertEqual(labels.count, 2)
      return [
        "field": field.sizeThatFits(unbounded).width,
        "area": area.layoutManager.usedRect(for: area.textContainer).width,
        "title": labels[0],
        "subtitle": labels[1],
      ]
    }
    let narrow = try widths(one), wide = try widths(two)
    for (name, width) in narrow {
      XCTAssertGreaterThan(width, 1, name)
      XCTAssertEqual(try XCTUnwrap(wide[name]), width * 2, accuracy: 3, name)
    }
  }

  func testSwiftUITextUsesTheRootsFonts() throws {
    let mono = try FontFileFixtures.geist("GeistMono-Regular")
    let one = load(try bundle(font: mono)), two = load(try bundle(font: try FontFileFixtures.doubledWidths(mono)))
    defer {
      one.destroy()
      two.destroy()
    }
    // By the name inside the file, and by the name of the CSS rule.
    for family in ["Geist Mono", "Shared Face"] {
      let font: SUIValue = .object(["$type": .string("font"), "family": .string(family), "size": .number(20)])
      let text = SUINode(id: 2, kind: "text", props: ["modifiers": .array([font])], text: "WiWiWi")
      let host = SUINode(id: 1, kind: "host", children: [text])
      let narrow = SUIMeasure.size(of: host, width: nil, fonts: one.host.fonts).width
      let wide = SUIMeasure.size(of: host, width: nil, fonts: two.host.fonts).width
      XCTAssertGreaterThan(narrow, 1, family)
      XCTAssertEqual(wide, narrow * 2, accuracy: 2, family)
    }
  }

  /// The changed text of a bundle whose root is the only one.
  private func changedAlone(_ bundle: URL) throws -> Look {
    let root = load(bundle)
    defer { root.destroy() }
    root.sendEvent("change")
    return try look(root)
  }

  private func load(_ bundle: URL) -> BakeNativeRootView {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 300))
    root.loadBundle(at: bundle, initialSize: root.bounds.size, deferHermes: false)
    return root
  }

  private func look(_ root: BakeNativeRootView) throws -> Look {
    let label = try XCTUnwrap(texts(in: root).first, "The bundle showed no text")
    XCTAssertEqual(label.rawText, "WiWiWi", "The text did not change")
    let format = UIGraphicsImageRendererFormat()
    format.scale = 2
    let renderer = UIGraphicsImageRenderer(size: label.bounds.size, format: format)
    let pixels = renderer.pngData { _ in label.drawText(in: label.bounds) }
    XCTAssertNotEqual(pixels, renderer.pngData { _ in }, "The text drew nothing")
    return Look(size: label.bounds.size, pixels: pixels)
  }

  private func texts(in view: UIView) -> [BakeText] {
    view.subviews.flatMap { sub in (sub as? BakeText).map { [$0] } ?? texts(in: sub) }
  }

  /// A bundle directory as `bake build` writes it, without a baked frame.
  /// `css` is the family the text names: "Shared Face" is declared for `font`, any other name is not. `nil`: no `font-family` at all.
  private func bundle(font: Data?, css family: String? = "Shared Face", others: [String: Data] = [:]) throws -> URL {
    let files = FileManager.default
    let dir = files.temporaryDirectory.appendingPathComponent("bn-root-fonts-\(UUID().uuidString)")
    let fonts = dir.appendingPathComponent("fonts")
    try files.createDirectory(at: fonts, withIntermediateDirectories: true)
    addTeardownBlock {
      // A test can delete its bundle itself.
      if FileManager.default.fileExists(atPath: dir.path) { try FileManager.default.removeItem(at: dir) }
    }
    try font?.write(to: fonts.appendingPathComponent("face.ttf"))
    for (name, data) in others { try data.write(to: fonts.appendingPathComponent(name)) }
    let manifest = font == nil ? "{}" : """
      {"fonts":[{"family":"Shared Face","weight":"400","style":"normal","css":"","sources":[{"url":"fonts/face.ttf"}]}]}
    """
    // The page is a block, where a text is as wide as the page. In the row its width is the width of its letters.
    let css = """
      .row { display: flex; flex-direction: row; align-items: flex-start; }
      .text { \(family.map { "font-family: \($0 == "system-ui" ? $0 : "\"\($0)\"");" } ?? "") font-size: 40px; }
    """
    let js = """
      const text = __bn.create(1);
      __bn.className(text, "text");
      __bn.text(text, "before");
      const row = __bn.create(0);
      __bn.className(row, "row");
      __bn.insert(row, text, null);
      __bn.insert(__bn.root(), row, null);
      globalThis.__bnHostListeners["change"] = [() => {
        __bn.text(text, "WiWiWi");
        __bn.commit();
      }];
      __bn.commit();
    """
    for (name, content) in [("manifest.json", manifest), ("app.css", css), ("app.js", js)] {
      try content.write(to: dir.appendingPathComponent(name), atomically: true, encoding: .utf8)
    }
    return dir
  }
}
#endif
