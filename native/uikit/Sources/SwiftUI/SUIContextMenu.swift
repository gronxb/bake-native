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
  package var hasPreview: Bool { preview != nil }

  package static func hasContent(_ node: SUINode) -> Bool {
    !node.children.isEmpty || !node.text.isEmpty
  }

  package static func extract(from node: SUINode) -> SUIContextMenuSlots {
    var trigger: SUINode?
    var fallbackTriggers: [SUINode] = []
    var items: [SUINode] = []
    var preview: SUINode?

    for child in node.children {
      switch SUIKind(rawValue: child.kind) {
      case .contextmenutrigger:
        if trigger == nil && hasContent(child) { trigger = child }
      case .contextmenuitems:
        items.append(contentsOf: child.children)
      case .contextmenupreview:
        if preview == nil && hasContent(child) { preview = child }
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
          slotView(preview)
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
      slotView(trigger)
    } else if !slots.fallbackTriggers.isEmpty {
      groupedView(slots.fallbackTriggers)
    } else if let text = slots.fallbackText {
      Text(text)
    }
  }

  @ViewBuilder private func slotView(_ slot: SUINode) -> some View {
    if slot.modifiers.isEmpty {
      slotContent(slot)
    } else {
      SUIModifiers.apply(
        slot.modifiers,
        to: AnyView(slotContent(slot)),
        node: slot,
        model: model
      )
    }
  }

  @ViewBuilder private func slotContent(_ slot: SUINode) -> some View {
    if !slot.children.isEmpty {
      groupedView(slot.children)
    } else if !slot.text.isEmpty {
      Text(slot.text)
    }
  }

  @ViewBuilder private func groupedView(_ nodes: [SUINode]) -> some View {
    if nodes.count == 1, let only = nodes.first {
      SUIElement(node: only, model: model)
    } else {
      VStack { SUIChildren(nodes: nodes, model: model) }
    }
  }
}
