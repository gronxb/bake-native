import SwiftUI

extension SUINode {
  /// Whether a slot element shows something. An empty one counts as left out.
  package var hasSlotContent: Bool { !children.isEmpty || !text.isEmpty }
}

/// The content of a slot element (`ContextMenu.Trigger`, `ContextMenu.Preview`, `Menu.Label`) with its modifiers.
struct SUISlot: View {
  let node: SUINode
  let model: SUIModel

  @ViewBuilder var body: some View {
    if node.modifiers.isEmpty {
      content
    } else {
      SUIModifiers.apply(node.modifiers, to: AnyView(content), node: node, model: model)
    }
  }

  @ViewBuilder private var content: some View {
    if !node.children.isEmpty {
      SUISlotNodes(nodes: node.children, model: model)
    } else if !node.text.isEmpty {
      Text(node.text)
    }
  }
}

/// The elements of a slot as one view.
struct SUISlotNodes: View {
  let nodes: [SUINode]
  let model: SUIModel

  @ViewBuilder var body: some View {
    if nodes.count == 1, let only = nodes.first {
      SUIElement(node: only, model: model)
    } else {
      VStack { SUIChildren(nodes: nodes, model: model) }
    }
  }
}
