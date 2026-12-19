#if canImport(UIKit)
@testable import BakeNativeKit
import Foundation
import XCTest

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
