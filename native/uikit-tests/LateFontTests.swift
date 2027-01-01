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

  private enum Scene: String, CaseIterable { case one, words, joined, bold, container }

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
    let limit = (narrow + wide) / 2

    for scene in Scene.allCases {
      for change in Change.allCases {
        let page = try Page(scene, limit: limit)
        defer { page.close() }
        let old = try page.look()
        XCTAssertTrue(CTFontManagerRegisterGraphicsFont(font, nil), "SETUP: the app cannot register the font")
        defer {
          CTFontManagerUnregisterGraphicsFont(font, nil)
          Self.waitForCoreText()
        }
        let fresh = try Page(scene, limit: limit, as: change)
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
    let page = try Page(scene, limit: 0)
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
    init(_ scene: Scene, limit: CGFloat, as change: Change = .nothing) throws {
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
        .grid { display: grid; width: max-content }
        .c { container-type: inline-size }
        .p { font-family: "Times New Roman"; font-size: 20px; color: red }
        @container (min-width: \(limit)px) { .p { color: blue } }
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
      case .container:
        let grid = try node(0, "grid", in: row)
        _ = try node(1, "t", "مرحبا", in: grid)
        let container = try node(0, "c", in: grid)
        _ = try node(1, "p", "part", in: container)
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
        if let value = label.attributedText, value.length > 0, label.rawText != "part" {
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

// Only for a run on a keep/ branch: what makes the picture of a text another one. Numbers, no pictures.
extension LateFontTests {
  private struct Shot { let name: String, label: [UInt8], screen: [UInt8], wide: Int, screenWide: Int, kind: String }

  private func raw(_ image: UIImage) -> ([UInt8], Int, String) {
    let cg = image.cgImage!
    let w = cg.width, h = cg.height
    var bytes = [UInt8](repeating: 0, count: w * h * 4)
    bytes.withUnsafeMutableBytes { to in
      let space = CGColorSpace(name: CGColorSpace.sRGB)!
      let ctx = CGContext(data: to.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: space,
                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
      ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
    }
    return (bytes, w, "\(w)x\(h) \(cg.bitsPerComponent) bits \(cg.colorSpace?.name as String? ?? "no name")")
  }

  private func shot(_ name: String, _ page: Page) -> Shot {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 2
    let label = page.labels[0]
    let own = raw(UIGraphicsImageRenderer(size: label.bounds.size, format: format).image { _ in label.drawText(in: label.bounds) })
    let all = raw(UIGraphicsImageRenderer(size: page.root.bounds.size, format: format).image { page.root.layer.render(in: $0.cgContext) })
    let t = label.traitCollection
    print("PICTURE state \(name): \(own.2), box \(label.bounds.size), view scale \(label.contentScaleFactor), layer \(label.layer.contentsScale) \(label.layer.contentsFormat.rawValue),",
          "traits \(t.displayScale) style \(t.userInterfaceStyle.rawValue) level \(t.userInterfaceLevel.rawValue) gamut \(t.displayGamut.rawValue) contrast \(t.accessibilityContrast.rawValue) legible \(t.legibilityWeight.rawValue),",
          "current \(UITraitCollection.current.userInterfaceStyle.rawValue) \(UITraitCollection.current.displayScale), styled \(label.hasStyledRuns), shaped \(page.shapes)")
    return Shot(name: name, label: own.0, screen: all.0, wide: own.1, screenWide: all.1, kind: own.2)
  }

  /// How many pixels differ, by how much at most, and the first one.
  private func difference(_ a: [UInt8], _ b: [UInt8], _ wide: Int) -> String {
    guard a.count == b.count else { return "size" }
    var count = 0, most = 0, first = -1
    for i in stride(from: 0, to: a.count, by: 4) {
      let d = (0..<4).map { abs(Int(a[i + $0]) - Int(b[i + $0])) }.max()!
      if d > 0 { count += 1; most = max(most, d); if first < 0 { first = i / 4 } }
    }
    return count == 0 ? "0" : "\(count) (most \(most), first \(first % wide),\(first / wide))"
  }

  private func compare(_ title: String, _ shots: [Shot]) {
    for (i, a) in shots.enumerated() {
      for b in shots[(i + 1)...] {
        print("PICTURE \(title): \(a.name) | \(b.name): text \(difference(a.label, b.label, a.wide)), screen \(difference(a.screen, b.screen, a.screenWide))")
      }
    }
  }

  func testWhatMakesAPictureAnother() throws {
    let font = try XCTUnwrap(CGDataProvider(data: try FontFileFixtures.parity("Arabic") as CFData).flatMap { CGFont($0) })
    Self.waitForCoreText()
    for scene in [Scene.one, .words, .joined, .container] {
      // No font comes or goes here: only time.
      var shots: [Shot] = []
      let still = try Page(scene, limit: 80)
      shots.append(shot("first", still))
      shots.append(shot("first again", still))
      let twin = try Page(scene, limit: 80)
      shots.append(shot("twin", twin))
      Self.waitForCoreText()
      shots.append(shot("first later", still))
      shots.append(shot("twin later", twin))
      let third = try Page(scene, limit: 80)
      shots.append(shot("third", third))
      compare("\(scene) no font", shots)
      for page in [still, twin, third] { page.close() }

      shots = []
      let page = try Page(scene, limit: 80)
      shots.append(shot("old", page))
      XCTAssertTrue(CTFontManagerRegisterGraphicsFont(font, nil))
      let new = try Page(scene, limit: 80)
      shots.append(shot("new", new))
      let second = try Page(scene, limit: 80)
      shots.append(shot("second new", second))
      page.apply(.nothing)
      shots.append(shot("before the notice", page))
      Self.waitForCoreText()
      shots.append(shot("after the notice", page))
      page.apply(.nothing)
      shots.append(shot("after the notice, applied", page))
      shots.append(shot("new later", new))
      let last = try Page(scene, limit: 80)
      shots.append(shot("new after the notice", last))
      Self.waitForCoreText()
      shots.append(shot("that one later", last))
      compare("\(scene) late font", shots)
      for page in [page, new, second, last] { page.close() }
      CTFontManagerUnregisterGraphicsFont(font, nil)
      Self.waitForCoreText()
    }
  }
}
#endif
