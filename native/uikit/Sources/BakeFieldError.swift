#if canImport(UIKit)
import CBakeNativeRust
import Foundation

/// What VoiceOver reads for a text field whose value is invalid (`aria-errormessage` while
/// `aria-invalid`, resolved by the core). An empty field speaks its error where it would speak
/// its value; a filled one keeps its text as the value and gives the error as its hint (the
/// description), so the error is read once either way.
struct BakeFieldError: Equatable {
  var value: String?
  var hint: String?

  static func exposed(text: String, error: String?, value: String?) -> BakeFieldError {
    guard let error, !error.isEmpty else { return BakeFieldError(value: value, hint: nil) }
    return text.isEmpty ? BakeFieldError(value: error, hint: nil) : BakeFieldError(value: value, hint: error)
  }
}

/// The error message the core resolved for `node`, or nil (`bake_native_node_a11y_error_message`).
func bakeFieldErrorMessage(_ node: OpaquePointer?) -> String? {
  guard let node, let c = bake_native_node_a11y_error_message(node) else { return nil }
  defer { bake_core_string_free(c) }
  return String(validatingCString: c)
}
#endif
