import SwiftUI

/// The parts of a `Menu`: the first `Menu.Label` with content, and every other child as an item.
package struct SUIMenuSlots: Equatable, Sendable {
  package let label: SUINode?
  package let items: [SUINode]

  package static func extract(from node: SUINode) -> SUIMenuSlots {
    let isLabel = { (child: SUINode) in child.kind == SUIKind.menulabel.rawValue }
    return SUIMenuSlots(
      label: node.children.first { isLabel($0) && $0.hasSlotContent },
      items: node.children.filter { !isLabel($0) }
    )
  }
}

/// SwiftUI `Menu`. Its label is `label` and `systemImage`, or a view of the app in `<Menu.Label>`; then `label` is only
/// the accessible name.
struct SUIMenu: View {
  let node: SUINode
  let model: SUIModel

  @ViewBuilder var body: some View {
    let slots = SUIMenuSlots.extract(from: node)
    if let label = slots.label {
      let menu = Menu { SUIChildren(nodes: slots.items, model: model) } label: {
        // A UIKit view in the label would keep the touch, so the label takes it as one box.
        SUISlot(node: label, model: model).allowsHitTesting(false).contentShape(Rectangle())
      }
      if let name = node.string("label") { menu.accessibilityLabel(name) } else { menu }
    } else {
      Menu { SUIChildren(nodes: slots.items, model: model) } label: {
        SUILabel(title: node.string("label") ?? "", systemImage: node.string("systemImage"))
      }
    }
  }
}
