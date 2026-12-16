#if canImport(UIKit)
import XCTest
@testable import BakeNativeKit

/// An invalid field's error (`aria-errormessage`): an empty field speaks it as its value, a filled
/// one keeps its text and gives the error as its hint; a valid field is unchanged.
@MainActor
final class FieldErrorTests: XCTestCase {
  func testTheErrorIsTheValueOfAnEmptyFieldAndTheHintOfAFilledOne() {
    let error = "Username must be at least 2 characters."
    XCTAssertEqual(BakeFieldError.exposed(text: "", error: error, value: nil), BakeFieldError(value: error, hint: nil))
    XCTAssertEqual(BakeFieldError.exposed(text: "a", error: error, value: "a"), BakeFieldError(value: "a", hint: error))
    XCTAssertEqual(BakeFieldError.exposed(text: "", error: nil, value: nil), BakeFieldError(value: nil, hint: nil))
    XCTAssertEqual(BakeFieldError.exposed(text: "a", error: "", value: "a"), BakeFieldError(value: "a", hint: nil))
  }

  func testATextFieldAndATextAreaExposeTheirError() {
    let error = "Username must be at least 2 characters."
    let field = BakeTextInput(frame: CGRect(x: 0, y: 0, width: 200, height: 40))
    field.a11yError = error
    XCTAssertEqual(field.accessibilityValue, error)
    field.text = "k"
    XCTAssertEqual(field.accessibilityHint, error)
    XCTAssertNotEqual(field.accessibilityValue, error)
    field.a11yError = nil
    XCTAssertNil(field.accessibilityHint)

    let area = BakeTextArea()
    area.a11yError = error
    XCTAssertEqual(area.accessibilityValue, error)
  }
}
#endif
