
import SwiftUI

/// The live state of one Host: its value tree (replaced on every JS commit that touches it) and
/// the way back to JS. Controls are controlled from JS; while a change is on its way there, the
/// control shows the value the user set (`pending`), so drags and typing never stutter.
@MainActor package final class SUIModel: ObservableObject {
  @Published package var root: SUINode
  /// Sends `type` with `payload` to the listener of host node `id` (the renderer's event path).
  package var send: @MainActor (_ id: Int, _ type: String, _ payload: [String: Any]) -> Void = { _, _, _ in }
  /// Values set by the user that JS has not answered yet, by node id and prop, each with the number of its change.
  var pending: [Int: [String: (value: SUIValue, change: Int)]] = [:]
  /// The number of the last value change. It goes to JS with the event, and a tree says which one it `answered`.
  private(set) var change = 0
  /// The renderer's page content for `BakeView`s (nil where there is none).
  package weak var portals: SUIPortalProvider?
  /// True during off-screen `SUIMeasure` passes so `SUIBakeView` queries sizes without stealing
  /// live portal `UIView`s from the mounted `UIHostingController`.
  package var isMeasuring: Bool = false
  /// Bumped per BakeView when its portal view or content size changes, so SwiftUI attaches and
  /// measures it again (`SUIBakeViewSlot` observes it).
  @Published package var portalVersions: [Int: Int] = [:]

  package func portalChanged(_ id: Int) { portalVersions[id, default: 0] += 1 }

  /// The fonts of the root the Host is in.
  package var fonts = BakeRootFonts.unopened

  package init(root: SUINode) { self.root = root }

  /// A tree from JS: its props are the truth again. The value of a switch or a choice waits for the tree that has
  /// `answered` its own change. If the app does not give `isOn` or `selection`, the value belongs to the control and
  /// stays. An equal tree comes only to refuse a value, so it leaves text, numbers and sheets alone. A tree without a
  /// number is one of a bundle of version 0.13.0: it answers everything, as it did there.
  package func update(_ root: SUINode, answered: Int? = nil) {
    let same = root == self.root
    var wentBack = false
    for (id, values) in pending {
      let node = root.node(id)
      let kept = values.filter { key, set in
        guard let answered else { return false }
        guard key == "isOn" || key == "selection" else { return same }
        return node.map { $0[key] == nil || set.change > answered } ?? false
      }
      if kept.count != values.count { wentBack = true }
      pending[id] = kept.isEmpty ? nil : kept
    }
    guard !same else {
      if wentBack { objectWillChange.send() }
      return
    }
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

  func value(_ n: SUINode, _ key: String) -> SUIValue? { pending[n.id]?[key]?.value ?? n[key] }

  func set(_ n: SUINode, _ key: String, _ v: SUIValue, event: String, payload: [String: Any]) {
    change += 1
    pending[n.id, default: [:]][key] = (v, change)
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
      SUIToggle(node: node, model: model)
    case .slider:
      SUISlider(node: node, model: model)
    case .picker:
      SUIPicker(node: node, model: model)
    case .textfield, .securefield:
      SUITextField(node: node, model: model)
    case .menu:
      SUIMenu(node: node, model: model)
    case .menulabel:
      EmptyView()  // collected by the enclosing Menu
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

// A refused change can leave the entire node tree equal. Observe the model where
// each binding is made so SwiftUI refreshes the control even after the tap was drawn.
private struct SUIToggle: View {
  let node: SUINode
  @ObservedObject var model: SUIModel
  var body: some View {
    Toggle(isOn: model.binding(node, "isOn", event: "isonchange", get: { $0?.bool ?? false }, put: { .bool($0) })) {
      SUILabel(title: node.string("label") ?? node.text, systemImage: node.string("systemImage"))
    }
  }
}

struct SUIPicker: View {
  let node: SUINode
  @ObservedObject var model: SUIModel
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

/// `TabView(selection:)` with `Tab`s: the system tab bar.
struct SUITabView: View {
  let node: SUINode
  @ObservedObject var model: SUIModel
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
