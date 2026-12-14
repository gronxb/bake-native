#if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
import Foundation
internal import Network

/// A frame from the dev server (`bake dev`).
enum BakeDevFrame: Sendable, Equatable {
  /// A patch (Hermes bytecode or source) to evaluate on the live JS runtime.
  case js(seq: UInt32, modules: [String], bytes: Data)
  /// The stylesheet named `key` is now `css`.
  case css(seq: UInt32, key: String, css: String)
  /// Load build `build` from the directory `dir` in the same root view.
  case reload(seq: UInt32, build: UInt32, dir: String)
  /// Exit, so `bake dev` can start the app again.
  case restart(seq: UInt32)
}

/// The dev control protocol, version 1. Every message is one frame: a 4-byte big-endian length,
/// that many bytes of UTF-8 JSON (the header), then `header.len` payload bytes (none when `len`
/// is absent or 0).
///
/// The host sends (no payload) `hello`, `shown`, `applied` and `error`; the server sends `js`,
/// `css`, `reload` and `restart` (`BakeDevFrame`).
enum BakeDevProtocol {
  static let version = 1

  /// The thrown message that asks for a full reload of the bundle (HMR cannot apply the patch).
  static let needsReloadMarker = "__BAKE_HMR_RELOAD__"

  // A header is a small JSON object and a payload one bundle or stylesheet: longer lengths are
  // not this protocol (a wrong port, a corrupt stream) and end the connection.
  static let maxHeaderBytes = 1 << 20
  static let maxPayloadBytes = 1 << 30

  struct Malformed: Error, Equatable {
    let reason: String
  }

  static func hello(build: UInt32) -> Data {
    encode(["type": "hello", "platform": "ios", "protocol": version, "build": Int(build)])
  }

  static func shown(build: UInt32, ms: Double, phase: String) -> Data {
    encode(["type": "shown", "build": Int(build), "ms": ms, "phase": phase])
  }

  static func applied(seq: UInt32, level: Int, ms: Double) -> Data {
    encode(["type": "applied", "seq": Int(seq), "level": level, "ms": ms])
  }

  static func error(seq: UInt32, message: String, needsReload: Bool) -> Data {
    encode(["type": "error", "seq": Int(seq), "message": message, "needsReload": needsReload])
  }

  /// The `error` frame for a JS patch that threw `message`.
  static func jsError(seq: UInt32, message: String) -> Data {
    error(seq: seq, message: message, needsReload: message.contains(needsReloadMarker))
  }

  static func console(level: Int32, text: String) -> Data {
    let name = level >= 2 ? "error" : (level == 1 ? "warn" : "log")
    return encode(["type": "console", "level": name, "text": text])
  }

  /// One frame's bytes. `header.len` is set to the payload's length when there is a payload.
  static func encode(_ header: [String: Any], payload: Data = Data()) -> Data {
    var header = header
    if !payload.isEmpty { header["len"] = payload.count }
    let text = (try? JSONSerialization.data(withJSONObject: header, options: [.sortedKeys])) ?? Data("{}".utf8)
    var out = Data(capacity: 4 + text.count + payload.count)
    let n = UInt32(text.count)
    out.append(contentsOf: [UInt8(n >> 24), UInt8((n >> 16) & 0xff), UInt8((n >> 8) & 0xff), UInt8(n & 0xff)])
    out.append(text)
    out.append(payload)
    return out
  }

  /// Takes the first frame off `buffer`: its header and payload, or nil while the frame is not
  /// all there yet. Throws when the bytes are not this protocol.
  static func takeFrame(from buffer: inout Data) throws -> (header: [String: Any], payload: Data)? {
    guard buffer.count >= 4 else { return nil }
    let start = buffer.startIndex
    let headerLen = (Int(buffer[start]) << 24) | (Int(buffer[start + 1]) << 16)
      | (Int(buffer[start + 2]) << 8) | Int(buffer[start + 3])
    guard headerLen > 0, headerLen <= maxHeaderBytes else {
      throw Malformed(reason: "dev frame header of \(headerLen) bytes")
    }
    guard buffer.count >= 4 + headerLen else { return nil }
    let headerBytes = buffer.subdata(in: (start + 4)..<(start + 4 + headerLen))
    guard let header = (try? JSONSerialization.jsonObject(with: headerBytes)) as? [String: Any] else {
      throw Malformed(reason: "dev frame header is not a JSON object")
    }
    var payloadLen = 0
    if let raw = header["len"], !(raw is NSNull) {
      guard let n = (raw as? NSNumber)?.intValue, n >= 0, n <= maxPayloadBytes else {
        throw Malformed(reason: "dev frame `len` is not a length")
      }
      payloadLen = n
    }
    let total = 4 + headerLen + payloadLen
    guard buffer.count >= total else { return nil }
    let payload = buffer.subdata(in: (start + 4 + headerLen)..<(start + total))
    buffer = buffer.subdata(in: (start + total)..<buffer.endIndex)
    return (header, payload)
  }

  /// The server frame a header and its payload spell. Throws when they spell none.
  static func parse(header: [String: Any], payload: Data) throws -> BakeDevFrame {
    guard let kind = header["type"] as? String, !kind.isEmpty else {
      throw Malformed(reason: "dev frame without a type")
    }
    func number(_ name: String) throws -> UInt32 {
      guard let n = header[name] as? NSNumber, let value = UInt32(exactly: n.doubleValue) else {
        throw Malformed(reason: "dev `\(kind)` frame without `\(name)`")
      }
      return value
    }
    func string(_ name: String) throws -> String {
      guard let s = header[name] as? String else {
        throw Malformed(reason: "dev `\(kind)` frame without `\(name)`")
      }
      return s
    }
    switch kind {
    case "js":
      let modules = (header["modules"] as? [Any])?.compactMap { $0 as? String } ?? []
      return .js(seq: try number("seq"), modules: modules, bytes: payload)
    case "css":
      guard let css = String(data: payload, encoding: .utf8) else {
        throw Malformed(reason: "dev `css` frame is not UTF-8")
      }
      return .css(seq: try number("seq"), key: try string("key"), css: css)
    case "reload":
      return .reload(seq: try number("seq"), build: try number("build"), dir: try string("dir"))
    case "restart":
      return .restart(seq: try number("seq"))
    default:
      throw Malformed(reason: "unknown dev frame `\(kind)`")
    }
  }

  /// `host` and `port` of a `host:port` address; a `tcp://` prefix is accepted.
  static func parseAddress(_ address: String) -> (host: String, port: UInt16)? {
    var addr = address.trimmingCharacters(in: .whitespacesAndNewlines)
    if addr.hasPrefix("tcp://") { addr.removeFirst("tcp://".count) }
    while addr.hasSuffix("/") { addr.removeLast() }
    guard let colon = addr.lastIndex(of: ":"), colon != addr.startIndex else { return nil }
    guard let port = UInt16(addr[addr.index(after: colon)...]), port != 0 else { return nil }
    var host = String(addr[..<colon])
    if host.hasPrefix("["), host.hasSuffix("]"), host.count > 2 {
      host = String(host.dropFirst().dropLast())
    }
    return host.isEmpty ? nil : (host, port)
  }
}

/// The connection to the dev server. It connects again when the server goes away, and each
/// connection opens with `hello` for the build shown then (`build`). `onFrame` gets every frame
/// the server sends. Everything runs on the main queue.
@MainActor
final class BakeDevClient {
  private static let reconnectDelay: TimeInterval = 0.5
  /// Frames kept for the next connection while there is none (the oldest go first).
  private static let maxBacklog = 256

  var build: UInt32

  private let host: NWEndpoint.Host
  private let port: NWEndpoint.Port
  private let onFrame: @MainActor (BakeDevFrame) -> Void
  private var connection: NWConnection?
  /// Which connection is the current one: what an earlier connection still reports is dropped.
  private var generation = 0
  private var ready = false
  private var closed = false
  private var inbox = Data()
  private var backlog: [Data] = []
  /// Frames handed to the connection that it has not written yet, oldest first.
  private var inFlight: [(id: UInt64, frame: Data)] = []
  private var nextFrameId: UInt64 = 0
  private var reconnect: DispatchWorkItem?

  /// Nil when `address` is not `host:port`.
  init?(address: String, build: UInt32, onFrame: @escaping @MainActor (BakeDevFrame) -> Void) {
    guard let (host, port) = BakeDevProtocol.parseAddress(address),
          let nwPort = NWEndpoint.Port(rawValue: port)
    else { return nil }
    self.host = NWEndpoint.Host(host)
    self.port = nwPort
    self.build = build
    self.onFrame = onFrame
    connect()
  }

  /// Sends a host frame (`BakeDevProtocol.hello` and the others), now or once connected.
  func send(_ frame: Data) {
    guard !closed else { return }
    if ready, let connection {
      write(frame, to: connection)
    } else {
      backlog.append(frame)
      if backlog.count > Self.maxBacklog {
        backlog.removeFirst(backlog.count - Self.maxBacklog)
      }
    }
  }

  /// Ends the connection for good.
  func close() {
    closed = true
    reconnect?.cancel()
    reconnect = nil
    dropConnection()
  }

  private func connect() {
    guard !closed else { return }
    reconnect = nil
    generation += 1
    let current = generation
    let conn = NWConnection(host: host, port: port, using: .tcp)
    connection = conn
    conn.stateUpdateHandler = { [weak self] state in
      // 1 connected; 2 over, or waiting for a server that is not there: connect again.
      let phase: Int
      switch state {
      case .ready: phase = 1
      case .failed, .waiting: phase = 2
      default: phase = 0
      }
      guard phase != 0 else { return }
      MainActor.assumeIsolated {
        self?.connectionChanged(generation: current, connected: phase == 1)
      }
    }
    conn.start(queue: .main)
  }

  private func connectionChanged(generation current: Int, connected: Bool) {
    guard current == generation, !closed, let connection else { return }
    guard connected else {
      connectionEnded()
      return
    }
    ready = true
    connection.send(content: BakeDevProtocol.hello(build: build), completion: .idempotent)
    let waiting = backlog
    backlog.removeAll()
    for frame in waiting { write(frame, to: connection) }
    receive(on: connection, generation: current)
  }

  private func write(_ frame: Data, to connection: NWConnection) {
    nextFrameId += 1
    let id = nextFrameId
    inFlight.append((id, frame))
    connection.send(content: frame, completion: .contentProcessed { [weak self] error in
      let failed = error != nil
      MainActor.assumeIsolated {
        // A frame that was not written stays in flight, and goes to the next connection.
        if !failed { self?.inFlight.removeAll { $0.id == id } }
      }
    })
  }

  private func receive(on connection: NWConnection, generation current: Int) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 16) { [weak self] data, _, isComplete, error in
      let failed = error != nil
      MainActor.assumeIsolated {
        self?.received(data, ended: isComplete || failed, generation: current)
      }
    }
  }

  private func received(_ data: Data?, ended: Bool, generation current: Int) {
    guard current == generation, !closed, let connection else { return }
    if let data, !data.isEmpty {
      inbox.append(data)
      do {
        while let (header, payload) = try BakeDevProtocol.takeFrame(from: &inbox) {
          do {
            onFrame(try BakeDevProtocol.parse(header: header, payload: payload))
          } catch let skipped as BakeDevProtocol.Malformed {
            // A frame this host does not know: the connection goes on.
            NSLog("[BakeNative] dev server: %@", skipped.reason)
          }
          // The frame may have ended this client (`restart`) or its connection.
          guard current == generation, !closed else { return }
        }
      } catch {
        NSLog("[BakeNative] dev server: %@", String(describing: error))
        connectionEnded()
        return
      }
    }
    if ended {
      connectionEnded()
    } else {
      receive(on: connection, generation: current)
    }
  }

  /// The current connection is over: what it did not write waits for the next one, which
  /// starts after a short delay.
  private func connectionEnded() {
    dropConnection()
    guard !closed, reconnect == nil else { return }
    let work = DispatchWorkItem { [weak self] in
      self?.connect()
    }
    reconnect = work
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.reconnectDelay, execute: work)
  }

  private func dropConnection() {
    generation += 1
    ready = false
    inbox.removeAll()
    backlog.insert(contentsOf: inFlight.map(\.frame), at: 0)
    inFlight.removeAll()
    if backlog.count > Self.maxBacklog {
      backlog.removeFirst(backlog.count - Self.maxBacklog)
    }
    connection?.stateUpdateHandler = nil
    connection?.cancel()
    connection = nil
  }
}
#endif
