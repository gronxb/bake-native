#if canImport(UIKit)
import Foundation

/// Immutable Frame-0 prefetch descriptor handed to optional Brownfield `onPreparePrefetch` hooks.
public struct BakePrefetchDescriptor: Sendable {
  public let method: String
  public let url: String
  public let credentials: String
  public let ttlMs: Int
}

private struct TokenRefreshMapping: Sendable {
  let jsonPath: String
  let header: String
  let valueTemplate: String
  let storageKey: String?
}

private struct TokenRefreshConfig: Sendable {
  let url: String
  let method: String
  let headers: [String: String]
  let body: String?
  let when: String
  let onFailure: String
  let mappings: [TokenRefreshMapping]
}

/// Thread-safe redirect delegate enforcing `allowHttp`, cross-origin credential & sensitive-header
/// stripping, `credentials: "same-origin"` cookie isolation, and `301`/`302`/`303` POST->GET conversion.
private final class BakePrefetchRedirectDelegate: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
  private let allowHttp: Bool
  private let credentials: String
  private let sensitiveHeaders: Set<String>
  private let lock = NSLock()
  private var _wasRedirected = false
  private var _blockedRedirect = false

  init(allowHttp: Bool, credentials: String, sensitiveHeaders: Set<String>) {
    self.allowHttp = allowHttp
    self.credentials = credentials
    self.sensitiveHeaders = sensitiveHeaders
  }

  var wasRedirected: Bool {
    lock.lock()
    defer { lock.unlock() }
    return _wasRedirected
  }

  var blockedRedirect: Bool {
    lock.lock()
    defer { lock.unlock() }
    return _blockedRedirect
  }

  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest,
    completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) {
    guard let nextUrl = request.url,
          let nextComps = URLComponents(url: nextUrl, resolvingAgainstBaseURL: true),
          let nextScheme = nextComps.scheme?.lowercased(),
          nextScheme == "http" || nextScheme == "https",
          let nextHost = nextComps.host?.lowercased(),
          !nextHost.isEmpty
    else {
      lock.lock()
      _blockedRedirect = true
      lock.unlock()
      task.cancel()
      completionHandler(nil)
      return
    }

    if nextScheme == "http" && !allowHttp && !BakePrefetchStore.isLoopbackHost(nextHost) {
      lock.lock()
      _blockedRedirect = true
      lock.unlock()
      task.cancel()
      completionHandler(nil)
      return
    }

    var mutated = request
    let prevUrl = response.url ?? task.currentRequest?.url ?? task.originalRequest?.url
    let prevComps = prevUrl.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: true) }
    let prevScheme = prevComps?.scheme?.lowercased()
    let prevHost = prevComps?.host?.lowercased()
    let prevPort = prevComps?.port ?? (prevScheme == "https" ? 443 : 80)
    let nextPort = nextComps.port ?? (nextScheme == "https" ? 443 : 80)
    let crossOrigin = prevScheme != nextScheme || prevHost != nextHost || prevPort != nextPort

    if crossOrigin {
      if let fields = mutated.allHTTPHeaderFields {
        for key in fields.keys {
          let lk = key.lowercased()
          if lk == "authorization" || lk == "cookie" || lk == "proxy-authorization" || lk == "host"
            || sensitiveHeaders.contains(lk)
          {
            mutated.setValue(nil, forHTTPHeaderField: key)
          }
        }
      }
      if credentials != "include" {
        mutated.httpShouldHandleCookies = false
      }
    } else {
      mutated.httpShouldHandleCookies = credentials != "omit"
    }

    let status = response.statusCode
    let prevMethod = (task.currentRequest?.httpMethod ?? task.originalRequest?.httpMethod ?? "GET").uppercased()
    if ((status == 301 || status == 302) && prevMethod == "POST")
      || (status == 303 && prevMethod != "GET" && prevMethod != "HEAD")
    {
      mutated.httpMethod = "GET"
      mutated.httpBody = nil
      if let fields = mutated.allHTTPHeaderFields {
        for key in fields.keys {
          let lk = key.lowercased()
          if lk == "content-encoding" || lk == "content-language" || lk == "content-location"
            || lk == "content-type" || lk == "content-length" || lk == "transfer-encoding"
          {
            mutated.setValue(nil, forHTTPHeaderField: key)
          }
        }
      }
    }

    lock.lock()
    _wasRedirected = true
    lock.unlock()
    completionHandler(mutated)
  }
}

/// Modular Frame-0 HTTP prefetch store for UIKit (`BakeNativeRootView` / `BakeUIKitHost`).
///
/// Fires validated `bake-core::prefetch` requests on detached background tasks before Hermes
/// starts, supports cold-start `tokenRefresh` (`on401` / `always`) and `onPrepareRequest`,
/// buffers up to 2 MiB per entry on `@MainActor`, and hands off `completed` or `inFlight`
/// responses to `HttpStream.open` via generation-gated `DispatchQueue.main.async`.
@MainActor
final class BakePrefetchStore {
  static let maxBufferBytes = 2 * 1024 * 1024
  static let maxBodyBytes = 64 * 1024

  nonisolated private static let transportHeaders: Set<String> = [
    "user-agent", "host", "accept-encoding", "connection", "content-length",
  ]

  nonisolated private static let loopbackHosts: Set<String> = [
    "localhost", "127.0.0.1", "[::1]", "::1", "10.0.2.2",
  ]

  struct HeadInfo: Sendable {
    let status: Int
    let headers: [String: String]
    let finalUrl: String
    let redirected: Bool
  }

  private enum OutgoingEvent: Sendable {
    case open(streamId: UInt32, head: HeadInfo)
    case chunk(streamId: UInt32, data: Data, binary: Bool)
    case done(streamId: UInt32, status: Int, aborted: Bool)
    case error(streamId: UInt32, error: String, aborted: Bool)

    var streamId: UInt32 {
      switch self {
      case .open(let sid, _), .chunk(let sid, _, _), .done(let sid, _, _), .error(let sid, _, _):
        return sid
      }
    }
  }

  private enum Phase {
    case inFlight
    case completed(ContinuousClock.Instant)
    case discarded
  }

  private final class Entry {
    let method: String
    let canonicalUrl: String
    let credentials: String
    let declaredHeaders: [String: String]
    let hostInjectedHeaders: [String: String]
    var refreshedHeaders: [String: String] = [:]
    let body: String?
    let ttlDuration: Duration
    var phase: Phase = .inFlight
    var head: HeadInfo?
    var chunks: [Data] = []
    var bufferedBytes: Int = 0
    var attachedStreamId: UInt32?
    var attachedBinary: Bool = true
    var task: Task<Void, Never>?

    init(
      method: String,
      canonicalUrl: String,
      credentials: String,
      declaredHeaders: [String: String],
      hostInjectedHeaders: [String: String],
      body: String?,
      ttlDuration: Duration
    ) {
      self.method = method
      self.canonicalUrl = canonicalUrl
      self.credentials = credentials
      self.declaredHeaders = declaredHeaders
      self.hostInjectedHeaders = hostInjectedHeaders
      self.body = body
      self.ttlDuration = ttlDuration
    }
  }

  private var ownedSession: URLSession?
  private let injectedSession: URLSession?
  private let dispatchEvent: (String, [String: Any]) -> Void
  var onClaimed: ((Int) -> Void)?
  var onPersistStorage: ((String, String) -> Void)?
  private var unclaimed: [Entry] = []
  private var claimed: [UInt32: Entry] = [:]
  private var abortedStreamIds: Set<UInt32> = []
  private var generation: UInt64 = 0
  private var graceWorkItem: DispatchWorkItem?
  private(set) var startedCount: Int = 0
  private(set) var claimedCount: Int = 0

  init(session: URLSession? = nil, dispatchEvent: @escaping (String, [String: Any]) -> Void) {
    self.injectedSession = session
    self.dispatchEvent = dispatchEvent
  }

  private func activeSession() -> URLSession {
    if let injectedSession { return injectedSession }
    if let ownedSession { return ownedSession }
    let cfg = URLSessionConfiguration.default
    cfg.timeoutIntervalForRequest = 30
    cfg.timeoutIntervalForResource = 30
    let sess = URLSession(configuration: cfg)
    ownedSession = sess
    return sess
  }

  nonisolated static func isLoopbackHost(_ host: String) -> Bool {
    loopbackHosts.contains(host.lowercased())
  }

  nonisolated static func canonicalizeUrl(_ raw: String, allowHttp: Bool = true) -> String? {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, let comps = URLComponents(string: trimmed) else { return nil }
    guard comps.user == nil && comps.password == nil else { return nil }
    guard let scheme = comps.scheme?.lowercased(), scheme == "http" || scheme == "https" else {
      return nil
    }
    guard let rawHost = comps.host?.lowercased(), !rawHost.isEmpty else { return nil }
    if scheme == "http" && !allowHttp && !isLoopbackHost(rawHost) {
      return nil
    }
    let host = (rawHost.contains(":") && !rawHost.hasPrefix("[")) ? "[\(rawHost)]" : rawHost
    let defaultPort = scheme == "https" ? 443 : 80
    let portStr: String
    if let p = comps.port, p != defaultPort {
      portStr = ":\(p)"
    } else {
      portStr = ""
    }
    let path = comps.percentEncodedPath.isEmpty ? "/" : comps.percentEncodedPath
    let query = comps.percentEncodedQuery.map { "?\($0)" } ?? ""
    let frag = comps.percentEncodedFragment.map { "#\($0)" } ?? ""
    return "\(scheme)://\(host)\(portStr)\(path)\(query)\(frag)"
  }

  nonisolated static func normalizeHeaders(
    _ headers: [String: String],
    ignoredKeys: Set<String> = []
  ) -> [String: String] {
    var out: [String: String] = [:]
    for (k, v) in headers {
      let lk = k.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      if lk.isEmpty || transportHeaders.contains(lk) || ignoredKeys.contains(lk) { continue }
      out[lk] = v.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    return out
  }

  private static func parseTokenRefresh(_ raw: Any?) -> TokenRefreshConfig? {
    guard let dict = raw as? [String: Any],
          let url = dict["url"] as? String, !url.isEmpty,
          let rawMappings = dict["mappings"] as? [[String: Any]], !rawMappings.isEmpty
    else { return nil }
    let method = (dict["method"] as? String ?? "POST").uppercased()
    let headers = (dict["headers"] as? [String: String]) ?? [:]
    let body = (dict["body"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let when = (dict["when"] as? String) ?? "on401"
    let onFailure = (dict["onFailure"] as? String) ?? "useStoredHeaders"
    var mappings: [TokenRefreshMapping] = []
    for m in rawMappings {
      guard let jp = m["jsonPath"] as? String, !jp.isEmpty,
            let hdr = m["header"] as? String, !hdr.isEmpty
      else { continue }
      let tpl = (m["valueTemplate"] as? String) ?? "{{value}}"
      let sk = (m["storageKey"] as? String).flatMap { $0.isEmpty ? nil : $0 }
      mappings.append(TokenRefreshMapping(jsonPath: jp, header: hdr.lowercased(), valueTemplate: tpl, storageKey: sk))
    }
    guard !mappings.isEmpty else { return nil }
    return TokenRefreshConfig(
      url: url,
      method: method,
      headers: headers,
      body: body,
      when: when,
      onFailure: onFailure,
      mappings: mappings
    )
  }

  func startFromResolvedJson(
    _ json: String,
    allowHttp: Bool = false,
    onPrepareRequest: ((inout URLRequest) -> Bool)? = nil,
    onPrepare: ((BakePrefetchDescriptor, inout URLRequest) -> Bool)? = nil
  ) {
    guard let data = json.data(using: .utf8),
          let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]]
    else { return }

    for item in arr {
      let method = (item["method"] as? String ?? "GET").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
      guard method == "GET" || method == "HEAD" || method == "POST" else { continue }
      guard let urlStr = item["url"] as? String, let url = URL(string: urlStr) else { continue }
      let credentials = item["credentials"] as? String ?? "same-origin"
      let ttlMs = max(1_000, min(60_000, (item["ttlMs"] as? NSNumber)?.intValue ?? 15_000))
      let rawBody = item["body"] as? String
      let initialBody = (rawBody?.isEmpty == false) ? rawBody : nil
      if method != "POST" && initialBody != nil { continue }

      var sensitiveHeaders = Set<String>()
      if let rawSens = item["sensitiveHeaders"] as? [String] {
        for s in rawSens {
          let ls = s.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
          if !ls.isEmpty { sensitiveHeaders.insert(ls) }
        }
      }
      let tokenRefresh = Self.parseTokenRefresh(item["tokenRefresh"])

      var req = URLRequest(url: url)
      req.httpMethod = method
      req.httpShouldHandleCookies = credentials != "omit"
      if let initialBody {
        let bodyData = Data(initialBody.utf8)
        guard bodyData.count <= Self.maxBodyBytes else { continue }
        req.httpBody = bodyData
      }
      var declaredKeys = Set<String>()
      if let rawHeaders = item["headers"] as? [String: String] {
        for (k, v) in rawHeaders {
          let lk = k.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
          if !lk.isEmpty { declaredKeys.insert(lk) }
          req.setValue(v, forHTTPHeaderField: k)
        }
      }

      if let onPrepareRequest, !onPrepareRequest(&req) {
        continue
      }
      let desc = BakePrefetchDescriptor(
        method: method,
        url: urlStr,
        credentials: credentials,
        ttlMs: ttlMs
      )
      if let onPrepare, !onPrepare(desc, &req) {
        continue
      }
      let finalMethod = (req.httpMethod ?? method).trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
      guard finalMethod == "GET" || finalMethod == "HEAD" || finalMethod == "POST" else { continue }
      guard let finalUrlObj = req.url else { continue }
      let finalReqUrl = finalUrlObj.absoluteString
      guard let canon = Self.canonicalizeUrl(finalReqUrl, allowHttp: allowHttp) else { continue }
      let finalBody: String?
      if let bodyData = req.httpBody, !bodyData.isEmpty {
        guard finalMethod == "POST", bodyData.count <= Self.maxBodyBytes,
              let decoded = String(data: bodyData, encoding: .utf8)
        else { continue }
        finalBody = decoded
      } else {
        finalBody = nil
      }

      let finalHeaders = req.allHTTPHeaderFields ?? [:]
      var hostInjectedHeaders: [String: String] = [:]
      for (k, v) in finalHeaders {
        let lk = k.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if !lk.isEmpty && !declaredKeys.contains(lk) {
          hostInjectedHeaders[lk] = v.trimmingCharacters(in: .whitespacesAndNewlines)
          sensitiveHeaders.insert(lk)
        }
      }
      let normalizedDeclared = Self.normalizeHeaders(finalHeaders, ignoredKeys: Set(hostInjectedHeaders.keys))

      let entry = Entry(
        method: finalMethod,
        canonicalUrl: canon,
        credentials: credentials,
        declaredHeaders: normalizedDeclared,
        hostInjectedHeaders: hostInjectedHeaders,
        body: finalBody,
        ttlDuration: .milliseconds(ttlMs)
      )
      unclaimed.append(entry)
      startedCount += 1
      launchEntry(
        entry,
        request: req,
        initialUrl: finalReqUrl,
        allowHttp: allowHttp,
        credentials: credentials,
        sensitiveHeaders: sensitiveHeaders,
        tokenRefresh: tokenRefresh
      )
    }
  }

  nonisolated private static func extractJsonDotPath(_ data: Data, path: String) -> String? {
    guard let obj = try? JSONSerialization.jsonObject(with: data) else { return nil }
    var cur: Any? = obj
    for part in path.split(separator: ".").map(String.init) {
      guard let dict = cur as? [String: Any] else { return nil }
      cur = dict[part]
    }
    let str: String?
    if let s = cur as? String {
      str = s
    } else if let n = cur as? NSNumber {
      str = n.stringValue
    } else {
      str = nil
    }
    guard let val = str, !val.isEmpty, !val.contains("\r"), !val.contains("\n"), !val.contains("\0") else {
      return nil
    }
    return val
  }

  nonisolated private static func executeTokenRefresh(
    _ config: TokenRefreshConfig,
    session: URLSession,
    allowHttp: Bool
  ) async -> (headers: [String: String], persisted: [(String, String)])? {
    guard let url = URL(string: config.url),
          Self.canonicalizeUrl(config.url, allowHttp: allowHttp) != nil
    else { return nil }
    var req = URLRequest(url: url)
    req.httpMethod = config.method
    req.httpShouldHandleCookies = false
    for (k, v) in config.headers {
      req.setValue(v, forHTTPHeaderField: k)
    }
    if let body = config.body, config.method == "POST" {
      req.httpBody = Data(body.utf8)
    }
    let delegate = BakePrefetchRedirectDelegate(allowHttp: allowHttp, credentials: "omit", sensitiveHeaders: [])
    do {
      let (data, response) = try await session.data(for: req, delegate: delegate)
      guard !delegate.blockedRedirect,
            let http = response as? HTTPURLResponse,
            (200..<300).contains(http.statusCode),
            data.count <= 64 * 1024
      else { return nil }
      var mappedHeaders: [String: String] = [:]
      var persisted: [(String, String)] = []
      for m in config.mappings {
        guard let rawVal = Self.extractJsonDotPath(data, path: m.jsonPath) else { return nil }
        let formatted = m.valueTemplate.contains("{{value}}")
          ? m.valueTemplate.replacingOccurrences(of: "{{value}}", with: rawVal)
          : (m.valueTemplate.isEmpty ? rawVal : m.valueTemplate)
        guard !formatted.isEmpty, !formatted.contains("\r"), !formatted.contains("\n"), !formatted.contains("\0")
        else { return nil }
        mappedHeaders[m.header] = formatted
        if let sk = m.storageKey {
          persisted.append((sk, rawVal))
        }
      }
      return mappedHeaders.isEmpty ? nil : (mappedHeaders, persisted)
    } catch {
      return nil
    }
  }

  private func applyRefreshedHeaders(
    _ entry: Entry?,
    headers: [String: String],
    persisted: [(String, String)]
  ) {
    for (k, v) in persisted {
      onPersistStorage?(k, v)
    }
    if let entry {
      entry.refreshedHeaders = Self.normalizeHeaders(headers)
    }
  }

  private func launchEntry(
    _ entry: Entry,
    request: URLRequest,
    initialUrl: String,
    allowHttp: Bool,
    credentials: String,
    sensitiveHeaders: Set<String>,
    tokenRefresh: TokenRefreshConfig?
  ) {
    let sess = activeSession()
    let entryRef = UncheckedEntryRef(entry)
    entry.task = Task.detached(priority: .userInitiated) { [weak self] in
      var currentReq = request
      var statusCode = 200

      // Pre-flight refresh (`when: "always"`).
      if let tr = tokenRefresh, tr.when == "always" {
        if let refreshed = await Self.executeTokenRefresh(tr, session: sess, allowHttp: allowHttp) {
          for (hk, hv) in refreshed.headers {
            currentReq.setValue(hv, forHTTPHeaderField: hk)
          }
          await self?.applyRefreshedHeaders(entryRef.value, headers: refreshed.headers, persisted: refreshed.persisted)
        } else if tr.onFailure == "skip" {
          await self?.finishEntry(entryRef.value, status: 0, error: "Token refresh failed", aborted: false)
          return
        }
      }

      var attempt = 0
      while true {
        let redirectDelegate = BakePrefetchRedirectDelegate(
          allowHttp: allowHttp,
          credentials: credentials,
          sensitiveHeaders: sensitiveHeaders
        )
        do {
          let (bytes, response) = try await sess.bytes(for: currentReq, delegate: redirectDelegate)
          if Task.isCancelled || redirectDelegate.blockedRedirect {
            await self?.finishEntry(entryRef.value, status: statusCode, error: nil, aborted: true)
            return
          }
          statusCode = (response as? HTTPURLResponse)?.statusCode ?? 200
          if statusCode == 401, attempt == 0, let tr = tokenRefresh, tr.when == "on401" {
            if let refreshed = await Self.executeTokenRefresh(tr, session: sess, allowHttp: allowHttp) {
              for (hk, hv) in refreshed.headers {
                currentReq.setValue(hv, forHTTPHeaderField: hk)
              }
              await self?.applyRefreshedHeaders(entryRef.value, headers: refreshed.headers, persisted: refreshed.persisted)
              attempt += 1
              continue
            }
          }
          let headers = Self.serializeResponseHeaders(response)
          let finalUrl = response.url?.absoluteString ?? initialUrl
          let head = HeadInfo(
            status: statusCode,
            headers: headers,
            finalUrl: finalUrl,
            redirected: redirectDelegate.wasRedirected
          )
          let shouldContinue = await self?.recordHead(entryRef.value, head: head) ?? false
          if !shouldContinue { return }

          var buffer: [UInt8] = []
          buffer.reserveCapacity(4096)
          for try await byte in bytes {
            if Task.isCancelled { break }
            buffer.append(byte)
            let flushNow = buffer.count >= 16_384 || (byte == 0x0A && buffer.count >= 128)
            if flushNow {
              let chunk = Data(buffer)
              buffer.removeAll(keepingCapacity: true)
              let ok = await self?.recordChunk(entryRef.value, data: chunk) ?? false
              if !ok { return }
            }
          }
          if !buffer.isEmpty && !Task.isCancelled {
            let chunk = Data(buffer)
            let ok = await self?.recordChunk(entryRef.value, data: chunk) ?? false
            if !ok { return }
          }
          await self?.finishEntry(entryRef.value, status: statusCode, error: nil, aborted: Task.isCancelled)
          return
        } catch {
          let cancelled = Task.isCancelled || redirectDelegate.blockedRedirect
            || (error as NSError).code == NSURLErrorCancelled
          await self?.finishEntry(
            entryRef.value,
            status: statusCode,
            error: error.localizedDescription,
            aborted: cancelled
          )
          return
        }
      }
    }
  }

  private struct UncheckedEntryRef: @unchecked Sendable {
    weak var value: Entry?
    init(_ value: Entry) { self.value = value }
  }

  private func recordHead(_ entry: Entry?, head: HeadInfo) -> Bool {
    guard let entry, case .inFlight = entry.phase else { return false }
    if entry.attachedStreamId == nil && !(200..<300).contains(head.status) {
      entry.task?.cancel()
      entry.chunks.removeAll()
      entry.phase = .discarded
      unclaimed.removeAll { $0 === entry }
      return false
    }
    entry.head = head
    if let sid = entry.attachedStreamId {
      enqueueEvent(.open(streamId: sid, head: head))
    }
    return true
  }

  private func recordChunk(_ entry: Entry?, data: Data) -> Bool {
    guard let entry, case .inFlight = entry.phase else { return false }
    if let sid = entry.attachedStreamId {
      enqueueEvent(.chunk(streamId: sid, data: data, binary: entry.attachedBinary))
      return true
    }
    if entry.bufferedBytes + data.count > Self.maxBufferBytes {
      entry.task?.cancel()
      entry.chunks.removeAll()
      entry.phase = .discarded
      unclaimed.removeAll { $0 === entry }
      return false
    }
    entry.bufferedBytes += data.count
    entry.chunks.append(data)
    return true
  }

  private func finishEntry(_ entry: Entry?, status: Int, error: String?, aborted: Bool) {
    guard let entry, case .inFlight = entry.phase else { return }
    if let sid = entry.attachedStreamId {
      entry.phase = .discarded
      entry.chunks.removeAll()
      claimed.removeValue(forKey: sid)
      if aborted {
        enqueueEvent(.error(streamId: sid, error: error ?? "The operation was aborted.", aborted: true))
      } else if let error {
        enqueueEvent(.error(streamId: sid, error: error, aborted: false))
      } else {
        enqueueEvent(.done(streamId: sid, status: status, aborted: false))
      }
      return
    }
    if error == nil && !aborted && entry.head != nil && (200..<300).contains(status) {
      entry.phase = .completed(.now)
    } else {
      entry.chunks.removeAll()
      entry.phase = .discarded
      unclaimed.removeAll { $0 === entry }
    }
  }

  private func enqueueEvent(_ event: OutgoingEvent) {
    let expectedGen = generation
    let sid = event.streamId
    DispatchQueue.main.async { [weak self] in
      MainActor.assumeIsolated {
        guard let self, self.generation == expectedGen else { return }
        if self.abortedStreamIds.contains(sid) { return }
        switch event {
        case .open(let streamId, let head):
          self.dispatchEvent("HttpStream.open", [
            "id": Int(streamId),
            "status": head.status,
            "headers": head.headers,
            "url": head.finalUrl,
            "redirected": head.redirected,
            "prefetched": true,
          ])
        case .chunk(let streamId, let data, let binary):
          let chunk: Any = binary ? data : String(decoding: data, as: UTF8.self)
          self.dispatchEvent("HttpStream.chunk", ["id": Int(streamId), "chunk": chunk])
        case .done(let streamId, let status, let aborted):
          self.dispatchEvent("HttpStream.done", [
            "id": Int(streamId),
            "status": status,
            "aborted": aborted,
          ])
        case .error(let streamId, let error, let aborted):
          self.dispatchEvent("HttpStream.error", [
            "id": Int(streamId),
            "error": error,
            "aborted": aborted,
          ])
        }
      }
    }
  }

  private static func headersMatch(
    entry: Entry,
    requestedHeaders: [String: String]
  ) -> Bool {
    let normReqAll = Self.normalizeHeaders(requestedHeaders)
    for (k, injectedVal) in entry.hostInjectedHeaders {
      if let jsVal = normReqAll[k], jsVal != injectedVal {
        return false
      }
    }
    let normReqWithoutInjected = normReqAll.filter { !entry.hostInjectedHeaders.keys.contains($0.key) }
    if entry.declaredHeaders == normReqWithoutInjected {
      return true
    }
    if !entry.refreshedHeaders.isEmpty {
      var withRefreshed = entry.declaredHeaders
      for (k, v) in entry.refreshedHeaders {
        withRefreshed[k] = v
      }
      if withRefreshed == normReqWithoutInjected {
        return true
      }
    }
    return false
  }

  func claim(
    streamId: UInt32,
    method: String,
    url: String,
    headers: [String: String],
    body: String? = nil,
    credentials: String,
    binary: Bool
  ) -> Bool {
    let upper = method.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
    guard upper == "GET" || upper == "HEAD" || upper == "POST" else { return false }
    guard let canon = Self.canonicalizeUrl(url, allowHttp: true) else { return false }
    let normCreds = (credentials == "include" || credentials == "omit") ? credentials : "same-origin"
    let normBody = (body?.isEmpty == false) ? body : nil

    unclaimed.removeAll { if case .discarded = $0.phase { return true } else { return false } }
    guard let idx = unclaimed.firstIndex(where: { e in
      if case .discarded = e.phase { return false }
      return e.method == upper &&
        e.canonicalUrl == canon &&
        e.credentials == normCreds &&
        e.body == normBody &&
        Self.headersMatch(entry: e, requestedHeaders: headers)
    }) else {
      return false
    }
    let entry = unclaimed.remove(at: idx)

    switch entry.phase {
    case .completed(let completedAt):
      if completedAt.duration(to: .now) > entry.ttlDuration {
        entry.phase = .discarded
        entry.chunks.removeAll()
        return false
      }
      guard let head = entry.head else {
        entry.phase = .discarded
        return false
      }
      let drained = entry.chunks
      entry.chunks.removeAll()
      entry.phase = .discarded
      claimedCount += 1
      onClaimed?(claimedCount)
      enqueueEvent(.open(streamId: streamId, head: head))
      for chunk in drained where !chunk.isEmpty {
        enqueueEvent(.chunk(streamId: streamId, data: chunk, binary: binary))
      }
      enqueueEvent(.done(streamId: streamId, status: head.status, aborted: false))
      return true

    case .inFlight:
      entry.attachedStreamId = streamId
      entry.attachedBinary = binary
      claimed[streamId] = entry
      claimedCount += 1
      onClaimed?(claimedCount)
      if let head = entry.head {
        enqueueEvent(.open(streamId: streamId, head: head))
      }
      for chunk in entry.chunks where !chunk.isEmpty {
        enqueueEvent(.chunk(streamId: streamId, data: chunk, binary: binary))
      }
      entry.chunks.removeAll()
      return true

    case .discarded:
      return false
    }
  }

  func abort(streamId: UInt32) -> Bool {
    guard let entry = claimed.removeValue(forKey: streamId) else { return false }
    abortedStreamIds.insert(streamId)
    entry.task?.cancel()
    return true
  }

  func cancelAll() {
    generation &+= 1
    graceWorkItem?.cancel()
    graceWorkItem = nil
    abortedStreamIds.removeAll()
    startedCount = 0
    claimedCount = 0
    for e in unclaimed {
      e.task?.cancel()
      e.chunks.removeAll()
      e.phase = .discarded
    }
    unclaimed.removeAll()
    for e in claimed.values {
      e.task?.cancel()
      e.chunks.removeAll()
      e.phase = .discarded
    }
    claimed.removeAll()
  }

  func shutdown() {
    cancelAll()
    ownedSession?.invalidateAndCancel()
    ownedSession = nil
  }

  func scheduleGraceCleanup(after seconds: TimeInterval = 3.0) {
    graceWorkItem?.cancel()
    let expectedGen = generation
    let item = DispatchWorkItem { [weak self] in
      MainActor.assumeIsolated {
        guard let self, self.generation == expectedGen else { return }
        for e in self.unclaimed {
          e.task?.cancel()
          e.chunks.removeAll()
          e.phase = .discarded
        }
        self.unclaimed.removeAll()
      }
    }
    graceWorkItem = item
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: item)
  }

  nonisolated private static func serializeResponseHeaders(_ response: URLResponse) -> [String: String] {
    var out: [String: String] = [:]
    guard let http = response as? HTTPURLResponse else { return out }
    for (k, v) in http.allHeaderFields {
      out[String(describing: k).lowercased()] = String(describing: v)
    }
    return out
  }
}
#endif
