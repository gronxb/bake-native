#if canImport(UIKit)
import CBakeNativeRust
import UIKit

// MARK: - BakeHeaderView (Native iOS Navigation Bar Chrome)

struct BakeHeaderItem: Equatable {
  let id: String
  let title: String?
  let systemImage: String?
  let tintColor: UIColor?
  let badge: String?
  let disabled: Bool
}

struct BakeHeaderSpec: Equatable {
  let title: String?
  let subtitle: String?
  let largeTitle: Bool
  let transparent: Bool
  let blurEffect: String?
  let backgroundColor: UIColor?
  let tintColor: UIColor?
  let titleColor: UIColor?
  let shadowVisible: Bool
  let backTitle: String?
  let hidden: Bool
  let leftItems: [BakeHeaderItem]
  let rightItems: [BakeHeaderItem]
}

@MainActor
final class BakeHeaderView: UIView, BakeFramedView {
  private static var symbolCache: [String: UIImage] = [:]
  private var blurView: UIVisualEffectView?
  private let hairline = UIView()
  private let titleLabel = UILabel()
  private let subtitleLabel = UILabel()
  private let leftContainer = UIView()
  private let rightContainer = UIView()
  private var leftButtons: [UIButton] = []
  private var rightButtons: [UIButton] = []
  private var payloadGeneration: UInt64 = 0

  private var isLargeTitle = false
  private var itemTintColor: UIColor = .tintColor
  private var visualOpacity: CGFloat = 1.0
  private(set) var spec: BakeHeaderSpec? {
    didSet {
      guard spec != oldValue else { return }
      Self.specCount += 1
      specNumber = Self.specCount
    }
  }
  /// Another number for every spec of every header: one that stays says that the spec did.
  private(set) var specNumber = 0
  private static var specCount = 0
  /// How the header looks where it is drawn in the page. The root sets it from the page behind it.
  var contentStyle: BakeBarStyle = .system {
    didSet { if contentStyle != oldValue { applyContentStyle() } }
  }
  var hostedExternally: Bool = false {
    didSet {
      if oldValue != hostedExternally {
        syncExternalHostState()
      }
    }
  }
  var onSpecChanged: (@MainActor () -> Void)?
  var onItemPress: (@MainActor (String) -> Void)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false

    hairline.backgroundColor = .separator
    addSubview(hairline)

    titleLabel.font = bakeFont(size: 17, weight: 600)
    titleLabel.textColor = .label
    titleLabel.textAlignment = .center
    titleLabel.lineBreakMode = .byTruncatingTail
    addSubview(titleLabel)

    subtitleLabel.font = bakeFont(size: 12, weight: 400)
    subtitleLabel.textColor = .secondaryLabel
    subtitleLabel.textAlignment = .center
    subtitleLabel.isHidden = true
    addSubview(subtitleLabel)

    addSubview(leftContainer)
    addSubview(rightContainer)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func layoutSubviews() {
    super.layoutSubviews()
    layoutChrome()
  }

  func applyFrame(_ rect: CGRect) {
    bakeApplyFrame(self, rect)
    layoutChrome()
  }

  func applyVisual(_ visual: bake_applied_visual) {
    visualOpacity = CGFloat(visual.opacity)
    alpha = hostedExternally ? 0 : visualOpacity
    self.layer.zPosition = CGFloat(visual.z_index)
    let bgAlpha = (visual.bg_argb >> 24) & 0xFF
    if bgAlpha > 0 {
      backgroundColor = bakeColor(visual.bg_argb)
    }
  }

  private func applyContentStyle() {
    guard let spec else { return }
    titleLabel.textColor = spec.titleColor(over: contentStyle)
    subtitleLabel.textColor = spec.subtitleColor(over: contentStyle)
    blurView?.effect = UIBlurEffect(style: contentStyle.material(.systemChromeMaterial))
  }

  private func syncExternalHostState() {
    alpha = hostedExternally ? 0 : visualOpacity
    isUserInteractionEnabled = !hostedExternally
    accessibilityElementsHidden = hostedExternally
  }

  private static func parseItems(_ raw: Any?) -> [BakeHeaderItem] {
    guard let list = raw as? [[String: Any]] else { return [] }
    return list.map { item in
      let id = (item["id"] as? String) ?? (item["title"] as? String) ?? ""
      let rawTitle = item["title"] as? String
      let title = (rawTitle?.isEmpty == false) ? rawTitle : nil
      let rawIcon = (item["icon"] as? String) ?? (item["systemImage"] as? String)
      let systemImage = (rawIcon?.isEmpty == false) ? rawIcon : nil
      let disabled = (item["disabled"] as? Bool) ?? false
      let tint = BakeResourceLoader.parseCssColor(item["tintColor"] as? String)
      let badgeStr: String? = if let b = item["badge"] as? String, !b.isEmpty {
        b
      } else if let n = item["badge"] as? Int, n > 0 {
        String(n)
      } else {
        nil
      }
      return BakeHeaderItem(
        id: id,
        title: title,
        systemImage: systemImage,
        tintColor: tint,
        badge: badgeStr,
        disabled: disabled
      )
    }
  }

  func applyPayload(_ json: String) {
    guard let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }

    let titleText = obj["title"] as? String ?? ""
    let subtitleText = obj["subtitle"] as? String ?? ""
    isLargeTitle = (obj["largeTitle"] as? Bool) ?? false
    let transparent = (obj["transparent"] as? Bool) ?? false
    let shadowVisible = (obj["shadowVisible"] as? Bool) ?? true
    let hidden = (obj["hidden"] as? Bool) ?? false
    let blurEffect = obj["blurEffect"] as? String
    let bgCss = BakeResourceLoader.parseCssColor(obj["backgroundColor"] as? String)
    let tintCss = BakeResourceLoader.parseCssColor(obj["tintColor"] as? String)
    let titleColCss = BakeResourceLoader.parseCssColor(obj["titleColor"] as? String)
    let backTitle = obj["backTitle"] as? String
    let leftRaw = obj["leftItems"] as? [[String: Any]] ?? []
    let rightRaw = obj["rightItems"] as? [[String: Any]] ?? []

    let parsedSpec = BakeHeaderSpec(
      title: titleText.isEmpty ? nil : titleText,
      subtitle: subtitleText.isEmpty ? nil : subtitleText,
      largeTitle: isLargeTitle,
      transparent: transparent,
      blurEffect: (blurEffect?.isEmpty == false && blurEffect != "none") ? blurEffect : nil,
      backgroundColor: bgCss,
      tintColor: tintCss,
      titleColor: titleColCss,
      shadowVisible: shadowVisible,
      backTitle: backTitle,
      hidden: hidden,
      leftItems: Self.parseItems(leftRaw),
      rightItems: Self.parseItems(rightRaw)
    )
    let specChanged = spec != parsedSpec
    spec = parsedSpec

    isHidden = hidden
    hairline.isHidden = !shadowVisible || transparent
    syncExternalHostState()

    if let tintCss {
      itemTintColor = tintCss
    } else {
      itemTintColor = .tintColor
    }
    applyContentStyle()

    if transparent {
      backgroundColor = .clear
      blurView?.isHidden = true
    } else if let bgCss {
      backgroundColor = bgCss
      blurView?.isHidden = true
    } else if let blurEffect, !blurEffect.isEmpty && blurEffect != "none" {
      backgroundColor = .clear
      let bv = blurView ?? {
        let v = UIVisualEffectView(effect: UIBlurEffect(style: contentStyle.material(.systemChromeMaterial)))
        insertSubview(v, at: 0)
        blurView = v
        return v
      }()
      bv.isHidden = false
    } else {
      backgroundColor = .clear
      blurView?.isHidden = true
    }

    if !specChanged {
      return
    }
    titleLabel.text = titleText
    titleLabel.font = isLargeTitle
      ? bakeFont(size: 30, weight: 700)
      : bakeFont(size: 17, weight: 600)
    titleLabel.textAlignment = isLargeTitle ? .left : .center

    subtitleLabel.text = subtitleText
    subtitleLabel.isHidden = subtitleText.isEmpty
    subtitleLabel.textAlignment = isLargeTitle ? .left : .center

    payloadGeneration &+= 1
    let gen = payloadGeneration
    var pendingSymbols: [(UIButton, String)] = []
    rebuildItems(in: leftContainer, buttons: &leftButtons, items: leftRaw, pendingSymbols: &pendingSymbols)
    rebuildItems(in: rightContainer, buttons: &rightButtons, items: rightRaw, pendingSymbols: &pendingSymbols)
    layoutChrome()
    if !pendingSymbols.isEmpty {
      let names = Array(Set(pendingSymbols.map(\.1)))
      let targets = pendingSymbols
      DispatchQueue.global(qos: .userInitiated).async { [weak self] in
        var resolved: [String: UIImage] = [:]
        resolved.reserveCapacity(names.count)
        for name in names {
          if let img = UIImage(systemName: name) {
            resolved[name] = img
          }
        }
        BakeReadyQueue.shared.enqueue {
          for (name, img) in resolved {
            Self.symbolCache[name] = img
          }
          guard let self, self.payloadGeneration == gen else { return }
          for (btn, name) in targets {
            if let img = resolved[name] {
              btn.setImage(img, for: .normal)
            }
          }
        }
      }
    }
    onSpecChanged?()
  }

  private func rebuildItems(
    in container: UIView,
    buttons: inout [UIButton],
    items: [[String: Any]],
    pendingSymbols: inout [(UIButton, String)]
  ) {
    for v in buttons {
      v.removeFromSuperview()
    }
    buttons.removeAll(keepingCapacity: true)
    for item in items {
      let id = (item["id"] as? String) ?? (item["title"] as? String) ?? ""
      let title = item["title"] as? String
      let iconName = (item["icon"] as? String) ?? (item["systemImage"] as? String)
      let disabled = (item["disabled"] as? Bool) ?? false
      let badgeStr: String? = if let b = item["badge"] as? String, !b.isEmpty {
        b
      } else if let n = item["badge"] as? Int, n > 0 {
        String(n)
      } else {
        nil
      }

      let btn = UIButton(type: .system)
      btn.tintColor = BakeResourceLoader.parseCssColor(item["tintColor"] as? String) ?? itemTintColor
      btn.isEnabled = !disabled
      if let iconName, !iconName.isEmpty {
        btn.accessibilityLabel = title ?? iconName
        if let cached = Self.symbolCache[iconName] {
          btn.setImage(cached, for: .normal)
        } else {
          pendingSymbols.append((btn, iconName))
        }
        btn.frame = CGRect(x: 0, y: 0, width: 34, height: 32)
      } else if let title {
        btn.setTitle(title, for: .normal)
        btn.titleLabel?.font = bakeFont(size: 16, weight: 400)
        btn.sizeToFit()
        btn.frame.size.width = max(32, btn.frame.width + 4)
        btn.frame.size.height = max(32, btn.frame.height)
      } else {
        btn.frame = CGRect(x: 0, y: 0, width: 32, height: 32)
      }
      btn.addAction(UIAction { [weak self] _ in
        self?.onItemPress?(id)
      }, for: .touchUpInside)

      if let badgeStr {
        let pill = UILabel()
        pill.text = badgeStr
        pill.font = bakeFont(size: 10, weight: 700)
        pill.textColor = .white
        pill.backgroundColor = .systemRed
        pill.textAlignment = .center
        pill.layer.cornerRadius = 8
        pill.clipsToBounds = true
        let w = max(16, pill.intrinsicContentSize.width + 8)
        pill.frame = CGRect(x: btn.bounds.width - w * 0.6, y: -2, width: w, height: 16)
        btn.addSubview(pill)
      }
      container.addSubview(btn)
      buttons.append(btn)
    }
  }

  private func layoutButtonRow(_ buttons: [UIButton]) -> CGSize {
    guard !buttons.isEmpty else { return .zero }
    let spacing: CGFloat = 8
    var maxH: CGFloat = 0
    for btn in buttons {
      maxH = max(maxH, btn.frame.height)
    }
    var x: CGFloat = 0
    for (idx, btn) in buttons.enumerated() {
      if idx > 0 { x += spacing }
      let bw = btn.frame.width
      let bh = btn.frame.height
      btn.frame = CGRect(x: x, y: (maxH - bh) * 0.5, width: bw, height: bh)
      x += bw
    }
    return CGSize(width: x, height: maxH)
  }

  private func layoutChrome() {
    let w = bounds.width
    let h = bounds.height
    blurView?.frame = bounds
    let px = 1.0 / max(1.0, window?.screen.scale ?? UIScreen.main.scale)
    hairline.frame = CGRect(x: 0, y: h - px, width: w, height: px)

    let leftSize = layoutButtonRow(leftButtons)
    let rightSize = layoutButtonRow(rightButtons)

    if isLargeTitle && leftButtons.isEmpty && h < 76 {
      // Single-row large title bar: bold title on left, action icons on right.
      rightContainer.frame = CGRect(x: max(16, w - rightSize.width - 16), y: (h - rightSize.height) * 0.5, width: rightSize.width, height: rightSize.height)
      let titleMaxW = max(0, rightContainer.frame.minX - 24)
      titleLabel.frame = CGRect(x: 16, y: 0, width: titleMaxW, height: h)
      subtitleLabel.frame = .zero
      leftContainer.frame = .zero
      return
    }

    let topBarH: CGFloat = isLargeTitle ? min(44, h * 0.5) : h
    leftContainer.frame = CGRect(x: 12, y: (topBarH - leftSize.height) * 0.5, width: leftSize.width, height: leftSize.height)
    rightContainer.frame = CGRect(x: max(12, w - rightSize.width - 12), y: (topBarH - rightSize.height) * 0.5, width: rightSize.width, height: rightSize.height)

    if isLargeTitle {
      let y = topBarH + 2
      titleLabel.frame = CGRect(x: 16, y: y, width: max(0, w - 32), height: max(28, h - y - 6))
      subtitleLabel.frame = .zero
    } else {
      let sidePad = max(leftSize.width, rightSize.width) + 20
      let titleW = max(0, w - sidePad * 2)
      if subtitleLabel.isHidden {
        titleLabel.frame = CGRect(x: sidePad, y: 0, width: titleW, height: h)
      } else {
        titleLabel.frame = CGRect(x: sidePad, y: max(0, h * 0.5 - 16), width: titleW, height: 20)
        subtitleLabel.frame = CGRect(x: sidePad, y: titleLabel.frame.maxY, width: titleW, height: 15)
      }
    }
  }
}

// MARK: - BakeTabBarView (Native UITabBar)

@MainActor
final class BakeTabBarView: UIView, UITabBarDelegate, BakeFramedView {
  private static var symbolCache: [String: UIImage] = [:]
  private let tabBar = UITabBar()
  private var tabIds: [String] = []
  private var lastBgColorStr: String?
  /// The page of the host's navigation controller that a pinned bar is in. Without one it is the root's.
  weak var page: BakePageController?
  /// The background the app gave the bar.
  private(set) var barColor: UIColor?
  var onTabSelect: (@MainActor (String) -> Void)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
    tabBar.delegate = self
    addSubview(tabBar)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func layoutSubviews() {
    super.layoutSubviews()
    tabBar.frame = bounds
  }

  func applyFrame(_ rect: CGRect) {
    bakeApplyFrame(self, rect)
    tabBar.frame = bounds
  }

  func applyVisual(_ visual: bake_applied_visual) {
    alpha = CGFloat(visual.opacity)
    self.layer.zPosition = CGFloat(visual.z_index)
  }

  /// This bar is ours, so its traits can follow the page: labels, icons and material with them.
  func follow(pageIsDark: Bool) {
    let style: UIUserInterfaceStyle = pageIsDark ? .dark : .light
    if tabBar.overrideUserInterfaceStyle != style { tabBar.overrideUserInterfaceStyle = style }
  }

  func applyPayload(_ json: String) {
    guard let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }

    isHidden = (obj["hidden"] as? Bool) ?? false
    let labeled = (obj["labeled"] as? Bool) ?? true
    let selectedId = obj["selected"] as? String ?? ""

    if let tint = BakeResourceLoader.parseCssColor(obj["tintColor"] as? String) {
      tabBar.tintColor = tint
    }
    if let inactive = BakeResourceLoader.parseCssColor(obj["inactiveTintColor"] as? String) {
      tabBar.unselectedItemTintColor = inactive
    }
    let bgStr = obj["backgroundColor"] as? String
    if bgStr != lastBgColorStr {
      lastBgColorStr = bgStr
      barColor = BakeResourceLoader.parseCssColor(bgStr)
      if let bg = barColor {
        let appearance = UITabBarAppearance()
        appearance.configureWithOpaqueBackground()
        appearance.backgroundColor = bg
        tabBar.standardAppearance = appearance
        tabBar.scrollEdgeAppearance = appearance
      }
    }

    let rawItems = obj["items"] as? [[String: Any]] ?? []
    var ids: [String] = []
    ids.reserveCapacity(rawItems.count)
    for (idx, item) in rawItems.enumerated() {
      ids.append((item["id"] as? String) ?? String(idx))
    }

    let existingItems = tabBar.items ?? []
    let reuseInPlace = (ids == tabIds) && (existingItems.count == rawItems.count)
    var uiItems: [UITabBarItem] = reuseInPlace ? existingItems : []
    if !reuseInPlace {
      uiItems.reserveCapacity(rawItems.count)
    }
    var selectedItem: UITabBarItem?

    for (idx, item) in rawItems.enumerated() {
      let id = ids[idx]
      let name = item["title"] as? String ?? item["label"] as? String
      let title = labeled ? name : nil
      let iconName = (item["icon"] as? String) ?? (item["systemImage"] as? String)
      let selectedIconName = (item["selectedSystemImage"] as? String) ?? (item["selectedIcon"] as? String)
      let img = iconName.flatMap { Self.resolveSymbol($0) }
      let selImg = selectedIconName.flatMap { Self.resolveSymbol($0) } ?? img
      let badgeVal: String?
      if let badge = item["badge"] as? String, !badge.isEmpty {
        badgeVal = badge
      } else if let n = item["badge"] as? Int, n > 0 {
        badgeVal = String(n)
      } else {
        badgeVal = nil
      }

      let barItem: UITabBarItem
      if reuseInPlace {
        barItem = existingItems[idx]
        if barItem.title != title { barItem.title = title }
        if barItem.image !== img { barItem.image = img }
        if barItem.selectedImage !== selImg { barItem.selectedImage = selImg }
        if barItem.badgeValue != badgeVal { barItem.badgeValue = badgeVal }
        barItem.tag = idx
      } else {
        barItem = UITabBarItem(title: title, image: img, selectedImage: selImg)
        barItem.tag = idx
        barItem.badgeValue = badgeVal
        uiItems.append(barItem)
      }
      // UIKit names a tab after its label. Without one it has no name.
      barItem.accessibilityLabel = labeled ? nil : name
      barItem.isEnabled = item["disabled"] as? Bool != true
      if id == selectedId {
        selectedItem = barItem
      }
    }

    if !reuseInPlace {
      tabIds = ids
      tabBar.setItems(uiItems, animated: false)
    }
    let targetSelected = selectedItem ?? uiItems.first
    if tabBar.selectedItem !== targetSelected {
      tabBar.selectedItem = targetSelected
    }
  }

  private static func resolveSymbol(_ name: String) -> UIImage? {
    guard !name.isEmpty else { return nil }
    if let cached = symbolCache[name] { return cached }
    var resolved = UIImage(systemName: name)
    if resolved == nil {
      let fallback: String? = switch name.lowercased() {
      case "home": "house"
      case "inbox": "tray"
      case "profile": "person"
      case "settings": "gearshape"
      case "search": "magnifyingglass"
      case "list": "list.bullet"
      case "sliders", "controls": "slider.horizontal.3"
      case "info", "about": "info.circle"
      default: nil
      }
      resolved = fallback.flatMap { UIImage(systemName: $0) }
    }
    if let resolved {
      symbolCache[name] = resolved
    }
    return resolved
  }

  func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
    guard item.isEnabled, item.tag >= 0 && item.tag < tabIds.count else { return }
    onTabSelect?(tabIds[item.tag])
  }
}

// MARK: - BakeModalView (Overlay Container + Escape Dismiss)

@MainActor
final class BakeModalView: BakeView {
  // Core routes backdrop taps to onPressOutside. UIKit forwards Escape separately.
  var onDismiss: (@MainActor () -> Void)?

  override var canBecomeFirstResponder: Bool { true }

  override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    if !bakeIsHoistedOverlay {
      for press in presses where press.key?.keyCode == .keyboardEscape {
        // Escape stops here, so the root would not hear of the key.
        sequence(first: self as UIView, next: \.superview).lazy.compactMap { $0 as? BakeNativeRootView }
          .first?.noteKeyDown(presses)
        onDismiss?()
        return
      }
    }
    super.pressesBegan(presses, with: event)
  }

  func showModal() {
    isHidden = false
    superview?.bringSubviewToFront(self)
    _ = becomeFirstResponder()
  }

  func hideOverlay() {
    if isFirstResponder { resignFirstResponder() }
    isHidden = true
  }
}
#endif
