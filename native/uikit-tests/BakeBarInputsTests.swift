#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

@MainActor
final class BakeBarInputsTests: XCTestCase {
  /// After a pop UIKit may put the next page where the popped one was. Its bars are its own.
  func testAnObjectAtTheAddressOfOneThatIsGoneIsAnotherOne() throws {
    var reused: (old: BakeSameObject, new: NSObject)?
    for _ in 0..<10_000 where reused == nil {
      let (address, old) = autoreleasepool { () -> (ObjectIdentifier, BakeSameObject) in
        let gone = NSObject()
        return (ObjectIdentifier(gone), BakeSameObject(gone))
      }
      let new = NSObject()
      if ObjectIdentifier(new) == address { reused = (old, new) }
    }
    let (old, new) = try XCTUnwrap(reused, "calibration: no address was used again")
    XCTAssertNotEqual(old, BakeSameObject(new))
    XCTAssertNotEqual(old, BakeSameObject(nil), "one that is gone is not none")
  }

  func testTheSameObjectAndNoneAreEqual() {
    let object = NSObject()
    XCTAssertEqual(BakeSameObject(object), BakeSameObject(object))
    XCTAssertEqual(BakeSameObject(nil), BakeSameObject(nil))
    XCTAssertNotEqual(BakeSameObject(object), BakeSameObject(NSObject()))
    XCTAssertNotEqual(BakeSameObject(object), BakeSameObject(nil))
  }

  func testAHeadersNumberStaysWithItsSpecAndNoTwoShareOne() {
    let (one, other) = (BakeHeaderView(frame: .zero), BakeHeaderView(frame: .zero))
    XCTAssertEqual(one.specNumber, 0)
    one.applyPayload(#"{"title":"Page"}"#)
    let first = one.specNumber
    one.applyPayload(#"{"title":"Page"}"#)
    XCTAssertEqual(one.specNumber, first, "the same spec")
    other.applyPayload(#"{"title":"Page"}"#)
    XCTAssertNotEqual(other.specNumber, first, "another header")
    one.applyPayload(##"{"title":"Page","backgroundColor":"#112233"}"##)
    XCTAssertGreaterThan(one.specNumber, other.specNumber, "another spec")
  }
}
#endif
