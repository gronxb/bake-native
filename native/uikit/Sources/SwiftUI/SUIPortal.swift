import SwiftUI
#if canImport(UIKit)
import UIKit
package typealias SUIPlatformView = UIView
#else
import AppKit
package typealias SUIPlatformView = NSView
#endif

/// What a renderer provides for `BakeView`: the native portal view holding the page content of a
/// `BakeView` node, and that content's size when laid out at a proposed width.
@MainActor package protocol SUIPortalProvider: AnyObject {
  func portalView(_ id: Int) -> SUIPlatformView?
  /// Returns the portal content's size at `width` (positive = concrete SwiftUI proposal;
  /// negative = fallback magnitude for an unspecified/unbounded probe).
  func portalSize(_ id: Int, width: CGFloat) -> CGSize?
  /// Whether the portal declared an explicit CSS `width` that SwiftUI proposals should not clamp.
  func hasExplicitPortalWidth(_ id: Int) -> Bool
  /// Fallback width when SwiftUI proposes an unbounded (`nil` / `.infinity`) width.
  var fallbackPortalWidth: CGFloat { get }
}

extension SUIPortalProvider {
  package var fallbackPortalWidth: CGFloat { 390 }
  package func hasExplicitPortalWidth(_ id: Int) -> Bool { false }
}

/// A `BakeView` node of the Host tree. It observes the model itself: the views above it take the
/// model as a plain reference, so SwiftUI skips their bodies while their nodes are unchanged, and
/// a portal view replaced under the same id (Hermes adopting a baked frame mounts new portal views
/// into an unchanged Host) would otherwise never reach `SUIBakeView`.
struct SUIBakeViewSlot: View {
  let id: Int
  @ObservedObject var model: SUIModel

  var body: some View {
    SUIBakeView(
      id: id,
      version: model.portalVersions[id] ?? 0,
      measuring: model.isMeasuring,
      provider: model.portals
    )
  }
}

/// A `BakeView` in the SwiftUI tree: hosts the renderer's native HTML/CSS container view inside
/// SwiftUI (`ContextMenu.Trigger`, `ContextMenu.Preview`, `BottomSheet`, `ScrollView`, stacks)
/// at the exact size its CSS content measures for the proposed width.
#if canImport(UIKit)
/// Thin container returned by `UIViewRepresentable` so presenting/dismissing transient SwiftUI
/// containers (such as `ContextMenu.Preview` or `BottomSheet`) can cleanly attach and re-attach
/// the persistent Bake portal `UIView` without losing subviews or layout state.
final class SUIPortalSlotView: UIView {
  private weak var hostedPortal: UIView?

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .clear
    clipsToBounds = false
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  func attach(_ portal: UIView?) {
    guard let portal else {
      if let prev = hostedPortal, prev.superview === self {
        prev.removeFromSuperview()
      }
      hostedPortal = nil
      return
    }
    if let prev = hostedPortal, prev !== portal, prev.superview === self {
      prev.removeFromSuperview()
    }
    hostedPortal = portal
    if portal.superview !== self {
      portal.removeFromSuperview()
      addSubview(portal)
    }
    let size = bounds.size.width > 0 && bounds.size.height > 0 ? bounds.size : portal.bakeLayoutFrame.size
    guard size.width > 0, size.height > 0 else { return }
    let target = CGRect(origin: .zero, size: size)
    if let framed = portal as? BakeFramedView {
      framed.applyFrame(target)
    } else {
      bakeApplyFrame(portal, target)
    }
  }

  func detachIfOwned() {
    if let prev = hostedPortal, prev.superview === self {
      prev.removeFromSuperview()
    }
    hostedPortal = nil
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard bounds.size.width > 0, bounds.size.height > 0 else { return }
    guard let portal = hostedPortal, portal.superview === self else { return }
    let target = CGRect(origin: .zero, size: bounds.size)
    if let framed = portal as? BakeFramedView {
      framed.applyFrame(target)
    } else {
      bakeApplyFrame(portal, target)
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil, let portal = hostedPortal, portal.superview !== self {
      attach(portal)
    }
  }
}

struct SUIBakeView: UIViewRepresentable {
  let id: Int
  let version: Int
  let measuring: Bool
  weak var provider: SUIPortalProvider?

  func makeUIView(context: Context) -> SUIPortalSlotView {
    let slot = SUIPortalSlotView()
    if !measuring {
      slot.attach(provider?.portalView(id))
    }
    return slot
  }

  func updateUIView(_ slot: SUIPortalSlotView, context: Context) {
    if !measuring {
      slot.attach(provider?.portalView(id))
    }
  }

  static func dismantleUIView(_ slot: SUIPortalSlotView, coordinator: ()) {
    slot.detachIfOwned()
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView: SUIPortalSlotView, context: Context) -> CGSize? {
    let concreteW: CGFloat? = if let pw = proposal.width, pw.isFinite, pw > 0, pw < 10_000 { pw } else { nil }
    let queryW = concreteW ?? provider?.fallbackPortalWidth ?? uiView.window?.bounds.width ?? 390
    guard queryW.isFinite, queryW > 0 else { return nil }
    // Only pass concrete finite proposals to update layout width; unspecified/infinity probes
    // (e.g. ideal-size checks from VStack or .contextMenu) read the cached size without clobbering it.
    guard let size = provider?.portalSize(id, width: concreteW ?? -queryW), size.width > 0, size.height > 0 else {
      return nil
    }
    if let concreteW, size.width > concreteW + 0.5, provider?.hasExplicitPortalWidth(id) != true {
      return CGSize(width: concreteW, height: size.height)
    }
    return size
  }
}
#else
final class SUIPortalSlotNSView: NSView {
  private weak var hostedPortal: NSView?

  func attach(_ portal: NSView?) {
    guard let portal else {
      detachIfOwned()
      return
    }
    if let prev = hostedPortal, prev !== portal, prev.superview === self {
      prev.removeFromSuperview()
    }
    hostedPortal = portal
    if portal.superview !== self {
      portal.removeFromSuperview()
      addSubview(portal)
    }
    if bounds.size.width > 0 && bounds.size.height > 0 {
      portal.frame = CGRect(origin: .zero, size: bounds.size)
    }
  }

  func detachIfOwned() {
    if let prev = hostedPortal, prev.superview === self {
      prev.removeFromSuperview()
    }
    hostedPortal = nil
  }

  override func layout() {
    super.layout()
    guard bounds.size.width > 0, bounds.size.height > 0 else { return }
    guard let portal = hostedPortal, portal.superview === self else { return }
    portal.frame = CGRect(origin: .zero, size: bounds.size)
  }
}

struct SUIBakeView: NSViewRepresentable {
  let id: Int
  let version: Int
  let measuring: Bool
  weak var provider: SUIPortalProvider?

  func makeNSView(context: Context) -> SUIPortalSlotNSView {
    let slot = SUIPortalSlotNSView()
    if !measuring {
      slot.attach(provider?.portalView(id))
    }
    return slot
  }

  func updateNSView(_ slot: SUIPortalSlotNSView, context: Context) {
    if !measuring {
      slot.attach(provider?.portalView(id))
    }
  }

  static func dismantleNSView(_ slot: SUIPortalSlotNSView, coordinator: ()) {
    slot.detachIfOwned()
  }

  func sizeThatFits(_ proposal: ProposedViewSize, nsView: SUIPortalSlotNSView, context: Context) -> CGSize? {
    let concreteW: CGFloat? = if let pw = proposal.width, pw.isFinite, pw > 0, pw < 10_000 { pw } else { nil }
    let queryW = concreteW ?? provider?.fallbackPortalWidth ?? nsView.window?.contentLayoutRect.width ?? 600
    guard queryW.isFinite, queryW > 0 else { return nil }
    guard let size = provider?.portalSize(id, width: concreteW ?? -queryW), size.width > 0, size.height > 0 else {
      return nil
    }
    if let concreteW, size.width > concreteW + 0.5, provider?.hasExplicitPortalWidth(id) != true {
      return CGSize(width: concreteW, height: size.height)
    }
    return size
  }
}
#endif
