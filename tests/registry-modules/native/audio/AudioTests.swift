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

  func testAFileAddressIsReadAsAPath() throws {
    for (uri, path) in [
      ("file:///r/a%23b%3Fc%25d%20%C3%A9%20%ED%95%9C.m4a", "/r/a#b?c%d é 한.m4a"),
      ("file:/r/a b.m4a", "/r/a b.m4a"),
      ("/r/a#b.m4a", "/r/a#b.m4a"),
    ] {
      let url = try AudioModule.source(uri)
      XCTAssertTrue(url.isFileURL)
      XCTAssertEqual(Array(url.path.utf8), Array(path.utf8), uri)
    }
    XCTAssertEqual(try AudioModule.source(" https://example.com/a.mp3 ").absoluteString, "https://example.com/a.mp3")
    for bad in ["", "a.mp3", "file:///r/a#b.m4a", "file:///r/a.m4a ", "file://host/a.m4a"] {
      XCTAssertThrowsError(try AudioModule.source(bad), bad) { XCTAssertEqual(($0 as? BakeNativeModuleError)?.code, "E_ARGUMENT") }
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

  /// Only the running recording's own file goes: not an earlier one, and nothing else in the folder.
  @MainActor
  func testOnlyTheRunningRecordingIsDeleted() async throws {
    final class Files: @unchecked Sendable {
      private let lock = NSLock()
      private var urls: [URL] = []
      func add(_ url: URL) { lock.withLock { urls.append(url) } }
      func exists(_ i: Int) -> Bool { FileManager.default.fileExists(atPath: lock.withLock { urls[i] }.path) }
    }
    let files = Files()
    let module = AudioModule { file in
      XCTAssertFalse(FileManager.default.fileExists(atPath: file.path), "the recorder must get a new file")
      #if os(macOS)
      XCTAssertEqual(file.deletingLastPathComponent().path, AppDirectories.current.temporary.path)
      #endif
      try Data("a recording".utf8).write(to: file)
      files.add(file)
      return AudioModule.RecorderHandle(currentTime: { 1 }, stop: {})
    }
    let unrelated = FileManager.default.temporaryDirectory
      .appendingPathComponent("bakenative-recording-of-the-app.m4a")
    try Data("the app's".utf8).write(to: unrelated)
    defer { try? FileManager.default.removeItem(at: unrelated) }
    _ = try await module.invokeAsync("startRecording", [])
    _ = try await module.invokeAsync("stopRecording", [])
    _ = try await module.invokeAsync("startRecording", [])

    module.releaseResources()

    for _ in 0..<500 where files.exists(1) { try await Task.sleep(nanoseconds: 10_000_000) }
    XCTAssertFalse(files.exists(1))
    XCTAssertTrue(files.exists(0))
    XCTAssertEqual(try Data(contentsOf: unrelated), Data("the app's".utf8))
  }

  /// A new screen waits for the microphone of a closing one, and is told when that takes too long.
  @MainActor
  func testANewScreenWaitsForTheClosingOne() async throws {
    final class Log: @unchecked Sendable {
      private let lock = NSLock()
      private var lines: [String] = []
      func add(_ line: String) { lock.withLock { lines.append(line) } }
      var all: [String] { lock.withLock { lines } }
    }
    for neverInTime in [false, true] {
      let log = Log()
      let mayStop = DispatchSemaphore(value: 0)
      let old = AudioModule { _ in
        AudioModule.RecorderHandle(
          currentTime: { 1 },
          stop: {
            _ = mayStop.wait(timeout: .now() + 20)
            log.add("old stopped")
          })
      }
      let new = AudioModule { _ in
        log.add("new opened")
        return AudioModule.RecorderHandle(currentTime: { 1 }, stop: {})
      }
      _ = try await old.invokeAsync("startRecording", [])
      old.releaseResources()

      let start = Task { () -> String? in
        do {
          _ = try await new.invokeAsync("startRecording", [])
          return nil
        } catch {
          return "\(error)"
        }
      }
      if neverInTime {
        let message = await start.value
        XCTAssertTrue(
          message?.contains("another screen has not let go of the microphone yet") == true, message ?? "no error")
        XCTAssertEqual(log.all, [])
        mayStop.signal()
        for _ in 0..<500 where log.all.isEmpty { try await Task.sleep(nanoseconds: 10_000_000) }
        XCTAssertEqual(log.all, ["old stopped"])
      } else {
        try await Task.sleep(nanoseconds: 300_000_000)
        XCTAssertEqual(log.all, [], "the new recorder did not wait")
        mayStop.signal()
        let message = await start.value
        XCTAssertNil(message)
        XCTAssertEqual(log.all, ["old stopped", "new opened"])
        _ = try await new.invokeAsync("stopRecording", [])
      }
    }
  }

  /// The recorder was still opening when the screen closed: it must not start for nobody.
  @MainActor
  func testARecorderThatOpensAfterTheEndIsFreed() async throws {
    final class State: @unchecked Sendable {
      private let lock = NSLock()
      private var file: URL?
      private var stopCount = 0
      var opened: URL? {
        get { lock.withLock { file } }
        set { lock.withLock { file = newValue } }
      }
      var stops: Int { lock.withLock { stopCount } }
      func stop() { lock.withLock { stopCount += 1 } }
    }
    let state = State()
    let mayOpen = DispatchSemaphore(value: 0)
    let module = AudioModule { file in
      try Data("half a recording".utf8).write(to: file)
      state.opened = file
      _ = mayOpen.wait(timeout: .now() + 10)
      return AudioModule.RecorderHandle(currentTime: { 1 }, stop: { state.stop() })
    }
    let start = Task { () -> String? in
      do {
        _ = try await module.invokeAsync("startRecording", [])
        return nil
      } catch {
        return "\(error)"
      }
    }
    for _ in 0..<500 where state.opened == nil { try await Task.sleep(nanoseconds: 10_000_000) }

    module.releaseResources()
    mayOpen.signal()

    let message = await start.value
    XCTAssertTrue(
      message?.contains("the screen closed before recording started") == true, message ?? "no error")
    XCTAssertEqual(state.stops, 1)
    XCTAssertFalse(FileManager.default.fileExists(atPath: try XCTUnwrap(state.opened).path))
  }
  #endif
}
