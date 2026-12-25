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
}

extension BakeLayoutDumpLogic {
  /// Adds `drawnLines` to every node of a raw core dump whose text a label drew itself.
  static func addDrawnLines(
    jsonString: String, fromCore: (UInt) -> Bool = { _ in false }, resolve: (UInt) -> Int?
  ) -> String {
    guard let data = jsonString.data(using: .utf8),
          var obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          var nodes = obj["nodes"] as? [[String: Any]]
    else { return jsonString }
    for i in nodes.indices {
      guard nodes[i]["lines"] is NSNumber,
            let ptr = (nodes[i]["text_node_ptr"] ?? nodes[i]["node_ptr"]) as? NSNumber, ptr.uintValue != 0,
            let count = resolve(ptr.uintValue)
      else { continue }
      nodes[i]["drawnLines"] = count
    }
    obj["nodes"] = nodes
    guard let out = try? JSONSerialization.data(withJSONObject: obj) else { return jsonString }
    return String(decoding: out, as: UTF8.self)
  }
}
#endif
