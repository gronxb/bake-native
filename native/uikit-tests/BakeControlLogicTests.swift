@testable import BakeNativeKit
import CoreGraphics
import Foundation
import XCTest

final class BakeControlLogicTests: XCTestCase {
  func testCoreKindMapping() {
    XCTAssertEqual(BakeControlKind(coreKind: 1), .toggle)
    XCTAssertEqual(BakeControlKind(coreKind: 2), .checkbox)
    XCTAssertEqual(BakeControlKind(coreKind: 3), .slider)
    XCTAssertEqual(BakeControlKind(coreKind: 4), .select)
    XCTAssertEqual(BakeControlKind(coreKind: 5), .progress)
    XCTAssertEqual(BakeControlKind(coreKind: 6), .spinner)
    XCTAssertEqual(BakeControlKind(coreKind: 7), .progress)
    XCTAssertEqual(BakeControlKind(coreKind: 12), .radio)
    XCTAssertEqual(BakeControlKind(coreKind: 99), .toggle)
  }

  func testSliderSnappingAndClamping() {
    // Step <= 0 passes through finite values unchanged.
    XCTAssertEqual(BakeControlLogic.snappedSliderValue(0.37, min: 0, max: 1, step: 0), Double(Float(0.37)), accuracy: 1e-6)
    XCTAssertEqual(BakeControlLogic.snappedSliderValue(0.37, min: 0, max: 1, step: -2), Double(Float(0.37)), accuracy: 1e-6)

    // Standard step snapping & clamping to [min, max].
    XCTAssertEqual(BakeControlLogic.snappedSliderValue(23, min: 0, max: 100, step: 10), 20, accuracy: 1e-6)
    XCTAssertEqual(BakeControlLogic.snappedSliderValue(26, min: 0, max: 100, step: 10), 30, accuracy: 1e-6)
    XCTAssertEqual(BakeControlLogic.snappedSliderValue(150, min: 0, max: 100, step: 10), 100, accuracy: 1e-6)
    XCTAssertEqual(BakeControlLogic.snappedSliderValue(-20, min: 5, max: 25, step: 5), 5, accuracy: 1e-6)

    // Non-finite raw / inverted bounds degrade safely without NaN.
    XCTAssertEqual(BakeControlLogic.snappedSliderValue(.nan, min: 10, max: 50, step: 5), 10)
    XCTAssertEqual(BakeControlLogic.snappedSliderValue(.infinity, min: 10, max: 50, step: 5), 10)
    XCTAssertEqual(BakeControlLogic.snappedSliderValue(15, min: 30, max: 10, step: 5), 30)
  }

  func testAutoSliderBoundsAndValueResolution() {
    XCTAssertEqual(BakeControlLogic.resolveSliderValue(numericValue: 42, textValue: "10", fallbackMin: 0), 42)
    XCTAssertEqual(BakeControlLogic.resolveSliderValue(numericValue: .nan, textValue: "12.5", fallbackMin: 0), 12.5)
    XCTAssertEqual(BakeControlLogic.resolveSliderValue(numericValue: .nan, textValue: "bad", fallbackMin: 5), 5)

    // Values in (1, 100] expand default [0, 1] upper bound to 100; values > 100 expand to value.
    let exp100 = BakeControlLogic.resolveAutoSliderBounds(value: 50, currentMin: 0, currentMax: 1)
    XCTAssertEqual(exp100.min, 0)
    XCTAssertEqual(exp100.max, 100)

    let expBig = BakeControlLogic.resolveAutoSliderBounds(value: 250, currentMin: 0, currentMax: 100)
    XCTAssertEqual(expBig.min, 0)
    XCTAssertEqual(expBig.max, 250)

    let expNeg = BakeControlLogic.resolveAutoSliderBounds(value: -10, currentMin: 0, currentMax: 1)
    XCTAssertEqual(expNeg.min, -10)
    XCTAssertEqual(expNeg.max, 1)
  }

  func testPayloadParsingForSelectSliderAndMalformedJSON() {
    let selectJson = """
    {
      "options": [
        { "value": "us", "label": "United States" },
        { "id": "kr", "title": "Korea" },
        "jp",
        42
      ],
      "value": "kr"
    }
    """
    let selectPayload = BakeControlLogic.parsePayload(selectJson)
    XCTAssertEqual(
      selectPayload?.options,
      [
        BakeSelectOption(value: "us", label: "United States"),
        BakeSelectOption(value: "kr", label: "Korea"),
        BakeSelectOption(value: "jp", label: "jp"),
      ]
    )
    XCTAssertEqual(selectPayload?.selectedValue, "kr")
    XCTAssertEqual(
      BakeControlLogic.resolveSelectedLabel(options: selectPayload?.options ?? [], selectedValue: "kr"),
      "Korea"
    )
    XCTAssertEqual(
      BakeControlLogic.resolveSelectedLabel(options: selectPayload?.options ?? [], selectedValue: ""),
      "United States"
    )
    XCTAssertEqual(BakeControlLogic.resolveSelectedLabel(options: [], selectedValue: ""), "Select")

    let sliderJson = """
    { "min": 0, "max": "100", "step": -5, "value": 25 }
    """
    let sliderPayload = BakeControlLogic.parsePayload(sliderJson)
    XCTAssertEqual(sliderPayload?.sliderMin, 0)
    XCTAssertEqual(sliderPayload?.sliderMax, 100)
    XCTAssertEqual(sliderPayload?.sliderStep, 0)
    XCTAssertEqual(sliderPayload?.sliderValue, 25)
    XCTAssertEqual(sliderPayload?.hasSliderRange, true)

    // Booleans must NOT be coerced to 0/1 doubles, while numeric 0/1 ARE accepted.
    let boolJson = """
    { "min": false, "max": true, "step": 1, "value": 0 }
    """
    let boolPayload = BakeControlLogic.parsePayload(boolJson)
    XCTAssertNil(boolPayload?.sliderMin)
    XCTAssertNil(boolPayload?.sliderMax)
    XCTAssertEqual(boolPayload?.sliderStep, 1)
    XCTAssertEqual(boolPayload?.sliderValue, 0)

    // Malformed or non-object JSON returns nil.
    XCTAssertNil(BakeControlLogic.parsePayload(""))
    XCTAssertNil(BakeControlLogic.parsePayload("{not valid json"))
    XCTAssertNil(BakeControlLogic.parsePayload("[1, 2, 3]"))
  }

  func testProgressNormalizationAndClamping() {
    XCTAssertEqual(BakeControlLogic.normalizedProgress(numericValue: 0.4, textValue: ""), 0.4, accuracy: 1e-6)
    XCTAssertEqual(BakeControlLogic.normalizedProgress(numericValue: 50, textValue: ""), 0.5, accuracy: 1e-6)
    XCTAssertEqual(BakeControlLogic.normalizedProgress(numericValue: 150, textValue: ""), 1.0, accuracy: 1e-6)
    XCTAssertEqual(BakeControlLogic.normalizedProgress(numericValue: -10, textValue: ""), 0.0, accuracy: 1e-6)
    XCTAssertEqual(BakeControlLogic.normalizedProgress(numericValue: .nan, textValue: "75"), 0.75, accuracy: 1e-6)
    XCTAssertEqual(BakeControlLogic.normalizedProgress(numericValue: .infinity, textValue: "NaN"), 0.0, accuracy: 1e-6)
    XCTAssertEqual(BakeControlLogic.normalizedProgress(numericValue: .nan, textValue: "oops"), 0.0, accuracy: 1e-6)
  }

  func testSpinnerThresholdsAndCheckboxSizing() {
    XCTAssertEqual(BakeControlLogic.spinnerSizeTier(boxSide: 20), .medium)
    XCTAssertEqual(BakeControlLogic.spinnerSizeTier(boxSide: 35.9), .medium)
    XCTAssertEqual(BakeControlLogic.spinnerSizeTier(boxSide: 36), .large)
    XCTAssertEqual(BakeControlLogic.spinnerSizeTier(boxSide: 48), .large)
    XCTAssertEqual(BakeControlLogic.spinnerSizeTier(boxSide: 0), .medium)
    XCTAssertEqual(BakeControlLogic.spinnerSizeTier(boxSide: -40), .medium)
    XCTAssertEqual(BakeControlLogic.spinnerSizeTier(boxSide: .nan), .medium)
    XCTAssertEqual(BakeControlLogic.spinnerSizeTier(boxSide: .infinity), .medium)

    XCTAssertEqual(BakeControlLogic.checkboxBoxSide(bounds: .zero), 20)
    XCTAssertEqual(BakeControlLogic.checkboxBoxSide(bounds: CGRect(x: 0, y: 0, width: 16, height: 22)), 16)
    XCTAssertEqual(BakeControlLogic.checkboxBoxSide(bounds: CGRect(x: 0, y: 0, width: 40, height: 40)), 24)
    XCTAssertEqual(BakeControlLogic.checkboxSymbolSize(boxSide: 10), 8)
    XCTAssertEqual(BakeControlLogic.checkboxSymbolSize(boxSide: 16), 10.4, accuracy: 1e-6)
    XCTAssertEqual(BakeControlLogic.checkboxSymbolSize(boxSide: 24), 12)
  }

  func testCheckableActivationPlanAndOutcomeOrder() {
    // Checkbox toggles and emits input -> change when press is allowed.
    let cbPlan = BakeControlLogic.planActivation(kind: .checkbox, isChecked: false, isDisabled: false)
    XCTAssertEqual(cbPlan, BakeControlActivationPlan(wasChecked: false, nextChecked: true, stateChanged: true))
    XCTAssertEqual(
      BakeControlLogic.resolveActivationOutcome(plan: cbPlan!, clickAllowed: true),
      BakeControlActivationOutcome(
        shouldRevertChecked: false,
        followUpEvents: [.input(checked: true), .change(checked: true)]
      )
    )
    // preventDefault() reverts visual state and suppresses input/change.
    XCTAssertEqual(
      BakeControlLogic.resolveActivationOutcome(plan: cbPlan!, clickAllowed: false),
      BakeControlActivationOutcome(shouldRevertChecked: true, followUpEvents: [])
    )

    // Unchecked radio transitions to checked and emits input -> change.
    let radioUnchecked = BakeControlLogic.planActivation(kind: .radio, isChecked: false, isDisabled: false)
    XCTAssertEqual(radioUnchecked, BakeControlActivationPlan(wasChecked: false, nextChecked: true, stateChanged: true))
    XCTAssertEqual(
      BakeControlLogic.resolveActivationOutcome(plan: radioUnchecked!, clickAllowed: true),
      BakeControlActivationOutcome(
        shouldRevertChecked: false,
        followUpEvents: [.input(checked: true), .change(checked: true)]
      )
    )

    // Already-checked radio still plans activation (so press fires) with stateChanged == false (no input/change).
    let radioChecked = BakeControlLogic.planActivation(kind: .radio, isChecked: true, isDisabled: false)
    XCTAssertEqual(radioChecked, BakeControlActivationPlan(wasChecked: true, nextChecked: true, stateChanged: false))
    XCTAssertEqual(
      BakeControlLogic.resolveActivationOutcome(plan: radioChecked!, clickAllowed: true),
      BakeControlActivationOutcome(shouldRevertChecked: false, followUpEvents: [])
    )
    XCTAssertEqual(
      BakeControlLogic.resolveActivationOutcome(plan: radioChecked!, clickAllowed: false),
      BakeControlActivationOutcome(shouldRevertChecked: false, followUpEvents: [])
    )

    // Disabled and non-checkable controls produce no activation plan.
    XCTAssertNil(BakeControlLogic.planActivation(kind: .checkbox, isChecked: false, isDisabled: true))
    XCTAssertNil(BakeControlLogic.planActivation(kind: .radio, isChecked: false, isDisabled: true))
    XCTAssertNil(BakeControlLogic.planActivation(kind: .slider, isChecked: false, isDisabled: false))
    XCTAssertNil(BakeControlLogic.planActivation(kind: .select, isChecked: false, isDisabled: false))
  }
}
