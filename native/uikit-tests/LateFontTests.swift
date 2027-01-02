#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreText
import UIKit
import XCTest

/// The app registers a font with CoreText after a page that names it is on screen. CoreText tells of it a moment later, and
/// then the page must look as one that is opened now, whatever else changed since.
@MainActor
final class LateFontTests: XCTestCase {
  private static let family = "Bake Parity Arabic"

  private enum Scene: String, CaseIterable { case one, words, joined, bold }

  private enum Change: String, CaseIterable { case nothing, sheet, height, insets }

  private struct Look: Equatable {
    var boxes: [String] = []
    var fonts: [String] = []
    var colors: [String] = []
    var drawn: [Data] = []
    var screen = Data()
  }

  func testAPageLooksAsANewOneAfterALateFont() throws {
    let font = try XCTUnwrap(CGDataProvider(data: try FontFileFixtures.parity("Arabic") as CFData).flatMap { CGFont($0) })
    XCTAssertTrue(UIFont.fontNames(forFamilyName: Self.family).isEmpty, "SETUP: registered before the test")

    let narrow = try width(of: .one)
    XCTAssertTrue(CTFontManagerRegisterGraphicsFont(font, nil), "SETUP: the app cannot register the font")
    let wide = try width(of: .one)
    CTFontManagerUnregisterGraphicsFont(font, nil)
    Self.waitForCoreText()
    print("LATE FONT width \(narrow) then \(wide)")
    XCTAssertGreaterThan(abs(wide - narrow), 1, "SETUP: both fonts give the same width")

    for scene in Scene.allCases {
      for change in Change.allCases {
        let page = try Page(scene)
        defer { page.close() }
        let old = try page.look()
        XCTAssertTrue(CTFontManagerRegisterGraphicsFont(font, nil), "SETUP: the app cannot register the font")
        defer {
          CTFontManagerUnregisterGraphicsFont(font, nil)
          Self.waitForCoreText()
        }
        let fresh = try Page(scene, as: change)
        defer { fresh.close() }
        let new = try fresh.look()
        XCTAssertNotEqual(old, new, "SETUP: \(scene) looks the same in both fonts")

        func report(_ when: String, _ now: Look) {
          func word<T: Equatable>(_ part: KeyPath<Look, T>) -> String {
            if old[keyPath: part] == new[keyPath: part] { return now[keyPath: part] == new[keyPath: part] ? "same" : "OTHER" }
            return now[keyPath: part] == new[keyPath: part] ? "new" : now[keyPath: part] == old[keyPath: part] ? "OLD" : "OTHER"
          }
          print("LATE FONT \(scene) \(change) \(when): box \(word(\.boxes)) font \(word(\.fonts)) color \(word(\.colors))",
                "drawn \(word(\.drawn)) screen \(word(\.screen))")
        }
        // A limit: until CoreText tells of the font, the page keeps the old one.
        page.apply(change)
        report("before the notice", try page.look())
        let shapes = page.shapes
        Self.waitForCoreText()
        // The root was laid out for its own size and insets, and the page here has others.
        page.apply(change)
        let now = try page.look()

        report("after it", now)
        print("LATE FONT   \(page.shapes - shapes) texts shaped, \(now.boxes) \(now.fonts), new page \(new.boxes) \(new.fonts)")
        XCTAssertTrue(now == new, "\(scene) after \(change) and the notice is not as a page that is opened now")
      }
    }
  }

  /// CoreText tells of a font in the next turns of the main thread.
  static func waitForCoreText() {
    RunLoop.main.run(until: Date().addingTimeInterval(0.1))
  }

  /// What CoreText tells the app of its own registration, and when.
  func testWhatCoreTextTells() throws {
    let font = try XCTUnwrap(CGDataProvider(data: try FontFileFixtures.parity("Arabic") as CFData).flatMap { CGFont($0) })
    final class Count: @unchecked Sendable { var all = 0, main = 0 }
    let count = Count()
    let name = Notification.Name(kCTFontManagerRegisteredFontsChangedNotification as String)
    let observer = NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { _ in
      count.all += 1
      if Thread.isMainThread { count.main += 1 }
    }
    defer { NotificationCenter.default.removeObserver(observer) }
    func report(_ step: String) {
      let now = count.all
      RunLoop.main.run(until: Date().addingTimeInterval(0.2))
      print("LATE FONT told after \(step): \(now) at once, \(count.all) later, \(count.main) on the main thread")
      (count.all, count.main) = (0, 0)
    }
    _ = UIFont(name: "Times New Roman", size: 12)
    report("a font of the system")
    XCTAssertTrue(CTFontManagerRegisterGraphicsFont(font, nil))
    report("register")
    CTFontManagerUnregisterGraphicsFont(font, nil)
    report("unregister")
  }

  private func width(of scene: Scene) throws -> CGFloat {
    let page = try Page(scene)
    defer { page.close() }
    return try XCTUnwrap(page.labels.first).bounds.width
  }

  /// A root in a window, with one scene.
  @MainActor
  private final class Page {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 480))
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 480))
    private let doc: OpaquePointer
    private var height: Float = 480

    /// `as`: with the change from the start.
    init(_ scene: Scene, as change: Change = .nothing) throws {
      doc = try XCTUnwrap(root.core)
      window.addSubview(root)
      window.isHidden = false
      let fonts = "font-family: \"\(LateFontTests.family)\", \"Times New Roman\"; font-size: 40px"
      let css = """
        body { margin: 0 }
        .row { display: flex; align-items: flex-start }
        .t { \(fonts) }
        .part { color: red }
        .bold { font-weight: 700 }
        .high { height: 10vh }
        .safe { height: env(safe-area-inset-top) }
        """
      XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
      let body = bake_native_doc_root(doc)
      _ = try node(0, "high", in: body)
      _ = try node(0, "safe", in: body)
      let row = try node(0, "row", in: body)
      switch scene {
      case .one: _ = try node(1, "t", "مرحبا", in: row)
      case .words: try paragraph("مرحبا ", "part", "بكم", in: row)
      case .joined: try paragraph("مرح", "part", "با", in: row)
      case .bold: try paragraph("مرحبا ", "bold", "بكم", in: row)
      }
      set(change)
      commit()
    }

    func close() {
      root.destroy()
      window.isHidden = true
    }

    func apply(_ change: Change) {
      set(change)
      commit()
    }

    private func set(_ change: Change) {
      switch change {
      case .nothing: break
      case .sheet:
        let css = ".zzz { color: red }"
        XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "late", 4, css, css.utf8.count), 0)
      case .height: height = 400
      case .insets: bake_native_doc_set_root_insets(doc, 20, 0, 0, 0)
      }
    }

    private func commit() {
      _ = bake_native_doc_commit(doc, 390, height)
      window.layoutIfNeeded()
      CATransaction.flush()
    }

    @discardableResult
    private func node(_ kind: UInt32, _ name: String?, _ text: String? = nil, in parent: OpaquePointer?) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, kind))
      if let name { bake_native_node_set_attr(node, "class", 5, name, name.utf8.count) }
      else { bake_native_node_set_attr(node, "data-bake-text", 14, "1", 1) }
      if let text { bake_native_node_set_text(node, text, text.utf8.count) }
      bake_native_node_insert(parent, node, nil)
      return node
    }

    private func paragraph(_ first: String, _ name: String, _ second: String, in parent: OpaquePointer) throws {
      let outer = try node(1, "t", in: parent)
      try node(1, nil, first, in: outer)
      try node(1, name, second, in: outer)
    }

    var labels: [BakeText] { texts(in: root).filter { !$0.rawText.isEmpty } }
    /// The texts that CoreText shaped for this root.
    var shapes: Int { root.host.fonts.current.lines.shapeCount }

    private func texts(in view: UIView) -> [BakeText] {
      view.subviews.flatMap { sub in (sub as? BakeText).map { [$0] } ?? texts(in: sub) }
    }

    func look() throws -> Look {
      var look = Look()
      let format = UIGraphicsImageRendererFormat()
      format.scale = 2
      XCTAssertFalse(labels.isEmpty, "SETUP: no text on the page")
      for label in labels {
        look.boxes.append("\(label.convert(label.bounds, to: root))")
        // A text of one piece finds its font when it draws.
        if let value = label.attributedText, value.length > 0 {
          value.enumerateAttribute(.font, in: NSRange(location: 0, length: value.length)) { font, _, _ in
            look.fonts.append((font as? UIFont)?.fontName ?? "none")
          }
        }
        look.colors.append("\(label.textColor.map { "\($0)" } ?? "none")")
        let renderer = UIGraphicsImageRenderer(size: label.bounds.size, format: format)
        let pixels = renderer.pngData { _ in label.drawText(in: label.bounds) }
        XCTAssertNotEqual(pixels, renderer.pngData { _ in }, "SETUP: the text drew nothing")
        look.drawn.append(pixels)
      }
      // What the layers hold, so a view that was not asked to draw again shows here.
      look.screen = UIGraphicsImageRenderer(size: root.bounds.size, format: format).pngData { root.layer.render(in: $0.cgContext) }
      return look
    }
  }
}

// Only for a run on a keep/ branch: why the picture of `one` changes with time, and who shapes the texts after the first screen.
// Each line starts with DIAG. Nothing here passes or fails.
extension LateFontTests {
  private struct Ink {
    var alpha: [UInt8] = [], rgb: [UInt8] = [], wide = 0, high = 0
    /// Number of inked pixels, their box, and how dark they are.
    var words: String {
      var n = 0, sum = 0, most = 0, x0 = wide, x1 = -1, y0 = high, y1 = -1
      for y in 0..<high { for x in 0..<wide where alpha[y * wide + x] > 0 {
        n += 1; sum += Int(alpha[y * wide + x]); most = max(most, Int(rgb[y * wide + x])); x0 = min(x0, x); x1 = max(x1, x); y0 = min(y0, y); y1 = max(y1, y)
      } }
      return "\(n) px x \(x0)-\(x1) y \(y0)-\(y1) alpha \(sum) lightest \(most) of \(wide)x\(high)"
    }
    func off(_ b: Ink, _ dx: Int, _ dy: Int) -> Int {
      guard wide == b.wide, high == b.high else { return -1 }
      var n = 0
      for y in 0..<high { for x in 0..<wide {
        let (u, v) = (x + dx, y + dy)
        let other = u >= 0 && u < wide && v >= 0 && v < high ? b.alpha[v * wide + u] : 0
        if abs(Int(alpha[y * wide + x]) - Int(other)) > 2 { n += 1 }
      } }
      return n
    }
    /// The move of up to 6 pixels after which the fewest pixels differ.
    func against(_ b: Ink) -> String {
      var best = (off(b, 0, 0), 0, 0); let here = best.0
      if here > 0 { for dy in -6...6 { for dx in -6...6 { let n = off(b, dx, dy); if n < best.0 { best = (n, dx, dy) } } } }
      return "\(here) px differ, \(best.0) after a move of \(best.1),\(best.2)"
    }
  }

  private func ink(_ size: CGSize, _ draw: (CGContext) -> Void) -> Ink {
    let w = Int((size.width * 2).rounded(.up)), h = Int((size.height * 2).rounded(.up))
    let format = UIGraphicsImageRendererFormat()
    format.scale = 2
    let image = UIGraphicsImageRenderer(size: size, format: format).image { draw($0.cgContext) }.cgImage!
    var bytes = [UInt8](repeating: 0, count: w * h * 4)
    bytes.withUnsafeMutableBytes { to in
      CGContext(data: to.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
    }
    var all = Ink(wide: w, high: h)
    all.alpha = stride(from: 3, to: bytes.count, by: 4).map { bytes[$0] }
    all.rgb = stride(from: 0, to: bytes.count, by: 4).map { max(bytes[$0], bytes[$0 + 1], bytes[$0 + 2]) }
    return all
  }

  /// All that `drawCoreText` reads, a name for each.
  private func inputs(_ page: Page) -> [(String, String)] {
    let label = page.labels[0], font = label.font!, scale = label.textScale
    var all: [(String, String)] = [
      ("text scale", "\(scale)"), ("host scale", "\(page.root.host.textScale)"), ("screen of the window", "\(page.window.screen.scale)"),
      ("main screen", "\(UIScreen.main.scale)"), ("scene", "\(page.window.windowScene != nil)"), ("view scale", "\(label.contentScaleFactor)"),
      ("bounds", "\(label.bounds)"), ("insets", "\(label.contentInsets)"), ("alignment", "\(label.textAlignment.rawValue)"),
      ("semantic", "\(label.semanticContentAttribute.rawValue) \(label.effectiveUserInterfaceLayoutDirection.rawValue)"),
      ("color", "\(label.resolvedTextColor)"), ("font", "\(font.fontName) \(font.pointSize) \(font.lineHeight)"), ("names", label.customFontFamilyCSV),
      ("family", label.resolvedFontFamily ?? "none"), ("overlay", "\(label.overflowTextView?.frame as CGRect?)"), ("inline", "\(label.hasInlinePaint)"),
      ("styled", "\(label.hasStyledRuns)"), ("plain", "\(label.lastWasPlainText)"), ("cut", label.clampedPrefix ?? "none"),
      ("meta", label.lastMeta.map { "\($0)" } ?? "none"), ("traits", "\(label.traitCollection.userInterfaceStyle.rawValue) \(label.traitCollection.preferredContentSizeCategory.rawValue)"),
    ]
    if let meta = label.lastMeta {
      let built = label.makeCoreTextAttributedString(label.rawText, meta: meta, fallbackFont: font, baseAttrs: [.font: font])
      let line = label.fonts.current.lines.paragraph(built.attr, scale: scale).line
      let m = BakeTextMeasure.metrics(built.primaryFont, scale: scale)
      all.append(("custom", "\(built.isCustom) \(CTFontCopyPostScriptName(built.primaryFont)) ascent \(m.ascent) descent \(m.descent) line \(m.normalLineHeight)"))
      all.append(("line width", "\(CTLineGetTypographicBounds(line, nil, nil, nil))"))
      for (i, run) in ((CTLineGetGlyphRuns(line) as? [CTRun]) ?? []).enumerated() {
        let n = CTRunGetGlyphCount(run)
        var glyphs = [CGGlyph](repeating: 0, count: n), at = [CGPoint](repeating: .zero, count: n)
        CTRunGetGlyphs(run, CFRange(location: 0, length: n), &glyphs)
        CTRunGetPositions(run, CFRange(location: 0, length: n), &at)
        let own = (CTRunGetAttributes(run) as NSDictionary)[kCTFontAttributeName as String].map { CTFontCopyPostScriptName($0 as! CTFont) as String } ?? "no font"
        all.append(("run \(i)", "\(own) \(glyphs) \(at.map { "\($0.x),\($0.y)" })"))
      }
    }
    return all
  }

  private func own(_ page: Page) -> Ink { let label = page.labels[0]; return ink(label.bounds.size) { _ in label.drawText(in: label.bounds) } }

  /// The line alone, at a fixed place: nothing of the label.
  private func bare(_ page: Page) -> Ink {
    let label = page.labels[0], font = label.font!
    let built = label.makeCoreTextAttributedString(label.rawText, meta: label.lastMeta!, fallbackFont: font, baseAttrs: [.font: font])
    let line = CTLineCreateWithAttributedString(built.attr)
    return ink(CGSize(width: 120, height: 100)) { c in
      c.translateBy(x: 0, y: 100); c.scaleBy(x: 1, y: -1); c.textMatrix = .identity; c.textPosition = CGPoint(x: 10, y: 50); CTLineDraw(line, c)
    }
  }

  func testDiagnosisOfThePicture() throws {
    Self.waitForCoreText()
    for scene in [Scene.one, .words] {
      let page = try Page(scene)
      var (before, first, alone) = (inputs(page), own(page), bare(page))
      print("DIAG \(scene) first: \(first.words)")
      for (name, value) in before { print("DIAG \(scene) first \(name): \(value)") }
      // Turn by turn: when the picture changes, and what changed with it.
      for turn in 1...40 {
        RunLoop.main.run(until: Date().addingTimeInterval(0.005))
        let (now, picture, line) = (inputs(page), own(page), bare(page))
        for (old, new) in zip(before, now) where old != new { print("DIAG \(scene) turn \(turn) \(new.0): \(old.1) -> \(new.1)") }
        if before.count != now.count { print("DIAG \(scene) turn \(turn): \(before.count) inputs -> \(now.count)") }
        let moved = first.against(picture), other = alone.against(line)
        if !moved.hasPrefix("0 ") { print("DIAG \(scene) turn \(turn) picture: \(moved); now \(picture.words)") }
        if !other.hasPrefix("0 ") { print("DIAG \(scene) turn \(turn) the line alone: \(other)") }
        (before, first, alone) = (now, picture, line)
      }
      let fresh = try Page(scene)
      print("DIAG \(scene) the page after 40 turns | a new page: \(own(page).against(own(fresh)))")
      for (old, new) in zip(inputs(page), inputs(fresh)) where old != new { print("DIAG \(scene) a new page has another \(new.0): \(old.1) | \(new.1)") }
      page.close(); fresh.close()

      // One step alone on a new page each: which of them changes the picture.
      let steps: [(String, (Page) -> Void)] = [
        ("nothing", { _ in }), ("flush", { _ in CATransaction.flush() }), ("layout of the window", { $0.window.setNeedsLayout(); $0.window.layoutIfNeeded() }),
        ("layout of the root", { $0.root.setNeedsLayout(); $0.root.layoutIfNeeded() }), ("layout of the label", { $0.labels[0].setNeedsLayout(); $0.labels[0].layoutIfNeeded() }),
        ("the label displays", { $0.labels[0].layer.setNeedsDisplay(); $0.labels[0].layer.displayIfNeeded() }), ("the environment", { $0.root.syncEnvironment() }),
        ("key window", { $0.window.makeKeyAndVisible() }), ("commit", { $0.apply(.nothing) }), ("one turn", { _ in RunLoop.main.run(until: Date().addingTimeInterval(0.001)) }),
      ]
      for (name, step) in steps {
        let page = try Page(scene)
        let (then, was) = (own(page), inputs(page))
        step(page)
        print("DIAG \(scene) step \(name): \(then.against(own(page))); changed: \(zip(was, inputs(page)).filter { $0 != $1 }.map { $1.0 })")
        page.close()
      }
    }
  }

  /// No font comes or goes. How many texts are shaped in each turn after the first screen: the cache of lines empties itself at 128.
  func testDiagnosisOfTheShapes() throws {
    for (family, count) in [("No Such Family", 50), ("No Such Family", 100), ("Times New Roman", 50), ("Times New Roman", 100)] {
      Self.waitForCoreText()
      let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 480)), window = UIWindow(frame: root.frame)
      window.addSubview(root)
      window.isHidden = false
      let doc = try XCTUnwrap(root.core)
      let css = ".t { font-family: \"\(family)\", \"Times New Roman\"; font-size: 20px }"
      bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count)
      for i in 0..<count {
        let node = try XCTUnwrap(bake_native_node_create(doc, 1)), text = "مرحبا \(i)"
        bake_native_node_set_attr(node, "class", 5, "t", 1)
        bake_native_node_set_text(node, text, text.utf8.count)
        bake_native_node_insert(bake_native_doc_root(doc), node, nil)
      }
      var (last, turns) = (root.host.fonts.current.lines.shapeCount, [String]())
      func took(_ name: String) { let now = root.host.fonts.current.lines.shapeCount; turns.append("\(name) \(now - last)"); last = now }
      _ = bake_native_doc_commit(doc, 390, 480); took("commit")
      window.layoutIfNeeded(); took("layout")
      CATransaction.flush(); took("flush")
      for turn in 1...12 { RunLoop.main.run(until: Date().addingTimeInterval(0.01)); took("turn \(turn)") }
      print("DIAG shapes of \(count) texts, \(family), no font registered: \(turns.joined(separator: ", "))")
      root.destroy()
      window.isHidden = true
    }
  }
}
#endif
