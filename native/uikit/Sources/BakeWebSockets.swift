import Foundation

/// Pure argument parsing and close-status resolution for `BakeWebSockets`.
enum BakeWebSocketCloseLogic {
  struct CloseRequest: Equatable, Sendable {
    let code: Int?
    let reason: String
  }

  enum ResolvedClose: Equatable, Sendable {
    case error
    case closed(code: Int, reason: String)
  }

  /// Wire contract from `packages/core/src/web-socket.js`:
  /// - `[id, NSNull(), ""]` (or `[id]` / `[id, NSNull()]`): empty-body Close frame (`code == nil`).
  /// - `[id, code, reason]`: explicit RFC 6455 close code (`1000` or `3000...4999`) + UTF-8 reason.
  static func parseCloseArgs(_ args: [Any]) -> CloseRequest? {
    guard !args.isEmpty else { return nil }
    if args.count == 1 {
      return CloseRequest(code: nil, reason: "")
    }
    if args[1] is NSNull {
      if args.count == 2 { return CloseRequest(code: nil, reason: "") }
      guard args.count == 3, args[2] is String || args[2] is NSNull else { return nil }
      return CloseRequest(code: nil, reason: "")
    }
    guard args.count == 3,
      let number = args[1] as? NSNumber,
      CFGetTypeID(number) != CFBooleanGetTypeID(),
      let reason = args[2] as? String
    else { return nil }
    let rawCode = number.intValue
    guard validClientCode(rawCode) else { return nil }
    return CloseRequest(code: rawCode, reason: reason)
  }

  private static func validClientCode(_ code: Int) -> Bool {
    code == 1000 || (3000...4999).contains(code)
  }

  // Foundation accepts arbitrary raw values. Validate before constructing the close code.
  static func urlSessionCloseCode(for code: Int?) -> URLSessionWebSocketTask.CloseCode? {
    guard let code else { return .invalid } // URLSession sends a zero-byte Close payload.
    guard validClientCode(code) else { return nil }
    return URLSessionWebSocketTask.CloseCode(rawValue: code)
  }

  // URLSession may report a local close code and successful completion before the pending
  // receive reports a protocol error. Wait for both callbacks before declaring success.
  struct CloseProgress {
    var receiving = false
    private(set) var completed = false

    mutating func complete() -> Bool {
      completed = true
      return !receiving
    }

    mutating func endReceive() -> Bool {
      receiving = false
      return completed
    }
  }

  // A receive pending during a successful close ends with ENOTCONN on Apple platforms.
  // This exception applies only to the read, never to a failed send or task completion.
  static func isReadTeardown(_ error: Error) -> Bool {
    let e = error as NSError
    return (e.domain == NSPOSIXErrorDomain && e.code == Int(ENOTCONN)) || isLocalCancellation(error)
  }

  static func isLocalCancellation(_ error: Error?) -> Bool {
    guard let error else { return true }
    let nsError = error as NSError
    return nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled
  }

  static func resolveClose(
    taskCloseCode: Int,
    taskCloseReason: Data?,
    localClose: CloseRequest?,
    error: Error? = nil
  ) -> ResolvedClose {
    let invalid = URLSessionWebSocketTask.CloseCode.invalid.rawValue
    let abnormal = URLSessionWebSocketTask.CloseCode.abnormalClosure.rawValue
    let noStatus = URLSessionWebSocketTask.CloseCode.noStatusReceived.rawValue
    if let error, localClose == nil || !isLocalCancellation(error) { return .error }
    if taskCloseCode != invalid && taskCloseCode != abnormal {
      return .closed(
        code: taskCloseCode,
        reason: String(decoding: taskCloseReason ?? Data(), as: UTF8.self)
      )
    }
    // Only a no-argument close uses .invalid. Never synthesize a status or reason
    // from an explicit local request when the task has no close status.
    if taskCloseCode == invalid, let localClose, localClose.code == nil {
      return .closed(code: noStatus, reason: "")
    }
    return .error
  }
}

#if canImport(UIKit)
@MainActor
final class BakeWebSockets: NSObject, @preconcurrency URLSessionWebSocketDelegate {
  private struct Connection {
    let task: URLSessionWebSocketTask
    let protocols: [String]
    var localClose: BakeWebSocketCloseLogic.CloseRequest? = nil
    var progress = BakeWebSocketCloseLogic.CloseProgress()
  }

  private var sockets: [Int: Connection] = [:]
  private var session: URLSession?
  private let dispatch: ([String: Any]) -> Void

  init(dispatch: @escaping ([String: Any]) -> Void) {
    self.dispatch = dispatch
  }

  func invoke(_ method: String, _ args: [Any]) -> BakeUIKitHost.ModuleCallResult {
    guard let id = (args.first as? NSNumber)?.intValue else { return .error("Missing socket id") }
    if method == "open" {
      guard args.count == 3, let address = args[1] as? String, let url = URL(string: address),
        let protocols = args[2] as? [String] else { return .error("Invalid socket request") }
      let session = self.session ?? URLSession(configuration: .default, delegate: self, delegateQueue: .main)
      self.session = session
      // Passing [] emits an empty Sec-WebSocket-Protocol header, which servers reject.
      let task = protocols.isEmpty
        ? session.webSocketTask(with: url)
        : session.webSocketTask(with: url, protocols: protocols)
      task.maximumMessageSize = 16 * 1024 * 1024
      task.taskDescription = String(id)
      sockets[id] = Connection(task: task, protocols: protocols)
      task.resume()
      return .sync(true)
    }
    guard let task = sockets[id]?.task else { return .sync(false) }
    switch method {
    case "send":
      let message: URLSessionWebSocketTask.Message
      let size: Int
      if let bytes = args.dropFirst().first as? Data {
        message = .data(bytes)
        size = bytes.count
      } else if let text = args.dropFirst().first as? String {
        message = .string(text)
        size = text.utf8.count
      } else { return .sync(false) }
      task.send(message) { [weak self] error in
        DispatchQueue.main.async {
          guard let self, self.sockets[id]?.task === task else { return }
          if let error { self.finish(task, error: error) }
          else { self.dispatch(["id": id, "type": "sent", "data": size]) }
        }
      }
    case "close":
      guard let request = BakeWebSocketCloseLogic.parseCloseArgs(args),
        let status = BakeWebSocketCloseLogic.urlSessionCloseCode(for: request.code)
      else { return .sync(false) }
      sockets[id]?.localClose = request
      let reasonData: Data? = request.code == nil ? nil : Data(request.reason.utf8)
      task.cancel(with: status, reason: reasonData)
    case "cancel":
      sockets.removeValue(forKey: id)
      task.cancel()
    default: return .error("Unknown WebSocket method")
    }
    return .sync(true)
  }

  func cancelAll() {
    sockets.removeAll()
    session?.invalidateAndCancel()
    session = nil
  }

  func urlSession(_ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
    completionHandler(nil)
  }

  func urlSession(_ session: URLSession, webSocketTask task: URLSessionWebSocketTask,
    didOpenWithProtocol selected: String?) {
    guard let id = Int(task.taskDescription ?? ""), let socket = sockets[id], socket.task === task else { return }
    guard selected.map(socket.protocols.contains) ?? socket.protocols.isEmpty else {
      finish(task)
      return
    }
    dispatch(["id": id, "type": "open", "data": selected ?? ""])
    receive(task, id)
  }

  private func receive(_ task: URLSessionWebSocketTask, _ id: Int) {
    sockets[id]?.progress.receiving = true
    task.receive { [weak self] result in
      DispatchQueue.main.async {
        guard let self, self.sockets[id]?.task === task else { return }
        let completed = self.sockets[id]?.progress.endReceive() == true
        let data: Any
        switch result {
        case .success(.string(let text)): data = text
        case .success(.data(let bytes)): data = bytes
        case .failure(let error):
          if !BakeWebSocketCloseLogic.isReadTeardown(error) {
            self.finish(task, error: error)
          } else if completed {
            self.finish(task)
          }
          return
        @unknown default: self.finish(task, error: URLError(.cannotDecodeContentData)); return
        }
        self.dispatch(["id": id, "type": "message", "data": data])
        if completed { self.finish(task) }
        else { self.receive(task, id) }
      }
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    guard let socket = task as? URLSessionWebSocketTask, let id = Int(task.taskDescription ?? ""),
      sockets[id]?.task === socket else { return }
    if let error, sockets[id]?.localClose == nil || !BakeWebSocketCloseLogic.isLocalCancellation(error) {
      finish(socket, error: error)
    } else if sockets[id]?.progress.complete() == true {
      finish(socket)
    }
  }

  // didCloseWith can precede a write failure. The task retains the code and reason through completion.
  private func finish(_ task: URLSessionWebSocketTask, error: Error? = nil) {
    guard let id = Int(task.taskDescription ?? ""), let connection = sockets[id], connection.task === task else { return }
    sockets.removeValue(forKey: id)
    switch BakeWebSocketCloseLogic.resolveClose(
      taskCloseCode: task.closeCode.rawValue,
      taskCloseReason: task.closeReason,
      localClose: connection.localClose,
      error: error
    ) {
    case .error:
      #if DEBUG
      if let failure = (error ?? task.error) as NSError? {
        NSLog("BakeWebSockets: %@ (%ld) %@", failure.domain, failure.code, failure.localizedDescription)
      }
      #endif
      task.cancel()
      dispatch(["id": id, "type": "error"])
    case .closed(let code, let reason):
      dispatch(["id": id, "type": "close", "code": code, "reason": reason])
    }
  }
}
#endif
