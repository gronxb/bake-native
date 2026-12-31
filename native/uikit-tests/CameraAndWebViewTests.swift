#if canImport(UIKit)
import XCTest
@testable import BakeNativeKit

@MainActor
final class CameraAndWebViewTests: XCTestCase {
  func testBakeCameraViewAppliesPayloadAndEmitsBarcodeAndPermissionEvents() {
    let cam = BakeCameraView(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    var events: [(String, String?)] = []
    cam.onCustomEvent = { event, json in
      events.append((event, json))
    }

    XCTAssertTrue(events.contains(where: { $0.0 == "permission" }))

    cam.applyCustomPayload(#"{"active":true,"facing":"front","barcodeTypes":["qr"]}"#)
    XCTAssertTrue(cam.isActive)
    XCTAssertEqual(cam.facing, "front")

    cam.emitBarcode(data: "codex-relay://pair?serverUrl=https://relay.test", type: "qr")
    let scan = events.last(where: { $0.0 == "barcodeScanned" })
    XCTAssertNotNil(scan)
    XCTAssertTrue(scan?.1?.contains("codex-relay://pair?serverUrl=https://relay.test") == true)

    cam.applyCustomPayload(#"{"active":false}"#)
    XCTAssertFalse(cam.isActive)
  }

  func testBakeWebViewLoadsHtmlAndEmitsMessages() {
    let wv = BakeWebView(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    var events: [(String, String?)] = []
    wv.onCustomEvent = { event, json in
      events.append((event, json))
    }

    wv.applyCustomPayload(##"{"html":"<h1>Codex</h1>","baseUrl":"https://codex.local/","backgroundColor":"#191919","injectedJavaScriptBeforeContentLoaded":"window.__id='e1';","evalJs":"void 0;","evalId":1}"##)
    XCTAssertEqual(wv.loadedHtml, "<h1>Codex</h1>")
    XCTAssertEqual(wv.injectedJavaScriptBeforeContentLoaded, "window.__id='e1';")

    wv.emitMessage(#"{"type":"ready"}"#)
    let msg = events.last(where: { $0.0 == "message" })
    XCTAssertNotNil(msg)
    XCTAssertTrue(msg?.1?.contains("ready") == true)
  }

  func testBakeWebViewRejectsDisallowedSchemesAndTracksJavaScriptEnabled() {
    XCTAssertTrue(BakeWebView.isAllowedUrl("https://bake-native.com"))
    XCTAssertTrue(BakeWebView.isAllowedUrl("http://localhost:8080"))
    XCTAssertTrue(BakeWebView.isAllowedUrl("about:blank"))
    XCTAssertFalse(BakeWebView.isAllowedUrl("javascript:alert(1)"))
    XCTAssertFalse(BakeWebView.isAllowedUrl("file:///etc/passwd"))
    XCTAssertFalse(BakeWebView.isAllowedUrl("data:text/html,<h1>x</h1>"))
    XCTAssertFalse(BakeWebView.isAllowedUrl("https://example.com/a b"))
    XCTAssertFalse(BakeWebView.isAllowedUrl(" https://example.com"))
    XCTAssertFalse(BakeWebView.isAllowedUrl("https://example.com "))

    let wv = BakeWebView(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    var events: [(String, String?)] = []
    wv.onCustomEvent = { event, json in
      events.append((event, json))
    }

    wv.applyCustomPayload(#"{"uri":"javascript:alert(1)","javaScriptEnabled":false}"#)
    XCTAssertNil(wv.loadedUri)
    XCTAssertFalse(wv.jsEnabled)
    XCTAssertTrue(events.contains(where: { $0.0 == "error" && ($0.1?.contains("Blocked disallowed WebView URL scheme") == true) }))

    wv.applyCustomPayload(#"{"uri":"https://bake-native.com/docs"}"#)
    XCTAssertEqual(wv.loadedUri, "https://bake-native.com/docs")
  }

  func testHostCryptoAesGcmAndSyncStorageRoundTrip() throws {
    let host = BakeUIKitHost()

    // Sync Storage round-trip (UserDefaults-backed persistence across re-entry / restart).
    _ = host.invokeModule(
      reqId: 1,
      module: "Storage",
      method: "setItemSync",
      args: ["codex-test-token", "tok-ios-123"]
    )
    if case let .sync(val) = host.invokeModule(
      reqId: 2,
      module: "Storage",
      method: "getItemSync",
      args: ["codex-test-token"]
    ) {
      XCTAssertEqual(val as? String, "tok-ios-123")
    } else {
      XCTFail("Expected sync Storage.getItemSync result")
    }
    _ = host.invokeModule(
      reqId: 3,
      module: "Storage",
      method: "removeItemSync",
      args: ["codex-test-token"]
    )

    // Hardware CryptoKit AES-256-GCM round-trip on 512 KB payload.
    let keyB64 = Data((0..<32).map { UInt8(($0 + 1) & 0xFF) }).base64EncodedString()
    let nonceB64 = Data((0..<12).map { UInt8(($0 + 7) & 0xFF) }).base64EncodedString()
    let bigPayload = String(repeating: "codex-relay-thread-turn-", count: 22_000)

    guard case let .sync(encVal) = host.invokeModule(
      reqId: 4,
      module: "Crypto",
      method: "aesGcmEncrypt",
      args: [keyB64, nonceB64, bigPayload]
    ) else {
      XCTFail("Expected sync Crypto.aesGcmEncrypt result")
      return
    }
    let ctB64 = try XCTUnwrap(encVal as? String)

    guard case let .sync(decVal) = host.invokeModule(
      reqId: 5,
      module: "Crypto",
      method: "aesGcmDecrypt",
      args: [keyB64, nonceB64, ctB64]
    ) else {
      XCTFail("Expected sync Crypto.aesGcmDecrypt result")
      return
    }
    let plain = try XCTUnwrap(decVal as? String)
    XCTAssertEqual(plain, bigPayload)
  }

  func testCustomViewRegistryNameTypeIdsMatchJsAndWireMeasuring() throws {
    let list = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().appendingPathComponent("../../tests/fixtures/custom-view-type-ids.tsv")
    let rows = try String(contentsOf: list, encoding: .utf8).split(separator: "\n")
    XCTAssertGreaterThan(rows.count, 10)
    for row in rows {
      let cells = row.split(separator: "\t", omittingEmptySubsequences: false)
      XCTAssertEqual(BakeNativeCustomViewRegistry.typeId(for: String(cells[1])), UInt32(cells[0]), String(cells[1]))
    }

    final class ProbeMeasuringView: UIView, BakeNativeCustomViewMeasuring {
      var onCustomEvent: (@MainActor (String, String?) -> Void)?
      var onIntrinsicSize: (@MainActor (CGFloat, CGFloat) -> Void)?
      var lastPayload: String = ""
      func applyCustomPayload(_ payload: String) {
        lastPayload = payload
        onIntrinsicSize?(320, 88)
      }
    }

    let name = "TestMeasuringProbe"
    BakeNativeCustomViewRegistry.shared.register(name: name) { ProbeMeasuringView() }
    defer { BakeNativeCustomViewRegistry.shared.unregister(name: name) }

    let host = BakeUIKitHost()
    let created = host.createCustomView(kind: 0, customTypeId: BakeNativeCustomViewRegistry.typeId(for: name))
    guard let probe = created as? ProbeMeasuringView else {
      XCTFail("Expected ProbeMeasuringView from BakeNativeCustomViewRegistry")
      return
    }
    XCTAssertNotNil(probe.onCustomEvent)
    XCTAssertNotNil(probe.onIntrinsicSize)
    probe.applyCustomPayload("{\"markdown\":\"hello\"}")
    XCTAssertEqual(probe.lastPayload, "{\"markdown\":\"hello\"}")
  }

  func testCustomViewPreHydrationEventsAreBufferedAndFlushed() {
    final class ProbeEventView: UIView, BakeNativeCustomView {
      var onCustomEvent: (@MainActor (String, String?) -> Void)?
      func applyCustomPayload(_ payload: String) {}
    }

    let name = "TestPreHydrationEventProbe"
    BakeNativeCustomViewRegistry.shared.register(name: name) { ProbeEventView() }
    defer { BakeNativeCustomViewRegistry.shared.unregister(name: name) }

    let host = BakeUIKitHost()
    host.isRuntimeReady = false
    let fakeNode = OpaquePointer(bitPattern: 0x1000)!
    var dispatched: [(String, String?)] = []
    host.onDispatchEvent = { node, event, _, extra in
      XCTAssertEqual(node, fakeNode)
      dispatched.append((event, extra as? String))
    }

    let created = host.createCustomView(kind: 0, customTypeId: BakeNativeCustomViewRegistry.typeId(for: name))
    guard let probe = created as? ProbeEventView else {
      XCTFail("Expected ProbeEventView")
      return
    }
    host.setHandlers(view: probe, node: fakeNode, mask: 0)

    // Pre-hydration emissions should be buffered (coalescing duplicate event names per view).
    probe.onCustomEvent?("contentSizeChange", #"{"width":320,"height":20}"#)
    probe.onCustomEvent?("contentSizeChange", #"{"width":320,"height":44}"#)
    probe.onCustomEvent?("ready", #"{"ok":true}"#)
    XCTAssertTrue(dispatched.isEmpty)

    host.flushPendingCustomEvents()
    XCTAssertEqual(dispatched.count, 2)
    XCTAssertEqual(dispatched[0].0, "contentSizeChange")
    XCTAssertEqual(dispatched[0].1, #"{"width":320,"height":44}"#)
    XCTAssertEqual(dispatched[1].0, "ready")

    // Subsequent emissions dispatch immediately.
    probe.onCustomEvent?("linkPress", #"{"url":"https://bake-native.com"}"#)
    XCTAssertEqual(dispatched.count, 3)
    XCTAssertEqual(dispatched[2].0, "linkPress")
  }
}
#endif
