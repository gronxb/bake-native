#if canImport(UIKit) && BAKE_DRAWN_LINES
import UIKit

/// How many lines a label's own painters drew, for the layout dump of a parity build. Only a build with
/// `BAKE_DRAWN_LINES` has it. Text that `UILabel` paints is not recorded.
struct BakeDrawnLines {
  let count: Int
  let text: String
  let clampedPrefix: String?
  let maxLines: UInt8
  let size: CGSize
  let font: UIFont?
}

extension BakeText {
  func recordDrawnLines(_ count: Int) {
    drawnLinesRecord = BakeDrawnLines(
      count: count,
      text: rawText,
      clampedPrefix: clampedPrefix,
      maxLines: lastMaxLines,
      size: bounds.size,
      font: font
    )
  }

  /// nil: not drawn since the text, its limits, its font or its box changed.
  var drawnLines: Int? {
    guard let r = drawnLinesRecord,
          r.text == rawText, r.clampedPrefix == clampedPrefix, r.maxLines == lastMaxLines,
          r.size == bounds.size, r.font == font
    else { return nil }
    return r.count
  }

  /// This text was last drawn from the pieces the core placed, so its lines are the core's.
  var drawsCoreLines: Bool {
    guard let inline = inlinePaint else { return false }
    return !inline.textDirty && !inline.preparedFragments.isEmpty
  }
}

extension BakeLayoutDumpLogic {
  /// Adds `drawnLines` to every node of a raw core dump whose text a label drew itself, and `coreLines` to every
  /// text that a label drew from the core's pieces. A paragraph of inline boxes only has no count of its own, but it
  /// speaks for the boxes in it.
  static func addDrawnLines(
    jsonString: String, fromCore: (UInt) -> Bool = { _ in false }, resolve: (UInt) -> Int?
  ) -> String {
    guard let data = jsonString.data(using: .utf8),
          var obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          var nodes = obj["nodes"] as? [[String: Any]]
    else { return jsonString }
    for i in nodes.indices {
      guard let ptr = (nodes[i]["text_node_ptr"] ?? nodes[i]["node_ptr"]) as? NSNumber, ptr.uintValue != 0
      else { continue }
      if fromCore(ptr.uintValue) { nodes[i]["coreLines"] = true }
      guard nodes[i]["lines"] is NSNumber, let count = resolve(ptr.uintValue) else { continue }
      nodes[i]["drawnLines"] = count
    }
    obj["nodes"] = nodes
    guard let out = try? JSONSerialization.data(withJSONObject: obj) else { return jsonString }
    return String(decoding: out, as: UTF8.self)
  }
}
#endif
