#if canImport(UIKit)
import Foundation
import UIKit

extension BakeUIKitHost {
  // MARK: - Timers & RAF

  func scheduleTimeout(id: UInt32, delayMs: Double, repeats: Bool) {
    timers[id]?.invalidate()
    let interval = max(0.001, delayMs / 1000.0)
    let t = Timer.scheduledTimer(withTimeInterval: interval, repeats: repeats) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        if !repeats { self.timers.removeValue(forKey: id) }
        self.onFireTimer?(id)
      }
    }
    RunLoop.main.add(t, forMode: .common)
    timers[id] = t
  }

  func cancelTimeout(id: UInt32) {
    timers.removeValue(forKey: id)?.invalidate()
  }

  func requestRaf(id: UInt32) {
    pendingRafs.append(id)
    if displayLink == nil {
      let link = BakeNativeDisplayLink { [weak self] _ in
        guard let self else { return }
        let ids = self.pendingRafs
        self.pendingRafs.removeAll(keepingCapacity: true)
        if ids.isEmpty {
          self.displayLink?.invalidate()
          self.displayLink = nil
          return
        }
        let now = self.nowMs()
        // Frame callbacks supply the interpolated values. Skip Core Animation's
        // implicit action lookup for every layer written in this frame.
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        for rafId in ids {
          self.onFireRaf?(rafId, now)
        }
      }
      link.add()
      displayLink = link
    }
  }

  func cancelRaf(id: UInt32) {
    pendingRafs.removeAll { $0 == id }
  }

  func cancelAllTimers() {
    for t in timers.values { t.invalidate() }
    timers.removeAll()
    pendingRafs.removeAll()
    displayLink?.invalidate()
    displayLink = nil
    for task in httpStreams.values { task.cancel() }
    httpStreams.removeAll()
    _prefetchStore?.cancelAll()
    webSockets.cancelAll()
  }

  // MARK: - Fetch & HttpStream

  nonisolated private static func serializeResponseHeaders(_ response: URLResponse?) -> [String: String] {
    guard let http = response as? HTTPURLResponse else { return [:] }
    return BakeFetchRequest.normalizeResponseHeaders(http.allHeaderFields)
  }

  func startFetch(reqId: UInt32, urlString: String, method: String, headers: [String: Any] = [:], body: String) {
    guard let parsed = BakeFetchRequest.parse(
      urlString: urlString,
      method: method,
      headers: headers,
      body: body
    ) else {
      onResolveFetch?(reqId, 0, [:], "", "invalid URL")
      return
    }
    let req = parsed.toURLRequest()
    URLSession.shared.dataTask(with: req) { [weak self] data, response, error in
      let status = Int32((response as? HTTPURLResponse)?.statusCode ?? 0)
      let headersDict = Self.serializeResponseHeaders(response)
      let bodyText = data.map { String(decoding: $0, as: UTF8.self) } ?? ""
      let errText = error?.localizedDescription
      DispatchQueue.main.async {
        self?.onResolveFetch?(reqId, status, headersDict, bodyText, errText)
      }
    }.resume()
  }

  func openHttpStream(args: [Any]) -> ModuleCallResult {
    guard let parsed = BakeHttpStreamRequest.parse(args: args) else {
      return .error("HttpStream.open requires a URL")
    }
    var req = parsed.toURLRequest()
    let (streamId, nextId) = BakeHttpStreamRequest.nextStreamId(after: nextHttpStreamId)
    nextHttpStreamId = nextId

    if !parsed.hasBinaryBody, let store = _prefetchStore, store.claim(
      streamId: streamId,
      method: parsed.method,
      url: parsed.urlString,
      headers: parsed.headers,
      body: parsed.stringBody,
      credentials: parsed.credentials,
      binary: parsed.binary
    ) {
      return .sync(Int(streamId))
    }
    if let prepare = onPrepareRequest, !prepare(&req) {
      return .error("Request cancelled by host")
    }
    let session = streamSession
    let urlStr = parsed.urlString
    let binary = parsed.binary
    let buffered = parsed.buffered

    let task = Task { [weak self] in
      var statusCode = 200
      do {
        if buffered {
          let (data, response) = try await URLSession.shared.data(for: req)
          let status = (response as? HTTPURLResponse)?.statusCode ?? 200
          let finalUrl = response.url?.absoluteString ?? urlStr
          self?.httpStreams.removeValue(forKey: streamId)
          if Task.isCancelled { return }
          self?.onDispatchHostEvent?("HttpStream.open", [
            "id": Int(streamId),
            "status": status,
            "headers": Self.serializeResponseHeaders(response),
            "url": finalUrl,
            "redirected": finalUrl != urlStr,
          ])
          if !data.isEmpty {
            self?.onDispatchHostEvent?("HttpStream.chunk", ["id": Int(streamId), "chunk": data])
          }
          self?.onDispatchHostEvent?("HttpStream.done", ["id": Int(streamId), "status": status, "aborted": false])
          return
        }
        let (bytes, response) = try await session.bytes(for: req)
        if Task.isCancelled {
          let finalStatus = statusCode
          await MainActor.run { [weak self] in
            self?.httpStreams.removeValue(forKey: streamId)
            self?.onDispatchHostEvent?("HttpStream.done", ["id": Int(streamId), "status": finalStatus, "aborted": true])
          }
          return
        }
        statusCode = (response as? HTTPURLResponse)?.statusCode ?? 200
        let openStatus = statusCode
        let headersDict = Self.serializeResponseHeaders(response)
        let finalUrl = response.url?.absoluteString ?? urlStr
        await MainActor.run { [weak self] in
          self?.onDispatchHostEvent?("HttpStream.open", [
            "id": Int(streamId),
            "status": openStatus,
            "headers": headersDict,
            "url": finalUrl,
            "redirected": finalUrl != urlStr,
          ])
        }

        var buffer: [UInt8] = []
        buffer.reserveCapacity(1024)
        for try await byte in bytes {
          if Task.isCancelled { break }
          buffer.append(byte)
          if BakeHttpStreamRequest.shouldFlushBuffer(lastByte: byte, bufferCount: buffer.count, binary: binary) {
            let chunk: Any = binary ? Data(buffer) : String(decoding: buffer, as: UTF8.self)
            self?.onDispatchHostEvent?("HttpStream.chunk", ["id": Int(streamId), "chunk": chunk])
            buffer.removeAll(keepingCapacity: true)
          }
        }
        if !buffer.isEmpty && !Task.isCancelled {
          let chunk: Any = binary ? Data(buffer) : String(decoding: buffer, as: UTF8.self)
          self?.onDispatchHostEvent?("HttpStream.chunk", ["id": Int(streamId), "chunk": chunk])
        }
        let wasCancelled = Task.isCancelled
        let finalStatus = statusCode
        await MainActor.run { [weak self] in
          self?.httpStreams.removeValue(forKey: streamId)
          self?.onDispatchHostEvent?("HttpStream.done", ["id": Int(streamId), "status": finalStatus, "aborted": wasCancelled])
        }
      } catch {
        let wasCancelled = Task.isCancelled || (error as NSError).code == NSURLErrorCancelled
        let errDesc = error.localizedDescription
        await MainActor.run { [weak self] in
          self?.httpStreams.removeValue(forKey: streamId)
          self?.onDispatchHostEvent?("HttpStream.error", [
            "id": Int(streamId),
            "error": errDesc,
            "aborted": wasCancelled,
          ])
        }
      }
    }
    httpStreams[streamId] = task
    return .sync(Int(streamId))
  }
}
#endif
