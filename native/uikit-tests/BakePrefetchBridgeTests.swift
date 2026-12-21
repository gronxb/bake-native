#if canImport(UIKit)
@testable import BakeNativeKit
import Foundation
import XCTest

// Complete token refresh locally and hold resource requests open for the tests.
private final class HeldPrefetchRequest: URLProtocol, @unchecked Sendable {
  static let started = Notification.Name("HeldPrefetchRequest.started")
  static let stopped = Notification.Name("HeldPrefetchRequest.stopped")

  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
  override func startLoading() {
    if request.url?.path == "/stalled" {
      // Leave the request pending without blocking Foundation’s protocol thread.
      NotificationCenter.default.post(name: Self.started, object: self)
      return
    }
    guard let url = request.url, url.path == "/refresh" else { return }
    let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
    client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
    client?.urlProtocol(self, didLoad: Data(#"{"token":"new"}"#.utf8))
    client?.urlProtocolDidFinishLoading(self)
  }
  override func stopLoading() {
    // Observe cancellation without synthesizing a failure to resume bytes(for:).
    if request.url?.path == "/stalled" {
      NotificationCenter.default.post(name: Self.stopped, object: self)
    }
  }
}

private final class PrefetchSessionDelegate: NSObject, URLSessionDelegate {
  let invalidated = XCTestExpectation(description: "Session invalidated")

  func urlSession(_ session: URLSession, didBecomeInvalidWithError error: Error?) {
    XCTAssertNil(error)
    invalidated.fulfill()
  }
}

@MainActor
final class BakePrefetchBridgeTests: XCTestCase {
  func testEmptyManifestRequiresNoPrefetchInputs() {
    XCTAssertNil(BakeManifestBridge.prefetches(
      manifestData: Data(), resolvedScreen: nil, resolvedParamsJson: nil, initialProps: nil,
      allowHttpPrefetch: false, readStorage: { _ in XCTFail("No input keys"); return nil }
    ))
    let screen = BakeManifestBridge.resolveScreenFromManifest(
      manifestData: nil, explicitScreen: nil, savedGroup: nil, explicitParamsJson: nil
    )
    XCTAssertTrue(screen.ok)
    XCTAssertEqual(screen.frameRelPath, "frame.baked")
  }

  func testRefreshedClaimReplaysOwnedBytesAndHeadersOnce() {
    var events: [BakePrefetchStore.OutgoingEvent] = []
    let bridge = BakePrefetchBridge { events.append($0) }
    defer { bridge.invalidate() }
    let url = "https://example.org/path"
    let task = bridge.start(method: "GET", url: url, credentials: "omit", body: nil,
                            declared: [:], injected: [:], ttl: 15000)
    XCTAssertNotEqual(task, 0)
    XCTAssertTrue(bridge.refresh(task, headers: ["x-version": "two"]))
    bridge.head(task, .init(status: 201, headers: ["x-name": "Seoul"], finalUrl: url, redirected: true))
    bridge.chunk(task, Data([0, 255]))
    bridge.finish(task, error: nil, aborted: false)
    func claim() -> UInt64? {
      bridge.claim(stream: 7, method: "GET", url: url, credentials: "omit", body: nil,
                   headers: ["x-version": "two"], binary: true)
    }
    XCTAssertEqual(claim(), 0)
    XCTAssertNil(claim())
    guard events.count == 3, case .open(7, let head) = events[0],
          case .chunk(7, let data, true) = events[1], case .done(7, 201, false) = events[2]
    else { return XCTFail("Expected one complete replay") }
    XCTAssertEqual(head.headers["x-name"], "Seoul")
    XCTAssertTrue(head.redirected)
    XCTAssertEqual(data, Data([0, 255]))
  }

  func testCleanupEvictsCompletedAndUnclaimedButKeepsAttachedStream() {
    var stopped: [UInt64] = []
    var events: [BakePrefetchStore.OutgoingEvent] = []
    let bridge = BakePrefetchBridge { events.append($0) }
    defer { bridge.invalidate() }
    bridge.onAbort { stopped.append($0) }
    func start(_ url: String) -> UInt64 {
      bridge.start(method: "GET", url: url, credentials: "omit", body: nil,
                   declared: [:], injected: [:], ttl: 15000)
    }
    let url = "https://example.org/"
    let attached = start(url)
    XCTAssertEqual(bridge.claim(stream: 8, method: "GET", url: url, credentials: "omit",
                                body: nil, headers: [:], binary: true), attached)
    let complete = start(url)
    let head = BakePrefetchStore.HeadInfo(status: 200, headers: [:], finalUrl: url, redirected: false)
    bridge.head(complete, head)
    bridge.chunk(complete, Data([1]))
    bridge.finish(complete, error: nil, aborted: false)
    let unused = start(url + "unused")
    bridge.discardUnclaimed()
    XCTAssertEqual(stopped, [unused])
    XCTAssertNil(bridge.claim(stream: 9, method: "GET", url: url, credentials: "omit",
                              body: nil, headers: [:], binary: true))
    bridge.head(attached, head)
    bridge.finish(attached, error: nil, aborted: false)
    XCTAssertEqual(events.map { $0.streamId }, [8, 8])
  }

  private var heldConfiguration: URLSessionConfiguration {
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [HeldPrefetchRequest.self]
    return config
  }

  func testAbortAfterCompletedClaimSuppressesQueuedReplayAndAllowsIDReuse() async throws {
    var events: [String] = []
    let store = BakePrefetchStore(configuration: heldConfiguration) { name, _ in events.append(name) }
    defer { store.invalidate() }
    let url = "https://example.org/"
    func replay() throws {
      store.startFromResolvedJson(#"[{"url":"https://example.org/","credentials":"omit"}]"#)
      let id = try XCTUnwrap(store.tasks.keys.first)
      XCTAssertTrue(store.recordHead(id, head: .init(status: 200, headers: [:], finalUrl: url, redirected: false)))
      XCTAssertTrue(store.recordChunk(id, data: Data([1])))
      store.tasks[id]?.cancel()
      store.finishEntry(id, error: nil, aborted: false)
      XCTAssertTrue(store.claim(streamId: 7, method: "GET", url: url, headers: [:], credentials: "omit", binary: true))
    }
    try replay()
    XCTAssertTrue(store.abort(streamId: 7))
    XCTAssertFalse(store.abort(streamId: 7))
    try replay()
    await drainMainQueue()
    XCTAssertEqual(events, ["HttpStream.open", "HttpStream.chunk", "HttpStream.done"])
    XCTAssertFalse(store.abort(streamId: 7))
  }

  func testInvalidateBeforeLaunchRejectsPrefetch() {
    let host = BakeUIKitHost()
    let store = host.prefetchStore
    host.cancelPrefetchesIfLoaded()
    store.startFromResolvedJson(#"[{"url":"https://example.org/"}]"#)
    XCTAssertNil(store.activeSession())
    XCTAssertEqual(store.startedCount, 0)
    XCTAssertTrue(store.tasks.isEmpty)
    XCTAssertFalse(host.prefetchStore === store, "The next manifest needs a fresh store")
  }

  private func waitForExit(_ task: Task<Void, Never>, and expectations: [XCTestExpectation] = []) async {
    let exited = XCTestExpectation(description: "Prefetch transport exited")
    Task {
      await task.value
      exited.fulfill()
    }
    let result = await XCTWaiter.fulfillment(of: [exited] + expectations, timeout: 2)
    XCTAssertEqual(result, .completed)
  }

  func testInvalidateReturnsWhileRequestIsStalled() async throws {
    let delegate = PrefetchSessionDelegate()
    let store = BakePrefetchStore(configuration: heldConfiguration, sessionDelegate: delegate) { _, _ in
      XCTFail("Unexpected delivery")
    }
    defer { store.invalidate() }
    let started = XCTNSNotificationExpectation(name: HeldPrefetchRequest.started)
    let stopped = XCTNSNotificationExpectation(name: HeldPrefetchRequest.stopped)
    store.startFromResolvedJson(#"[{"url":"https://example.org/stalled"}]"#)
    let task = try XCTUnwrap(store.tasks.values.first)
    guard await XCTWaiter.fulfillment(of: [started], timeout: 2) == .completed else {
      return XCTFail("Request never started")
    }

    let elapsed = ContinuousClock().measure { store.invalidate() }
    XCTAssertLessThan(elapsed, .milliseconds(100))
    XCTAssertTrue(store.isInvalidated)
    XCTAssertNil(store.activeSession())
    XCTAssertTrue(store.tasks.isEmpty)
    XCTAssertTrue(task.isCancelled)
    await waitForExit(task, and: [stopped, delegate.invalidated])
  }

  func testLaunchThenInvalidateBeforeRequestAfterRefresh() async throws {
    let store = BakePrefetchStore(configuration: heldConfiguration) { _, _ in XCTFail("Unexpected delivery") }
    var persisted: String?
    // The transport awaits this callback between the refresh and the resource request.
    store.onPersistStorage = { [weak store] _, value in
      persisted = value
      store?.invalidate()
    }
    store.startFromResolvedJson(#"""
      [{"url":"https://example.org/","tokenRefresh":{
        "url":"https://example.org/refresh","when":"always",
        "mappings":[{"jsonPath":"token","header":"Authorization","storageKey":"token"}]
      }}]
      """#)
    let task = try XCTUnwrap(store.tasks.values.first)
    await waitForExit(task)
    XCTAssertEqual(persisted, "new")
    XCTAssertNil(store.activeSession())
    XCTAssertTrue(task.isCancelled)
    XCTAssertTrue(store.tasks.isEmpty)
  }

  func testLaunchThenImmediatelyInvalidateCancelsQueuedTransport() async throws {
    let store = BakePrefetchStore(configuration: heldConfiguration) { _, _ in XCTFail("Unexpected delivery") }
    store.startFromResolvedJson(#"[{"url":"https://example.org/","credentials":"omit"}]"#)
    let task = try XCTUnwrap(store.tasks.values.first)
    store.invalidate()
    await waitForExit(task)
    XCTAssertTrue(task.isCancelled)
    XCTAssertTrue(store.tasks.isEmpty)
  }

  func testAttachedTaskAndRejectedResponseUseTransportIDs() {
    var stopped: [UInt64] = []
    let bridge = BakePrefetchBridge { _ in XCTFail("A cancelled stream cannot receive data") }
    defer { bridge.invalidate() }
    bridge.onAbort { stopped.append($0) }
    let url = "https://example.org/"
    func start() -> UInt64 {
      bridge.start(method: "GET", url: url, credentials: "omit", body: nil,
                   declared: [:], injected: [:], ttl: 15000)
    }
    let task = start()
    XCTAssertEqual(bridge.claim(stream: 3, method: "GET", url: url, credentials: "omit",
                                body: nil, headers: [:], binary: false), task)
    XCTAssertEqual(bridge.cancel(3), task)
    bridge.finish(task, error: nil, aborted: true)
    let rejected = start()
    bridge.head(rejected, .init(status: 404, headers: [:], finalUrl: url, redirected: false))
    XCTAssertEqual(stopped, [rejected])
  }
}
#endif
