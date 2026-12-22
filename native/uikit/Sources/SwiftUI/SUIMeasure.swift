import SwiftUI
#if canImport(UIKit)
import UIKit
#else
import AppKit
#endif

/// The size SwiftUI wants for a Host's content (`matchContents`), for layout. A fresh hosting
/// controller per measurement: an `ObservableObject` change does not reach an existing one
/// synchronously, so it would measure the previous tree.
@MainActor package enum SUIMeasure {
  /// `width`: the width layout offers (nil: unconstrained). Returns the content's fitting size.
  package static func size(of root: SUINode, width: Double?, portals: SUIPortalProvider? = nil,
                           fonts: BakeRootFonts = .unopened) -> CGSize {
    let model = SUIModel(root: root)
    model.portals = portals
    model.fonts = fonts
    model.isMeasuring = true
    let view = SUIHostContent(model: model).fixedSize(horizontal: width == nil, vertical: true)
    let proposal = CGSize(width: width.map { CGFloat($0) } ?? .greatestFiniteMagnitude, height: .greatestFiniteMagnitude)
    #if canImport(UIKit)
    let s = UIHostingController(rootView: view).sizeThatFits(in: proposal)
    #else
    let s = NSHostingController(rootView: view).sizeThatFits(in: proposal)
    #endif
    return CGSize(width: ceil(s.width), height: ceil(s.height))
  }
}
