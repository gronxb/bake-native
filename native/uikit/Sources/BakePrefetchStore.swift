#if canImport(UIKit)
import Foundation

/// Mutable Frame-0 prefetch descriptor handed to optional Brownfield `onPreparePrefetch` hooks.
public struct BakePrefetchDescriptor: Sendable {
  public let method: String
  public let url: String
  public let credentials: String
  public let ttlMs: Int
}

/// Modular Frame-0 HTTP prefetch store for UIKit (`BakeNativeRootView` / `BakeUIKitHost`).
///
/// Fires validated `bake-core::prefetch` requests on background URLSession tasks before Hermes
/// starts, buffers up to 2 MiB per entry on `@MainActor`, and hands off `completed` or `inFlight`
/// responses to `HttpStream.open` via `DispatchQueue.main.async` (zero synchronous JSI reentrancy,
/// strictly FIFO event ordering).
@MainActor
final class BakePrefetchStore {
  static let maxBufferBytes = 2 * 1024 * 1024

  private static let transportHeaders: Set<String> = [
    "user-agent", "host", "accept-encoding", "connection", "content-length",
  ]

  struct HeadInfo {
    let status: Int
    let headers: [String: String]
    let finalUrl: String
    let redirected: Bool
  }

  private enum Phase {
    case inFlight
    case completed(Date)
    case discarded
  }

  private final class Entry {
    let method: String
    let canonicalUrl: String
    let credentials: String
    let declaredHeaders: [String: String]
    let hostInjectedKeys: Set<String>
    let ttlSeconds: TimeInterval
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
      hostInjectedKeys: Set<String>,
      ttlSeconds: TimeInterval
    ) {
      self.method = method
      self.canonicalUrl = canonicalUrl
      self.credentials = credentials
      self.declaredHeaders = declaredHeaders
      self.hostInjectedKeys = hostInjectedKeys
      self.ttlSeconds = ttlSeconds
    }
  }

  private let session: URLSession
  private let dispatchEvent: (String, [String: Any]) -> Void
  private var unclaimed: [Entry] = []
  private var claimed: [UInt32: Entry] = [:]
  private var graceWorkItem: DispatchWorkItem?
  private(set) var startedCount: Int = 0
  private(set) var claimedCount: Int = 0

  init(session: URLSession, dispatchEvent: @escaping (String, [String: Any]) -> Void) {
    self.session = session
    self.dispatchEvent = dispatchEvent
  }

  static func canonicalizeUrl(_ raw: String) -> String? {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, let comps = URLComponents(string: trimmed) else { return nil }
    guard let scheme = comps.scheme?.lowercased(), scheme == "http" || scheme == "https" else {
      return nil
    }
    guard let host = comps.host?.lowercased(), !host.isEmpty else { return nil }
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

  static func normalizeHeaders(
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
    onPrepare: ((BakePrefetchDescriptor, inout URLRequest) -> Bool)? = nil
  ) {
    guard let data = json.data(using: .utf8),
          let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]]
    else { return }

    for item in arr {
      let method = (item["method"] as? String ?? "GET").uppercased()
      guard method == "GET" || method == "HEAD" else { continue }
      guard let urlStr = item["url"] as? String, let url = URL(string: urlStr) else { continue }
      let credentials = item["credentials"] as? String ?? "same-origin"
      let ttlMs = max(1_000, min(60_000, (item["ttlMs"] as? NSNumber)?.intValue ?? 15_000))

      var req = URLRequest(url: url)
      req.httpMethod = method
      req.httpShouldHandleCookies = credentials != "omit"
      var declaredHeaders: [String: String] = [:]
      if let rawHeaders = item["headers"] as? [String: String] {
        for (k, v) in rawHeaders {
          let lk = k.lowercased()
          declaredHeaders[lk] = v
          req.setValue(v, forHTTPHeaderField: k)
        }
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
      let finalReqUrl = req.url?.absoluteString ?? urlStr
      guard let canon = Self.canonicalizeUrl(finalReqUrl) else { continue }
      let finalHeaders = req.allHTTPHeaderFields ?? [:]
      var hostInjectedKeys = Set<String>()
      for k in finalHeaders.keys {
        let lk = k.lowercased()
        if declaredHeaders[lk] == nil { hostInjectedKeys.insert(lk) }
      }

      let entry = Entry(
        method: method,
        canonicalUrl: canon,
        credentials: credentials,
        declaredHeaders: Self.normalizeHeaders(declaredHeaders),
        hostInjectedKeys: hostInjectedKeys,
        ttlSeconds: TimeInterval(ttlMs) / 1000.0
      )
      unclaimed.append(entry)
      startedCount += 1
      launchEntry(entry, request: req, initialUrl: finalReqUrl)
    }
  }

  private func launchEntry(_ entry: Entry, request: URLRequest, initialUrl: String) {
    let sess = session
    entry.task = Task { [weak self, weak entry] in
      var statusCode = 200
      do {
        let (bytes, response) = try await sess.bytes(for: request)
        if Task.isCancelled {
          await self?.finishEntry(entry, status: statusCode, error: nil, aborted: true)
          return
        }
        statusCode = (response as? HTTPURLResponse)?.statusCode ?? 200
        let headers = Self.serializeResponseHeaders(response)
        let finalUrl = response.url?.absoluteString ?? initialUrl
        let head = HeadInfo(
          status: statusCode,
          headers: headers,
          finalUrl: finalUrl,
          redirected: finalUrl != initialUrl
        )
        let shouldContinue = await self?.recordHead(entry, head: head) ?? false
        if !shouldContinue { return }

        var buffer: [UInt8] = []
        buffer.reserveCapacity(4096)
        for try await byte in bytes {
          if Task.isCancelled { break }
          buffer.append(byte)
          if buffer.count >= 16_384 {
            let chunk = Data(buffer)
            buffer.removeAll(keepingCapacity: true)
            let ok = await self?.recordChunk(entry, data: chunk) ?? false
            if !ok { return }
          }
        }
        if !buffer.isEmpty && !Task.isCancelled {
          let chunk = Data(buffer)
          let ok = await self?.recordChunk(entry, data: chunk) ?? false
          if !ok { return }
        }
        await self?.finishEntry(entry, status: statusCode, error: nil, aborted: Task.isCancelled)
      } catch {
        let cancelled = Task.isCancelled || (error as NSError).code == NSURLErrorCancelled
        await self?.finishEntry(
          entry,
          status: statusCode,
          error: error.localizedDescription,
          aborted: cancelled
        )
      }
    }
  }

  private func recordHead(_ entry: Entry?, head: HeadInfo) -> Bool {
    guard let entry, case .inFlight = entry.phase else { return false }
    entry.head = head
    if let sid = entry.attachedStreamId {
      enqueueOpen(streamId: sid, head: head)
    }
    return true
  }

  private func recordChunk(_ entry: Entry?, data: Data) -> Bool {
    guard let entry, case .inFlight = entry.phase else { return false }
    if let sid = entry.attachedStreamId {
      enqueueChunk(streamId: sid, data: data, binary: entry.attachedBinary)
      return true
    }
    if entry.bufferedBytes + data.count > Self.maxBufferBytes {
      entry.task?.cancel()
      entry.chunks.removeAll()
      entry.phase = .discarded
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
      if let error {
        enqueueEvent("HttpStream.error", [
          "id": Int(sid),
          "error": error,
          "aborted": aborted,
        ])
      } else {
        enqueueEvent("HttpStream.done", [
          "id": Int(sid),
          "status": status,
          "aborted": aborted,
        ])
      }
      return
    }
    if error == nil && !aborted && entry.head != nil && (200..<300).contains(status) {
      entry.phase = .completed(Date())
    } else {
      entry.chunks.removeAll()
      entry.phase = .discarded
    }
  }

  private func enqueueEvent(_ name: String, _ payload: [String: Any]) {
    let dispatch = dispatchEvent
    DispatchQueue.main.async {
      dispatch(name, payload)
    }
  }

  private func enqueueOpen(streamId: UInt32, head: HeadInfo) {
    enqueueEvent("HttpStream.open", [
      "id": Int(streamId),
      "status": head.status,
      "headers": head.headers,
      "url": head.finalUrl,
      "redirected": head.redirected,
      "prefetched": true,
    ])
  }

  private func enqueueChunk(streamId: UInt32, data: Data, binary: Bool) {
    let chunk: Any = binary ? data : String(decoding: data, as: UTF8.self)
    enqueueEvent("HttpStream.chunk", ["id": Int(streamId), "chunk": chunk])
  }

  func claim(
    streamId: UInt32,
    method: String,
    url: String,
    headers: [String: String],
    credentials: String,
    binary: Bool
  ) -> Bool {
    let upper = method.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
    guard upper == "GET" || upper == "HEAD" else { return false }
    guard let canon = Self.canonicalizeUrl(url) else { return false }
    let normCreds = (credentials == "include" || credentials == "omit") ? credentials : "same-origin"

    guard let idx = unclaimed.firstIndex(where: { e in
      e.method == upper &&
        e.canonicalUrl == canon &&
        e.credentials == normCreds &&
        e.declaredHeaders == Self.normalizeHeaders(headers, ignoredKeys: e.hostInjectedKeys)
    }) else {
      return false
    }
    let entry = unclaimed.remove(at: idx)

    switch entry.phase {
    case .completed(let completedAt):
      if Date().timeIntervalSince(completedAt) > entry.ttlSeconds {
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
      enqueueOpen(streamId: streamId, head: head)
      for chunk in drained where !chunk.isEmpty {
        enqueueChunk(streamId: streamId, data: chunk, binary: binary)
      }
      enqueueEvent("HttpStream.done", [
        "id": Int(streamId),
        "status": head.status,
        "aborted": false,
      ])
      return true

    case .inFlight:
      entry.attachedStreamId = streamId
      entry.attachedBinary = binary
      claimed[streamId] = entry
      claimedCount += 1
      if let head = entry.head {
        enqueueOpen(streamId: streamId, head: head)
      }
      for chunk in entry.chunks where !chunk.isEmpty {
        enqueueChunk(streamId: streamId, data: chunk, binary: binary)
      }
      entry.chunks.removeAll()
      return true

    case .discarded:
      return false
    }
  }

  func abort(streamId: UInt32) -> Bool {
    guard let entry = claimed.removeValue(forKey: streamId) else { return false }
    entry.task?.cancel()
    return true
  }

  func cancelAll() {
    graceWorkItem?.cancel()
    graceWorkItem = nil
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

  func scheduleGraceCleanup(after seconds: TimeInterval = 3.0) {
    graceWorkItem?.cancel()
    let item = DispatchWorkItem { [weak self] in
      guard let self else { return }
      for e in self.unclaimed {
        e.task?.cancel()
        e.chunks.removeAll()
        e.phase = .discarded
      }
      self.unclaimed.removeAll()
    }
    graceWorkItem = item
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: item)
  }

  private static func serializeResponseHeaders(_ response: URLResponse) -> [String: String] {
    var out: [String: String] = [:]
    guard let http = response as? HTTPURLResponse else { return out }
    for (k, v) in http.allHeaderFields {
      out[String(describing: k).lowercased()] = String(describing: v)
    }
    return out
  }
}
#endif
