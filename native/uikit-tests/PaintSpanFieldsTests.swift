@testable import BakeNativeKit
import CBakeNativeRust
import Foundation
import XCTest

/// Every field that `BakePaintSpan.box()` fills, against the numbers that were written into the span. An optimized build
/// once gave other ones (#1093), so this has to run in Release too.
final class PaintSpanFieldsTests: XCTestCase {
  private typealias Fields = [String: [UInt32]]

  /// Writes the items of one box in the order of the core, and notes what each field has to be. No number comes twice in a
  /// span, so a field that gets the number of another one is seen.
  private struct Writer {
    var words: [UInt32] = []
    var count = 0
    var tail: [UInt32] = []
    var last: UInt32 = 0
    var want: Fields = [
      "background": [0], "clip": [0], "kind": [0], "width": [0], "side": [0], "split": [0], "unequal": [0],
      "stroke": [0, 0, 0, 0], "dash": [0, 0], "contour": [0, 0, 0, 0, 0, 0, 0, 0], "widths": [0, 0, 0, 0],
      "color": [0], "edges": [], "radii": [0, 0, 0, 0], "vertical": [], "shadow": [0, 0, 0, 0, 0, 0],
      "stops": [0], "stop colors": [0, 0, 0, 0], "stop places": [0, 0, 0, 0], "gradient": [], "inline": [0],
      "not in the span": [0, 0, 0, 0, 0, 0],
    ]

    mutating func number() -> UInt32 {
      last += 1
      return (Float(last) / 4).bitPattern
    }
    mutating func numbers(_ n: Int) -> [UInt32] { (0..<n).map { _ in number() } }
    mutating func color() -> UInt32 {
      last += 1
      return 0xc000_0000 | last
    }
    mutating func colors(_ n: Int) -> [UInt32] { (0..<n).map { _ in color() } }

    mutating func item(_ tag: UInt32, _ flags: UInt32, _ payload: [UInt32], size: [UInt32] = [0, 0]) {
      words += [tag, flags, 7, 9, 0, 0] + size + payload
      count += 1
    }

    mutating func corners(round: Bool) {
      let across = numbers(4), down = round ? across : numbers(4)
      item(3, 0, (0..<4).flatMap { [across[$0], down[$0]] })
      want["radii"] = across
      want["vertical"] = round ? [] : down
    }

    mutating func shadow() {
      let argb = color(), p = numbers(8)
      item(4, argb, p)
      want["shadow"] = [argb, p[1], p[2], p[3], (Float(argb >> 24) / 255).bitPattern, p[7]]
    }

    mutating func fill(side: UInt32, split: Bool, odd: Bool) {
      let argb = color(), p = numbers(7), kind = UInt32(count + 1), bit: UInt32 = odd ? 1 : 0
      item(1, bit | (bit << 1) | (split ? 4 : 0) | (kind << 8) | (side << 16), [argb] + p)
      want["background"] = [argb]
      want["unequal"] = [bit]
      want["clip"] = [bit]
      want["split"] = [split ? 1 : 0]
      want["kind"] = [kind]
      want["side"] = [side]
      want["stroke"] = Array(p[0..<4])
      want["dash"] = Array(p[4..<6])
      want["width"] = [p[6]]
    }

    mutating func gradient(stops: Int) {
      let points = numbers(4), size = numbers(2), offset = UInt32(tail.count * 4)
      let places = numbers(stops), argb = colors(stops)
      item(5, 0, points + [offset, UInt32(stops), 0, 0], size: size)
      for i in 0..<stops { tail += [places[i], argb[i]] }
      let none = [UInt32](repeating: 0, count: 4 - stops)
      want["stops"] = [UInt32(stops)]
      want["stop colors"] = argb + none
      want["stop places"] = places + none
      want["gradient"] = (0..<4).map { (Float(bitPattern: points[$0]) / Float(bitPattern: size[$0 % 2])).bitPattern }
    }

    mutating func border(side: UInt32, split: Bool) {
      let argb = colors(4), widths = numbers(4), kinds: UInt32 = 0x0301_0200
      item(2, kinds, argb + widths)
      want["widths"] = widths
      if split { want["edges"] = argb + widths + [kinds] } else { want["color"] = [argb[Int(side)]] }
    }

    mutating func contour() {
      let p = numbers(8)
      item(9, 0, p)
      want["contour"] = p
    }

    mutating func inline(_ tags: [UInt32]) {
      for tag in tags { item(tag, 255 << 8, numbers(8)) }
      want["inline"] = [tags.isEmpty ? 0 : 1]
    }
  }

  private func fields(_ box: BakeBoxPaint) -> Fields {
    let s = box.style, b = box.borderPaint, g = s.gradient
    func four(_ v: SIMD4<Float>) -> [UInt32] { (0..<4).map { v[$0].bitPattern } }
    func point(_ p: CGPoint) -> [UInt32] { [Float(p.x).bitPattern, Float(p.y).bitPattern] }
    var out: Fields = [:]
    out["background"] = [s.bg_argb]
    out["clip"] = [UInt32(s.background_clip)]
    out["kind"] = [UInt32(s.border_style)]
    out["width"] = [s.border_width.bitPattern]
    out["side"] = [UInt32(box.activeSide)]
    out["split"] = [box.split ? 1 : 0]
    out["unequal"] = [b.unequal ? 1 : 0]
    out["stroke"] = four(b.stroke)
    out["dash"] = [b.dash.x.bitPattern, b.dash.y.bitPattern]
    out["contour"] = (0..<8).map { b.contour[$0].bitPattern }
    out["widths"] = four(SIMD4(s.border_widths.0, s.border_widths.1, s.border_widths.2, s.border_widths.3))
    out["color"] = [s.border_argb]
    out["edges"] = box.edges.map { e in (0..<4).map { e.colors[$0] } + four(e.widths) + [e.flags] } ?? []
    out["radii"] = [s.radius_tl, s.radius_tr, s.radius_br, s.radius_bl].map(\.bitPattern)
    out["vertical"] = box.vertical.map(four) ?? []
    let d = s.shadow
    out["shadow"] = [d.color_argb] + [d.offset_x, d.offset_y, d.radius, d.opacity, d.elevation].map(\.bitPattern)
    out["stops"] = [UInt32(g.stop_count)]
    out["stop colors"] = [g.colors.0, g.colors.1, g.colors.2, g.colors.3]
    out["stop places"] = [g.stops.0, g.stops.1, g.stops.2, g.stops.3].map(\.bitPattern)
    out["gradient"] = box.gradient.map { point($0.start) + point($0.end) } ?? []
    out["inline"] = [box.hasInlinePaint ? 1 : 0]
    out["not in the span"] = [
      UInt32(s.border_curve), UInt32(s.overflow_clip), UInt32(bitPattern: s.z_index), s.opacity.bitPattern,
      s.filter_blur.bitPattern, g.angle_deg.bitPattern,
    ]
    return out
  }

  func testEveryFieldIsWhatWasWritten() throws {
    var spans = 0, wrong: [String: Int] = [:], first: String?
    let inlineTags: [[UInt32]] = [[], [11, 12], [11, 13, 12], [12]]
    for corners in 0..<3 {
      for shadow in [false, true] {
        for stops in [0, 2, 3, 4] {
          for border in 0..<3 {
            for contour in [false, true] {
              for tags in inlineTags {
                let side = UInt32(spans % 4), split = border == 2
                var w = Writer()
                if corners > 0 { w.corners(round: corners == 1) }
                if shadow { w.shadow() }
                w.fill(side: side, split: split, odd: spans % 3 == 0)
                if stops > 0 { w.gradient(stops: stops) }
                if border > 0 { w.border(side: side, split: split) }
                if contour { w.contour() }
                w.inline(tags)
                spans += 1
                let got = try (w.words + w.tail).withUnsafeBytes { bytes in
                  fields(try XCTUnwrap(XCTUnwrap(BakePaintSpan(bytes, count: UInt32(w.count))).box()))
                }
                for (name, want) in w.want where got[name] != want {
                  wrong[name, default: 0] += 1
                  if first == nil { first = "\(name) is \(got[name] ?? []), written \(want)" }
                }
              }
            }
          }
        }
      }
    }
    XCTAssertEqual(spans, 576)
    XCTAssertEqual(wrong, [:], "wrong fields of \(spans) spans, the first: \(first ?? "")")
  }
}
