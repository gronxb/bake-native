// Tests for Network.swift: getState, onChange subscribe/unsubscribe, interface-type mapping,
// duplicate-callback safety, and fail-closed E_ARGUMENT checks.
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

final class NetworkTests: XCTestCase {
  func testGetStateResolvesFirstUpdateAndCancelsMonitorOnce() async throws {
    final class Counter: @unchecked Sendable {
      let lock = NSLock()
      var count = 0
    }
    let counter = Counter()
    let m = NetworkModule { emit in
      // Fire twice synchronously to verify duplicate callbacks don't double-resume the continuation.
      emit(NetworkState(isConnected: true, isInternetReachable: true, connectionType: .wifi))
      emit(NetworkState(isConnected: false, isInternetReachable: false, connectionType: .none))
      return {
        counter.lock.withLock { counter.count += 1 }
      }
    }

    let raw = try await m.invokeAsync("getState", [])
    let dict = try XCTUnwrap(raw as? [String: Any])
    XCTAssertEqual(dict["isConnected"] as? Bool, true)
    XCTAssertEqual(dict["isInternetReachable"] as? Bool, true)
    XCTAssertEqual(dict["connectionType"] as? String, "wifi")
    XCTAssertEqual(counter.lock.withLock { counter.count }, 1)
  }

  func testOnChangeEmitsTransitionsAndStopsOnCancel() throws {
    final class Box: @unchecked Sendable {
      let lock = NSLock()
      var handler: (@Sendable (NetworkState) -> Void)?
      var cancelled = false
      var received: [[String: Any]] = []
    }
    let box = Box()
    let m = NetworkModule { emit in
      box.lock.withLock { box.handler = emit }
      return {
        box.lock.withLock { box.cancelled = true }
      }
    }

    let sub = try m.subscribe("onChange") { value in
      if let dict = value as? [String: Any] {
        box.lock.withLock { box.received.append(dict) }
      }
    }

    let emit = try XCTUnwrap(box.lock.withLock { box.handler })
    emit(NetworkState(isConnected: true, isInternetReachable: true, connectionType: .cellular))
    emit(NetworkState(isConnected: false, isInternetReachable: false, connectionType: .none))
    sub.cancel()
    // After cancel, generated event wrapper drops further emissions.
    emit(NetworkState(isConnected: true, isInternetReachable: true, connectionType: .ethernet))

    XCTAssertTrue(box.lock.withLock { box.cancelled })
    let received = box.lock.withLock { box.received }
    XCTAssertEqual(received.count, 2)
    XCTAssertEqual(received[0]["connectionType"] as? String, "cellular")
    XCTAssertEqual(received[1]["isConnected"] as? Bool, false)
    XCTAssertEqual(received[1]["connectionType"] as? String, "none")
  }

  func testMapStateCoversAllInterfaceTypes() {
    XCTAssertEqual(
      NetworkModule.mapState(satisfied: false, wifi: true),
      NetworkState(isConnected: false, isInternetReachable: false, connectionType: .none)
    )
    XCTAssertEqual(
      NetworkModule.mapState(satisfied: true, wifi: true, cellular: true),
      NetworkState(isConnected: true, isInternetReachable: true, connectionType: .wifi)
    )
    XCTAssertEqual(
      NetworkModule.mapState(satisfied: true, cellular: true),
      NetworkState(isConnected: true, isInternetReachable: true, connectionType: .cellular)
    )
    XCTAssertEqual(
      NetworkModule.mapState(satisfied: true, ethernet: true),
      NetworkState(isConnected: true, isInternetReachable: true, connectionType: .ethernet)
    )
    XCTAssertEqual(
      NetworkModule.mapState(satisfied: true, other: true),
      NetworkState(isConnected: true, isInternetReachable: true, connectionType: .other)
    )
    XCTAssertEqual(
      NetworkModule.mapState(satisfied: true),
      NetworkState(isConnected: true, isInternetReachable: true, connectionType: .unknown)
    )
  }

  func testBadArgumentsFailClosed() async {
    let m = NetworkModule { emit in
      emit(NetworkState(isConnected: false, isInternetReachable: false, connectionType: .none))
      return {}
    }
    do {
      _ = try await m.invokeAsync("getState", ["unexpected"])
      XCTFail("expected E_ARGUMENT")
    } catch {
      XCTAssertEqual((error as? BakeNativeModuleError)?.code, "E_ARGUMENT")
    }
  }
}
