@testable import BakeNativeKit
import CBakeNativeRust
import Foundation
import Network
import XCTest

final class BakeStorageAndStreamLogicTests: XCTestCase {
  // MARK: - Storage Key Routing & Disk Decoding

  func testStorageKeyRouting() {
    XCTAssertEqual(BakeStorageLogic.routeKey("kv:auth/token"), .kv(storeId: "auth", itemKey: "token"))
    XCTAssertEqual(BakeStorageLogic.routeKey("kv:store/nested/key"), .kv(storeId: "store", itemKey: "nested/key"))
    XCTAssertEqual(BakeStorageLogic.routeKey("kv:noslash"), .invalid)
    XCTAssertEqual(BakeStorageLogic.routeKey("kv:/missingStore"), .invalid)
    XCTAssertEqual(BakeStorageLogic.routeKey("kv:missingKey/"), .invalid)

    XCTAssertEqual(BakeStorageLogic.routeKey("secure:session_id"), .secure(itemKey: "session_id"))
    XCTAssertEqual(BakeStorageLogic.routeKey("secure:"), .invalid)

    XCTAssertEqual(BakeStorageLogic.routeKey("theme"), .defaults(prefixedKey: "bn.theme"))
    XCTAssertEqual(BakeStorageLogic.routeKey(""), .defaults(prefixedKey: "bn."))
  }

  func testDecodeStorageDiskValuePrimitivesJSONAndMalformedFallback() {
    XCTAssertNil(BakeStorageLogic.decodeDiskValue(""))
    XCTAssertNil(BakeStorageLogic.decodeDiskValue("   \n\t "))
    XCTAssertNil(BakeStorageLogic.decodeDiskValue("null"))
    XCTAssertNil(BakeStorageLogic.decodeDiskValue("undefined"))

    XCTAssertEqual(BakeStorageLogic.decodeDiskValue("true") as? Bool, true)
    XCTAssertEqual(BakeStorageLogic.decodeDiskValue("  false  ") as? Bool, false)
    XCTAssertEqual(BakeStorageLogic.decodeDiskValue("42") as? Double, 42.0)
    XCTAssertEqual(BakeStorageLogic.decodeDiskValue("-3.5") as? Double, -3.5)

    // Non-finite numeric spellings must not return Double.nan / Double.infinity.
    XCTAssertEqual(BakeStorageLogic.decodeDiskValue("NaN") as? String, "NaN")
    XCTAssertEqual(BakeStorageLogic.decodeDiskValue("Infinity") as? String, "Infinity")

    XCTAssertEqual(BakeStorageLogic.decodeDiskValue("\"hello world\"") as? String, "hello world")
    let obj = BakeStorageLogic.decodeDiskValue("{\"count\":3,\"ok\":true}") as? [String: Any]
    XCTAssertEqual(obj?["count"] as? Int, 3)
    XCTAssertEqual(obj?["ok"] as? Bool, true)

    let arr = BakeStorageLogic.decodeDiskValue("[1, 2, 3]") as? [Int]
    XCTAssertEqual(arr, [1, 2, 3])

    // Malformed JSON falls back to the original raw string verbatim.
    XCTAssertEqual(BakeStorageLogic.decodeDiskValue("  not{json  ") as? String, "  not{json  ")
  }

  func testStringifyDecodedStorageScalar() {
    XCTAssertEqual(BakeStorageLogic.stringifyScalar("abc"), "abc")
    XCTAssertEqual(BakeStorageLogic.stringifyScalar(true), "true")
    XCTAssertEqual(BakeStorageLogic.stringifyScalar(false), "false")
    XCTAssertEqual(BakeStorageLogic.stringifyScalar(NSNumber(value: true)), "true")
    XCTAssertEqual(BakeStorageLogic.stringifyScalar(NSNumber(value: false)), "false")
    XCTAssertEqual(BakeStorageLogic.stringifyScalar(NSNumber(value: 1)), "1")
    XCTAssertEqual(BakeStorageLogic.stringifyScalar(NSNumber(value: 0)), "0")
    XCTAssertEqual(BakeStorageLogic.stringifyScalar(42.0), "42")
    XCTAssertEqual(BakeStorageLogic.stringifyScalar(-7.0), "-7")
    XCTAssertEqual(BakeStorageLogic.stringifyScalar(3.25), "3.25")
    XCTAssertNil(BakeStorageLogic.stringifyScalar(["nested": 1]))
    XCTAssertNil(BakeStorageLogic.stringifyScalar([1, 2]))
  }

  // MARK: - C-String Writer & UTF-8 Truncation Safety

  func testWriteCStringHandlesNilZeroCapEmptyAndAsciiTruncation() {
    XCTAssertEqual(BakeCStringWriter.writeCString("hello", to: nil, cap: 8), 0)

    var sentinel: [CChar] = [42, 42, 42]
    let writtenZero = sentinel.withUnsafeMutableBufferPointer { buf in
      BakeCStringWriter.writeCString("hello", to: buf.baseAddress, cap: 0)
    }
    XCTAssertEqual(writtenZero, 0)
    XCTAssertEqual(sentinel, [42, 42, 42])

    var oneByte: [CChar] = [99, 99]
    let writtenOne = oneByte.withUnsafeMutableBufferPointer { buf in
      BakeCStringWriter.writeCString("hello", to: buf.baseAddress, cap: 1)
    }
    XCTAssertEqual(writtenOne, 0)
    XCTAssertEqual(oneByte[0], 0)
    XCTAssertEqual(oneByte[1], 99)

    var truncBuf = [CChar](repeating: 0x7F, count: 4)
    let written = truncBuf.withUnsafeMutableBufferPointer { buf in
      BakeCStringWriter.writeCString("hello", to: buf.baseAddress, cap: buf.count)
    }
    XCTAssertEqual(written, 3)
    XCTAssertEqual(decodeNullTerminatedCChars(truncBuf), "hel")
  }

  private func decodeNullTerminatedCChars(_ buf: [CChar]) -> String {
    let prefix = buf.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }
    return String(decoding: prefix, as: UTF8.self)
  }

  func testWriteCStringPreservesMultiByteUTF8ScalarBoundaries() {
    // "a" (1 byte) + "é" (2 bytes) + "🎉" (4 bytes) = 7 UTF-8 bytes
    let text = "aé🎉"

    // cap = 3 -> max 2 bytes -> "a" fits (1), "é" needs 1+2=3 > 2 -> stops at "a"
    var buf3 = [CChar](repeating: 0x7F, count: 3)
    let n3 = buf3.withUnsafeMutableBufferPointer { BakeCStringWriter.writeCString(text, to: $0.baseAddress, cap: $0.count) }
    XCTAssertEqual(n3, 1)
    XCTAssertEqual(decodeNullTerminatedCChars(buf3), "a")

    // cap = 6 -> max 5 bytes -> "aé" fits (3), "🎉" needs 3+4=7 > 5 -> stops at "aé"
    var buf6 = [CChar](repeating: 0x7F, count: 6)
    let n6 = buf6.withUnsafeMutableBufferPointer { BakeCStringWriter.writeCString(text, to: $0.baseAddress, cap: $0.count) }
    XCTAssertEqual(n6, 3)
    XCTAssertEqual(decodeNullTerminatedCChars(buf6), "aé")

    // cap = 8 -> max 7 bytes -> full string fits
    var buf8 = [CChar](repeating: 0x7F, count: 8)
    let n8 = buf8.withUnsafeMutableBufferPointer { BakeCStringWriter.writeCString(text, to: $0.baseAddress, cap: $0.count) }
    XCTAssertEqual(n8, 7)
    XCTAssertEqual(decodeNullTerminatedCChars(buf8), text)

    // decodeUTF8 handles nil, zero length, ASCII, and multi-byte UTF-8 payloads.
    XCTAssertEqual(BakeCStringWriter.decodeUTF8(nil, length: 0), "")
    XCTAssertEqual(BakeCStringWriter.decodeUTF8(nil, length: 5), "")
    let decoded = buf8.withUnsafeBufferPointer { buf in
      BakeCStringWriter.decodeUTF8(buf.baseAddress, length: 7)
    }
    XCTAssertEqual(decoded, text)
    let decodedEmpty = buf8.withUnsafeBufferPointer { buf in
      BakeCStringWriter.decodeUTF8(buf.baseAddress, length: 0)
    }
    XCTAssertEqual(decodedEmpty, "")
  }

  // MARK: - Fetch & HttpStream Request Parsing

  func testFetchRequestParsingAndURLRequestConversion() {
    XCTAssertNil(BakeFetchRequest.parse(urlString: "", method: "GET"))
    XCTAssertNil(BakeFetchRequest.parse(urlString: "http://exa mple.com", method: "GET"))

    let getReq = BakeFetchRequest.parse(
      urlString: "https://api.example.com/items",
      method: "  ",
      headers: ["Accept": "application/json", "X-Num": 7, "X-Skip": NSNull()],
      body: "ignored-on-get"
    )
    XCTAssertEqual(getReq?.method, "GET")
    XCTAssertEqual(getReq?.headers, ["Accept": "application/json", "X-Num": "7"])
    XCTAssertNil(getReq?.body)

    let headReq = BakeFetchRequest.parse(
      urlString: "https://api.example.com/items",
      method: "head",
      body: "ignored-on-head"
    )
    XCTAssertEqual(headReq?.method, "HEAD")
    XCTAssertNil(headReq?.body)

    let postReq = BakeFetchRequest.parse(
      urlString: "https://api.example.com/items",
      method: "post",
      headers: ["Content-Type": "application/json"],
      body: "{\"ok\":true}"
    )
    XCTAssertEqual(postReq?.method, "POST")
    XCTAssertEqual(postReq?.body, Data("{\"ok\":true}".utf8))

    let urlReq = postReq?.toURLRequest()
    XCTAssertEqual(urlReq?.httpMethod, "POST")
    XCTAssertEqual(urlReq?.value(forHTTPHeaderField: "Content-Type"), "application/json")
    XCTAssertEqual(urlReq?.httpBody, Data("{\"ok\":true}".utf8))

    let lowerHeaders = BakeFetchRequest.normalizeResponseHeaders(["Content-Type": "text/plain", "X-Rate-Limit": 100])
    XCTAssertEqual(lowerHeaders, ["content-type": "text/plain", "x-rate-limit": "100"])

    XCTAssertTrue(BakeFetchRequest.isHttpOrHttps(URL(string: "https://example.com")!))
    XCTAssertTrue(BakeFetchRequest.isHttpOrHttps(URL(string: "HTTP://localhost:3000")!))
    XCTAssertFalse(BakeFetchRequest.isHttpOrHttps(URL(string: "file:///tmp/a.txt")!))
    XCTAssertFalse(BakeFetchRequest.isHttpOrHttps(URL(string: "myapp://open")!))
  }

  func testARequestThatMayNotFollowNeverReachesTheSecondAddress() async throws {
    let second = try RedirectTestServer { _ in "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n" }
    let target = try await second.start()
    let first = try RedirectTestServer { path in
      "HTTP/1.1 \(path.dropFirst()) Redirect\r\nLocation: \(target)/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    }
    let base = try await first.start()
    defer { first.stop(); second.stop() }

    // Compared once after the loop, so a failure names every status and not only the first one.
    struct Outcome: Equatable {
      let status: Int
      let buffered, streamed: Int?
      let reachedByStops: Int
      let followed: Int?
      let reachedByFollow: Int
    }
    let statuses = [301, 302, 303, 307, 308]
    var outcomes: [Outcome] = []
    for status in statuses {
      func request(_ redirect: String?) throws -> BakeHttpStreamRequest {
        var options: [String: Any] = ["method": "POST", "body": "NOTE"]
        options["redirect"] = redirect
        return try XCTUnwrap(BakeHttpStreamRequest.parse(args: ["\(base)/\(status)", options]))
      }
      let stops = try request("error")
      XCTAssertFalse(stops.followRedirects)
      let before = second.requests
      let (_, buffered) = try await URLSession.shared.data(for: stops.toURLRequest(), delegate: BakeRedirectStop())
      let (_, streamed) = try await URLSession.shared.bytes(for: stops.toURLRequest(), delegate: BakeRedirectStop())
      let stopped = second.requests

      // The same address does answer a request that may follow.
      let follows = try request(nil)
      XCTAssertTrue(follows.followRedirects)
      let (_, followed) = try await URLSession.shared.data(for: follows.toURLRequest())
      outcomes.append(Outcome(
        status: status,
        buffered: (buffered as? HTTPURLResponse)?.statusCode,
        streamed: (streamed as? HTTPURLResponse)?.statusCode,
        reachedByStops: stopped - before,
        followed: (followed as? HTTPURLResponse)?.statusCode,
        reachedByFollow: second.requests - stopped))
    }
    XCTAssertEqual(outcomes, statuses.map {
      Outcome(status: $0, buffered: $0, streamed: $0, reachedByStops: 0, followed: 204, reachedByFollow: 1)
    })
  }

  func testHttpStreamRequestParsingAndStreamingHelpers() {
    XCTAssertNil(BakeHttpStreamRequest.parse(args: []))
    XCTAssertNil(BakeHttpStreamRequest.parse(args: [""]))
    XCTAssertNil(BakeHttpStreamRequest.parse(args: [123]))

    let defaultStream = BakeHttpStreamRequest.parse(args: ["https://api.example.com/events"])
    XCTAssertEqual(defaultStream?.method, "GET")
    XCTAssertEqual(defaultStream?.credentials, "same-origin")
    XCTAssertEqual(defaultStream?.shouldHandleCookies, true)
    XCTAssertEqual(defaultStream?.binary, false)
    XCTAssertEqual(defaultStream?.buffered, false)
    XCTAssertNil(defaultStream?.bodyData)

    let binaryPost = BakeHttpStreamRequest.parse(args: [
      "https://api.example.com/upload",
      [
        "method": "post",
        "credentials": "omit",
        "headers": ["Authorization": "Bearer tok", "Empty": NSNull()],
        "body": Data([0xDE, 0xAD, 0xBE, 0xEF]),
        "binary": true,
        "stream": false,
      ] as [String: Any],
    ])
    XCTAssertEqual(binaryPost?.method, "POST")
    XCTAssertEqual(binaryPost?.shouldHandleCookies, false)
    XCTAssertEqual(binaryPost?.headers, ["Authorization": "Bearer tok"])
    XCTAssertEqual(binaryPost?.hasBinaryBody, true)
    XCTAssertNil(binaryPost?.stringBody)
    XCTAssertEqual(binaryPost?.bodyData, Data([0xDE, 0xAD, 0xBE, 0xEF]))
    XCTAssertEqual(binaryPost?.binary, true)
    XCTAssertEqual(binaryPost?.buffered, true)
    XCTAssertEqual(binaryPost?.toURLRequest().httpShouldHandleCookies, false)

    let textPost = BakeHttpStreamRequest.parse(args: [
      "https://api.example.com/chat",
      ["method": "put", "body": "hello"] as [String: Any],
    ])
    XCTAssertEqual(textPost?.hasBinaryBody, false)
    XCTAssertEqual(textPost?.stringBody, "hello")
    XCTAssertEqual(textPost?.bodyData, Data("hello".utf8))

    // Stream ID generation wraps around 0 -> 1.
    let first = BakeHttpStreamRequest.nextStreamId(after: 1)
    XCTAssertEqual(first.issued, 1)
    XCTAssertEqual(first.next, 2)
    let fromZero = BakeHttpStreamRequest.nextStreamId(after: 0)
    XCTAssertEqual(fromZero.issued, 1)
    XCTAssertEqual(fromZero.next, 2)
    let wrap = BakeHttpStreamRequest.nextStreamId(after: UInt32.max)
    XCTAssertEqual(wrap.issued, UInt32.max)
    XCTAssertEqual(wrap.next, 1)

    // Abort ID parsing
    XCTAssertEqual(BakeHttpStreamRequest.parseAbortStreamId(args: [NSNumber(value: 7)]), 7)
    XCTAssertEqual(BakeHttpStreamRequest.parseAbortStreamId(args: ["42"]), 42)
    XCTAssertEqual(BakeHttpStreamRequest.parseAbortStreamId(args: ["not-a-number"]), 0)
    XCTAssertEqual(BakeHttpStreamRequest.parseAbortStreamId(args: []), 0)

    // Buffer flush rules
    XCTAssertTrue(BakeHttpStreamRequest.shouldFlushBuffer(lastByte: 0x0A, bufferCount: 1, binary: false))
    XCTAssertFalse(BakeHttpStreamRequest.shouldFlushBuffer(lastByte: 0x41, bufferCount: 4095, binary: false))
    XCTAssertTrue(BakeHttpStreamRequest.shouldFlushBuffer(lastByte: 0x41, bufferCount: 4096, binary: false))
    XCTAssertFalse(BakeHttpStreamRequest.shouldFlushBuffer(lastByte: 0xC3, bufferCount: 4096, binary: false))
    XCTAssertTrue(BakeHttpStreamRequest.shouldFlushBuffer(lastByte: 0xC3, bufferCount: 4096, binary: true))
  }

  // MARK: - Event Flags & View Commands

  func testEventFlagDecoder() {
    let empty = BakeEventFlagDecoder.decodeHandlerMask(0)
    XCTAssertFalse(empty.hasAnyHandler)
    XCTAssertEqual(empty.touchActionMask, 0)
    XCTAssertFalse(empty.wantsPress)
    XCTAssertFalse(empty.wantsSliderInput)

    let combinedMask: UInt32 =
      UInt32(BAKE_HANDLER_PRESS)
      | UInt32(BAKE_HANDLER_POINTER)
      | UInt32(BAKE_HANDLER_SCROLL)
      | UInt32(BAKE_HANDLER_LIST_BIND_ONLY)
      | UInt32(BAKE_HANDLER_CHANGE)
      | UInt32(BAKE_HANDLER_LOAD)
      | UInt32(BAKE_HANDLER_DISMISS)
      | UInt32(BAKE_HANDLER_TOUCH_ACTION_PAN_Y)

    let decoded = BakeEventFlagDecoder.decodeHandlerMask(combinedMask)
    XCTAssertTrue(decoded.hasAnyHandler)
    XCTAssertTrue(decoded.wantsPress)
    XCTAssertTrue(decoded.wantsPointer)
    XCTAssertTrue(decoded.wantsScroll)
    XCTAssertTrue(decoded.isListBindOnly)
    XCTAssertTrue(decoded.wantsChange)
    XCTAssertFalse(decoded.wantsInput)
    XCTAssertTrue(decoded.wantsSliderInput)
    XCTAssertTrue(decoded.wantsLoad)
    XCTAssertTrue(decoded.wantsDismiss)
    XCTAssertEqual(decoded.touchActionMask, UInt32(BAKE_HANDLER_TOUCH_ACTION_PAN_Y))

    XCTAssertFalse(BakeEventFlagDecoder.isDefaultPrevented(flags: 0))
    XCTAssertFalse(BakeEventFlagDecoder.isDefaultPrevented(flags: 1))
    XCTAssertTrue(BakeEventFlagDecoder.isDefaultPrevented(flags: 2))
    XCTAssertTrue(BakeEventFlagDecoder.isDefaultPrevented(flags: 3))

    XCTAssertTrue(BakeEventFlagDecoder.shouldAllowKeyEvent(flags: 0))
    XCTAssertFalse(BakeEventFlagDecoder.shouldAllowKeyEvent(flags: 2))

    XCTAssertTrue(BakeEventFlagDecoder.shouldAllowBeforeInput(cancelable: false, flags: 2))
    XCTAssertFalse(BakeEventFlagDecoder.shouldAllowBeforeInput(cancelable: true, flags: 2))
    XCTAssertTrue(BakeEventFlagDecoder.shouldAllowBeforeInput(cancelable: true, flags: 0))

    XCTAssertEqual(BakeEventFlagDecoder.packListBindPayload(slotIdx: 3, position: 45), 3.0 * 16_777_216.0 + 45.0)
    XCTAssertTrue(BakeEventFlagDecoder.isFixedPosition(edgeMask: 16))
    XCTAssertFalse(BakeEventFlagDecoder.isFixedPosition(edgeMask: 1))
    XCTAssertTrue(BakeEventFlagDecoder.hasStickyConstraint(edgeMask: 1))
    XCTAssertFalse(BakeEventFlagDecoder.hasStickyConstraint(edgeMask: 0))
  }

  func testViewCommandSpecParsingAndAlertSpecDeduplication() {
    XCTAssertNil(BakeViewCommandSpec.decodeNodePointerBits(0))
    XCTAssertNil(BakeViewCommandSpec.decodeNodePointerBits(-1))
    XCTAssertNil(BakeViewCommandSpec.decodeNodePointerBits(1.5))
    XCTAssertNil(BakeViewCommandSpec.decodeNodePointerBits(.nan))
    XCTAssertNil(BakeViewCommandSpec.decodeNodePointerBits(.infinity))
    XCTAssertEqual(BakeViewCommandSpec.decodeNodePointerBits(4096), 4096)

    XCTAssertEqual(BakeViewCommandSpec.parse(viewName: "Video", command: "play", args: []), .play)
    XCTAssertEqual(BakeViewCommandSpec.parse(viewName: "Video", command: "pause", args: []), .pause)
    XCTAssertEqual(BakeViewCommandSpec.parse(viewName: "Video", command: "seek", args: [12.5]), .seek(seconds: 12.5))
    XCTAssertEqual(BakeViewCommandSpec.parse(viewName: "Video", command: "seek", args: []), .seek(seconds: nil))
    XCTAssertEqual(BakeViewCommandSpec.parse(viewName: "Video", command: "seek", args: [Double.nan]), .seek(seconds: nil))
    XCTAssertEqual(BakeViewCommandSpec.parse(viewName: "Video", command: "seek", args: [true]), .seek(seconds: nil))

    XCTAssertEqual(BakeViewCommandSpec.parse(viewName: "Modal", command: "showModal", args: []), .showModal)
    XCTAssertEqual(BakeViewCommandSpec.parse(viewName: "Modal", command: "hideOverlay", args: []), .hideOverlay)
    XCTAssertEqual(
      BakeViewCommandSpec.parse(viewName: "View", command: "bogus", args: []),
      .unknown(viewName: "View", command: "bogus")
    )

    // BakeAlertSpec: empty/malformed JSON defaults to single OK button.
    let fallbackAlert = BakeAlertSpec.parse(rawJSON: "not-json")
    XCTAssertNil(fallbackAlert.title)
    XCTAssertNil(fallbackAlert.message)
    XCTAssertEqual(fallbackAlert.buttons, [BakeAlertButtonSpec(index: 0, title: "OK", style: .default)])

    // Multiple cancel buttons: only first stays .cancel to avoid UIAlertController crash.
    let multiCancelJSON = """
    {
      "title": "Delete?",
      "message": "",
      "buttons": [
        {"text": "Back", "style": "cancel"},
        {"text": "", "style": "cancel"},
        {"text": "Remove", "style": "destructive"}
      ]
    }
    """
    let parsedAlert = BakeAlertSpec.parse(rawJSON: multiCancelJSON)
    XCTAssertEqual(parsedAlert.title, "Delete?")
    XCTAssertNil(parsedAlert.message)
    XCTAssertEqual(parsedAlert.buttons, [
      BakeAlertButtonSpec(index: 0, title: "Back", style: .cancel),
      BakeAlertButtonSpec(index: 1, title: "OK", style: .default),
      BakeAlertButtonSpec(index: 2, title: "Remove", style: .destructive),
    ])
  }
}

/// Answers each connection once with what `answer` returns for the request's path.
private final class RedirectTestServer: @unchecked Sendable {
  private let listener: NWListener
  private let answer: @Sendable (String) -> String
  private let queue = DispatchQueue(label: "redirect-test-server")
  private var count = 0

  var requests: Int { queue.sync { count } }

  init(answer: @escaping @Sendable (String) -> String) throws {
    let parameters = NWParameters.tcp
    parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
    listener = try NWListener(using: parameters)
    self.answer = answer
  }

  func start() async throws -> String {
    listener.newConnectionHandler = { [self] connection in
      connection.start(queue: queue)
      connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [self] data, _, _, _ in
        guard let data else { return connection.cancel() }
        count += 1
        let path = String(decoding: data, as: UTF8.self).split(separator: " ").dropFirst().first.map(String.init) ?? "/"
        connection.send(content: Data(answer(path).utf8), completion: .contentProcessed { _ in connection.cancel() })
      }
    }
    try await withCheckedThrowingContinuation { (ready: CheckedContinuation<Void, Error>) in
      listener.stateUpdateHandler = { [listener] state in
        switch state {
        case .ready: listener.stateUpdateHandler = nil; ready.resume()
        case .failed(let error): listener.stateUpdateHandler = nil; ready.resume(throwing: error)
        default: break
        }
      }
      listener.start(queue: queue)
    }
    return "http://127.0.0.1:\(try XCTUnwrap(listener.port).rawValue)"
  }

  func stop() { listener.cancel() }
}
