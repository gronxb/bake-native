import CBakeNativeRust
import CoreGraphics
import Foundation

// Every field that `BakePaintSpan.box()` fills, as bits, one line per span. The words come from a fixed sequence, so two
// builds of this program have to print the same.
struct Words {
  var state: UInt64 = 0x9e37_79b9_7f4a_7c15
  mutating func next() -> UInt32 {
    state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
    return UInt32(truncatingIfNeeded: state >> 33)
  }
  /// A small number above 0, as the bits of a Float.
  mutating func float() -> UInt32 { (Float(next() % 1000 + 1) / 8).bitPattern }
}

func bits(_ v: Float) -> String { String(v.bitPattern, radix: 16) }
func bits(_ v: CGPoint) -> String { "\(v.x.bitPattern),\(v.y.bitPattern)" }
func bits(_ v: SIMD4<Float>) -> String { (0..<4).map { bits(v[$0]) }.joined(separator: ",") }

@inline(never) func line(_ box: BakeBoxPaint?) -> String {
  guard let box else { return "nil" }
  return line(box)
}

@inline(never) func line(_ box: BakeBoxPaint) -> String {
  let s = box.style, b = box.borderPaint, g = s.gradient
  var out: [String] = []
  out.append("flag=\(box.hasInlinePaint) split=\(box.split) side=\(box.activeSide) unequal=\(b.unequal)")
  out.append("bg=\(s.bg_argb) radii=\([s.radius_tl, s.radius_tr, s.radius_br, s.radius_bl].map(bits)) width=\(bits(s.border_width))")
  let w = s.border_widths
  out.append("color=\(s.border_argb) kind=\(s.border_style) clip=\(s.background_clip) widths=\([w.0, w.1, w.2, w.3].map(bits))")
  let d = s.shadow
  out.append("shadow=\(d.color_argb) \([d.offset_x, d.offset_y, d.radius, d.opacity, d.elevation].map(bits))")
  let c = g.colors, l = g.stops
  out.append("stops=\(g.stop_count) \([c.0, c.1, c.2, c.3]) \([l.0, l.1, l.2, l.3].map(bits))")
  out.append("rest=\(s.border_curve) \(s.overflow_clip) \(s.z_index) \(bits(s.opacity)) \(bits(s.filter_blur)) \(bits(g.angle_deg))")
  out.append("contour=\((0..<8).map { bits(b.contour[$0]) }) stroke=\(bits(b.stroke)) dash=\(bits(b.dash.x)),\(bits(b.dash.y))")
  out.append("gradient=\(box.gradient.map { bits($0.start) + " " + bits($0.end) } ?? "nil")")
  out.append("vertical=\(box.vertical.map(bits) ?? "nil")")
  out.append("edges=\(box.edges.map { "\($0.colors) \(bits($0.widths)) \($0.flags)" } ?? "nil")")
  return out.joined(separator: " | ")
}

/// Asks only the flag, as the host does for a label.
@inline(never) func onlyTheFlag(_ span: BakePaintSpan) -> Bool {
  flag(span.box())
}
func flag(_ box: BakeBoxPaint?) -> Bool { box?.hasInlinePaint ?? false }
func flag(_ box: BakeBoxPaint) -> Bool { box.hasInlinePaint }

func item(_ tag: UInt32, _ words: inout Words) -> [UInt32] {
  var item = (0..<16).map { _ in words.float() }
  item[0] = tag
  item[1] = words.next()
  if tag == 5 {
    item[12] = 0
    item[13] = 2 + words.next() % 3
  }
  return item
}

func layouts() {
  print("LAYOUT BakePaintItem \(MemoryLayout<BakePaintItem>.size)/\(MemoryLayout<BakePaintItem>.stride)/\(MemoryLayout<BakePaintItem>.alignment)")
  typealias V = bake_applied_visual
  print("LAYOUT bake_applied_visual \(MemoryLayout<V>.size)/\(MemoryLayout<V>.stride)/\(MemoryLayout<V>.alignment)",
        "shadow \(MemoryLayout<V>.offset(of: \.shadow) ?? -1) gradient \(MemoryLayout<V>.offset(of: \.gradient) ?? -1)",
        "border_style \(MemoryLayout<V>.offset(of: \.border_style) ?? -1) border_widths \(MemoryLayout<V>.offset(of: \.border_widths) ?? -1)")
  typealias B = BakeBoxPaint
  print("LAYOUT BakeBoxPaint \(MemoryLayout<B>.size)/\(MemoryLayout<B>.stride)/\(MemoryLayout<B>.alignment)",
        "optional \(MemoryLayout<B?>.size)",
        "borderPaint \(MemoryLayout<B>.offset(of: \.borderPaint) ?? -1) unequal \(MemoryLayout<B>.offset(of: \.borderPaint.unequal) ?? -1)",
        "gradient \(MemoryLayout<B>.offset(of: \.gradient) ?? -1) vertical \(MemoryLayout<B>.offset(of: \.vertical) ?? -1)",
        "edges \(MemoryLayout<B>.offset(of: \.edges) ?? -1) size \(MemoryLayout<BakePaintEdges?>.size)",
        "hasInlinePaint \(MemoryLayout<B>.offset(of: \.hasInlinePaint) ?? -1) split \(MemoryLayout<B>.offset(of: \.split) ?? -1)",
        "activeSide \(MemoryLayout<B>.offset(of: \.activeSide) ?? -1)")
}

func run() {
  layouts()
  var words = Words()
  let tags: [UInt32] = [1, 2, 3, 4, 5, 9, 10, 11, 12, 13, 254]
  var orders = tags.map { [$0] }
  for a in tags { for b in tags { orders.append([a, b]) } }
  // As the core writes them.
  orders += [[3, 1], [3, 1, 11, 12], [3, 1, 12, 12], [3, 1, 11, 13, 12], [3, 4, 1, 5, 2, 9, 10], [3, 4, 1, 5, 2, 9, 11, 13, 12]]
  for _ in 0..<300 { orders.append((0..<(1 + Int(words.next() % 8))).map { _ in tags[Int(words.next()) % tags.count] }) }
  var wrong = 0
  for order in orders {
    var all: [UInt32] = order.flatMap { item($0, &words) }
    for _ in 0..<8 { all.append(words.float()) }
    let want = order.contains { (11...13).contains($0) }
    all.withUnsafeBytes { bytes in
      guard let span = BakePaintSpan(bytes, count: UInt32(order.count)) else { return print("no span \(order)") }
      let only = onlyTheFlag(span)
      if only != want { wrong += 1 }
      print("\(order) only=\(only) want=\(want) | \(line(span.box()))")
    }
  }
  // Gradients whose stops are not in the span: the check has to refuse them, and only them. The span has 8 words of stops.
  var wrongValid = 0
  for (offset, stops, want) in [(0, 2, true), (0, 4, true), (16, 2, true), (0, 1, false), (0, 5, false), (2, 2, false),
                                (20, 2, false), (8, 4, false), (4096, 2, false)] as [(UInt32, UInt32, Bool)] {
    for before in [[], [3, 1]] as [[UInt32]] {
      var all = before.flatMap { item($0, &words) }
      var gradient = item(5, &words)
      gradient[12] = offset
      gradient[13] = stops
      all += gradient + (0..<8).map { _ in words.float() }
      all.withUnsafeBytes { bytes in
        guard let span = BakePaintSpan(bytes, count: UInt32(before.count + 1)) else { return print("no span") }
        let got = valid(span)
        if got != want { wrongValid += 1 }
        print("stops \(offset) \(stops) \(before) valid=\(got) want=\(want)")
      }
    }
  }
  print("WRONG VALID \(wrongValid) of 18")
  print("WRONG FLAGS \(wrong) of \(orders.count)")
}
