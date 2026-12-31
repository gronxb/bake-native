// Tests for ScreenUtils (.mac.swift / .ios.swift): keep-awake toggle/idempotence, brightness
// bounds validation, orientation mapping & notifications, lock/unlock, and screen capture prevention.
import Foundation
import XCTest
#if canImport(AppKit)
import AppKit
#elseif canImport(UIKit)
import UIKit
#endif
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
@testable import BakeNativeAppModules

final class ScreenUtilsTests: XCTestCase {
  private func code(_ call: () async throws -> Any?) async -> String? {
    do {
      _ = try await call()
      return nil
    } catch {
      return (error as? BakeNativeModuleError)?.code ?? "\(error)"
    }
  }

  func testBrightnessValidationFailsClosedWithEArgument() async {
    let m = ScreenUtilsModule()
    for bad in [-0.01, 1.01, Double.nan, Double.infinity, -Double.infinity] {
      let c = await code { try await m.invokeAsync("setBrightness", [bad]) }
      XCTAssertEqual(c, "E_ARGUMENT", "brightness=\(bad)")
    }
    let badLock = await code { try await m.invokeAsync("lockOrientation", ["upsideDown"]) }
    XCTAssertEqual(badLock, "E_ARGUMENT")
  }

  #if os(macOS)
  func testMacKeepAwakeIdempotenceAndDeinitRelease() async throws {
    final class Counter: @unchecked Sendable {
      var begins = 0
      var ends = 0
    }
    let counter = Counter()
    do {
      let m = ScreenUtilsModule(hooks: .init(
        beginSleepActivity: { counter.begins += 1; return NSObject() },
        endSleepActivity: { _ in counter.ends += 1 },
        screenFrame: { CGRect(x: 0, y: 0, width: 1440, height: 900) },
        setWindowSharing: { _ in },
        center: NotificationCenter()
      ))
      _ = try await m.invokeAsync("setKeepAwake", [true])
      _ = try await m.invokeAsync("setKeepAwake", [true])
      XCTAssertEqual(counter.begins, 1)
      XCTAssertEqual(counter.ends, 0)

      _ = try await m.invokeAsync("setKeepAwake", [false])
      _ = try await m.invokeAsync("setKeepAwake", [false])
      XCTAssertEqual(counter.ends, 1)

      _ = try await m.invokeAsync("setKeepAwake", [true])
      XCTAssertEqual(counter.begins, 2)
    }
    XCTAssertEqual(counter.ends, 2)
  }

  func testMacBrightnessAndLockUnavailable() async throws {
    let m = ScreenUtilsModule()
    let getBright = await code { try await m.invokeAsync("getBrightness", []) }
    let setBright = await code { try await m.invokeAsync("setBrightness", [0.5]) }
    let lock = await code { try await m.invokeAsync("lockOrientation", ["portrait"]) }
    XCTAssertEqual(getBright, "E_UNAVAILABLE")
    XCTAssertEqual(setBright, "E_UNAVAILABLE")
    XCTAssertEqual(lock, "E_UNAVAILABLE")
    _ = try await m.invokeAsync("unlockOrientation", [])
  }

  func testMacOrientationCapturePreventionAndNotifications() async throws {
    final class State: @unchecked Sendable {
      var frame: CGRect? = CGRect(x: 0, y: 0, width: 1920, height: 1080)
      var sharing: [NSWindow.SharingType] = []
    }
    let state = State()
    let center = NotificationCenter()
    let m = ScreenUtilsModule(hooks: .init(
      beginSleepActivity: { NSObject() },
      endSleepActivity: { _ in },
      screenFrame: { state.frame },
      setWindowSharing: { state.sharing.append($0) },
      center: center
    ))

    let landscape = try await m.invokeAsync("getOrientation", []) as? String
    XCTAssertEqual(landscape, "landscapeLeft")

    state.frame = CGRect(x: 0, y: 0, width: 900, height: 1600)
    let portrait = try await m.invokeAsync("getOrientation", []) as? String
    XCTAssertEqual(portrait, "portrait")

    state.frame = nil
    let unknown = try await m.invokeAsync("getOrientation", []) as? String
    XCTAssertEqual(unknown, "unknown")

    _ = try await m.invokeAsync("preventScreenCapture", [true])
    _ = try await m.invokeAsync("preventScreenCapture", [false])
    XCTAssertEqual(state.sharing, [.none, .readOnly])

    let exp = expectation(description: "orientation notification")
    final class Box: @unchecked Sendable { var values: [String] = [] }
    let box = Box()
    let sub = try m.subscribe("onOrientationChange") { payload in
      if let s = payload as? String {
        box.values.append(s)
        exp.fulfill()
      }
    }
    state.frame = CGRect(x: 0, y: 0, width: 800, height: 1200)
    center.post(name: NSApplication.didChangeScreenParametersNotification, object: nil)
    await fulfillment(of: [exp], timeout: 2.0)
    sub.cancel()
    XCTAssertEqual(box.values, ["portrait"])
  }
  #endif

  #if os(iOS)
  func testIosDefaultKeepAwakeAndOrientation() async throws {
    let m = ScreenUtilsModule()
    _ = try await m.invokeAsync("setKeepAwake", [true])
    _ = try await m.invokeAsync("setKeepAwake", [false])
    let ori = try await m.invokeAsync("getOrientation", []) as? String
    XCTAssertNotNil(ori)
  }

  func testIosKeepAwakeOwnersGiveTheFlagBackAfterTheLast() {
    final class Owner {}
    let (a, b) = (Owner(), Owner())
    let (first, second) = (ObjectIdentifier(a), ObjectIdentifier(b))
    for host in [false, true] {
      var owners = KeepAwakeOwners()
      // An owner that holds nothing changes nothing.
      XCTAssertEqual(owners.release(first, current: host), host)

      XCTAssertTrue(owners.hold(first, current: host))
      XCTAssertTrue(owners.hold(first, current: true))
      XCTAssertTrue(owners.hold(second, current: true))
      XCTAssertTrue(owners.release(first, current: true), "the other owner still holds it")
      XCTAssertTrue(owners.release(first, current: true), "it held it once")
      XCTAssertEqual(owners.release(second, current: true), host)

      // The next owner starts from the flag as it is then.
      XCTAssertTrue(owners.hold(first, current: !host))
      XCTAssertEqual(owners.release(first, current: true), !host)

      // The host app turned it off meanwhile.
      XCTAssertTrue(owners.hold(first, current: true))
      XCTAssertFalse(owners.release(first, current: false))
    }
    withExtendedLifetime((a, b)) {}
  }

  /// Stands for the app's one keep-awake flag. These tests run without an app, where the system's
  /// flag never changes.
  @MainActor private final class AppFlag {
    var on: Bool
    init(_ on: Bool) { self.on = on }
    func module() -> ScreenUtilsModule {
      ScreenUtilsModule(isIdleTimerDisabled: { self.on }, setIdleTimerDisabled: { self.on = $0 })
    }
  }

  @MainActor
  func testIosClosingTheRootGivesKeepAwakeBack() async throws {
    for host in [false, true] {
      let flag = AppFlag(host)
      let modules = [flag.module(), flag.module()]
      let roots = modules.map { module in
        let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 200, height: 200))
        root.registerModule(module)
        return root
      }
      for module in modules { _ = try await module.invokeAsync("setKeepAwake", [true]) }
      XCTAssertTrue(flag.on)

      roots[0].destroy()
      XCTAssertTrue(flag.on, "the other root still holds it")

      roots[1].destroy()
      roots[1].destroy()
      XCTAssertEqual(flag.on, host, "host app's flag: \(host)")
    }
  }

  /// Keeps the main thread busy while a call that began before the close is waiting for it.
  @MainActor
  private func startThenClose(_ module: ScreenUtilsModule, enabled: Bool) -> Task<String?, Never> {
    let call = Task.detached { () -> String? in
      do {
        _ = try await module.invokeAsync("setKeepAwake", [enabled])
        return nil
      } catch {
        return "\(error)"
      }
    }
    Thread.sleep(forTimeInterval: 0.3)
    module.releaseResources()
    return call
  }

  @MainActor
  func testIosALateKeepAwakeCallChangesNothing() async throws {
    let flag = AppFlag(false)
    let module = flag.module()

    let late = await startThenClose(module, enabled: true).value
    XCTAssertTrue(late?.contains("the screen closed before it ran") == true, late ?? "no error")
    XCTAssertFalse(flag.on, "a closed screen keeps the device awake")

    // Nor may an old "off" turn off what a new document has on. The module has closed once by now,
    // so a call that began at 0 is an old one.
    _ = try await module.invokeAsync("setKeepAwake", [true])
    XCTAssertTrue(flag.on)
    XCTAssertThrowsError(try module.setKeepAwake(false, began: 0))
    XCTAssertTrue(flag.on, "an old call turned off the new document's keep-awake")
    module.releaseResources()
    XCTAssertFalse(flag.on)
  }

  @MainActor
  func testIosTurningKeepAwakeOffLeavesTheHostAppsOwnFlag() async throws {
    let flag = AppFlag(true)
    let module = flag.module()
    _ = try await module.invokeAsync("setKeepAwake", [true])
    XCTAssertTrue(flag.on)
    _ = try await module.invokeAsync("setKeepAwake", [false])
    XCTAssertTrue(flag.on)
  }
  #endif
}
