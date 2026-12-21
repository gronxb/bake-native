#if canImport(UIKit)
import Foundation

struct TokenRefreshMapping: Sendable {
  let jsonPath: String
  let header: String
  let valueTemplate: String
  let storageKey: String?
}

struct TokenRefreshConfig: Sendable {
  let url: String
  let method: String
  let headers: [String: String]
  let body: String?
  let when: String
  let onFailure: String
  let mappings: [TokenRefreshMapping]
}

extension BakePrefetchStore {
  static func parseTokenRefresh(_ raw: Any?) -> TokenRefreshConfig? {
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

  nonisolated private func executeTokenRefresh(
    _ config: TokenRefreshConfig,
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
      guard let session = await activeSession() else { return nil }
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

  func launchEntry(
    _ entry: UInt64,
    request: URLRequest,
    initialUrl: String,
    allowHttp: Bool,
    credentials: String,
    sensitiveHeaders: Set<String>,
    tokenRefresh: TokenRefreshConfig?
  ) {
    guard !isInvalidated else { return }
    transports.enter()
    tasks[entry] = Task.detached(priority: .userInitiated) { [weak self, transports] in
      defer { transports.leave() }
      var currentReq = request
      var statusCode = 200

      // Pre-flight refresh (`when: "always"`).
      if let tr = tokenRefresh, tr.when == "always" {
        if let refreshed = await self?.executeTokenRefresh(tr, allowHttp: allowHttp) {
          for (hk, hv) in refreshed.headers {
            currentReq.setValue(hv, forHTTPHeaderField: hk)
          }
          await self?.applyRefreshedHeaders(entry, headers: refreshed.headers, persisted: refreshed.persisted)
        } else if tr.onFailure == "skip" {
          await self?.finishEntry(entry, error: "Token refresh failed", aborted: false)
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
          guard let session = await self?.activeSession() else { return }
          let (bytes, response) = try await session.bytes(for: currentReq, delegate: redirectDelegate)
          if Task.isCancelled || redirectDelegate.blockedRedirect {
            await self?.finishEntry(entry, error: nil, aborted: true)
            return
          }
          statusCode = (response as? HTTPURLResponse)?.statusCode ?? 200
          if statusCode == 401, attempt == 0, let tr = tokenRefresh, tr.when == "on401" {
            if let refreshed = await self?.executeTokenRefresh(tr, allowHttp: allowHttp) {
              for (hk, hv) in refreshed.headers {
                currentReq.setValue(hv, forHTTPHeaderField: hk)
              }
              await self?.applyRefreshedHeaders(entry, headers: refreshed.headers, persisted: refreshed.persisted)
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
          let shouldContinue = await self?.recordHead(entry, head: head) ?? false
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
              let ok = await self?.recordChunk(entry, data: chunk) ?? false
              if !ok { return }
            }
          }
          if !buffer.isEmpty && !Task.isCancelled {
            let chunk = Data(buffer)
            let ok = await self?.recordChunk(entry, data: chunk) ?? false
            if !ok { return }
          }
          await self?.finishEntry(entry, error: nil, aborted: Task.isCancelled)
          return
        } catch {
          let cancelled = Task.isCancelled || redirectDelegate.blockedRedirect
            || (error as NSError).code == NSURLErrorCancelled
          await self?.finishEntry(
            entry,
            error: error.localizedDescription,
            aborted: cancelled
          )
          return
        }
      }
    }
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
