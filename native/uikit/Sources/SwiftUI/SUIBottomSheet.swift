import SwiftUI

/// `.sheet(isPresented:)` on an invisible anchor; its children are the sheet's content (their
/// presentation modifiers apply). `fitToContents` sizes the detent to the content.
/// On iOS, `fullScreen` uses a full-screen cover instead.
struct SUIBottomSheet: View {
  let node: SUINode
  let model: SUIModel
  @State private var height: CGFloat = 0
  @State private var frozenChildren: [SUINode] = []

  private var activeChildren: [SUINode] { node.sheetChildren(frozen: frozenChildren) }

  private func syncFrozenChildren() {
    if node.bool("isPresented") == true && !node.children.isEmpty {
      frozenChildren = node.children
    }
  }

  private var effectiveColorScheme: String? {
    node.sheetColorScheme(inheriting: model.root.string("colorScheme"))
  }

  private var preferredScheme: ColorScheme? {
    switch effectiveColorScheme {
    case "dark": return .dark
    case "light": return .light
    default: return nil
    }
  }

  @ViewBuilder var body: some View {
    #if os(iOS)
    if node.bool("fullScreen") == true {
      Color.clear.frame(width: 0, height: 0)
        .onAppear { syncFrozenChildren() }
        .suiOnChange(of: node) { syncFrozenChildren() }
        .fullScreenCover(isPresented: presented, onDismiss: handleDismiss) {
          SUIChildren(nodes: activeChildren, model: model)
            .modifier(SUIColorScheme(scheme: effectiveColorScheme))
            .preferredColorScheme(preferredScheme)
            .onAppear { syncFrozenChildren() }
        }
    } else {
      sheet
    }
    #else
    sheet
    #endif
  }

  private var presented: Binding<Bool> {
    model.binding(node, "isPresented", event: "ispresentedchange", get: { $0?.bool ?? false }, put: { .bool($0) })
  }

  private func handleDismiss() {
    frozenChildren = []
    model.send(node.id, "dismiss", [:])
  }

  private var sheet: some View {
    Color.clear.frame(width: 0, height: 0)
      .onAppear { syncFrozenChildren() }
      .suiOnChange(of: node) { syncFrozenChildren() }
      .sheet(isPresented: presented, onDismiss: handleDismiss) {
        let content = SUIChildren(nodes: activeChildren, model: model)
          .modifier(SUIColorScheme(scheme: effectiveColorScheme))
          .preferredColorScheme(preferredScheme)
          .onAppear { syncFrozenChildren() }
        if node.bool("fitToContents") == true {
          content
            .fixedSize(horizontal: false, vertical: true)
            .background(GeometryReader { g in Color.clear.preference(key: SUIHeightKey.self, value: g.size.height) })
            .onPreferenceChange(SUIHeightKey.self) { h in if h > 0 { height = h } }
            .presentationDetents(height > 0 ? [.height(height)] : [.medium])
        } else {
          content
        }
      }
  }
}

struct SUIHeightKey: PreferenceKey {
  static let defaultValue: CGFloat = 0
  static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

private extension View {
  @ViewBuilder
  func suiOnChange<V: Equatable>(of value: V, perform action: @escaping () -> Void) -> some View {
    #if os(macOS)
    self.onChange(of: value) { action() }
    #else
    if #available(iOS 17.0, *) {
      self.onChange(of: value) { action() }
    } else {
      self.onChange(of: value) { _ in action() }
    }
    #endif
  }
}
