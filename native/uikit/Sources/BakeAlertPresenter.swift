#if canImport(UIKit)
import UIKit

extension BakeUIKitHost {
  var alertPresenter: UIViewController? {
    guard let view = rootView, let window = view.window, !window.isHidden else { return nil }
    // An alert already displayed by this root still permits queuing another choice.
    if let own = dialogs.values.first?.controller, let presenter = own.presentingViewController,
       presenter.viewIfLoaded?.window === window { return presenter }
    guard let top = BakeResourceLoader.topViewController(from: view), !(top is UIAlertController) else { return nil }
    return top
  }

  func dismissDialogs(id: String? = nil) {
    for (request, entry) in dialogs where id == nil || entry.id == id {
      dialogs.removeValue(forKey: request)
      // UIKit can ignore dismissal during presentation. Its completion
      // below handles a controller whose registration was removed here.
      if !entry.controller.isBeingPresented && !entry.controller.isBeingDismissed {
        entry.controller.dismiss(animated: false)
      }
    }
  }

  func presentDialog(reqId: UInt32, method: String, args: [Any]) -> ModuleCallResult {
    guard let presenter = alertPresenter else {
      DispatchQueue.main.async { [weak self] in
        self?.onSettlePromise?(reqId, false, nil, "E_UNAVAILABLE: no window to present from")
      }
      return .asyncPending
    }
    let raw = args.first as? String ?? ""
    let second = args.dropFirst().first as? String
    let spec = method == "showAlert" ? BakeAlertSpec.parse(rawJSON: raw) : nil
    let alert = UIAlertController(title: spec?.title, message: spec == nil ? raw : spec?.message, preferredStyle: .alert)
    dialogs[reqId] = (spec == nil ? nil : second, alert)

    // UIKit may deliver an action while the controller is still dismissing.
    // A reset invalidates its identity even when the next runtime reuses reqId.
    func add(_ title: String, _ style: UIAlertAction.Style, value: Any?) {
      alert.addAction(UIAlertAction(title: title, style: style) { [weak self, weak alert] _ in
        guard let self, let alert, self.dialogs[reqId]?.controller === alert else { return }
        let answer: Any? = method == "prompt" && style != .cancel ? alert.textFields?.first?.text ?? "" : value
        let complete = { @MainActor [weak self] in
          guard let self, self.dialogs[reqId]?.controller === alert else { return }
          self.dialogs.removeValue(forKey: reqId)
          self.onSettlePromise?(reqId, true, answer, nil)
        }
        if let transition = alert.transitionCoordinator,
           transition.animate(alongsideTransition: nil, completion: { _ in complete() }) { return }
        complete()
      })
    }
    if let spec {
      for button in spec.buttons {
        let style: UIAlertAction.Style = switch button.style {
        case .cancel: .cancel
        case .destructive: .destructive
        case .default: .default
        }
        add(button.title, style, value: button.index)
      }
    } else {
      if method == "prompt" { alert.addTextField { $0.text = second ?? "" } }
      if method != "alert" { add("Cancel", .cancel, value: method == "confirm" ? false : nil) }
      add("OK", .default, value: method == "confirm" ? true : nil)
    }
    presenter.present(alert, animated: true) { [weak self, weak alert] in
      // The root may be gone, or a new document may have reused the request ID.
      guard let alert, self?.dialogs[reqId]?.controller !== alert else { return }
      if !alert.isBeingDismissed { alert.dismiss(animated: false) }
    }
    return .asyncPending
  }
}
#endif
