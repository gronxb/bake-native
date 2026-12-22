#if canImport(UIKit)
import UIKit

/// A text field whose focus events can wait while its row changes the superview.
@MainActor protocol BakeFocusField: UIView, UITextInput {
  var focusMoving: Bool { get set }
  func reportBlur()
}

extension BakeTextInput: BakeFocusField {}
extension BakeTextArea: BakeFocusField {}

/// A focused field that its row takes out of the window. When the same commit attaches it again, it
/// was a move to another parent: the field gets first responder and selection back, and the app
/// hears nothing. Otherwise it was hidden, and the blur is reported.
@MainActor final class BakeFocusMove {
  /// The field that began editing last. A removal asks it instead of searching the subtree.
  static weak var editing: (any BakeFocusField)?

  let field: any BakeFocusField
  private let selection: UITextRange?
  private weak var host: BakeUIKitHost?

  init(host: BakeUIKitHost, field: any BakeFocusField) {
    self.host = host
    self.field = field
    selection = field.selectedTextRange
    field.focusMoving = true
  }

  func resume() {
    guard field.window != nil else { return }
    let took = field.becomeFirstResponder()
    if took { field.selectedTextRange = selection }
    end(blurred: !took)
  }

  func end(blurred: Bool) {
    guard host?.focusMove === self else { return }
    host?.focusMove = nil
    field.focusMoving = false
    if blurred { field.reportBlur() }
  }
}

extension BakeUIKitHost {
  func beginFocusMove(in subtree: UIView) {
    guard let field = BakeFocusMove.editing, field.isFirstResponder, field.isDescendant(of: subtree) else { return }
    let move = BakeFocusMove(host: self, field: field)
    focusMove = move
    // The removal and the insertion of a move run in one turn of the main queue.
    DispatchQueue.main.async { move.end(blurred: true) }
  }
}
#endif
