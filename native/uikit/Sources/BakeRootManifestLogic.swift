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

/// One ancestor in a view's superview chain, captured in window coordinates for pure visibility math.
struct BakeLayoutDumpAncestorClip: Equatable, Sendable {
  let frameInWindow: CGRect
  let clipsToBounds: Bool
  let isHidden: Bool
  let alpha: CGFloat
  let isPageScrollContainer: Bool
}

/// Real UIKit view geometry and visibility snapshot for one dumped node.
struct BakeLayoutDumpViewSnapshot: Equatable, Sendable {
  let inWindow: Bool
  let isHidden: Bool
  let effectiveAlpha: CGFloat
  let windowFrame: CGRect
  let clippedWindowFrame: CGRect
  let documentFrame: CGRect?
  let innerClippedDocumentFrame: CGRect?
  let inPresentedWindow: Bool
  let resolvedFontFamily: String?

  var isVisibleOnScreen: Bool {
    inWindow && !isHidden && effectiveAlpha > 0.001
      && clippedWindowFrame.width > 0 && clippedWindowFrame.height > 0
  }
}

/// Pure layout dump enrichment, view visibility math, and line-count estimation helpers.
enum BakeLayoutDumpLogic {
  private static func round3(_ value: CGFloat) -> Double {
    guard value.isFinite else { return 0 }
    return (Double(value) * 1000.0).rounded() / 1000.0
  }

  private static func rectArray(_ rect: CGRect) -> [Double] {
    guard !rect.isNull, !rect.isInfinite else { return [0.0, 0.0, 0.0, 0.0] }
    return [round3(rect.minX), round3(rect.minY), round3(rect.width), round3(rect.height)]
  }

  private static func safeIntersect(_ lhs: CGRect, _ rhs: CGRect) -> CGRect {
    guard !lhs.isNull, !rhs.isNull, lhs.width > 0, lhs.height > 0, rhs.width > 0, rhs.height > 0 else {
      return .zero
    }
    let inter = lhs.intersection(rhs)
    if inter.isNull || inter.width <= 0 || inter.height <= 0 {
      return .zero
    }
    return inter
  }

  /// Pure computation of a view's real window frame, clipping-ancestor intersection, visibility,
  /// and document-space bounds without requiring UIKit types.
  static func computeViewVisibility(
    inWindow: Bool,
    viewFrameInWindow: CGRect,
    viewIsHidden: Bool,
    viewAlpha: CGFloat,
    windowBounds: CGRect?,
    ancestors: [BakeLayoutDumpAncestorClip],
    documentOriginInWindow: CGPoint,
    inPresentedWindow: Bool,
    resolvedFontFamily: String? = nil
  ) -> BakeLayoutDumpViewSnapshot {
    let clampedSelfAlpha = viewAlpha.isFinite ? min(max(viewAlpha, 0), 1) : 0
    guard inWindow else {
      return BakeLayoutDumpViewSnapshot(
        inWindow: false,
        isHidden: viewIsHidden,
        effectiveAlpha: clampedSelfAlpha,
        windowFrame: .zero,
        clippedWindowFrame: .zero,
        documentFrame: nil,
        innerClippedDocumentFrame: nil,
        inPresentedWindow: false,
        resolvedFontFamily: resolvedFontFamily
      )
    }

    var hidden = viewIsHidden
    var effectiveAlpha = clampedSelfAlpha
    var clippedWindow = viewFrameInWindow
    var innerClippedWindow = viewFrameInWindow

    for anc in ancestors {
      if anc.isHidden { hidden = true }
      let ancAlpha = anc.alpha.isFinite ? min(max(anc.alpha, 0), 1) : 0
      effectiveAlpha *= ancAlpha
      if anc.clipsToBounds {
        clippedWindow = safeIntersect(clippedWindow, anc.frameInWindow)
        if !anc.isPageScrollContainer {
          innerClippedWindow = safeIntersect(innerClippedWindow, anc.frameInWindow)
        }
      }
    }

    if let windowBounds {
      clippedWindow = safeIntersect(clippedWindow, windowBounds)
    }

    if hidden || effectiveAlpha <= 0.001 {
      clippedWindow = .zero
      innerClippedWindow = .zero
    }

    let documentFrame = CGRect(
      x: viewFrameInWindow.minX - documentOriginInWindow.x,
      y: viewFrameInWindow.minY - documentOriginInWindow.y,
      width: viewFrameInWindow.width,
      height: viewFrameInWindow.height
    )
    let innerClippedDocumentFrame: CGRect
    if innerClippedWindow.width > 0 && innerClippedWindow.height > 0 {
      innerClippedDocumentFrame = CGRect(
        x: innerClippedWindow.minX - documentOriginInWindow.x,
        y: innerClippedWindow.minY - documentOriginInWindow.y,
        width: innerClippedWindow.width,
        height: innerClippedWindow.height
      )
    } else {
      innerClippedDocumentFrame = .zero
    }

    return BakeLayoutDumpViewSnapshot(
      inWindow: true,
      isHidden: hidden,
      effectiveAlpha: effectiveAlpha,
      windowFrame: viewFrameInWindow,
      clippedWindowFrame: clippedWindow,
      documentFrame: documentFrame,
      innerClippedDocumentFrame: innerClippedDocumentFrame,
      inPresentedWindow: inPresentedWindow,
      resolvedFontFamily: resolvedFontFamily
    )
  }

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
    enrichLayoutDump(
      jsonString: jsonString,
      defaultFontFamily: defaultFontFamily,
      displayScale: displayScale,
      fontScale: fontScale,
      contentSizeCategory: contentSizeCategory,
      resolveNodeFontFamily: resolveNodeFontFamily,
      resolveNodeViewSnapshot: { _ in nil }
    )
  }

  /// Enriches raw `bake_native_doc_layout_dump_json` output with real UIKit view geometry,
  /// clipping, visibility, window attachment, resolved fonts, line counts, stripped pointer
  /// fields, and iOS metadata (`source`, `scale`, `fontScale`, `contentSize`).
  static func enrichLayoutDump(
    jsonString: String,
    defaultFontFamily: String,
    displayScale: CGFloat,
    fontScale: Float,
    contentSizeCategory: String,
    resolveNodeFontFamily: (UInt) -> String?,
    resolveNodeViewSnapshot: (UInt) -> BakeLayoutDumpViewSnapshot?
  ) -> [String: Any]? {
    guard let data = jsonString.data(using: .utf8),
          var obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    else { return nil }

    let snapTol = (1.0 / max(1.0, Double(displayScale))) + 0.01

    if var nodes = obj["nodes"] as? [[String: Any]] {
      for i in nodes.indices {
        var n = nodes[i]
        let nodePtrVal = (n["node_ptr"] as? NSNumber)?.uintValue ?? 0
        let textPtrVal = (n["text_node_ptr"] as? NSNumber)?.uintValue ?? nodePtrVal

        let snapshot = nodePtrVal != 0 ? resolveNodeViewSnapshot(nodePtrVal) : nil
        if let snapshot {
          n["inWindow"] = snapshot.inWindow
          n["isHidden"] = snapshot.isHidden
          n["alpha"] = round3(snapshot.effectiveAlpha)
          n["onScreen"] = snapshot.isVisibleOnScreen
          n["viewFrame"] = rectArray(snapshot.windowFrame)
          n["visibleFrame"] = rectArray(snapshot.clippedWindowFrame)
          if snapshot.inPresentedWindow {
            n["inPresentedWindow"] = true
          }
          if !snapshot.inWindow || snapshot.isHidden || snapshot.effectiveAlpha <= 0.001 {
            if let coreRect = n["rect"] {
              n["coreRect"] = coreRect
            }
            n["rect"] = [0.0, 0.0, 0.0, 0.0]
            n["visibleRect"] = [0.0, 0.0, 0.0, 0.0]
          } else if let docFrame = snapshot.documentFrame {
            if let coreNums = n["rect"] as? [NSNumber], coreNums.count >= 4 {
              let cx = coreNums[0].doubleValue
              let cy = coreNums[1].doubleValue
              let cw = coreNums[2].doubleValue
              let ch = coreNums[3].doubleValue
              let diff = max(
                abs(Double(docFrame.minX) - cx),
                abs(Double(docFrame.minY) - cy),
                abs(Double(docFrame.maxX) - (cx + cw)),
                abs(Double(docFrame.maxY) - (cy + ch))
              )
              if diff > snapTol {
                n["coreRect"] = coreNums
                n["rect"] = rectArray(docFrame)
              }
            } else {
              n["rect"] = rectArray(docFrame)
            }
            if let innerVisible = snapshot.innerClippedDocumentFrame {
              n["visibleRect"] = rectArray(innerVisible)
              let clipped = abs(Double(innerVisible.minX - docFrame.minX)) > 0.01
                || abs(Double(innerVisible.minY - docFrame.minY)) > 0.01
                || abs(Double(innerVisible.width - docFrame.width)) > 0.01
                || abs(Double(innerVisible.height - docFrame.height)) > 0.01
              if clipped {
                n["clipped"] = true
              }
            }
          }
        }

        let role = n["role"] as? String ?? ""
        let txt = n["text"] as? String ?? ""
        if !txt.isEmpty && (role == "text" || role == "styledButton" || role == "button") {
          var resolvedFam = defaultFontFamily
          if textPtrVal != 0,
             let customFam = resolveNodeFontFamily(textPtrVal),
             !customFam.isEmpty
          {
            resolvedFam = customFam
          } else if let snapFam = snapshot?.resolvedFontFamily, !snapFam.isEmpty {
            resolvedFam = snapFam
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
