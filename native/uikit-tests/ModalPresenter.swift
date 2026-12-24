#if canImport(UIKit)
import UIKit
@testable import BakeNativeKit

/// The root view controller of a test window that ends the transitions of a `<Modal>` itself. The SwiftPM test
/// runner has no scene, so UIKit never puts a presented view on the screen there and never calls a completion.
@MainActor
final class ModalPresenter: UIViewController {
  /// False: a presentation or a dismissal stays open until the test calls `finishTransition()`.
  var finishesTransitions = true
  fileprivate private(set) var shown: UIViewController?
  fileprivate private(set) var isDismissing = false
  private var transition: (() -> Void)?

  override var presentedViewController: UIViewController? { shown }

  /// The modal controllers of `root` answer for this presenter.
  func serve(_ root: BakeNativeRootView) {
    root.makeModalController = { [weak self] in
      let modal = PresentedModal()
      modal.presenter = self
      return modal
    }
  }

  override func present(_ controller: UIViewController, animated: Bool, completion: (() -> Void)? = nil) {
    precondition(shown == nil, "UIKit refuses a second presentation")
    shown = controller
    begin { [unowned self, unowned controller] in
      guard let window = self.view.window else { return }
      controller.view.frame = window.bounds
      window.addSubview(controller.view)
      controller.view.layoutIfNeeded()
      completion?()
    }
  }

  func finishTransition() {
    let end = transition
    transition = nil
    end?()
  }

  /// As in UIKit, the completion comes in a later turn of the main queue.
  private func begin(_ end: @escaping () -> Void) {
    transition = end
    guard finishesTransitions else { return }
    DispatchQueue.main.async { [weak self] in self?.finishTransition() }
  }

  fileprivate func dismissShown(completion: (() -> Void)?) {
    isDismissing = true
    begin { [unowned self] in
      self.shown?.view.removeFromSuperview()
      self.shown = nil
      self.isDismissing = false
      completion?()
    }
  }
}

private final class PresentedModal: BakeModalViewController {
  weak var presenter: ModalPresenter?

  override var presentingViewController: UIViewController? { presenter?.shown === self ? presenter : nil }
  override var isBeingDismissed: Bool { presenter?.shown === self && presenter?.isDismissing == true }

  override func dismiss(animated: Bool, completion: (() -> Void)? = nil) {
    presenter?.dismissShown(completion: completion)
  }
}
#endif
