import Foundation

enum SUICSSColor {
  struct RGBA: Equatable, Sendable { let r, g, b, a: Double }

  static func parse(_ raw: String) -> RGBA? {
    let t = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if t.hasPrefix("#") { return hex(String(t.dropFirst())) }
    if t == "transparent" { return RGBA(r: 0, g: 0, b: 0, a: 0) }
    if let c = named[t] { return c }
    guard let open = t.firstIndex(of: "("), t.hasSuffix(")") else { return nil }
    let name = String(t[..<open])
    let args = t[t.index(after: open)..<t.index(before: t.endIndex)]
      .replacingOccurrences(of: "/", with: " ")
      .replacingOccurrences(of: ",", with: " ")
      .split(separator: " ")
      .map(String.init)
    func num(_ s: String, percentOf: Double) -> Double? {
      if s.hasSuffix("%") { return Double(s.dropLast()).map { $0 / 100 * percentOf } }
      return Double(s)
    }
    func alpha(_ i: Int) -> Double { i < args.count ? max(0, min(1, num(args[i], percentOf: 1) ?? 1)) : 1 }
    switch name {
    case "rgb", "rgba":
      guard args.count >= 3, let r = num(args[0], percentOf: 255), let g = num(args[1], percentOf: 255),
            let b = num(args[2], percentOf: 255) else { return nil }
      func c(_ v: Double) -> Double { max(0, min(255, v)) / 255 }
      return RGBA(r: c(r), g: c(g), b: c(b), a: alpha(3))
    case "hsl", "hsla":
      guard args.count >= 3, let h = Double(args[0].replacingOccurrences(of: "deg", with: "")),
            let s = num(args[1], percentOf: 1), let l = num(args[2], percentOf: 1) else { return nil }
      let (r, g, b) = hslToRGB(h, max(0, min(1, s)), max(0, min(1, l)))
      return RGBA(r: r, g: g, b: b, a: alpha(3))
    default: return nil
    }
  }

  private static func hex(_ h: String) -> RGBA? {
    guard h.allSatisfy(\.isHexDigit) else { return nil }
    let digits = h.compactMap { Int(String($0), radix: 16).map(Double.init) }
    guard digits.count == h.count else { return nil }
    switch digits.count {
    case 3, 4:
      return RGBA(r: digits[0] * 17 / 255, g: digits[1] * 17 / 255, b: digits[2] * 17 / 255,
                  a: digits.count == 4 ? digits[3] * 17 / 255 : 1)
    case 6, 8:
      func pair(_ i: Int) -> Double { (digits[i] * 16 + digits[i + 1]) / 255 }
      return RGBA(r: pair(0), g: pair(2), b: pair(4), a: digits.count == 8 ? pair(6) : 1)
    default: return nil
    }
  }

  private static func hslToRGB(_ hDeg: Double, _ s: Double, _ l: Double) -> (Double, Double, Double) {
    var h = hDeg.truncatingRemainder(dividingBy: 360)
    if h < 0 { h += 360 }
    func f(_ n: Double) -> Double {
      let k = (n + h / 30).truncatingRemainder(dividingBy: 12)
      return l - s * min(l, 1 - l) * max(-1, min(k - 3, 9 - k, 1))
    }
    return (f(0), f(8), f(4))
  }

  private static let named: [String: RGBA] = {
    let table = """
    aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 \
    black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 \
    cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc \
    crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 \
    darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f \
    darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f \
    darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 \
    deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 \
    floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 \
    goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 \
    indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 \
    lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff \
    lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 \
    lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 \
    lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff \
    maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db \
    mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc \
    mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 \
    navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 \
    orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee \
    palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd \
    powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 \
    saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d \
    silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa \
    springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 \
    turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 \
    yellowgreen 9acd32
    """
    let parts = table.split(whereSeparator: { $0 == " " || $0 == "\n" })
    var d: [String: RGBA] = [:]
    var i = 0
    while i + 1 < parts.count {
      if let c = hex(String(parts[i + 1])) { d[String(parts[i])] = c }
      i += 2
    }
    return d
  }()
}
