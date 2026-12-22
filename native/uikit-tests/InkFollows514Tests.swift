#if canImport(UIKit)
import CBakeNativeRust
import CoreText
import UIKit
import XCTest
@testable import BakeNativeKit

/// Ink outside a label's box looks as if the label had been large enough for it, and stays so when the
/// label changes. The twin of a label is that larger label: the same text at the same place, with
/// `pad` points of padding, so all of its ink is inside and it draws once into its own surface.
final class InkFollows514Tests: XCTestCase {
  private static let pad = 12
  private static let accents = "\u{1ebe}\u{c5} wraps\ngjpq\u{c7} half"

  @MainActor private func labels(in view: UIView) -> [BakeText] {
    (view as? BakeText).map { [$0] } ?? view.subviews.flatMap { labels(in: $0) }
  }

  @MainActor private func list(in view: UIView) -> BakeCollectionList? {
    if let found = view as? BakeCollectionList { return found }
    for child in view.subviews {
      if let found = list(in: child) { return found }
    }
    return nil
  }

  @MainActor private func display(_ layer: CALayer) {
    layer.displayIfNeeded()
    layer.sublayers?.forEach { display($0) }
  }

  /// Gray pixels of `view` and `margin` points around it, on white.
  @MainActor private func picture(_ view: UIView, scale: CGFloat, margin: CGFloat = 0) throws -> (pixels: [UInt8], width: Int) {
    let w = Int(((view.bounds.width + 2 * margin) * scale).rounded())
    let h = Int(((view.bounds.height + 2 * margin) * scale).rounded())
    let ctx = try XCTUnwrap(CGContext(
      data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
    ))
    ctx.setFillColor(gray: 1, alpha: 1)
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.translateBy(x: 0, y: CGFloat(h))
    ctx.scaleBy(x: scale, y: -scale)
    ctx.translateBy(x: margin, y: margin)
    display(view.layer)
    view.layer.render(in: ctx)
    let gray = try XCTUnwrap(ctx.data).assumingMemoryBound(to: UInt8.self)
    let pixels = Array(UnsafeBufferPointer(start: gray, count: w * h))
    return (pixels, w)
  }

  private func different(_ a: [UInt8], _ b: [UInt8], by limit: Int) -> Int {
    XCTAssertEqual(a.count, b.count)
    return zip(a, b).filter { abs(Int($0) - Int($1)) > limit }.count
  }

  // MARK: One drawing

  /// A label outside a window takes any scale, so one simulator can check 2x and 3x.
  @MainActor private func label(
    _ text: String, size: CGFloat, box: CGSize, width: Float, argb: UInt32, direction: UInt8, inset: Int, scale: CGFloat
  ) -> BakeText {
    let label = BakeText(frame: .zero)
    label.contentScaleFactor = scale
    let inset = CGFloat(inset)
    label.applyFrame(CGRect(x: 0, y: 0, width: box.width + 2 * inset, height: box.height + 2 * inset))
    var meta = bake_text_meta()
    meta.argb = argb
    meta.font_size = Float(size)
    meta.weight = 400
    meta.line_height = 12
    meta.direction = direction
    meta.inset_top = Float(inset)
    meta.inset_right = Float(inset)
    meta.inset_bottom = Float(inset)
    meta.inset_left = Float(inset)
    label.applyText(text, meta: meta)
    label.acceptPreparedText(width: width)
    label.layoutIfNeeded()
    label.overflowTextView?.contentScaleFactor = scale
    return label
  }

  /// The box is a part of a device pixel narrower than the longest line, and the lines are 12 pt high.
  /// The block at the end has ink up to its advance: on the right, and on the left in Hebrew.
  @MainActor func testInkOutsideTheBoxHasNoSeam() throws {
    let texts: [(name: String, text: String, direction: UInt8)] = [
      ("latin", "\u{1ebe} wraps\ngjpq\u{c7} half\u{2588}", 0),
      ("korean", "\u{ccab} \u{c904}\n\u{b2e4}\u{c74c} \u{c904}\u{c785}\u{b2c8}\u{b2e4}\u{2588}", 0),
      ("hebrew", "\u{5e9}\u{5d5}\u{5e8}\u{5d4}\n\u{5d1}\u{5e9}\u{5d5}\u{5e8}\u{5d4} \u{5d4}\u{5e9}\u{5e0}\u{5d9}\u{5d9}\u{5d4}\u{2588}", 1),
    ]
    for scale: CGFloat in [2, 3] {
      for (name, text, direction) in texts {
        let last = String(text.split(separator: "\n")[1])
        var found: (size: CGFloat, advance: CGFloat)?
        for size in stride(from: CGFloat(18), through: 24, by: 0.25) where found == nil {
          let value = NSAttributedString(string: last, attributes: [.font: bakeFont(size: size, weight: 400)])
          let line = CTLineCreateWithAttributedString(value)
          let advance = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil)) * scale
          if (0.5...0.95).contains(advance - floor(advance)) { found = (size, advance) }
        }
        let (size, advance) = try XCTUnwrap(found, "\(name) \(scale)x: no font size fits")
        let box = CGSize(width: floor(advance) / scale, height: 24)
        let width = Float((ceil(advance * 64) + 2) / (64 * scale))
        for argb: UInt32 in [0xff00_0000, 0x8000_0000] {
          let id = "\(name) \(scale)x \(String(argb, radix: 16))"
          let one = label(text, size: size, box: box, width: width, argb: argb, direction: direction, inset: 0, scale: scale)
          let twin = label(text, size: size, box: box, width: width, argb: argb, direction: direction, inset: Self.pad, scale: scale)
          XCTAssertNil(twin.overflowTextView, "\(id): the twin must draw into its own surface")
          let shown = try picture(one, scale: scale, margin: CGFloat(Self.pad))
          let wanted = try picture(twin, scale: scale)
          let side = Int(CGFloat(Self.pad) * scale), right = side + Int((box.width * scale).rounded())
          let ink = wanted.pixels.indices.filter { wanted.pixels[$0] < 224 }
          XCTAssertGreaterThan(ink.filter { direction == 1 ? $0 % wanted.width < side : $0 % wanted.width >= right }.count, 0,
                               "\(id): no ink at the side, so this proves nothing")
          XCTAssertGreaterThan(ink.filter { $0 / wanted.width < side }.count + ink.filter { $0 / wanted.width >= side + Int(24 * scale) }.count, 0,
                               "\(id): no ink above or below, so this proves nothing")
          let wrong = different(shown.pixels, wanted.pixels, by: 2)
          print("INK514 seam \(id) ink=\(ink.count) wrong=\(wrong)")
          XCTAssertEqual(wrong, 0, "\(id): pixels that differ from one full drawing")
        }
      }
    }
  }

  // MARK: Through the core

  private static let css = """
    .t { font-family: system-ui; color: #000; font-size: 20px; line-height: 16px; white-space: pre-line; position: absolute; box-sizing: border-box; }
    .semi { color: rgba(0, 0, 0, 0.5); } .red { color: #c00000; } .faded { opacity: 0.5; }
    .turned { transform: rotate(10deg); } .large { transform: scale(1.5); }
    .clip { position: absolute; left: 40px; top: 40px; width: 160px; height: 32px; overflow: hidden; }
    .cover { position: absolute; left: 20px; top: 20px; width: 200px; height: 24px; background-color: #808080; }
    @media (prefers-color-scheme: dark) { .t { color: #909090; } }
    """

  private func literal(_ value: some Encodable) throws -> String {
    String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
  }

  @MainActor private func withRoot<T>(
    _ body: String, _ check: (UIWindow, BakeNativeRootView, CGFloat) throws -> T
  ) throws -> T {
    let box = CGRect(x: 0, y: 0, width: 320, height: 240)
    let window = UIWindow(frame: box)
    let vc = UIViewController()
    window.rootViewController = vc
    window.overrideUserInterfaceStyle = .light
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: box)
    vc.view.addSubview(root)
    defer { root.destroy(); root.removeFromSuperview(); window.isHidden = true }
    let source = "(function () { var n = __bn; n.stylesheet(\(try literal(Self.css)), \"t.css\");\n\(body)\n})();"
    root.loadBundle(baked: nil, bundle: Data(source.utf8), initialSize: box.size, deferHermes: false)
    root.layoutIfNeeded()
    return try check(window, root, window.screen.scale)
  }

  /// Styles that put the content of a label, or of its twin with `pad`, at `x`, `y`.
  private func place(_ name: String, x: Int, y: Int, pad: Int) -> String {
    let sides = [26, 27, 28, 29].map { "n.style(\(name), \($0), \(pad), 0);" }.joined()
    return "\(sides) n.style(\(name), 38, \(x - pad), 0); n.style(\(name), 35, \(y - pad), 0); n.style(\(name), 3, \(160 + 2 * pad), 0);"
  }

  @MainActor func testInkFollowsTheLabel() throws {
    let classes = ["t", "t semi", "t red", "t faded", "t turned", "t large"]
    let texts = [Self.accents, "\u{c9}\u{c5} other\nj\u{c7}pq", "nose\nzoo"]
    @MainActor func run(pad: Int) throws -> [(name: String, pixels: [UInt8])] {
      let source = """
      var host = n.create(0), label = n.create(1), classes = \(try literal(classes)), texts = \(try literal(texts));
      n.style(host, 3, 320, 0); n.style(host, 4, 240, 0);
      n.className(label, "t"); \(place("label", x: 90, y: 90, pad: pad))
      n.text(label, texts[0]);
      n.handlers(host, 1);
      n.insert(host, label, null); n.insert(n.root(), host, null);
      globalThis.__bnDispatch = function (key, type, value) {
        if (type === "class514") n.className(label, classes[value]);
        else if (type === "text514") n.text(label, texts[value]);
        else return false;
        n.commit();
        return true;
      };
      n.commit();
      """
      return try withRoot(source) { window, root, scale in
        let rt = try XCTUnwrap(root.runtime), label = try XCTUnwrap(labels(in: root).first)
        var shown: [(name: String, pixels: [UInt8])] = []
        @MainActor func keep(_ name: String, larger: Bool = true) throws {
          root.layoutIfNeeded()
          XCTAssertEqual(label.overflowTextView != nil, larger && pad == 0, "\(name), pad \(pad)")
          shown.append((name, try picture(root, scale: scale).pixels))
        }
        @MainActor func change(_ type: String, _ value: Int) {
          XCTAssertEqual(type.withCString { bake_jsi_dispatch_event(rt, nil, $0, Double(value), nil) }, 1)
        }
        try keep("start")
        for i in classes.indices.dropFirst() { change("class514", i); try keep(classes[i]) }
        change("class514", 0)
        try keep("start again")
        for i in [1, 2, 0] { change("text514", i); try keep("text \(i)", larger: i != 2) }
        window.overrideUserInterfaceStyle = .dark
        window.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        try keep("dark")
        return shown
      }
    }
    let one = try run(pad: 0), twin = try run(pad: Self.pad)
    for (i, step) in twin.enumerated() {
      let wrong = different(one[i].pixels, step.pixels, by: 24)
      print("INK514 follows \(step.name) wrong=\(wrong)")
      XCTAssertEqual(wrong, 0, step.name)
      XCTAssertGreaterThan(step.pixels.filter { $0 < 224 }.count, 100, "\(step.name): the picture is empty")
      if i > 0, step.name != "start again" {
        let before = step.name == "dark" || step.name == "text 0" ? i - 1 : 0
        if step.name != "text 0" {
          XCTAssertGreaterThan(different(step.pixels, twin[before].pixels, by: 24), 0, "\(step.name) changed nothing")
        }
      }
    }
  }

  /// A later sibling covers the ink, and an ancestor with `overflow: hidden` cuts it.
  @MainActor func testInkKeepsThePlaceOfTheLabel() throws {
    @MainActor func run(_ parent: String, cover: Bool) throws -> (pixels: [UInt8], width: Int, scale: CGFloat) {
      let source = """
      var host = n.create(0), clip = n.create(0), label = n.create(1), cover = n.create(0);
      n.style(host, 3, 320, 0); n.style(host, 4, 240, 0);
      n.className(clip, "clip"); n.className(label, "t"); n.className(cover, "cover");
      \(parent == "clip" ? place("label", x: 0, y: 0, pad: 0) : place("label", x: 40, y: 40, pad: 0))
      n.text(label, \(try literal(Self.accents)));
      n.insert(\(parent), label, null);
      \(parent == "clip" ? "n.insert(host, clip, null);" : "")
      \(cover ? "n.insert(host, cover, null);" : "")
      n.insert(n.root(), host, null);
      n.commit();
      """
      return try withRoot(source) { _, root, scale in
        XCTAssertNotNil(try XCTUnwrap(labels(in: root).first).overflowTextView)
        let shown = try picture(root, scale: scale)
        return (shown.pixels, shown.width, scale)
      }
    }
    let free = try run("host", cover: false)
    func inside(_ i: Int, _ rect: CGRect) -> Bool {
      rect.contains(CGPoint(x: (CGFloat(i % free.width) + 0.5) / free.scale, y: (CGFloat(i / free.width) + 0.5) / free.scale))
    }
    let box = CGRect(x: 40, y: 40, width: 160, height: 32), cover = CGRect(x: 20, y: 20, width: 200, height: 24)
    let above = free.pixels.indices.filter { inside($0, cover) && !inside($0, box) && free.pixels[$0] < 224 }
    XCTAssertGreaterThan(above.count, 0, "no ink above the box, so this proves nothing")

    let covered = try run("host", cover: true)
    XCTAssertEqual(covered.pixels.indices.filter { inside($0, cover) && abs(Int(covered.pixels[$0]) - 128) > 8 }.count, 0,
                   "ink on top of a later sibling")
    let cut = try run("clip", cover: false)
    XCTAssertEqual(cut.pixels.indices.filter { !inside($0, box) && cut.pixels[$0] < 250 }.count, 0, "ink outside the clip")
    XCTAssertEqual(cut.pixels.indices.filter { inside($0, box) && abs(Int(cut.pixels[$0]) - Int(free.pixels[$0])) > 24 }.count, 0,
                   "the clip changed a pixel inside")
  }

  /// Every second row has ink outside its label. A reused cell must show it only for those rows.
  @MainActor func testInkFollowsAReusedCell() throws {
    @MainActor func run(pad: Int) throws -> [[UInt8]] {
      let source = """
      var list = n.create(4), slots = [], accents = \(try literal(Self.accents));
      n.style(list, 3, 320, 0); n.style(list, 4, 240, 0);
      n.style(list, 110, 100, 0); n.style(list, 111, 60, 0);
      n.handlers(list, 2);
      function text(row) { return row % 2 ? accents + row : "nose\\nzoo"; }
      for (var i = 0; i < 8; i++) {
        var row = n.create(0), label = n.create(1);
        n.style(row, 3, 320, 0); n.style(row, 4, 60, 0);
        n.className(label, "t"); \(place("label", x: 40, y: 14, pad: pad))
        n.text(label, text(i));
        n.insert(row, label, null); n.insert(list, row, null);
        slots.push(label);
      }
      n.insert(n.root(), list, null);
      var key = n.key(list);
      globalThis.__bnDispatch = function (target, type, value) {
        if (target !== key || type !== "bind") return false;
        n.text(slots[Math.floor(value / 16777216)], text(value % 16777216));
        n.commit();
        return true;
      };
      n.commit();
      """
      return try withRoot(source) { _, root, scale in
        let list = try XCTUnwrap(list(in: root))
        var rows: [ObjectIdentifier: Set<Bool>] = [:], shown: [[UInt8]] = []
        for offset in [0, 330, 390, 1000, 1060, 2230, 0] {
          list.setContentOffset(CGPoint(x: 0, y: offset), animated: false)
          list.layoutIfNeeded()
          root.layoutIfNeeded()
          for label in list.visibleCells.flatMap({ labels(in: $0) }) {
            let accented = label.rawText != "nose\nzoo"
            rows[ObjectIdentifier(label), default: []].insert(accented)
            XCTAssertEqual(label.overflowTextView != nil, accented && pad == 0, "offset \(offset): \(label.rawText)")
          }
          shown.append(try picture(root, scale: scale).pixels)
        }
        XCTAssertTrue(rows.values.contains { $0.count == 2 }, "no label was reused for the other kind of row")
        return shown
      }
    }
    let one = try run(pad: 0), twin = try run(pad: Self.pad)
    for i in twin.indices {
      XCTAssertGreaterThan(twin[i].filter { $0 < 224 }.count, 100, "step \(i): the picture is empty")
      XCTAssertEqual(different(one[i], twin[i], by: 24), 0, "step \(i)")
    }
  }
}
#endif
