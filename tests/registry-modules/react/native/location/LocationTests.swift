// Tests for Location.swift: getCurrentPosition, configureWatch, onLocation throttling,
// coordinate mapping, permission/failure errors, and fail-closed E_ARGUMENT checks.
import CoreLocation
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

final class LocationTests: XCTestCase {
  private func errorCode(_ call: () async throws -> Any?) async -> String? {
    do {
      _ = try await call()
      return nil
    } catch {
      return (error as? BakeNativeModuleError)?.code ?? "\(error)"
    }
  }

  private func makeLocation(
    lat: Double,
    lon: Double,
    altitude: Double = 42.5,
    hAcc: Double = 5.0,
    vAcc: Double = 3.0,
    course: Double = 90.0,
    speed: Double = 1.5,
    timestamp: Date = Date(timeIntervalSince1970: 1_700_000_000)
  ) -> CLLocation {
    CLLocation(
      coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lon),
      altitude: altitude,
      horizontalAccuracy: hAcc,
      verticalAccuracy: vAcc,
      course: course,
      speed: speed,
      timestamp: timestamp
    )
  }

  func testGetCurrentPositionSkipsNilUpdatesAndMapsCoordinates() async throws {
    final class AccuracyBox: @unchecked Sendable {
      let lock = NSLock()
      var seen: LocationAccuracy?
    }
    let fix = makeLocation(lat: 37.7749, lon: -122.4194)
    let box = AccuracyBox()
    let m = LocationModule { accuracy in
      box.lock.withLock { box.seen = accuracy }
      return AsyncThrowingStream { cont in
        cont.yield(.init(location: nil, deniedOrRestricted: false))
        cont.yield(.init(location: fix, deniedOrRestricted: false))
        cont.finish()
      }
    }

    let raw = try await m.invokeAsync("getCurrentPosition", [["accuracy": "high"]])
    let dict = try XCTUnwrap(raw as? [String: Any])
    XCTAssertEqual(box.lock.withLock { box.seen }, .high)
    XCTAssertEqual(dict["latitude"] as? Double ?? 0, 37.7749, accuracy: 0.0001)
    XCTAssertEqual(dict["longitude"] as? Double ?? 0, -122.4194, accuracy: 0.0001)
    XCTAssertEqual(dict["altitude"] as? Double ?? 0, 42.5, accuracy: 0.001)
    XCTAssertEqual(dict["accuracy"] as? Double ?? 0, 5.0, accuracy: 0.001)
    XCTAssertEqual(dict["heading"] as? Double ?? 0, 90.0, accuracy: 0.001)
    XCTAssertEqual(dict["speed"] as? Double ?? 0, 1.5, accuracy: 0.001)
    XCTAssertEqual(dict["timestamp"] as? Double ?? 0, 1_700_000_000_000.0, accuracy: 1.0)
  }

  func testCoordsOmitsNegativeSentinelFields() {
    let fix = makeLocation(lat: 10.0, lon: 20.0, hAcc: -1, vAcc: -1, course: -1, speed: -1)
    let coords = LocationModule.coords(from: fix)
    XCTAssertEqual(coords.latitude, 10.0)
    XCTAssertEqual(coords.longitude, 20.0)
    XCTAssertNil(coords.altitude)
    XCTAssertNil(coords.accuracy)
    XCTAssertNil(coords.heading)
    XCTAssertNil(coords.speed)
  }

  func testPermissionDeniedEmptyStreamAndErrorsFailClosed() async {
    let denied = LocationModule { _ in
      AsyncThrowingStream { cont in
        cont.yield(.init(location: nil, deniedOrRestricted: true))
        cont.finish()
      }
    }
    let deniedCode = await errorCode { try await denied.invokeAsync("getCurrentPosition", []) }
    XCTAssertEqual(deniedCode, "E_PERMISSION")

    let empty = LocationModule { _ in
      AsyncThrowingStream { cont in
        cont.finish()
      }
    }
    let emptyCode = await errorCode { try await empty.invokeAsync("getCurrentPosition", []) }
    XCTAssertEqual(emptyCode, "E_FAILED")

    let failing = LocationModule { _ in
      AsyncThrowingStream { cont in
        cont.finish(throwing: NSError(domain: "test", code: 2, userInfo: [NSLocalizedDescriptionKey: "gps error"]))
      }
    }
    let failCode = await errorCode { try await failing.invokeAsync("getCurrentPosition", []) }
    XCTAssertEqual(failCode, "E_FAILED")
  }

  func testOnLocationAppliesTimeAndDistanceThrottlingAndCancels() async throws {
    let t0 = Date(timeIntervalSince1970: 0) // Verifies epoch timestamp is NOT wrongly throttled on first fix.
    let f1 = makeLocation(lat: 37.0, lon: -122.0, timestamp: t0)
    let f2TooSoon = makeLocation(lat: 37.01, lon: -122.0, timestamp: t0.addingTimeInterval(0.5))
    let f3TooClose = makeLocation(lat: 37.00001, lon: -122.0, timestamp: t0.addingTimeInterval(5.0))
    let f4Accepted = makeLocation(lat: 37.01, lon: -122.0, timestamp: t0.addingTimeInterval(5.0))

    final class ReceivedBox: @unchecked Sendable {
      let lock = NSLock()
      var lats: [Double] = []
    }
    let done = expectation(description: "received two throttled fixes")
    let box = ReceivedBox()

    let m = LocationModule { _ in
      AsyncThrowingStream { cont in
        cont.yield(.init(location: f1))
        cont.yield(.init(location: f2TooSoon))
        cont.yield(.init(location: f3TooClose))
        cont.yield(.init(location: f4Accepted))
        cont.finish()
      }
    }

    _ = try await m.invokeAsync("configureWatch", [[
      "accuracy": "best",
      "distanceInterval": 100.0,
      "timeIntervalMs": 2000,
    ]])

    let sub = try m.subscribe("onLocation") { val in
      if let d = val as? [String: Any], let lat = d["latitude"] as? Double {
        let count = box.lock.withLock { () -> Int in
          box.lats.append(lat)
          return box.lats.count
        }
        if count == 2 { done.fulfill() }
      }
    }

    await fulfillment(of: [done], timeout: 3.0)
    sub.cancel()

    let lats = box.lock.withLock { box.lats }
    XCTAssertEqual(lats.count, 2)
    XCTAssertEqual(lats[0], 37.0, accuracy: 0.0001)
    XCTAssertEqual(lats[1], 37.01, accuracy: 0.0001)
  }

  func testBadArgumentsFailClosed() async {
    let m = LocationModule { _ in AsyncThrowingStream { $0.finish() } }
    let c1 = await errorCode { try await m.invokeAsync("configureWatch", [["distanceInterval": -1.0]]) }
    XCTAssertEqual(c1, "E_ARGUMENT")
    let c2 = await errorCode { try await m.invokeAsync("configureWatch", [["distanceInterval": Double.infinity]]) }
    XCTAssertEqual(c2, "E_ARGUMENT")
    let c3 = await errorCode { try await m.invokeAsync("configureWatch", [["timeIntervalMs": -5]]) }
    XCTAssertEqual(c3, "E_ARGUMENT")
    let c4 = await errorCode { try await m.invokeAsync("getCurrentPosition", [["accuracy": "invalid"]]) }
    XCTAssertEqual(c4, "E_ARGUMENT")
    let c5 = await errorCode { try await m.invokeAsync("configureWatch", []) }
    XCTAssertEqual(c5, "E_ARGUMENT")
  }
}
