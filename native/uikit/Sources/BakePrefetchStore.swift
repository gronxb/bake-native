#if canImport(UIKit)
import Foundation
import CBakeNativeRust

/// Immutable Frame-0 prefetch descriptor handed to optional Brownfield `onPreparePrefetch` hooks.
public struct BakePrefetchDescriptor: Sendable {
  public let method: String
  public let url: String
  public let credentials: String
  public let ttlMs: Int
}

/// Thread-safe redirect delegate enforcing `allowHttp`, cross-origin credential & sensitive-header
/// stripping, `credentials: "same-origin"` cookie isolation, and `301`/`302`/`303` POST->GET conversion.
final class BakePrefetchRedirectDelegate: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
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

/// UIKit owns transport tasks. Rust owns matching, TTL, buffering, replay and attachment.
@MainActor
final class BakePrefetchStore {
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

  enum OutgoingEvent: Sendable {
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

  private var ownedSession: URLSession?
  private let injectedSession: URLSession?
  private let dispatchEvent: (String, [String: Any]) -> Void
  var onClaimed: ((Int) -> Void)?
  var onPersistStorage: ((String, String) -> Void)?
  var tasks: [UInt64: Task<Void, Never>] = [:]
  private var attachedTasks: Set<UInt64> = []
  private var graceExpired = false
  private lazy var bridge: BakePrefetchBridge = {
    let bridge = BakePrefetchBridge { [weak self] event in self?.enqueueEvent(event) }
    bridge.onAbort { [weak self] id in self?.tasks.removeValue(forKey: id)?.cancel() }
    return bridge
  }()
  private var abortedStreamIds: Set<UInt32> = []
  private var generation: UInt64 = 0
  private var graceWorkItem: DispatchWorkItem?
  private(set) var startedCount: Int = 0
  private(set) var claimedCount: Int = 0

  init(session: URLSession? = nil, dispatchEvent: @escaping (String, [String: Any]) -> Void) {
    self.injectedSession = session
    self.dispatchEvent = dispatchEvent
  }

  func activeSession() -> URLSession {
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

      let entry = bridge.start(method: finalMethod, url: canon, credentials: credentials,
                               body: finalBody, declared: normalizedDeclared,
                               injected: hostInjectedHeaders, ttl: ttlMs)
      guard entry != 0 else { continue }
      graceExpired = false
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

  func applyRefreshedHeaders(_ entry: UInt64, headers: [String: String], persisted: [(String, String)]) {
    guard tasks[entry] != nil, bridge.refresh(entry, headers: Self.normalizeHeaders(headers)) else { return }
    for (key, value) in persisted { onPersistStorage?(key, value) }
  }

  func recordHead(_ entry: UInt64, head: HeadInfo) -> Bool {
    guard tasks[entry] != nil else { return false }
    bridge.head(entry, head)
    return tasks[entry] != nil
  }

  func recordChunk(_ entry: UInt64, data: Data) -> Bool {
    guard tasks[entry] != nil else { return false }
    bridge.chunk(entry, data)
    return tasks[entry] != nil
  }

  func finishEntry(_ entry: UInt64, error: String?, aborted: Bool) {
    guard tasks.removeValue(forKey: entry) != nil else { return }
    bridge.finish(entry, error: error, aborted: aborted)
    attachedTasks.remove(entry)
    if graceExpired && attachedTasks.isEmpty { bridge.invalidate() }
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
    guard !graceExpired, let task = bridge.claim(stream: streamId, method: upper, url: canon,
        credentials: normCreds, body: normBody, headers: Self.normalizeHeaders(headers), binary: binary)
    else { return false }
    if task != 0 { attachedTasks.insert(task) }
    abortedStreamIds.remove(streamId)
    claimedCount += 1
    onClaimed?(claimedCount)
    return true
  }

  func abort(streamId: UInt32) -> Bool {
    let id = bridge.cancel(streamId)
    guard id != 0 else { return false }
    abortedStreamIds.insert(streamId)
    tasks.removeValue(forKey: id)?.cancel()
    attachedTasks.remove(id)
    if graceExpired && attachedTasks.isEmpty { bridge.invalidate() }
    return true
  }

  func cancelAll() {
    bridge.invalidate()
    for task in tasks.values { task.cancel() }
    tasks.removeAll()
    attachedTasks.removeAll()
    graceExpired = false
    generation &+= 1
    graceWorkItem?.cancel()
    graceWorkItem = nil
    abortedStreamIds.removeAll()
    startedCount = 0
    claimedCount = 0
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
        self.graceExpired = true
        for id in Array(self.tasks.keys) where !self.attachedTasks.contains(id) {
          self.tasks.removeValue(forKey: id)?.cancel()
          self.bridge.finish(id, error: nil, aborted: true)
        }
        if self.attachedTasks.isEmpty { self.bridge.invalidate() }
      }
    }
    graceWorkItem = item
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: item)
  }

}
#endif
