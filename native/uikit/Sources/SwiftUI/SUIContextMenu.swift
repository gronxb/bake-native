import SwiftUI

/// Pure slot extraction for `ContextMenu` so trigger, menu items, and optional preview resolution
/// can be verified independently of SwiftUI presentation.
package struct SUIContextMenuSlots: Equatable, Sendable {
  package let trigger: SUINode?
  package let fallbackTriggers: [SUINode]
  package let fallbackText: String?
  package let items: [SUINode]
  package let preview: SUINode?

  package var hasTrigger: Bool {
    trigger != nil || !fallbackTriggers.isEmpty || fallbackText != nil
  }

  package var hasItems: Bool { !items.isEmpty }

  package static func extract(from node: SUINode) -> SUIContextMenuSlots {
    var trigger: SUINode?
    var fallbackTriggers: [SUINode] = []
    var items: [SUINode] = []
    var preview: SUINode?

    for child in node.children {
      switch SUIKind(rawValue: child.kind) {
      case .contextmenutrigger:
        if trigger == nil && child.hasSlotContent { trigger = child }
      case .contextmenuitems:
        items.append(contentsOf: child.children)
      case .contextmenupreview:
        if preview == nil && child.hasSlotContent { preview = child }
      default:
        fallbackTriggers.append(child)
      }
    }

    let resolvedFallbacks = trigger == nil ? fallbackTriggers : []
    let fallbackText: String? = (trigger == nil && resolvedFallbacks.isEmpty && !node.text.isEmpty) ? node.text : nil

    return SUIContextMenuSlots(
      trigger: trigger,
      fallbackTriggers: resolvedFallbacks,
      fallbackText: fallbackText,
      items: items,
      preview: preview
    )
  }
}

/// SwiftUI `.contextMenu(menuItems:)` / `.contextMenu(menuItems:preview:)` wrapper.
/// Supports `<ContextMenu.Trigger>`, `<ContextMenu.Items>`, and optional `<ContextMenu.Preview>`
/// (rendered on iOS 16+; native macOS SwiftUI hosts present the menu without a custom preview).
struct SUIContextMenu: View {
  let node: SUINode
  let model: SUIModel

  @ViewBuilder var body: some View {
    let slots = SUIContextMenuSlots.extract(from: node)
    if slots.hasTrigger {
      #if os(iOS)
      if slots.hasItems, let preview = slots.preview {
        triggerView(slots).contextMenu {
          SUIChildren(nodes: slots.items, model: model)
        } preview: {
          SUISlot(node: preview, model: model)
        }
      } else {
        triggerView(slots).contextMenu {
          if slots.hasItems {
            SUIChildren(nodes: slots.items, model: model)
          }
        }
      }
      #else
      triggerView(slots).contextMenu {
        if slots.hasItems {
          SUIChildren(nodes: slots.items, model: model)
        }
      }
      #endif
    }
  }

  @ViewBuilder private func triggerView(_ slots: SUIContextMenuSlots) -> some View {
    if let trigger = slots.trigger {
      SUISlot(node: trigger, model: model)
    } else if !slots.fallbackTriggers.isEmpty {
      SUISlotNodes(nodes: slots.fallbackTriggers, model: model)
    } else if let text = slots.fallbackText {
      Text(text)
    }
  }
}
