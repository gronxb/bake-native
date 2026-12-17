
import SwiftUI

/// The live state of one Host: its value tree (replaced on every JS commit that touches it) and
/// the way back to JS. Controls are controlled from JS; while a change is on its way there, the
/// control shows the value the user set (`pending`), so drags and typing never stutter.
@MainActor package final class SUIModel: ObservableObject {
  @Published package var root: SUINode
  /// Sends `type` with `payload` to the listener of host node `id` (the renderer's event path).
  package var send: @MainActor (_ id: Int, _ type: String, _ payload: [String: Any]) -> Void = { _, _, _ in }
  /// Values set by the user that JS has not echoed yet, by node id and prop.
  var pending: [Int: [String: SUIValue]] = [:]
  /// The renderer's page content for `BakeView`s (nil where there is none).
  package weak var portals: SUIPortalProvider?
  /// True during off-screen `SUIMeasure` passes so `SUIBakeView` queries sizes without stealing
  /// live portal `UIView`s from the mounted `UIHostingController`.
  package var isMeasuring: Bool = false
  /// Bumped per BakeView when its portal view or content size changes, so SwiftUI attaches and
  /// measures it again (`SUIBakeViewSlot` observes it).
  @Published package var portalVersions: [Int: Int] = [:]

  package func portalChanged(_ id: Int) { portalVersions[id, default: 0] += 1 }

  package init(root: SUINode) { self.root = root }

  /// A new tree from JS: its props are the truth again.
  package func update(_ root: SUINode) {
    pending.removeAll()
    guard root != self.root else { return }
    let oldStructures = Self.listStructures(in: self.root)
    let newStructures = Self.listStructures(in: root)
    if !oldStructures.isEmpty && oldStructures != newStructures {
      withAnimation(.default) {
        self.root = root
      }
    } else {
      self.root = root
    }
  }

  /// Structural signature of every `Form`/`List` in the tree: container id, section ids,
  /// header/footer presence, and direct row ids. Changes only when rows or sections are
  /// inserted, deleted, reordered, or gain/lose a header/footer — never on inline text edits
  /// or status updates inside an existing row.
  package static func listStructures(in node: SUINode) -> [Int] {
    var out: [Int] = []
    func walk(_ n: SUINode) {
      if n.kind == SUIKind.form.rawValue || n.kind == SUIKind.list.rawValue {
        out.append(n.id)
        out.append(n.children.count)
        for child in n.children {
          out.append(child.id)
          if child.kind == SUIKind.section.rawValue {
            out.append(child.string("title") != nil ? -1 : -2)
            out.append(child.string("footer") != nil ? -3 : -4)
            out.append(child.children.count)
            for row in child.children {
              out.append(row.id)
            }
          }
        }
      } else {
        for c in n.children { walk(c) }
      }
    }
    walk(node)
    return out
  }

  func value(_ n: SUINode, _ key: String) -> SUIValue? { pending[n.id]?[key] ?? n[key] }

  func set(_ n: SUINode, _ key: String, _ v: SUIValue, event: String, payload: [String: Any]) {
    pending[n.id, default: [:]][key] = v
    objectWillChange.send()
    send(n.id, event, payload)
  }

  /// A two-way binding for prop `key` of `n`: reads the prop (or the pending value), writes
  /// send `event` with `{ key: value }`.
  func binding<T>(_ n: SUINode, _ key: String, event: String, get: @escaping (SUIValue?) -> T, put: @escaping (T) -> SUIValue) -> Binding<T> {
    Binding(get: { get(self.value(n, key)) },
            set: { v in self.set(n, key, put(v), event: event, payload: [key: put(v).any]) })
  }
}

/// Everything inside a Host.
package struct SUIHostContent: View {
  @ObservedObject var model: SUIModel
  package init(model: SUIModel) { self.model = model }

  package var body: some View {
    let host = model.root
    ZStack(alignment: .topLeading) {
      SUIChildren(nodes: host.children, model: model)
    }
    .modifier(SUIColorScheme(scheme: host.string("colorScheme")))
  }
}

struct SUIColorScheme: ViewModifier {
  let scheme: String?
  func body(content: Content) -> some View {
    switch scheme {
    case "light": content.environment(\.colorScheme, .light)
    case "dark": content.environment(\.colorScheme, .dark)
    default: content
    }
  }
}

struct SUIChildren: View {
  let nodes: [SUINode]
  let model: SUIModel
  var body: some View {
    ForEach(nodes) { SUIElement(node: $0, model: model) }
  }
}

struct SUIListChildren: View {
  let nodes: [SUINode]
  let model: SUIModel
  var body: some View {
    ForEach(nodes) { child in
      if child.kind == SUIKind.section.rawValue && child.modifiers.isEmpty {
        SUISection(node: child, model: model)
      } else {
        SUIElement(node: child, model: model)
      }
    }
  }
}

/// One element with its modifiers applied in order.
struct SUIElement: View {
  let node: SUINode
  let model: SUIModel

  @ViewBuilder var body: some View {
    if node.modifiers.isEmpty {
      content
    } else {
      SUIModifiers.apply(node.modifiers, to: AnyView(content), node: node, model: model)
    }
  }

  @ViewBuilder var content: some View {
    if let kind = SUIKind(rawValue: node.kind) {
      view(kind)
    } else {
      SUIUnknown(node: node, model: model)
    }
  }

  /// The registry: every `SUIKind` (generated from native-support.json, the list `bake build`
  /// accepts), no default, so a kind added to the list without a view does not compile.
  @ViewBuilder func view(_ kind: SUIKind) -> some View {
    switch kind {
    case .vstack:
      VStack(alignment: SUIEnums.horizontal(node.string("alignment")), spacing: node.number("spacing").map { CGFloat($0) }) {
        SUIChildren(nodes: node.children, model: model)
      }
    case .hstack:
      HStack(alignment: SUIEnums.vertical(node.string("alignment")), spacing: node.number("spacing").map { CGFloat($0) }) {
        SUIChildren(nodes: node.children, model: model)
      }
    case .zstack:
      ZStack(alignment: SUIEnums.alignment(node.string("alignment"))) { SUIChildren(nodes: node.children, model: model) }
    case .arrangementview:
      SUIArrangement(node: node, model: model)
    case .group:
      Group { SUIChildren(nodes: node.children, model: model) }
    case .spacer:
      Spacer(minLength: node.number("minLength").map { CGFloat($0) })
    case .divider:
      Divider()
    case .scrollview:
      ScrollView(node.string("axes") == "horizontal" ? .horizontal : .vertical, showsIndicators: node.bool("showsIndicators") ?? true) {
        SUIChildren(nodes: node.children, model: model)
      }
    case .glasseffectcontainer:
      SUIGlassContainer(node: node, model: model)
    case .text:
      Text(node.text)
    case .label:
      Label(node.string("title") ?? node.text, systemImage: node.string("systemImage") ?? "")
    case .contentunavailableview:
      SUIContentUnavailableView(node: node)
    case .labeledcontent:
      LabeledContent(node.string("label") ?? "") {
        SUIChildren(nodes: node.children, model: model)
      }
    case .link:
      if let destination = node.string("destination").flatMap(URL.init(string:)) {
        Link(destination: destination) {
          if let label = node.string("label") { Text(label) }
          else { SUIChildren(nodes: node.children, model: model) }
        }
      }
    case .image:
      SUIImage(node: node)
    case .progressview:
      if let v = node.number("value") {
        ProgressView(value: v, total: node.number("total") ?? 1) { if let l = node.string("label") { Text(l) } }
      } else {
        ProgressView { if let l = node.string("label") { Text(l) } }
      }
    case .button:
      SUIButton(node: node, model: model)
    case .toggle:
      Toggle(isOn: model.binding(node, "isOn", event: "isonchange", get: { $0?.bool ?? false }, put: { .bool($0) })) {
        SUILabel(title: node.string("label") ?? node.text, systemImage: node.string("systemImage"))
      }
    case .slider:
      SUISlider(node: node, model: model)
    case .picker:
      SUIPicker(node: node, model: model)
    case .textfield, .securefield:
      SUITextField(node: node, model: model)
    case .menu:
      Menu {
        SUIChildren(nodes: node.children, model: model)
      } label: {
        SUILabel(title: node.string("label") ?? "", systemImage: node.string("systemImage"))
      }
    case .contextmenu:
      SUIContextMenu(node: node, model: model)
    case .contextmenutrigger, .contextmenuitems, .contextmenupreview:
      EmptyView()  // collected by the enclosing ContextMenu
    case .form:
      Form { SUIListChildren(nodes: node.children, model: model) }
        .scrollDismissesKeyboard(.interactively)
    case .list:
      List { SUIListChildren(nodes: node.children, model: model) }
        .scrollDismissesKeyboard(.interactively)
    case .section:
      SUISection(node: node, model: model)
    case .swipeactions:
      SUISwipeActions(node: node, model: model)
    case .swipeactiongroup:
      EmptyView()  // collected by the enclosing SwipeActions
    case .navigationstack:
      SUINavigationStack(node: node, model: model)
    case .toolbaritem:
      EmptyView()  // collected by the enclosing NavigationStack
    case .bakeview:
      SUIBakeViewSlot(id: node.id, model: model)
    case .bottomsheet:
      SUIBottomSheet(node: node, model: model)
    case .tabview:
      SUITabView(node: node, model: model)
    case .host, .tab:
      SUIChildren(nodes: node.children, model: model)
    }
  }
}

/// An element the registry does not have. `bake build` rejects an unknown `swiftui-*` tag
/// (element-unknown), so this is a tag built at run time (which `bake-css-lint` reports on the live
/// tree) or an HTML element placed in a Host: its children are drawn, as before, and it is logged
/// once per kind.
struct SUIUnknown: View {
  let node: SUINode
  let model: SUIModel
  @MainActor private static var logged: Set<String> = []

  var body: some View {
    if !Self.logged.contains(node.kind) {
      Self.logged.insert(node.kind)
      NSLog("[BakeNative] <%@> is unsupported in a SwiftUI Host. Import its native equivalent from your renderer’s ./ui/swift-ui entry. Only its children are drawn.", node.kind)
    }
    return SUIChildren(nodes: node.children, model: model)
  }
}

struct SUILabel: View {
  let title: String
  let systemImage: String?
  var body: some View {
    if let s = systemImage, !s.isEmpty { Label(title, systemImage: s) } else { Text(title) }
  }
}

struct SUIContentUnavailableView: View {
  let node: SUINode

  var body: some View {
    let title = node.string("title") ?? ""
    let symbol = node.string("systemImage")
    let detail = node.string("description")
    if #available(iOS 17.0, macOS 14.0, *) {
      return AnyView(ContentUnavailableView {
        SUILabel(title: title, systemImage: symbol)
      } description: {
        if let detail { Text(detail) }
      })
    }
    return AnyView(VStack(spacing: 8) {
      if let symbol, !symbol.isEmpty {
        Image(systemName: symbol).font(.largeTitle).foregroundStyle(.secondary)
      }
      Text(title).font(.headline)
      if let detail { Text(detail).font(.subheadline).foregroundStyle(.secondary) }
    }
    .multilineTextAlignment(.center)
    .frame(maxWidth: .infinity)
    .padding())
  }
}

struct SUIImage: View {
  let node: SUINode
  var body: some View {
    let img = Image(systemName: node.string("systemName") ?? "questionmark")
    let sized = node.number("size").map { AnyView(img.font(.system(size: CGFloat($0)))) } ?? AnyView(img)
    if let c = node.string("color").flatMap(SUIColor.parse) { sized.foregroundStyle(c) } else { sized }
  }
}

struct SUIButton: View {
  let node: SUINode
  let model: SUIModel
  @ViewBuilder var body: some View {
    let action = { model.send(node.id, "click", [:]) }
    if node.string("role") == "close", node.string("label") == nil,
       node.string("systemImage") == nil, node.children.isEmpty, node.text.isEmpty {
      if #available(iOS 26.0, macOS 26.0, *) {
        Button(role: .close, action: action)
      } else {
        Button(action: action) { Label("Close", systemImage: "xmark").labelStyle(.iconOnly) }
      }
    } else {
      Button(role: role, action: action) {
        if let label = node.string("label") {
          SUILabel(title: label, systemImage: node.string("systemImage"))
        } else if node.children.isEmpty {
          if let s = node.string("systemImage") { Image(systemName: s) } else { Text(node.text) }
        } else {
          SUIChildren(nodes: node.children, model: model)
        }
      }
    }
  }

  private var role: ButtonRole? {
    switch node.string("role") {
    case "destructive": .destructive
    case "cancel": .cancel
    case "close":
      if #available(iOS 26.0, macOS 26.0, *) { .close } else { nil }
    default: nil
    }
  }
}

/// `TextField` / `SecureField`. Besides `placeholder`, `text` and `axis`, the text input hints
/// `@bake-native/octane/ui` TextInput passes: `maxLength` (longer input is cut), `autoCapitalize`,
/// `autoCorrect`, `inputMode` (keyboard), `enterKeyHint` (return key), `autoComplete` (content
/// type); the keyboard hints apply where there is a software keyboard (iOS). `focus` / `blur`
/// events when the field gains or loses focus.
struct SUITextField: View {
  let node: SUINode
  let model: SUIModel
  @FocusState private var focused: Bool

  var body: some View {
    let limit = node.number("maxLength").map { Int($0) }
    let text = model.binding(node, "text", event: "textchange", get: { $0?.string ?? "" },
                             put: { s in .string(limit.map { s.count > $0 ? String(s.prefix(max(0, $0))) : s } ?? s) })
    let placeholder = node.string("placeholder") ?? ""
    Group {
      if node.kind == SUIKind.securefield.rawValue {
        SecureField(placeholder, text: text)
      } else {
        TextField(placeholder, text: text, axis: node.string("axis") == "vertical" ? .vertical : .horizontal)
      }
    }
    .focused($focused)
    .onChange(of: focused) { now in model.send(node.id, now ? "focus" : "blur", [:]) }
    .onSubmit { model.send(node.id, "submit", [:]) }
    .autocorrectionDisabled(node.bool("autoCorrect") == false)
    .modifier(SUITextHints(node: node))
  }
}

struct SUITextHints: ViewModifier {
  let node: SUINode
  func body(content: Content) -> some View {
    #if os(iOS)
    content
      .textInputAutocapitalization(capitalization)
      .keyboardType(keyboard)
      .submitLabel(submit)
      .textContentType(contentType)
    #else
    content.submitLabel(submit)
    #endif
  }

  private var submit: SubmitLabel {
    switch node.string("enterKeyHint") {
    case "done": .done
    case "go": .go
    case "next": .next
    case "previous": .continue
    case "search": .search
    case "send": .send
    default: .return
    }
  }

  #if os(iOS)
  private var capitalization: TextInputAutocapitalization? {
    switch node.string("autoCapitalize") {
    case "none": .never
    case "characters": .characters
    case "words": .words
    case "sentences": .sentences
    default: nil
    }
  }

  private var keyboard: UIKeyboardType {
    switch node.string("inputMode") {
    case "decimal": .decimalPad
    case "numeric": .numberPad
    case "tel": .phonePad
    case "search": .webSearch
    case "email": .emailAddress
    case "url": .URL
    default: .default
    }
  }

  private var contentType: UITextContentType? {
    switch node.string("autoComplete") {
    case "email": .emailAddress
    case "username": .username
    case "current-password": .password
    case "new-password": .newPassword
    case "one-time-code": .oneTimeCode
    case "name": .name
    case "given-name": .givenName
    case "family-name": .familyName
    case "tel": .telephoneNumber
    case "street-address": .fullStreetAddress
    case "postal-code": .postalCode
    case "url": .URL
    default: nil
    }
  }
  #endif
}

struct SUISlider: View {
  let node: SUINode
  let model: SUIModel
  var body: some View {
    let lo = node.number("min") ?? 0, hi = max(node.number("max") ?? 1, lo)
    let value = model.binding(node, "value", event: "valuechange", get: { $0?.number ?? lo }, put: { .number($0) })
    if let step = node.number("step"), step > 0 {
      Slider(value: value, in: lo...hi, step: step) { Text(node.string("label") ?? "") }
    } else {
      Slider(value: value, in: lo...hi) { Text(node.string("label") ?? "") }
    }
  }
}

struct SUIPicker: View {
  let node: SUINode
  let model: SUIModel
  var body: some View {
    let selection = Binding<SUIValue>(
      get: { model.value(node, "selection") ?? .null },
      set: { v in model.set(node, "selection", v, event: "selectionchange", payload: ["selection": v.any]) })
    Picker(node.string("label") ?? "", selection: selection) {
      ForEach(node.children) { c in
        SUIElement(node: c, model: model).tag(c.tagValue ?? .null)
      }
    }
  }
}

struct SUISection: View {
  let node: SUINode
  let model: SUIModel
  var body: some View {
    let title = node.string("title"), footer = node.string("footer")
    Section {
      SUIChildren(nodes: node.children, model: model)
    } header: {
      if let title { Text(title) }
    } footer: {
      if let footer { Text(footer) }
    }
  }
}

struct SUISwipeActions: View {
  let node: SUINode
  let model: SUIModel

  @ViewBuilder var body: some View {
    let groupKind = SUIKind.swipeactiongroup.rawValue
    if let row = node.children.first(where: { $0.kind != groupKind }) {
      let groups = node.children.filter { $0.kind == groupKind }
      let leading = groups.first { $0.string("edge") == "leading" }
      let trailing = groups.first { ($0.string("edge") ?? "trailing") == "trailing" }
      withActions(withActions(SUIElement(node: row, model: model), leading, edge: .leading),
                  trailing, edge: .trailing)
    }
  }

  @ViewBuilder private func withActions<Row: View>(_ row: Row, _ group: SUINode?, edge: HorizontalEdge) -> some View {
    if let group {
      row.swipeActions(edge: edge, allowsFullSwipe: group.bool("allowsFullSwipe") ?? true) {
        SUIChildren(nodes: group.children, model: model)
      }
    } else {
      row
    }
  }
}

/// `NavigationStack`: its first non-toolbar child is the root; `ToolbarItem` children become
/// its toolbar.
struct SUINavigationStack: View {
  let node: SUINode
  let model: SUIModel
  var body: some View {
    let items = node.children.filter { $0.kind == SUIKind.toolbaritem.rawValue }
    let content = node.children.filter { $0.kind != SUIKind.toolbaritem.rawValue }
    NavigationStack {
      SUIChildren(nodes: content, model: model)
        .toolbar {
          toolbarGroup(items, at: .principal) { $0 == "principal" }
          #if os(iOS)
          toolbarGroup(items, at: .navigationBarLeading) { $0 == "topBarLeading" }
          toolbarGroup(items, at: .navigationBarTrailing) { $0 == "topBarTrailing" }
          toolbarGroup(items, at: .bottomBar) { $0 == "bottomBar" }
          toolbarGroup(items, at: .automatic) {
            !["principal", "topBarLeading", "topBarTrailing", "bottomBar"].contains($0)
          }
          #else
          toolbarGroup(items, at: .navigation) { $0 == "topBarLeading" || $0 == "navigation" }
          toolbarGroup(items, at: .primaryAction) { !["principal", "topBarLeading", "navigation"].contains($0) }
          #endif
        }
    }
  }

  private func toolbarGroup(
    _ items: [SUINode], at placement: ToolbarItemPlacement, matching: (String) -> Bool
  ) -> some ToolbarContent {
    let group = items.filter { matching($0.string("placement") ?? "") }
    return ToolbarItemGroup(placement: placement) {
      ForEach(group) { item in SUIChildren(nodes: item.children, model: model) }
    }
  }
}

/// `.sheet(isPresented:)` on an invisible anchor; its children are the sheet's content (their
/// presentation modifiers apply). `fitToContents` sizes the detent to the content.
/// On iOS, `fullScreen` uses a full-screen cover instead.
struct SUIBottomSheet: View {
  let node: SUINode
  let model: SUIModel
  @State private var height: CGFloat = 0
  @State private var frozenChildren: [SUINode] = []

  private var isOpen: Bool { node.bool("isPresented") == true }

  /// Keep the last non-empty open children alive while SwiftUI animates `.sheet` / `.fullScreenCover`
  /// dismissal so closing state updates (`isPresented = false`, `item = null`) never blank or swap
  /// the sheet's contents mid-slide-down.
  private var activeChildren: [SUINode] {
    if isOpen {
      return !node.children.isEmpty ? node.children : frozenChildren
    }
    return !frozenChildren.isEmpty ? frozenChildren : node.children
  }

  private func syncFrozenChildren() {
    if isOpen && !node.children.isEmpty {
      frozenChildren = node.children
    }
  }

  private var effectiveColorScheme: String? {
    if let s = node.string("colorScheme") { return s }
    if let env = node.modifiers.first(where: { $0["$type"]?.string == "environment" && $0["key"]?.string == "colorScheme" }),
       let s = env["value"]?.string { return s }
    return model.root.string("colorScheme")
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

/// `TabView(selection:)` with `Tab`s: the system tab bar.
struct SUITabView: View {
  let node: SUINode
  let model: SUIModel
  var body: some View {
    let tabs = node.children.filter { $0.kind == SUIKind.tab.rawValue }
    let selection = Binding<SUIValue>(
      get: { model.value(node, "selection") ?? tabs.first?["value"] ?? .null },
      set: { v in model.set(node, "selection", v, event: "selectionchange", payload: ["selection": v.any]) })
    TabView(selection: selection) {
      ForEach(tabs) { t in
        SUIElement(node: t, model: model)
          .tabItem { SUILabel(title: t.string("title") ?? "", systemImage: t.string("systemImage")) }
          .tag(t["value"] ?? .null)
          .modifier(SUIBadge(badge: t["badge"]))
      }
    }
  }
}

struct SUIBadge: ViewModifier {
  let badge: SUIValue?
  func body(content: Content) -> some View {
    switch badge {
    case .number(let n)?: content.badge(Int(n))
    case .string(let s)?: content.badge(Text(s))
    default: content
    }
  }
}

struct SUIGlassContainer: View {
  let node: SUINode
  let model: SUIModel
  var body: some View {
    if #available(iOS 26.0, macOS 26.0, *) {
      GlassEffectContainer(spacing: node.number("spacing").map { CGFloat($0) }) {
        SUIChildren(nodes: node.children, model: model)
      }
    } else {
      SUIChildren(nodes: node.children, model: model)
    }
  }
}

// MARK: - values

enum SUIEnums {
  static func horizontal(_ s: String?) -> HorizontalAlignment {
    switch s { case "leading": .leading; case "trailing": .trailing; default: .center }
  }
  static func vertical(_ s: String?) -> VerticalAlignment {
    switch s { case "top": .top; case "bottom": .bottom; case "firstTextBaseline": .firstTextBaseline; case "lastTextBaseline": .lastTextBaseline; default: .center }
  }
  static func alignment(_ s: String?) -> Alignment {
    switch s {
    case "topLeading": .topLeading; case "top": .top; case "topTrailing": .topTrailing
    case "leading": .leading; case "trailing": .trailing
    case "bottomLeading": .bottomLeading; case "bottom": .bottom; case "bottomTrailing": .bottomTrailing
    default: .center
    }
  }
}

enum SUIColor {
  /// SwiftUI's semantic and system colors by name, else any CSS color.
  static func parse(_ s: String) -> Color? {
    switch s {
    case "primary": return .primary
    case "secondary": return .secondary
    case "accentColor", "accent": return .accentColor
    case "red": return .red
    case "orange": return .orange
    case "yellow": return .yellow
    case "green": return .green
    case "mint": return .mint
    case "teal": return .teal
    case "cyan": return .cyan
    case "blue": return .blue
    case "indigo": return .indigo
    case "purple": return .purple
    case "pink": return .pink
    case "brown": return .brown
    case "white": return .white
    case "black": return .black
    case "gray", "grey": return .gray
    case "clear", "transparent": return .clear
    default:
      guard let c = parseCSS(s) else { return nil }
      return Color(.sRGB, red: c.r, green: c.g, blue: c.b, opacity: c.a)
    }
  }

  private struct RGBA: Sendable { let r, g, b, a: Double }

  private static func parseCSS(_ raw: String) -> RGBA? {
    let t = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if t.hasPrefix("#") { return hex(String(t.dropFirst())) }
    if t == "transparent" { return RGBA(r: 0, g: 0, b: 0, a: 0) }
    if let c = named[t] { return c }
    guard let open = t.firstIndex(of: "("), t.hasSuffix(")") else { return nil }
    let name = String(t[..<open])
    let args = t[t.index(after: open)..<t.index(before: t.endIndex)]
      .replacingOccurrences(of: "/", with: " ")
      .replacingOccurrences(of: ",", with: " ")
      .split(separator: " ")
      .map(String.init)
    func num(_ s: String, percentOf: Double) -> Double? {
      if s.hasSuffix("%") { return Double(s.dropLast()).map { $0 / 100 * percentOf } }
      return Double(s)
    }
    func alpha(_ i: Int) -> Double { i < args.count ? max(0, min(1, num(args[i], percentOf: 1) ?? 1)) : 1 }
    switch name {
    case "rgb", "rgba":
      guard args.count >= 3, let r = num(args[0], percentOf: 255), let g = num(args[1], percentOf: 255),
            let b = num(args[2], percentOf: 255) else { return nil }
      func c(_ v: Double) -> Double { max(0, min(255, v)) / 255 }
      return RGBA(r: c(r), g: c(g), b: c(b), a: alpha(3))
    case "hsl", "hsla":
      guard args.count >= 3, let h = Double(args[0].replacingOccurrences(of: "deg", with: "")),
            let s = num(args[1], percentOf: 1), let l = num(args[2], percentOf: 1) else { return nil }
      let (r, g, b) = hslToRGB(h, max(0, min(1, s)), max(0, min(1, l)))
      return RGBA(r: r, g: g, b: b, a: alpha(3))
    default: return nil
    }
  }

  private static func hex(_ h: String) -> RGBA? {
    guard h.allSatisfy(\.isHexDigit) else { return nil }
    let digits = h.compactMap { Int(String($0), radix: 16).map(Double.init) }
    guard digits.count == h.count else { return nil }
    switch digits.count {
    case 3, 4:
      return RGBA(r: digits[0] * 17 / 255, g: digits[1] * 17 / 255, b: digits[2] * 17 / 255,
                  a: digits.count == 4 ? digits[3] * 17 / 255 : 1)
    case 6, 8:
      func pair(_ i: Int) -> Double { (digits[i] * 16 + digits[i + 1]) / 255 }
      return RGBA(r: pair(0), g: pair(2), b: pair(4), a: digits.count == 8 ? pair(6) : 1)
    default: return nil
    }
  }

  private static func hslToRGB(_ hDeg: Double, _ s: Double, _ l: Double) -> (Double, Double, Double) {
    var h = hDeg.truncatingRemainder(dividingBy: 360)
    if h < 0 { h += 360 }
    func f(_ n: Double) -> Double {
      let k = (n + h / 30).truncatingRemainder(dividingBy: 12)
      return l - s * min(l, 1 - l) * max(-1, min(k - 3, 9 - k, 1))
    }
    return (f(0), f(8), f(4))
  }

  private static let named: [String: RGBA] = {
    let table = """
    aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 \
    black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 \
    cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc \
    crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 \
    darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f \
    darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f \
    darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 \
    deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 \
    floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 \
    goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 \
    indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 \
    lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff \
    lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 \
    lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 \
    lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff \
    maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db \
    mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc \
    mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 \
    navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 \
    orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee \
    palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd \
    powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 \
    saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d \
    silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa \
    springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 \
    turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 \
    yellowgreen 9acd32
    """
    let parts = table.split(whereSeparator: { $0 == " " || $0 == "\n" })
    var d: [String: RGBA] = [:]
    var i = 0
    while i + 1 < parts.count {
      if let c = hex(String(parts[i + 1])) { d[String(parts[i])] = c }
      i += 2
    }
    return d
  }()
}
