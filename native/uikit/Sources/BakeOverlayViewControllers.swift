#if canImport(UIKit)
import Foundation
import UIKit

// MARK: - Hoisted Overlay Container

/// Transparent host wrapper that forwards hit-tests only to its subviews (never intercepting
/// touches itself when a hoisted scrim sets `pointer-events: none` while fading out).
@MainActor
final class BakePassThroughContainerView: UIView {
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    bakeHitTest(
      container: self,
      point: point,
      with: event,
      passesPointerThrough: true
    )
  }
}

/// Holds the page's hoisted overlays (a fixed dialog over the navigation bar) outside the root
/// view; VoiceOver's escape inside it is the page's close request.
@MainActor
final class BakeOverlayContainerView: UIView {
  var passesPointerThrough = false
  private weak var modalBranch: UIView?

  // UIKit hides siblings of the modal branch from accessibility. Keep the
  // foreground layer inside that branch, above the page's scrolling content.
  func attach(to host: UIView, aboveInlineModalIn root: UIView?, isolateModal: Bool = true) {
    let parent = root ?? host
    if superview !== parent { parent.addSubview(self) }
    if frame != parent.bounds { frame = parent.bounds }
    isolateModalBranch(containing: isolateModal ? root : nil, in: host)
  }

  // UIKit limits accessibilityViewIsModal to siblings. With a floating layer
  // above an inline modal, extend that scope to the navigation bar's level.
  func isolateModalBranch(containing root: UIView?, in host: UIView? = nil) {
    var branch = root
    while let view = branch, view.superview !== (host ?? superview) {
      branch = view.superview
    }
    guard branch !== modalBranch else { return }
    modalBranch?.accessibilityViewIsModal = false
    modalBranch = nil
    if let branch, !branch.accessibilityViewIsModal {
      branch.accessibilityViewIsModal = true
      modalBranch = branch
    }
  }

  override func willMove(toSuperview newSuperview: UIView?) {
    if newSuperview !== superview { isolateModalBranch(containing: nil) }
    super.willMove(toSuperview: newSuperview)
  }

  override init(frame: CGRect) {
    super.init(frame: frame)
    isMultipleTouchEnabled = true
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    bakeHitTest(
      container: self,
      point: point,
      with: event,
      passesPointerThrough: passesPointerThrough
    )
  }

  var onAccessibilityEscape: (@MainActor () -> Bool)?
  /// Called when the container joins a window. UIKit can take a presented view out of the window
  /// and put it back while it presents, and only in the window can a blur capture what is behind.
  var onJoinedWindow: (@MainActor () -> Void)?

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil { onJoinedWindow?() }
  }

  override func accessibilityPerformEscape() -> Bool {
    onAccessibilityEscape?() ?? false
  }
}

// MARK: - Full-Screen Modal View Controller (`dialog.showModal()`)

@MainActor
final class BakeModalViewController: UIViewController {
  let container = BakeOverlayContainerView()
  let scrimView = UIView()
  var onViewportChange: (@MainActor (CGSize, UIEdgeInsets) -> Void)?
  var onEscapeKey: (@MainActor () -> Void)?
  private var dismissKeyboardTap: BakeDismissKeyboardTapGesture?
  private var lastReportedSize: CGSize = .zero
  private var lastReportedInsets: UIEdgeInsets = .zero

  override init(nibName nibNameOrNil: String?, bundle nibBundleOrNil: Bundle?) {
    super.init(nibName: nibNameOrNil, bundle: nibBundleOrNil)
    modalPresentationStyle = .overFullScreen
    modalPresentationCapturesStatusBarAppearance = true
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override var preferredStatusBarStyle: UIStatusBarStyle {
    switch overrideUserInterfaceStyle {
    case .dark: return .lightContent
    case .light: return .darkContent
    default: return .default
    }
  }

  override func loadView() {
    view = container
    container.onAccessibilityEscape = { [weak self] in self?.accessibilityPerformEscape() ?? false }
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .clear
    view.accessibilityViewIsModal = true
    scrimView.frame = view.bounds
    scrimView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    scrimView.isAccessibilityElement = false
    view.addSubview(scrimView)

    let dismissKb = BakeDismissKeyboardTapGesture { [weak self] _ in
      self?.view.endEditing(true)
    }
    view.addGestureRecognizer(dismissKb)
    dismissKeyboardTap = dismissKb
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    scrimView.frame = view.bounds
    reportViewportIfChanged()
  }

  override func viewSafeAreaInsetsDidChange() {
    super.viewSafeAreaInsetsDidChange()
    reportViewportIfChanged()
  }

  private func reportViewportIfChanged() {
    let sz = view.bounds.size
    let insets = view.safeAreaInsets
    guard sz.width > 0, sz.height > 0 else { return }
    let sizeChanged = BakeRootLayoutLogic.viewportSizeChanged(next: sz, previous: lastReportedSize, fitsContent: false)
    let insetsChanged = !BakeRootInsets.insetsEqual(insets.bakeRootInsets, lastReportedInsets.bakeRootInsets)
    guard sizeChanged || insetsChanged else { return }
    lastReportedSize = sz
    lastReportedInsets = insets
    onViewportChange?(sz, insets)
  }

  override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    if presses.contains(where: { $0.key?.keyCode == .keyboardEscape }) {
      onEscapeKey?()
      return
    }
    super.pressesBegan(presses, with: event)
  }

  /// VoiceOver's escape (the two-finger scrub) is the dialog's close request, as Escape is.
  override func accessibilityPerformEscape() -> Bool {
    guard let onEscapeKey else { return false }
    onEscapeKey()
    return true
  }
}

// MARK: - Content-Sized Sheet View Controller (`<dialog open>`)

@MainActor
final class BakeSheetViewController: UIViewController, UISheetPresentationControllerDelegate {
  private static let contentDetentId = UISheetPresentationController.Detent.Identifier("bakeSheetContent")
  private let scrollContainer = UIScrollView()
  private weak var hostedView: UIView?
  private var lastOpenSnapshot: UIView?
  private var snapshotScheduled: Bool = false
  private var contentHeight: CGFloat = 240
  private var sheetConfigured: Bool = false
  private var lastReportedSize: CGSize = .zero
  private var lastReportedInsets: UIEdgeInsets = .zero
  var onViewportChange: (@MainActor (CGSize, UIEdgeInsets) -> Void)?
  var onUserDismiss: (@MainActor () -> Void)?
  private var dismissKeyboardTap: BakeDismissKeyboardTapGesture?

  override init(nibName nibNameOrNil: String?, bundle nibBundleOrNil: Bundle?) {
    super.init(nibName: nibNameOrNil, bundle: nibBundleOrNil)
    modalPresentationStyle = .pageSheet
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override var preferredStatusBarStyle: UIStatusBarStyle {
    switch overrideUserInterfaceStyle {
    case .dark: return .lightContent
    case .light: return .darkContent
    default: return .default
    }
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    scrollContainer.frame = view.bounds
    scrollContainer.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    scrollContainer.alwaysBounceVertical = false
    view.addSubview(scrollContainer)

    let dismissKb = BakeDismissKeyboardTapGesture { [weak self] _ in
      self?.view.endEditing(true)
    }
    view.addGestureRecognizer(dismissKb)
    dismissKeyboardTap = dismissKb

    configureSheetIfNeeded()
  }

  private func configureSheetIfNeeded() {
    guard !sheetConfigured, let sheet = sheetPresentationController else { return }
    sheetConfigured = true
    sheet.delegate = self
    sheet.prefersGrabberVisible = true
    sheet.prefersScrollingExpandsWhenScrolledToEdge = true
    if #available(iOS 16.0, *) {
      let customDetent = UISheetPresentationController.Detent.custom(identifier: Self.contentDetentId) { [weak self] context in
        let targetH = max(120, self?.contentHeight ?? 240)
        return min(targetH, context.maximumDetentValue)
      }
      sheet.detents = [customDetent]
      sheet.selectedDetentIdentifier = Self.contentDetentId
    } else {
      sheet.detents = [.medium()]
    }
  }

  func attach(view contentView: UIView, frame: CGRect) {
    loadViewIfNeeded()
    configureSheetIfNeeded()
    hostedView = contentView
    let isScrollableContent = contentView is UIScrollView
    if isScrollableContent {
      scrollContainer.isHidden = true
      if contentView.superview !== view {
        contentView.removeFromSuperview()
        view.addSubview(contentView)
      }
    } else {
      scrollContainer.isHidden = false
      if contentView.superview !== scrollContainer {
        contentView.removeFromSuperview()
        scrollContainer.addSubview(contentView)
      }
    }
    let w = view.bounds.width > 0 ? view.bounds.width : (frame.width > 0 ? frame.width : 320)
    let h = max(frame.height, 1)
    let targetFrame = (isScrollableContent && !view.bounds.isEmpty)
      ? view.bounds
      : CGRect(x: 0, y: 0, width: w, height: h)
    contentView.bakeStickyOffset = .zero
    if let framed = contentView as? BakeFramedView {
      framed.applyFrame(targetFrame)
    } else {
      bakeApplyFrame(contentView, targetFrame)
    }
    if !isScrollableContent {
      scrollContainer.contentSize = CGSize(width: w, height: h)
    }
    if let bg = contentView.backgroundColor, bg != .clear {
      view.backgroundColor = bg
    }
    let effectiveH = (contentView as? UIScrollView).map { max(h, $0.contentSize.height) } ?? h
    let desiredH = max(120, effectiveH + 24)
    if abs(desiredH - contentHeight) > 1.0 {
      contentHeight = desiredH
      if #available(iOS 16.0, *), let sheet = sheetPresentationController {
        if isBeingPresented {
          if let tc = transitionCoordinator {
            tc.animate(alongsideTransition: nil) { [weak self] _ in
              guard let self, let s = self.sheetPresentationController else { return }
              s.animateChanges {
                s.invalidateDetents()
              }
            }
          }
        } else if presentingViewController != nil {
          sheet.animateChanges {
            sheet.invalidateDetents()
          }
        } else {
          sheet.invalidateDetents()
        }
      }
    }
    scheduleOpenSnapshot()
  }

  private func scheduleOpenSnapshot() {
    guard !snapshotScheduled else { return }
    snapshotScheduled = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.snapshotScheduled = false
      self.captureOpenSnapshot()
    }
  }

  private func makeSnapshotView() -> UIView? {
    if let snap = view.snapshotView(afterScreenUpdates: false) {
      return snap
    }
    let bounds = view.bounds
    guard !bounds.isEmpty else { return nil }
    let format = UIGraphicsImageRendererFormat(for: view.traitCollection)
    format.opaque = false
    let image = UIGraphicsImageRenderer(bounds: bounds, format: format).image { ctx in
      view.layer.render(in: ctx.cgContext)
    }
    let imageView = UIImageView(image: image)
    imageView.frame = bounds
    return imageView
  }

  func captureOpenSnapshot() {
    guard view.window != nil, !isBeingDismissed, !view.bounds.isEmpty else { return }
    guard let hosted = hostedView, !hosted.isHidden else { return }
    if isBeingPresented, let tc = transitionCoordinator {
      // Capture an immediate fallback snapshot so even a rapid tap mid-presentation freezes the
      // open content, then refresh once the presentation transition finishes.
      if lastOpenSnapshot == nil, let snap = makeSnapshotView() {
        lastOpenSnapshot = snap
      }
      tc.animate(alongsideTransition: nil) { [weak self] _ in
        self?.captureOpenSnapshot()
      }
      return
    }
    if let snap = makeSnapshotView() {
      lastOpenSnapshot = snap
    }
  }

  /// Replaces the live hosted view with the last open snapshot right before native sheet dismissal
  /// so closing state mutations (`open = false`, `product = null`) never swap or clear the sheet's
  /// contents mid-slide-down animation.
  func freezeForDismiss() -> Bool {
    guard let snap = lastOpenSnapshot else { return false }
    lastOpenSnapshot = nil
    hostedView?.isHidden = true
    scrollContainer.isHidden = true
    snap.frame = view.bounds
    snap.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(snap)
    return true
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    captureOpenSnapshot()
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    scrollContainer.frame = view.bounds
    if let hosted = hostedView {
      if hosted is UIScrollView, hosted.superview === view {
        let targetFrame = view.bounds
        if hosted.frame != targetFrame {
          if let framed = hosted as? BakeFramedView {
            framed.applyFrame(targetFrame)
          } else {
            bakeApplyFrame(hosted, targetFrame)
          }
        }
      } else if hosted.superview === scrollContainer, view.bounds.width > 0,
                abs(hosted.frame.width - view.bounds.width) > 0.5
      {
        let targetFrame = CGRect(x: 0, y: 0, width: view.bounds.width, height: max(hosted.frame.height, 1))
        if let framed = hosted as? BakeFramedView {
          framed.applyFrame(targetFrame)
        } else {
          bakeApplyFrame(hosted, targetFrame)
        }
        scrollContainer.contentSize = targetFrame.size
      }
    }
    reportViewportIfChanged()
    if lastOpenSnapshot == nil && view.window != nil && !view.bounds.isEmpty && !isBeingDismissed {
      scheduleOpenSnapshot()
    }
  }

  override func viewSafeAreaInsetsDidChange() {
    super.viewSafeAreaInsetsDidChange()
    reportViewportIfChanged()
  }

  private func reportViewportIfChanged() {
    let sz = view.bounds.size
    let insets = view.safeAreaInsets
    guard sz.width > 0, sz.height > 0 else { return }
    let sizeChanged = BakeRootLayoutLogic.viewportSizeChanged(next: sz, previous: lastReportedSize, fitsContent: false)
    let insetsChanged = !BakeRootInsets.insetsEqual(insets.bakeRootInsets, lastReportedInsets.bakeRootInsets)
    guard sizeChanged || insetsChanged else { return }
    lastReportedSize = sz
    lastReportedInsets = insets
    onViewportChange?(sz, insets)
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    onUserDismiss?()
  }
}
#endif
