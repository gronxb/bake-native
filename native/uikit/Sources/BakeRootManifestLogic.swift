import CoreGraphics
import Foundation

/// Result of resolving a launch screen, active group, baked frame path, and merged params JSON.
struct BakeResolvedManifestScreen: Equatable, Sendable {
  let ok: Bool
  let screen: String?
  let group: String?
  let frameRelPath: String?
  let paramsJson: String?
}

/// Pure Swift manifest screen resolution, nested prop scalar extraction, and screen param encoding.
enum BakeManifestLogic {
  /// Reads a scalar value (`String`, `Int64`/`Double`/`NSNumber`, `Bool`) from a nested dictionary
  /// via a dot-separated path (e.g. `"user.profile.id"`).
  static func readNestedPropScalar(_ root: [String: Any], dottedPath: String) -> String? {
    let parts = dottedPath.split(separator: ".").map(String.init)
    guard !parts.isEmpty else { return nil }
    var cur: Any? = root
    for p in parts {
      guard let dict = cur as? [String: Any] else { return nil }
      cur = dict[p]
    }
    guard let value = cur else { return nil }
    return BakeStorageLogic.stringifyScalar(value)
  }

  /// Deterministically encodes non-empty screen params to sorted-key JSON, or `nil` when empty.
  static func encodeScreenParamsJson(_ params: [String: String]?) -> String? {
    guard let params, !params.isEmpty else { return nil }
    let clean = params.filter { !$0.key.isEmpty }
    guard !clean.isEmpty,
          let data = try? JSONSerialization.data(withJSONObject: clean, options: [.sortedKeys]),
          let json = String(data: data, encoding: .utf8)
    else { return nil }
    return json
  }

  /// Decodes a JSON object string into a Swift dictionary for JSI injection.
  static func decodeScreenParamsJson(_ json: String?) -> [String: Any]? {
    guard let json, !json.isEmpty,
          let data = json.data(using: .utf8),
          let dict = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    else { return nil }
    return dict
  }

  /// Extracts `props` and `storage` scalars requested by `bake_prefetch_input_keys_json`.
  static func collectPrefetchInputs(
    keysJson: String,
    initialProps: [String: Any]?,
    readStorage: (String) -> String?
  ) -> (propsJson: String?, storageJson: String?)? {
    guard let keysData = keysJson.data(using: .utf8),
          let keysObj = (try? JSONSerialization.jsonObject(with: keysData)) as? [String: Any]
    else { return nil }

    var propsDict: [String: String] = [:]
    if let propKeys = keysObj["props"] as? [String], let props = initialProps {
      for path in propKeys where !path.isEmpty {
        if let scalar = readNestedPropScalar(props, dottedPath: path) {
          propsDict[path] = scalar
        }
      }
    }
    var storageDict: [String: String] = [:]
    if let storageKeys = keysObj["storage"] as? [String] {
      for key in storageKeys where !key.isEmpty {
        if let scalar = readStorage(key) {
          storageDict[key] = scalar
        }
      }
    }
    return (
      propsJson: encodeScreenParamsJson(propsDict),
      storageJson: encodeScreenParamsJson(storageDict)
    )
  }

  /// Legacy single-screen bundles without `manifest.json` fall back from `frame.baked` to `app.baked`.
  static func shouldFallbackToAppBaked(
    bakedDataMissing: Bool,
    manifestDataMissing: Bool,
    explicitScreen: String?,
    frameRelPath: String?
  ) -> Bool {
    bakedDataMissing && manifestDataMissing && explicitScreen == nil && frameRelPath == "frame.baked"
  }

  /// Wraps raw C buffer outputs from `bake_resolve_screen` into a typed `BakeResolvedManifestScreen`.
  static func buildResolvedScreenFromCResult(
    rc: Int32,
    screen: String,
    group: String,
    frameRelPath: String,
    paramsJson: String
  ) -> BakeResolvedManifestScreen {
    BakeResolvedManifestScreen(
      ok: rc == 0,
      screen: (rc == 0 && !screen.isEmpty) ? screen : nil,
      group: !group.isEmpty ? group : nil,
      frameRelPath: (rc == 0 && !frameRelPath.isEmpty) ? frameRelPath : nil,
      paramsJson: (rc == 0 && !paramsJson.isEmpty) ? paramsJson : nil
    )
  }
}

/// Pure layout dump enrichment and line-count estimation helpers.
enum BakeLayoutDumpLogic {
  static func estimateLineCount(
    role: String,
    fontSize: Double,
    lineHeightSpec: String?,
    boxHeight: Double?,
    existingLines: Int?
  ) -> Int {
    if let existingLines { return existingLines }
    if role == "styledButton" || role == "button" { return 1 }
    let lhStr = lineHeightSpec ?? "normal"
    let lh: Double
    if lhStr.hasSuffix("px"), let v = Double(lhStr.dropLast(2)), v > 0 {
      lh = v
    } else {
      lh = max(1.0, fontSize * 1.2)
    }
    let h = boxHeight ?? lh
    return max(1, Int((h / lh).rounded()))
  }

  /// Enriches raw `bake_native_doc_layout_dump_json` output with resolved fonts, line counts,
  /// stripped pointer fields, and iOS metadata (`source`, `scale`, `fontScale`, `contentSize`).
  static func enrichLayoutDump(
    jsonString: String,
    defaultFontFamily: String,
    displayScale: CGFloat,
    fontScale: Float,
    contentSizeCategory: String,
    resolveNodeFontFamily: (UInt) -> String?
  ) -> [String: Any]? {
    guard let data = jsonString.data(using: .utf8),
          var obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    else { return nil }

    if var nodes = obj["nodes"] as? [[String: Any]] {
      for i in nodes.indices {
        var n = nodes[i]
        let role = n["role"] as? String ?? ""
        let txt = n["text"] as? String ?? ""
        if !txt.isEmpty && (role == "text" || role == "styledButton" || role == "button") {
          var resolvedFam = defaultFontFamily
          let nodePtrVal = (n["text_node_ptr"] as? NSNumber)?.uintValue
            ?? (n["node_ptr"] as? NSNumber)?.uintValue
            ?? 0
          if nodePtrVal != 0,
             let customFam = resolveNodeFontFamily(nodePtrVal),
             !customFam.isEmpty
          {
            resolvedFam = customFam
          }
          n["font"] = resolvedFam
          let fs = (n["fontSize"] as? NSNumber)?.doubleValue ?? 16.0
          let lhStr = n["lineHeight"] as? String
          let boxH: Double? = ((n["rect"] as? [NSNumber])?.count ?? 0) >= 4
            ? (n["rect"] as! [NSNumber])[3].doubleValue
            : nil
          let existingLines = (n["lines"] as? NSNumber)?.intValue
          if n["lines"] == nil {
            n["lines"] = estimateLineCount(
              role: role,
              fontSize: fs,
              lineHeightSpec: lhStr,
              boxHeight: boxH,
              existingLines: existingLines
            )
          }
        }
        n["node_ptr"] = nil
        n["text_node_ptr"] = nil
        nodes[i] = n
      }
      obj["nodes"] = nodes
    }
    obj["source"] = "ios"
    obj["scale"] = displayScale
    obj["fontScale"] = Double(fontScale)
    obj["contentSize"] = contentSizeCategory
    return obj
  }
}
