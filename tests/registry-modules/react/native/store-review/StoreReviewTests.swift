// Tests for StoreReview.ios.swift / StoreReview.mac.swift: the members as JS calls them
// (invokeAsync), with a fake requester.
import XCTest
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
@testable import BakeNativeAppModules

final class StoreReviewTests: XCTestCase {
  @MainActor final class Count { var n = 0 }

  func testRequestReviewAsksStoreKitOnce() async throws {
    let count = await MainActor.run { Count() }
    let m = StoreReviewModule(requester: .init(request: { count.n += 1; return true }))
    let available = try await m.invokeAsync("isAvailable") as? Bool
    XCTAssertEqual(available, true)
    _ = try await m.invokeAsync("requestReview")
    let n = await count.n
    XCTAssertEqual(n, 1)
  }

  func testWithoutAWindowItIsUnavailable() async throws {
    let m = StoreReviewModule(requester: .init(request: { false }))
    let available = try await m.invokeAsync("isAvailable") as? Bool
    XCTAssertEqual(available, true)
    do {
      _ = try await m.invokeAsync("requestReview")
      XCTFail("requestReview resolved without a window")
    } catch {
      XCTAssertEqual((error as? BakeNativeModuleError)?.code, "E_UNAVAILABLE")
    }
  }

  func testBadArgumentsAndUnknownMembersFailClosed() async {
    let m = StoreReviewModule(requester: .init(request: { true }))
    for (name, args) in [("isAvailable", ["extra"] as [Any]), ("requestReview", [1] as [Any])] {
      do {
        _ = try await m.invokeAsync(name, args)
        XCTFail("\(name) accepted unexpected arguments")
      } catch {
        XCTAssertEqual((error as? BakeNativeModuleError)?.code, "E_ARGUMENT", name)
      }
    }
    XCTAssertThrowsError(try m.invoke("isAvailable")) {
      XCTAssertEqual(($0 as? BakeNativeModuleError)?.code, "E_NATIVE")
    }
    XCTAssertThrowsError(try m.invoke("requestReview")) {
      XCTAssertEqual(($0 as? BakeNativeModuleError)?.code, "E_NATIVE")
    }
    do {
      _ = try await m.invokeAsync("noSuchMember")
      XCTFail("unknown member resolved")
    } catch {
      XCTAssertEqual((error as? BakeNativeModuleError)?.code, "E_UNKNOWN_FUNCTION")
    }
  }
}
