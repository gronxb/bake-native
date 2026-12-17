import CoreGraphics
import Foundation

/// Active native control kind mapped from `bake-core/src/controls.rs` kind codes.
enum BakeControlKind: Equatable, Sendable {
  case toggle
  case checkbox
  case radio
  case slider
  case select
  case spinner
  case progress

  /// Maps ControlKind codes from `bake-core/src/controls.rs`:
  /// 1=Toggle, 2=Checkbox, 3=Slider, 4=Select, 5=Progress, 6=Spinner, 7=Meter, 12=Radio.
  init(coreKind: UInt8) {
    switch coreKind {
    case 2: self = .checkbox
    case 3: self = .slider
    case 4: self = .select
    case 5, 7: self = .progress
    case 6: self = .spinner
    case 12: self = .radio
    default: self = .toggle
    }
  }
}

/// Option item parsed from a select/picker JSON control payload.
struct BakeSelectOption: Equatable, Sendable {
  let value: String
  let label: String
}

/// Platform-independent spinner size tier mapped to `UIActivityIndicatorView.Style`.
enum BakeSpinnerSizeTier: Equatable, Sendable {
  case medium
  case large
}

/// Typed representation of a `BakeControlContainer` JSON payload.
struct BakeControlPayload: Equatable, Sendable {
  let options: [BakeSelectOption]?
  let selectedValue: String?
  let sliderMin: Double?
  let sliderMax: Double?
  let sliderStep: Double?
  let sliderValue: Double?

  var hasSliderRange: Bool {
    sliderMin != nil || sliderMax != nil || sliderStep != nil
  }
}

/// Pure control value math, JSON payload parsing, progress clamping, and sizing helpers.
enum BakeControlLogic {
  /// Parses a finite `Double` from JSON numbers or numeric strings; rejects booleans and `NaN`/`Inf`.
  static func jsonDouble(_ raw: Any?) -> Double? {
    if let num = raw as? NSNumber {
      if CFGetTypeID(num) == CFBooleanGetTypeID() { return nil }
      let d = num.doubleValue
      return d.isFinite ? d : nil
    }
    if let d = raw as? Double { return d.isFinite ? d : nil }
    if let i = raw as? Int { return Double(i) }
    if let s = raw as? String, let d = Double(s) { return d.isFinite ? d : nil }
    return nil
  }

  /// Parses a control JSON payload (`options`/`value` for selects, `min`/`max`/`step`/`value` for sliders).
  static func parsePayload(_ json: String) -> BakeControlPayload? {
    guard let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else { return nil }

    let options: [BakeSelectOption]? = (obj["options"] as? [Any]).map { rawOptions in
      rawOptions.compactMap { item -> BakeSelectOption? in
        if let dict = item as? [String: Any] {
          let val = (dict["value"] as? String) ?? (dict["id"] as? String) ?? (dict["label"] as? String) ?? ""
          let lbl = (dict["label"] as? String) ?? (dict["title"] as? String) ?? val
          return BakeSelectOption(value: val, label: lbl)
        }
        if let s = item as? String {
          return BakeSelectOption(value: s, label: s)
        }
        return nil
      }
    }

    let selectedValue = obj["value"] as? String
    let parsedMin = jsonDouble(obj["min"])
    let parsedMax = jsonDouble(obj["max"])
    let parsedStep = jsonDouble(obj["step"]).map { max(0, $0) }
    let parsedVal = jsonDouble(obj["value"])

    return BakeControlPayload(
      options: options,
      selectedValue: selectedValue,
      sliderMin: parsedMin,
      sliderMax: parsedMax,
      sliderStep: parsedStep,
      sliderValue: parsedVal
    )
  }

  /// Resolves the visible label for the current select value, falling back to the first option or `"Select"`.
  static func resolveSelectedLabel(options: [BakeSelectOption], selectedValue: String) -> String {
    options.first(where: { $0.value == selectedValue })?.label
      ?? (selectedValue.isEmpty ? (options.first?.label ?? "Select") : selectedValue)
  }

  /// Snaps `raw` onto `[minValue, maxValue]` in increments of `step` (or passes through when `step <= 0`).
  static func snappedSliderValue(_ raw: Float, min minValue: Double, max maxValue: Double, step: Double) -> Double {
    let lo = minValue.isFinite ? minValue : 0
    let hi = maxValue.isFinite ? max(lo, maxValue) : lo
    let d = Double(raw)
    guard d.isFinite else { return lo }
    guard step.isFinite, step > 0 else { return d }
    let steps = ((d - lo) / step).rounded()
    let snapped = lo + steps * step
    return min(hi, max(lo, snapped))
  }

  /// Resolves a slider's target value from `numericValue`, falling back to `textValue` or `fallbackMin`.
  static func resolveSliderValue(numericValue: Double, textValue: String, fallbackMin: Double) -> Float {
    let safeMin = fallbackMin.isFinite ? fallbackMin : 0
    if numericValue.isFinite {
      return Float(numericValue)
    }
    if let parsed = Double(textValue), parsed.isFinite {
      return Float(parsed)
    }
    return Float(safeMin)
  }

  /// Auto-expands implicit slider bounds when no explicit `min`/`max` payload was supplied.
  static func resolveAutoSliderBounds(value: Float, currentMin: Float, currentMax: Float) -> (min: Float, max: Float) {
    guard value.isFinite else { return (currentMin, currentMax) }
    var lo = currentMin
    var hi = currentMax
    if value > hi {
      hi = value <= 100 ? 100 : value
    }
    if value < lo {
      lo = value
    }
    return (lo, hi)
  }

  /// Normalizes a progress/meter value into `0...1`, treating values `> 1` as 0..100 percentages.
  static func normalizedProgress(numericValue: Double, textValue: String) -> Float {
    let raw: Double
    if numericValue.isFinite {
      raw = numericValue
    } else if let parsed = Double(textValue), parsed.isFinite {
      raw = parsed
    } else {
      raw = 0
    }
    let normalized = raw > 1.0 ? Float(raw / 100.0) : Float(raw)
    guard normalized.isFinite else { return 0 }
    return max(0, min(1, normalized))
  }

  /// Maps spinner container side length (pt) to `.large` (`>= 36pt`) or `.medium`.
  static func spinnerSizeTier(boxSide: CGFloat) -> BakeSpinnerSizeTier {
    boxSide.isFinite && boxSide >= 36 ? .large : .medium
  }

  /// Computes checkbox/radio square side length inside `bounds` (capped at 24pt, defaulting to 20pt).
  static func checkboxBoxSide(bounds: CGRect) -> CGFloat {
    bounds.width.isFinite && bounds.height.isFinite && bounds.width > 0 && bounds.height > 0
      ? min(min(bounds.width, bounds.height), 24)
      : 20
  }

  /// Computes checkmark SF Symbol point size for a checkbox of side `boxSide`.
  static func checkboxSymbolSize(boxSide: CGFloat) -> CGFloat {
    guard boxSide.isFinite else { return 12 }
    return max(8, min(12, boxSide * 0.65))
  }
}
