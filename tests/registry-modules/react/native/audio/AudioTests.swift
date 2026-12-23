// Tests for Audio.swift: playback state machine, argument validation, idle behavior,
// status subscription, and injectable recording lifecycle via invokeAsync / subscribe.
import Foundation
import XCTest
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
@testable import BakeNativeAppModules

final class AudioTests: XCTestCase {
  private func code(_ call: () async throws -> Any?) async -> String? {
    do {
      _ = try await call()
      return nil
    } catch {
      return (error as? BakeNativeModuleError)?.code ?? "\(error)"
    }
  }

  func testIdleStatusAndIdleActions() async throws {
    let m = AudioModule()
    let rawStatus = try await m.invokeAsync("getStatus", [])
    let status = try XCTUnwrap(rawStatus as? [String: Any])
    XCTAssertEqual(status["isLoaded"] as? Bool, false)
    XCTAssertEqual(status["isPlaying"] as? Bool, false)
    XCTAssertEqual(status["positionSeconds"] as? Double, 0)
    XCTAssertEqual(status["durationSeconds"] as? Double, 0)
    XCTAssertEqual(status["volume"] as? Double, 1.0)
    XCTAssertEqual(status["isLooping"] as? Bool, false)

    // pause / stop / unload when idle succeed cleanly
    _ = try await m.invokeAsync("pause", [])
    _ = try await m.invokeAsync("stop", [])
    _ = try await m.invokeAsync("unload", [])

    // play / seek / stopRecording when idle fail closed with E_FAILED
    let playErr = await code { try await m.invokeAsync("play", []) }
    let seekErr = await code { try await m.invokeAsync("seek", [1.0]) }
    let stopRecErr = await code { try await m.invokeAsync("stopRecording", []) }
    XCTAssertEqual(playErr, "E_FAILED")
    XCTAssertEqual(seekErr, "E_FAILED")
    XCTAssertEqual(stopRecErr, "E_FAILED")
  }

  func testLoadVolumeLoopingPauseStopUnload() async throws {
    let m = AudioModule()
    let rawLoaded = try await m.invokeAsync("load", ["https://example.com/track.mp3", ["isLooping": true, "volume": 0.4]])
    let loaded = try XCTUnwrap(rawLoaded as? [String: Any])
    XCTAssertEqual(loaded["isLoaded"] as? Bool, true)
    XCTAssertEqual(loaded["isLooping"] as? Bool, true)
    XCTAssertEqual(try XCTUnwrap(loaded["volume"] as? Double), 0.4, accuracy: 0.001)

    _ = try await m.invokeAsync("setVolume", [0.75])
    let rawAfterVol = try await m.invokeAsync("getStatus", [])
    let afterVol = try XCTUnwrap(rawAfterVol as? [String: Any])
    XCTAssertEqual(try XCTUnwrap(afterVol["volume"] as? Double), 0.75, accuracy: 0.001)

    _ = try await m.invokeAsync("play", [])
    _ = try await m.invokeAsync("pause", [])
    _ = try await m.invokeAsync("unload", [])

    let rawUnloaded = try await m.invokeAsync("getStatus", [])
    let unloaded = try XCTUnwrap(rawUnloaded as? [String: Any])
    XCTAssertEqual(unloaded["isLoaded"] as? Bool, false)
    XCTAssertEqual(unloaded["isLooping"] as? Bool, false)
    XCTAssertEqual(try XCTUnwrap(unloaded["volume"] as? Double), 0.75, accuracy: 0.001)
  }

  func testBadArgumentsFailClosed() async {
    let m = AudioModule()
    for badUri in ["", "   ", "not a valid url with spaces"] {
      let c = await code { try await m.invokeAsync("load", [badUri]) }
      XCTAssertEqual(c, "E_ARGUMENT", "uri=\(badUri)")
    }
    for badVol in [-0.01, 1.01, Double.nan, Double.infinity] {
      let c1 = await code { try await m.invokeAsync("setVolume", [badVol]) }
      let c2 = await code { try await m.invokeAsync("load", ["https://example.com/a.mp3", ["volume": badVol]]) }
      XCTAssertEqual(c1, "E_ARGUMENT")
      XCTAssertEqual(c2, "E_ARGUMENT")
    }
    for badSec in [-0.5, Double.nan, Double.infinity] {
      let c = await code { try await m.invokeAsync("seek", [badSec]) }
      XCTAssertEqual(c, "E_ARGUMENT")
    }
  }

  func testRecordingLifecycleAndFailurePropagation() async throws {
    final class Flag: @unchecked Sendable { var stopped = false }
    let flag = Flag()
    let m = AudioModule { _ in
      AudioModule.RecorderHandle(currentTime: { 2.5 }, stop: { flag.stopped = true })
    }

    _ = try await m.invokeAsync("startRecording", [])
    let rawResult = try await m.invokeAsync("stopRecording", [])
    let result = try XCTUnwrap(rawResult as? [String: Any])
    XCTAssertTrue(flag.stopped)
    XCTAssertTrue((result["uri"] as? String)?.hasPrefix("file://") == true)
    XCTAssertEqual(try XCTUnwrap(result["durationSeconds"] as? Double), 2.5, accuracy: 0.001)

    // Stopping again fails closed
    let secondStop = await code { try await m.invokeAsync("stopRecording", []) }
    XCTAssertEqual(secondStop, "E_FAILED")

    // Permission error propagates E_PERMISSION
    let denied = AudioModule { _ in
      throw BakeNativeModuleError(code: "E_PERMISSION", "microphone denied")
    }
    let deniedCode = await code { try await denied.invokeAsync("startRecording", []) }
    XCTAssertEqual(deniedCode, "E_PERMISSION")
  }

  func testStatusSubscriptionEmitsAndCancels() throws {
    let m = AudioModule()
    let exp = expectation(description: "status update emitted")
    exp.assertForOverFulfill = false
    let sub = try m.subscribe("onStatusUpdate") { payload in
      if let dict = payload as? [String: Any], dict["isLoaded"] as? Bool == false {
        exp.fulfill()
      }
    }
    wait(for: [exp], timeout: 2.0)
    sub.cancel()
  }

  #if os(iOS)
  /// The host app may keep the view after `destroy()`, so the recording cannot wait for `deinit`.
  @MainActor
  func testClosingTheRootStopsAndDeletesItsRecordingOnly() async throws {
    final class Stops: @unchecked Sendable {
      private let lock = NSLock()
      private var counts = [0, 0]
      private var files: [Int: URL] = [:]
      func add(_ i: Int) { lock.withLock { counts[i] += 1 } }
      func open(_ i: Int, _ file: URL) throws {
        try Data("half a recording".utf8).write(to: file)
        lock.withLock { files[i] = file }
      }
      var all: [Int] { lock.withLock { counts } }
      func exists(_ i: Int) -> Bool {
        lock.withLock { files[i] }.map { FileManager.default.fileExists(atPath: $0.path) } ?? false
      }
    }
    let stops = Stops()
    let modules = (0..<2).map { i in
      AudioModule { file in
        try stops.open(i, file)
        return AudioModule.RecorderHandle(currentTime: { 1 }, stop: { stops.add(i) })
      }
    }
    let roots = modules.map { module in
      let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 200, height: 200))
      root.registerModule(module)
      return root
    }
    for module in modules { _ = try await module.invokeAsync("startRecording", []) }
    XCTAssertEqual(stops.all, [0, 0])
    XCTAssertTrue(stops.exists(0))

    roots[0].destroy()
    roots[0].destroy()

    for _ in 0..<100 where stops.exists(0) { try await Task.sleep(nanoseconds: 10_000_000) }
    XCTAssertEqual(stops.all, [1, 0])
    XCTAssertFalse(stops.exists(0), "nobody is left who could be told where the file is")
    _ = try await modules[1].invokeAsync("stopRecording", [])
    XCTAssertEqual(stops.all, [1, 1])
    roots[1].destroy()
    XCTAssertTrue(stops.exists(1), "the app received this one")
  }
  #endif
}
