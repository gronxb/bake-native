import Foundation

// The renderer’s `./ui/swift-ui` entry: a <Host> (`swiftui-host`) and its `swiftui-*` subtree are one SwiftUI
// view tree. The document gives the host the `.swiftUI` role (one view, CSS-sized or sized to
// its content); its descendants have no views of their own. The renderer turns the subtree into
// an `SUINode` value tree and SwiftUI draws it (SUIView), the way @expo/ui hosts SwiftUI in React
// Native. The value tree is Codable, so a baked frame carries it and the first frame already
// shows the SwiftUI UI before JS runs.

/// A JSON value from a host prop.
package enum SUIValue: Codable, Hashable, Sendable {
  case null
  case bool(Bool)
  case number(Double)
  case string(String)
  case array([SUIValue])
  case object([String: SUIValue])

  package init(any v: Any?) {
    switch v {
    case nil, is NSNull: self = .null
    case let n as NSNumber:
      self = CFGetTypeID(n) == CFBooleanGetTypeID() ? .bool(n.boolValue) : .number(n.doubleValue)
    case let b as Bool: self = .bool(b)
    case let d as Double: self = .number(d)
    case let i as Int: self = .number(Double(i))
    case let s as String: self = .string(s)
    case let a as [Any]: self = .array(a.map { SUIValue(any: $0) })
    case let o as [String: Any]: self = .object(o.mapValues { SUIValue(any: $0) })
    default: self = .string("\(v!)")
    }
  }

  package init(from decoder: Decoder) throws {
    let c = try decoder.singleValueContainer()
    if c.decodeNil() { self = .null }
    else if let b = try? c.decode(Bool.self) { self = .bool(b) }
    else if let d = try? c.decode(Double.self) { self = .number(d) }
    else if let s = try? c.decode(String.self) { self = .string(s) }
    else if let a = try? c.decode([SUIValue].self) { self = .array(a) }
    else { self = .object(try c.decode([String: SUIValue].self)) }
  }

  package func encode(to encoder: Encoder) throws {
    var c = encoder.singleValueContainer()
    switch self {
    case .null: try c.encodeNil()
    case .bool(let b): try c.encode(b)
    case .number(let d): try c.encode(d)
    case .string(let s): try c.encode(s)
    case .array(let a): try c.encode(a)
    case .object(let o): try c.encode(o)
    }
  }

  /// Plain Foundation value (event payloads).
  package var any: Any {
    switch self {
    case .null: return NSNull()
    case .bool(let b): return b
    case .number(let d): return d
    case .string(let s): return s
    case .array(let a): return a.map(\.any)
    case .object(let o): return o.mapValues(\.any)
    }
  }

  package var string: String? { if case .string(let s) = self { return s }; if case .number(let d) = self { return d == d.rounded() ? String(Int(d)) : String(d) }; return nil }
  package var number: Double? { if case .number(let d) = self { return d }; if case .string(let s) = self { return Double(s) }; return nil }
  package var bool: Bool? { if case .bool(let b) = self { return b }; return nil }
  package var array: [SUIValue]? { if case .array(let a) = self { return a }; return nil }
  package subscript(_ key: String) -> SUIValue? { if case .object(let o) = self { return o[key] }; return nil }
}

/// One `swiftui-*` element (or text) of a Host's subtree, as SwiftUI renders it.
package struct SUINode: Codable, Equatable, Identifiable, Sendable {
  /// The host node id (events go back to it).
  package var id: Int
  /// The component: "vstack", "text", "button"… (the tag without `swiftui-`).
  package var kind: String
  package var props: [String: SUIValue]
  /// Text content (Text, and any element's text children joined).
  package var text: String
  package var children: [SUINode]

  package init(id: Int, kind: String, props: [String: SUIValue] = [:], text: String = "", children: [SUINode] = []) {
    self.id = id; self.kind = kind; self.props = props; self.text = text; self.children = children
  }

  // A label on a layout container belongs to the group, not to every control inside it.
  var groupsAccessibilityChildren: Bool {
    switch SUIKind(rawValue: kind) {
    case .vstack, .hstack, .zstack, .group, .contextmenu, .contextmenutrigger, .contextmenupreview, .menulabel: return true
    default: return false
    }
  }

  /// The node with this id: this one, or one below it.
  func node(_ id: Int) -> SUINode? {
    if id == self.id { return self }
    for child in children { if let found = child.node(id) { return found } }
    return nil
  }

  package var modifiers: [SUIValue] { props["modifiers"]?.array ?? [] }
  package subscript(_ key: String) -> SUIValue? { props[key] }
  package func string(_ key: String) -> String? { props[key]?.string }
  package func number(_ key: String) -> Double? { props[key]?.number }
  package func bool(_ key: String) -> Bool? { props[key]?.bool }

  /// The value of this node's `tag(…)` modifier (Picker options, tabs).
  package var tagValue: SUIValue? {
    for m in modifiers where m["$type"]?.string == "tag" { return m["value"] }
    return nil
  }

  package var json: String {
    let enc = JSONEncoder()
    enc.outputFormatting = .sortedKeys
    return (try? enc.encode(self)).map { String(decoding: $0, as: UTF8.self) } ?? ""
  }

  package static func from(json: String) -> SUINode? {
    try? JSONDecoder().decode(SUINode.self, from: Data(json.utf8))
  }
}

/// The tree of a Host as JS sends it: the root node, and in the same object `answered`, the number of the last value
/// change that the app has heard (nil before the first one, and from a bundle of version 0.13.0).
package struct SUITree: Decodable, Sendable {
  package let root: SUINode
  package let answered: Int?

  private enum Key: CodingKey { case answered }

  package init(from decoder: Decoder) throws {
    root = try SUINode(from: decoder)
    answered = try decoder.container(keyedBy: Key.self).decodeIfPresent(Int.self, forKey: .answered)
  }

  package static func from(json: String) -> SUITree? {
    try? JSONDecoder().decode(SUITree.self, from: Data(json.utf8))
  }
}
