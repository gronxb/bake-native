import CBakeNativeRust
import CoreFoundation
import Foundation

// MARK: - Storage Key Routing & Value Decoding

/// Parsed destination for a BakeNative host storage scalar key.
enum BakeStorageKeyRoute: Equatable, Sendable {
  case kv(storeId: String, itemKey: String)
  case secure(itemKey: String)
  case defaults(prefixedKey: String)
  case invalid
}

/// Pure storage key normalization, disk value decoding, and scalar stringification.
enum BakeStorageLogic {
  static func routeKey(_ key: String) -> BakeStorageKeyRoute {
    if key.hasPrefix("kv:") {
      let rest = String(key.dropFirst(3))
      guard let slash = rest.firstIndex(of: "/") else { return .invalid }
      let storeId = String(rest[..<slash])
      let itemKey = String(rest[rest.index(after: slash)...])
      guard !storeId.isEmpty, !itemKey.isEmpty else { return .invalid }
      return .kv(storeId: storeId, itemKey: itemKey)
    }
    if key.hasPrefix("secure:") {
      let itemKey = String(key.dropFirst(7))
      guard !itemKey.isEmpty else { return .invalid }
      return .secure(itemKey: itemKey)
    }
    return .defaults(prefixedKey: "bn.\(key)")
  }

  static func decodeDiskValue(_ raw: String) -> Any? {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty || trimmed == "null" || trimmed == "undefined" { return nil }
    if trimmed == "true" { return true }
    if trimmed == "false" { return false }
    if let d = Double(trimmed), d.isFinite { return d }
    if let data = trimmed.data(using: .utf8),
       let obj = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) {
      return obj is NSNull ? nil : obj
    }
    return raw
  }

  static func stringifyScalar(_ decoded: Any) -> String? {
    if let s = decoded as? String { return s }
    if let n = decoded as? NSNumber {
      if CFGetTypeID(n) == CFBooleanGetTypeID() {
        return n.boolValue ? "true" : "false"
      }
      let d = n.doubleValue
      if d.isFinite && d.truncatingRemainder(dividingBy: 1) == 0 && d >= Double(Int64.min) && d < Double(Int64.max) {
        return String(Int64(d))
      }
      return n.stringValue
    }
    if let b = decoded as? Bool { return b ? "true" : "false" }
    return nil
  }
}

// MARK: - C-String UTF-8 Writer & Decoder

/// Pure UTF-8 C-string buffer writing and decoding helpers.
enum BakeCStringWriter {
  /// Writes up to `cap - 1` UTF-8 bytes of `str` into `buf` without splitting multi-byte
  /// Unicode scalars, and always writes a trailing NUL byte when `buf != nil && cap > 0`.
  /// Returns the number of payload bytes written (excluding NUL).
  @discardableResult
  static func writeCString(_ str: String, to buf: UnsafeMutablePointer<CChar>?, cap: Int) -> Int {
    guard let buf, cap > 0 else { return 0 }
    let maxBytes = cap - 1
    var byteCount = 0
    if maxBytes > 0 {
      for scalar in str.unicodeScalars {
        let len = scalar.utf8.count
        if byteCount + len > maxBytes { break }
        byteCount += len
      }
    }
    var i = 0
    for b in str.utf8.prefix(byteCount) {
      buf[i] = CChar(bitPattern: b)
      i += 1
    }
    buf[i] = 0
    return i
  }

  static func decodeUTF8(_ ptr: UnsafePointer<CChar>?, length: Int) -> String {
    guard let ptr, length > 0 else { return "" }
    return String(decoding: UnsafeRawBufferPointer(start: ptr, count: length), as: UTF8.self)
  }
}

// MARK: - Fetch & HttpStream Request Parsing

/// Pure parsed representation of a JSI `fetch_start` request.
struct BakeFetchRequest: Equatable, Sendable {
  let url: URL
  let method: String
  let headers: [String: String]
  let body: Data?

  static func normalizeMethod(_ raw: String?) -> String {
    let trimmed = (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? "GET" : trimmed.uppercased()
  }

  static func normalizeHeaders(_ raw: [String: Any]) -> [String: String] {
    var out: [String: String] = [:]
    out.reserveCapacity(raw.count)
    for (k, v) in raw {
      if v is NSNull { continue }
      out[k] = (v as? String) ?? String(describing: v)
    }
    return out
  }

  static func normalizeResponseHeaders(_ allHeaderFields: [AnyHashable: Any]) -> [String: String] {
    var out: [String: String] = [:]
    out.reserveCapacity(allHeaderFields.count)
    for (k, v) in allHeaderFields {
      out[String(describing: k).lowercased()] = String(describing: v)
    }
    return out
  }

  static func isHttpOrHttps(_ url: URL) -> Bool {
    guard let scheme = url.scheme?.lowercased() else { return false }
    return scheme == "http" || scheme == "https"
  }

  static func parse(
    urlString: String,
    method: String,
    headers: [String: Any] = [:],
    body: String = ""
  ) -> BakeFetchRequest? {
    guard !urlString.isEmpty, let url = URL(string: urlString) else { return nil }
    let httpMethod = normalizeMethod(method)
    let normalizedHeaders = normalizeHeaders(headers)
    let bodyData: Data? = (!body.isEmpty && httpMethod != "GET" && httpMethod != "HEAD")
      ? Data(body.utf8)
      : nil
    return BakeFetchRequest(
      url: url,
      method: httpMethod,
      headers: normalizedHeaders,
      body: bodyData
    )
  }

  func toURLRequest() -> URLRequest {
    var req = URLRequest(url: url)
    req.httpMethod = method
    for (k, v) in headers {
      req.setValue(v, forHTTPHeaderField: k)
    }
    req.httpBody = body
    return req
  }
}

/// Stops at the first redirect: the response is then the 3xx itself, and no second address sees a request.
final class BakeRedirectStop: NSObject, URLSessionTaskDelegate, Sendable {
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}

/// Pure parsed representation of an `HttpStream.open` request and streaming helpers.
struct BakeHttpStreamRequest: Equatable, Sendable {
  let url: URL
  let urlString: String
  let method: String
  let credentials: String
  let headers: [String: String]
  let bodyData: Data?
  let stringBody: String?
  let hasBinaryBody: Bool
  let binary: Bool
  let buffered: Bool
  let followRedirects: Bool

  var shouldHandleCookies: Bool {
    credentials != "omit"
  }

  static func parse(args: [Any]) -> BakeHttpStreamRequest? {
    guard let urlStr = args.first as? String, !urlStr.isEmpty, let url = URL(string: urlStr) else {
      return nil
    }
    let opts = (args.count > 1 ? args[1] as? [String: Any] : nil) ?? [:]
    let method = BakeFetchRequest.normalizeMethod(opts["method"] as? String)
    let credentials = opts["credentials"] as? String ?? "same-origin"
    let normalizedHeaders = (opts["headers"] as? [String: Any]).map(BakeFetchRequest.normalizeHeaders) ?? [:]

    var bodyData: Data?
    var stringBody: String?
    var hasBinaryBody = false
    if method != "GET", method != "HEAD" {
      if let data = opts["body"] as? Data, !data.isEmpty {
        bodyData = data
        hasBinaryBody = true
      } else if let text = opts["body"] as? String, !text.isEmpty {
        bodyData = Data(text.utf8)
        stringBody = text
      }
    }
    let binary = opts["binary"] as? Bool == true
    let buffered = opts["stream"] as? Bool == false

    return BakeHttpStreamRequest(
      url: url,
      urlString: urlStr,
      method: method,
      credentials: credentials,
      headers: normalizedHeaders,
      bodyData: bodyData,
      stringBody: stringBody,
      hasBinaryBody: hasBinaryBody,
      binary: binary,
      buffered: buffered,
      followRedirects: (opts["redirect"] as? String ?? "follow") == "follow"
    )
  }

  func toURLRequest() -> URLRequest {
    var req = URLRequest(url: url)
    req.httpMethod = method
    req.httpShouldHandleCookies = shouldHandleCookies
    for (k, v) in headers {
      req.setValue(v, forHTTPHeaderField: k)
    }
    req.httpBody = bodyData
    return req
  }

  static func nextStreamId(after current: UInt32) -> (issued: UInt32, next: UInt32) {
    let issued = current == 0 ? 1 : current
    var next = issued &+ 1
    if next == 0 { next = 1 }
    return (issued, next)
  }

  static func parseAbortStreamId(args: [Any]) -> UInt32 {
    if let n = args.first as? NSNumber {
      return n.uint32Value
    }
    if let s = args.first as? String, let parsed = UInt32(s) {
      return parsed
    }
    return 0
  }

  /// Flush SSE lines immediately; legacy text listeners only flush at ASCII/UTF-8 boundaries.
  static func shouldFlushBuffer(
    lastByte: UInt8,
    bufferCount: Int,
    binary: Bool,
    flushThreshold: Int = 4096
  ) -> Bool {
    lastByte == 0x0A || (bufferCount >= flushThreshold && (binary || lastByte < 0x80))
  }
}

// MARK: - Event Flags & Handler Bitmask Decoding

/// Decoded `BAKE_HANDLER_*` bitmask flags from `BakeCHostVTable.set_handlers`.
struct BakeHandlerMaskFlags: Equatable, Sendable {
  let rawMask: UInt32
  let touchActionMask: UInt32
  let hasAnyHandler: Bool
  let wantsPress: Bool
  let wantsPointer: Bool
  let wantsScroll: Bool
  let isListBindOnly: Bool
  let wantsChange: Bool
  let wantsInput: Bool
  let wantsLoad: Bool
  let wantsDismiss: Bool

  var wantsSliderInput: Bool {
    wantsInput || wantsChange
  }
}

/// Pure bitmask and event-flag decoders for host event wiring and text editing cancellation.
enum BakeEventFlagDecoder {
  static let defaultPreventedBit: Int32 = 2
  static let listBindSlotMultiplier: Double = 16_777_216.0
  static let listAsksForItems = Int(BAKE_LIST_ASKS_FOR_ITEMS)
  static let listNewsAsk = Int(BAKE_LIST_NEWS_ASK)
  static let listNewsStop = Int(BAKE_LIST_NEWS_STOP)
  static let listNewsNoSlot = Int(BAKE_LIST_NEWS_NO_SLOT)
  static let stickyFixedEdgeBit: UInt32 = 16

  static func decodeHandlerMask(_ mask: UInt32) -> BakeHandlerMaskFlags {
    let touchMask = mask & (
      UInt32(BAKE_HANDLER_TOUCH_ACTION_NONE)
        | UInt32(BAKE_HANDLER_TOUCH_ACTION_PAN_X)
        | UInt32(BAKE_HANDLER_TOUCH_ACTION_PAN_Y)
    )
    return BakeHandlerMaskFlags(
      rawMask: mask,
      touchActionMask: touchMask,
      hasAnyHandler: mask != 0,
      wantsPress: (mask & UInt32(BAKE_HANDLER_PRESS)) != 0,
      wantsPointer: (mask & UInt32(BAKE_HANDLER_POINTER)) != 0,
      wantsScroll: (mask & UInt32(BAKE_HANDLER_SCROLL)) != 0,
      isListBindOnly: (mask & UInt32(BAKE_HANDLER_LIST_BIND_ONLY)) != 0,
      wantsChange: (mask & UInt32(BAKE_HANDLER_CHANGE)) != 0,
      wantsInput: (mask & UInt32(BAKE_HANDLER_INPUT)) != 0,
      wantsLoad: (mask & UInt32(BAKE_HANDLER_LOAD)) != 0,
      wantsDismiss: (mask & UInt32(BAKE_HANDLER_DISMISS)) != 0
    )
  }

  static func isDefaultPrevented(flags rc: Int32) -> Bool {
    (rc & defaultPreventedBit) != 0
  }

  static func shouldAllowKeyEvent(flags rc: Int32) -> Bool {
    !isDefaultPrevented(flags: rc)
  }

  static func shouldAllowBeforeInput(cancelable: Bool, flags rc: Int32) -> Bool {
    !cancelable || !isDefaultPrevented(flags: rc)
  }

  static func packListBindPayload(slotIdx: Int, position: Int) -> Double {
    Double(slotIdx) * listBindSlotMultiplier + Double(position)
  }

  static func isFixedPosition(edgeMask: UInt32) -> Bool {
    (edgeMask & stickyFixedEdgeBit) != 0
  }

  static func hasStickyConstraint(edgeMask: UInt32) -> Bool {
    edgeMask != 0
  }
}

// MARK: - View Command & Dialog Argument Parsing

/// Pure parsed view-command specification for `invokeViewCommandTyped`.
enum BakeViewCommandSpec: Equatable, Sendable {
  case play
  case pause
  case seek(seconds: Double?)
  case showModal
  case hideOverlay
  case unknown(viewName: String, command: String)

  static func decodeNodePointerBits(_ nodeKey: Double) -> UInt? {
    guard nodeKey.isFinite, nodeKey > 0, nodeKey.rounded() == nodeKey, nodeKey < Double(UInt.max) else { return nil }
    let bits = UInt(nodeKey)
    return bits == 0 ? nil : bits
  }

  static func parse(viewName: String, command: String, args: [Any]) -> BakeViewCommandSpec {
    switch command {
    case "play":
      return .play
    case "pause":
      return .pause
    case "seek":
      let secs = finiteDouble(args.first)
      return .seek(seconds: secs)
    case "showModal":
      return .showModal
    case "hideOverlay":
      return .hideOverlay
    default:
      return .unknown(viewName: viewName, command: command)
    }
  }

  private static func finiteDouble(_ value: Any?) -> Double? {
    guard let value else { return nil }
    if let n = value as? NSNumber {
      if CFGetTypeID(n) == CFBooleanGetTypeID() { return nil }
      let d = n.doubleValue
      return d.isFinite ? d : nil
    }
    if let d = value as? Double {
      return d.isFinite ? d : nil
    }
    return nil
  }
}

/// Platform-independent alert action style for `BakeDialogs.showAlert`.
enum BakeAlertActionStyle: Equatable, Sendable {
  case `default`
  case cancel
  case destructive
}

/// Pure parsed button entry for `BakeDialogs.showAlert`.
struct BakeAlertButtonSpec: Equatable, Sendable {
  let index: Int
  let title: String
  let style: BakeAlertActionStyle
}

/// Pure parsed alert specification guaranteeing at most one `.cancel` button.
struct BakeAlertSpec: Equatable, Sendable {
  let title: String?
  let message: String?
  let buttons: [BakeAlertButtonSpec]

  static func parse(rawJSON: String) -> BakeAlertSpec {
    let parsed = (try? JSONSerialization.jsonObject(with: Data(rawJSON.utf8)) as? [String: Any]) ?? [:]
    let rawTitle = (parsed["title"] as? String) ?? ""
    let rawMessage = (parsed["message"] as? String) ?? ""
    let rawButtons = (parsed["buttons"] as? [[String: Any]]) ?? []

    var resolvedButtons: [BakeAlertButtonSpec] = []
    if rawButtons.isEmpty {
      resolvedButtons.append(BakeAlertButtonSpec(index: 0, title: "OK", style: .default))
    } else {
      // UIAlertController throws NSInternalInconsistencyException if more than one action
      // uses `.cancel`. Keep `.cancel` on the first cancel button and fall back to `.default`.
      var hasCancelAction = false
      resolvedButtons.reserveCapacity(rawButtons.count)
      for (index, btn) in rawButtons.enumerated() {
        let label = (btn["text"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "OK"
        let styleStr = (btn["style"] as? String) ?? "default"
        let style: BakeAlertActionStyle
        if styleStr == "cancel" && !hasCancelAction {
          hasCancelAction = true
          style = .cancel
        } else if styleStr == "destructive" {
          style = .destructive
        } else {
          style = .default
        }
        resolvedButtons.append(BakeAlertButtonSpec(index: index, title: label, style: style))
      }
    }

    return BakeAlertSpec(
      title: rawTitle.isEmpty ? nil : rawTitle,
      message: rawMessage.isEmpty ? nil : rawMessage,
      buttons: resolvedButtons
    )
  }
}
