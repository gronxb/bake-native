import BakeNativeKit
import Combine
import SwiftUI
import UIKit

// Brownfield embedded screens: native UIKit and SwiftUI screens with a `BakeNativeRootView`
// section embedded in the middle. Native controls drive the section via `sendEvent(...)`;
// the embedded card drives native state via per-root native modules (`OrderScreen`, `ActivityScreen`).

enum EmbedBounds {
  static let key = "DevShowSignalBounds"
  static var shown: Bool {
    get { UserDefaults.standard.bool(forKey: key) }
    set { UserDefaults.standard.set(newValue, forKey: key) }
  }

  @MainActor
  static func barButton(label: String, _ changed: @escaping (Bool) -> Void) -> UIBarButtonItem {
    let item = UIBarButtonItem()
    func refresh() {
      item.image = UIImage(systemName: shown ? "square.dashed.inset.filled" : "square.dashed")
      item.accessibilityLabel = shown ? "Hide \(label) outline" : "Show \(label) outline"
    }
    item.accessibilityIdentifier = "signal-outline"
    item.primaryAction = UIAction { _ in
      shown.toggle()
      refresh()
      changed(shown)
    }
    refresh()
    return item
  }
}

/// UIKit wrapper embedding a `fitsContent` `BakeNativeRootView` inside a native screen.
@MainActor
final class EmbeddedBakeNativeView: UIView {
  let rootView = BakeNativeRootView()
  var onHeight: ((CGFloat) -> Void)?
  private let bundleDir: URL
  private let outline = EmbedOutlineLayer()
  private var didLoad = false
  private var heightConstraint: NSLayoutConstraint?

  var showsBounds = false {
    didSet { outline.isHidden = !showsBounds }
  }

  init(entry: CatalogModel.Entry, variant: String, configure: (BakeNativeRootView) -> Void) {
    self.bundleDir = CatalogModel.bundleDirectory(for: entry)
    super.init(frame: CGRect(x: 0, y: 0, width: 320, height: 280))
    backgroundColor = .clear

    let hc = heightAnchor.constraint(equalToConstant: 280)
    hc.priority = .defaultHigh
    hc.isActive = true
    self.heightConstraint = hc

    rootView.fitsContent = true
    rootView.initialProps = ["variant": variant]
    rootView.onContentHeight = { [weak self] h in
      guard let self, h > 1 else { return }
      if abs((self.heightConstraint?.constant ?? 0) - h) > 0.5 {
        self.heightConstraint?.constant = h
        self.invalidateIntrinsicContentSize()
        self.onHeight?(h)
      }
    }
    configure(rootView)

    addSubview(rootView)
    outline.attach(to: self, label: entry.renderer.label)
    showsBounds = EmbedBounds.shown
    outline.isHidden = !showsBounds
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  deinit {
    MainActor.assumeIsolated { rootView.destroy() }
  }

  override var intrinsicContentSize: CGSize {
    rootView.intrinsicContentSize
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    rootView.frame = bounds
    outline.layout(in: self)
    if !didLoad && bounds.width > 0 {
      didLoad = true
      rootView.loadBundle(at: bundleDir, initialSize: CGSize(width: bounds.width, height: max(bounds.height, 400)))
    }
  }

  func send(_ name: String, payload: Any) {
    rootView.sendEvent(name, payload: payload)
  }

  func destroy() {
    rootView.destroy()
  }
}

@MainActor
final class EmbedOutlineLayer {
  private let shape = CAShapeLayer()
  private let badge = UILabel()
  var isHidden = false {
    didSet { shape.isHidden = isHidden; badge.isHidden = isHidden }
  }

  func attach(to view: UIView, label: String) {
    shape.fillColor = UIColor.clear.cgColor
    shape.strokeColor = CatalogViewController.bakeNativeTint.cgColor
    shape.lineWidth = 1.5
    shape.lineDashPattern = [5, 4]
    view.layer.addSublayer(shape)
    badge.text = label
    badge.font = AppFont.font(11, .semibold)
    badge.textColor = .white
    badge.textAlignment = .center
    badge.backgroundColor = CatalogViewController.bakeNativeTint
    badge.layer.cornerRadius = 9
    badge.layer.cornerCurve = .continuous
    badge.clipsToBounds = true
    view.addSubview(badge)
  }

  func layout(in view: UIView) {
    let b = view.bounds
    shape.frame = b
    shape.path = UIBezierPath(roundedRect: b.insetBy(dx: 0.75, dy: 0.75), cornerRadius: 12).cgPath
    let w = badge.intrinsicContentSize.width + 16
    badge.frame = CGRect(x: b.width - w - 8, y: 8, width: w, height: 18)
    view.bringSubviewToFront(badge)
  }
}

// MARK: - UIKit: Embedded Order Screen (`case "order":`)

@MainActor
final class EmbeddedOrderViewController: UIViewController, UITableViewDataSource, UITableViewDelegate {
  private enum Section: Int, CaseIterable { case speed, delivery, items, help }

  private let tableView = UITableView(frame: .zero, style: .insetGrouped)
  private let summaryBar = UIView()
  private let entry: CatalogModel.Entry
  private lazy var sourcePill = ChangeCue.pill("Updated from \(entry.renderer.label)")
  private let items: [(String, String, String)] = [
    ("Oat milk latte", "2 × $4.50", "cup.and.saucer.fill"),
    ("Sourdough loaf", "$6.00", "basket.fill"),
    ("Blueberries, 250 g", "$3.80", "leaf.fill"),
  ]

  private lazy var embed: EmbeddedBakeNativeView = EmbeddedBakeNativeView(entry: entry, variant: "delivery") { [weak self] root in
    root.registerModule("OrderScreen") { [weak self] method, args in
      guard let self else { return nil }
      switch method {
      case "setTip":
        if let n = args.first as? Int {
          self.setTip(n)
        } else if let d = args.first as? Double {
          self.setTip(Int(d.rounded()))
        }
      case "setDropOff":
        if let atDoor = args.first as? Bool {
          self.setDropOff(atDoor)
        }
      default:
        break
      }
      return nil
    }
  }

  private static let subtotal = 18.80
  private var tip = 0
  private var atDoor = true
  private let orderLabel = UILabel()
  private let dropOffLabel = UILabel()

  init(entry: CatalogModel.Entry) {
    self.entry = entry
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemGroupedBackground

    tableView.dataSource = self
    tableView.delegate = self
    tableView.translatesAutoresizingMaskIntoConstraints = false

    summaryBar.backgroundColor = .systemGroupedBackground
    summaryBar.translatesAutoresizingMaskIntoConstraints = false

    let card = UIView()
    card.backgroundColor = .secondarySystemGroupedBackground
    card.layer.cornerRadius = 16
    card.layer.cornerCurve = .continuous
    card.translatesAutoresizingMaskIntoConstraints = false

    let summaryRow = makeSummaryCard()
    card.addSubview(summaryRow)

    sourcePill.translatesAutoresizingMaskIntoConstraints = false
    sourcePill.accessibilityIdentifier = "order-updated-from-signal"
    summaryBar.addSubview(card)
    summaryBar.addSubview(sourcePill)

    view.addSubview(tableView)
    view.addSubview(summaryBar)

    let safe = view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      summaryBar.topAnchor.constraint(equalTo: safe.topAnchor),
      summaryBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      summaryBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),

      card.topAnchor.constraint(equalTo: summaryBar.topAnchor, constant: 12),
      card.bottomAnchor.constraint(equalTo: summaryBar.bottomAnchor, constant: -4),
      card.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 20),
      card.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -20),

      summaryRow.topAnchor.constraint(equalTo: card.topAnchor, constant: 14),
      summaryRow.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -14),
      summaryRow.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16),
      summaryRow.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),

      sourcePill.centerYAnchor.constraint(equalTo: card.topAnchor),
      sourcePill.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -14),

      tableView.topAnchor.constraint(equalTo: summaryBar.bottomAnchor),
      tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])

    setContentScrollView(tableView, for: .top)
    title = "Your order"
    navigationItem.largeTitleDisplayMode = .always
    navigationItem.rightBarButtonItem = EmbedBounds.barButton(label: entry.renderer.label) { [weak self] on in
      self?.embed.showsBounds = on
    }

    embed.onHeight = { [weak self] _ in
      DispatchQueue.main.async {
        guard let table = self?.tableView, table.window != nil else { return }
        UIView.performWithoutAnimation { table.performBatchUpdates(nil) }
      }
    }
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    if isMovingFromParent || isBeingDismissed {
      embed.destroy()
    }
  }

  func numberOfSections(in tableView: UITableView) -> Int { Section.allCases.count }

  func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
    switch Section(rawValue: section)! {
    case .speed, .delivery: 1
    case .items: items.count
    case .help: 2
    }
  }

  func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
    switch Section(rawValue: section)! {
    case .speed: "Delivery speed"
    case .delivery: nil
    case .items: "Items"
    case .help: nil
    }
  }

  func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
    Section(rawValue: section)! == .help ? "Paid with Apple Pay" : nil
  }

  func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
    let cell = UITableViewCell(style: .value1, reuseIdentifier: nil)
    switch Section(rawValue: indexPath.section)! {
    case .speed:
      cell.selectionStyle = .none
      let control = UISegmentedControl(items: ["Standard", "Express"])
      control.selectedSegmentIndex = 0
      control.accessibilityIdentifier = "delivery-speed"
      control.addAction(UIAction { [weak self] action in
        guard let s = action.sender as? UISegmentedControl else { return }
        self?.embed.send("speed", payload: s.selectedSegmentIndex == 1 ? "express" : "standard")
      }, for: .valueChanged)
      control.translatesAutoresizingMaskIntoConstraints = false
      cell.contentView.addSubview(control)
      let m = cell.contentView.layoutMarginsGuide
      NSLayoutConstraint.activate([
        control.leadingAnchor.constraint(equalTo: m.leadingAnchor),
        control.trailingAnchor.constraint(equalTo: m.trailingAnchor),
        control.topAnchor.constraint(equalTo: m.topAnchor),
        control.bottomAnchor.constraint(equalTo: m.bottomAnchor),
      ])
    case .delivery:
      cell.selectionStyle = .none
      cell.backgroundConfiguration = .clear()
      embed.translatesAutoresizingMaskIntoConstraints = false
      embed.removeFromSuperview()
      cell.contentView.addSubview(embed)
      NSLayoutConstraint.activate([
        embed.leadingAnchor.constraint(equalTo: cell.contentView.leadingAnchor),
        embed.trailingAnchor.constraint(equalTo: cell.contentView.trailingAnchor),
        embed.topAnchor.constraint(equalTo: cell.contentView.topAnchor),
        embed.bottomAnchor.constraint(equalTo: cell.contentView.bottomAnchor),
      ])
    case .items:
      let (name, price, icon) = items[indexPath.row]
      var c = UIListContentConfiguration.valueCell()
      c.text = name
      c.secondaryText = price
      c.image = UIImage(systemName: icon)
      c.imageProperties.tintColor = .secondaryLabel
      c.textProperties.font = AppFont.font(17, .regular, scaledAs: .body)
      c.secondaryTextProperties.font = AppFont.font(17, .regular, scaledAs: .body)
      cell.contentConfiguration = c
      cell.accessoryType = .disclosureIndicator
    case .help:
      var c = UIListContentConfiguration.cell()
      c.text = indexPath.row == 0 ? "Contact the store" : "Report a problem"
      c.textProperties.color = .tintColor
      c.textProperties.font = AppFont.font(17, .regular, scaledAs: .body)
      cell.contentConfiguration = c
    }
    return cell
  }

  func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
    tableView.deselectRow(at: indexPath, animated: true)
    let section = Section(rawValue: indexPath.section)!
    guard section == .items || section == .help else { return }
    let detail = UIViewController()
    detail.view.backgroundColor = .systemGroupedBackground
    detail.title = section == .items ? items[indexPath.row].0 : (indexPath.row == 0 ? "Contact the store" : "Report a problem")
    detail.navigationItem.largeTitleDisplayMode = .never
    navigationController?.pushViewController(detail, animated: true)
  }

  func setTip(_ dollars: Int) {
    guard max(0, dollars) != tip else { return }
    tip = max(0, dollars)
    updateSummary(changed: orderLabel)
  }

  func setDropOff(_ atDoor: Bool) {
    guard atDoor != self.atDoor else { return }
    self.atDoor = atDoor
    updateSummary(changed: dropOffLabel)
  }

  private var orderText: String {
    String(format: "Order #4821 · 3 items · $%.2f", Self.subtotal + Double(tip)) + (tip > 0 ? " incl. $\(tip) tip" : "")
  }

  private var dropOffText: String {
    atDoor ? "Leave at the door" : "Hand it to me"
  }

  private func updateSummary(changed label: UILabel? = nil) {
    guard let label else {
      orderLabel.text = orderText
      orderLabel.accessibilityLabel = orderText
      dropOffLabel.text = dropOffText
      dropOffLabel.accessibilityLabel = dropOffText
      return
    }
    ChangeCue.roll(orderLabel, to: orderText)
    ChangeCue.roll(dropOffLabel, to: dropOffText)
    ChangeCue.play(on: label)
    ChangeCue.show(sourcePill)
  }

  private func makeSummaryCard() -> UIStackView {
    orderLabel.font = AppFont.font(17, .semibold, scaledAs: .headline)
    orderLabel.numberOfLines = 0
    orderLabel.textColor = .label
    orderLabel.layer.cornerRadius = 6
    orderLabel.clipsToBounds = true
    orderLabel.accessibilityIdentifier = "order-summary"

    dropOffLabel.font = AppFont.font(14, .regular, scaledAs: .subheadline)
    dropOffLabel.textColor = .secondaryLabel
    dropOffLabel.layer.cornerRadius = 6
    dropOffLabel.clipsToBounds = true
    dropOffLabel.accessibilityIdentifier = "order-dropoff"

    updateSummary()
    let stack = UIStackView(arrangedSubviews: [orderLabel, dropOffLabel])
    stack.axis = .vertical
    stack.spacing = 4
    stack.translatesAutoresizingMaskIntoConstraints = false
    return stack
  }
}

// MARK: - SwiftUI: Embedded Activity Screen (`case "home":`)

@MainActor
final class ActivityModel: ObservableObject {
  struct Day: Equatable { let name: String; let steps: Int }
  @Published var picked: Day?
}

@MainActor
final class BakeNativeSectionHandle: ObservableObject {
  weak var view: BakeNativeRootView?
}

/// SwiftUI `UIViewRepresentable` hosting an embedded `fitsContent` `BakeNativeRootView`.
struct BakeNativeRootSurface: UIViewRepresentable {
  let entry: CatalogModel.Entry
  let variant: String
  @ObservedObject var model: ActivityModel
  let handle: BakeNativeSectionHandle
  @Binding var measuredHeight: CGFloat

  func makeUIView(context: Context) -> BakeNativeRootView {
    let root = BakeNativeRootView()
    root.fitsContent = true
    root.initialProps = ["variant": variant]
    let model = self.model
    root.registerModule("ActivityScreen") { method, args in
      switch method {
      case "showDay":
        if let day = args.first as? String {
          let steps: Int = if args.count >= 2, let i = args[1] as? Int {
            i
          } else if args.count >= 2, let d = args[1] as? Double {
            Int(d.rounded())
          } else {
            0
          }
          model.picked = .init(name: day, steps: steps)
        }
      case "clearDay":
        model.picked = nil
      default:
        break
      }
      return nil
    }
    root.onContentHeight = { h in
      DispatchQueue.main.async {
        if abs(measuredHeight - h) > 0.5 {
          measuredHeight = h
        }
      }
    }
    handle.view = root
    let dir = CatalogModel.bundleDirectory(for: entry)
    root.loadBundle(at: dir, initialSize: CGSize(width: max(320, UIScreen.main.bounds.width - 40), height: 320))
    return root
  }

  func updateUIView(_ uiView: BakeNativeRootView, context: Context) {}

  static func dismantleUIView(_ uiView: BakeNativeRootView, coordinator: ()) {
    uiView.destroy()
  }
}

struct EmbeddedActivityScreen: View {
  let entry: CatalogModel.Entry
  let push: (String, String) -> Void
  @ObservedObject var model: ActivityModel

  @State private var range = "week"
  @State private var measuredHeight: CGFloat = 240
  @StateObject private var section = BakeNativeSectionHandle()
  @AppStorage(EmbedBounds.key) private var showBounds = false
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private let workouts: [(String, String, String)] = [
    ("Morning run", "5.2 km · 28 min", "figure.run"),
    ("Evening walk", "2.4 km · 26 min", "figure.walk"),
    ("Core & stretch", "15 min", "figure.cooldown"),
  ]

  var body: some View {
    List {
      Section {
        BakeNativeRootSurface(
          entry: entry,
          variant: "activity",
          model: model,
          handle: section,
          measuredHeight: $measuredHeight
        )
        .frame(height: max(120, measuredHeight))
        .overlay {
          if showBounds { EmbedOutlineOverlay(label: entry.renderer.label) }
        }
        .onChange(of: range) { r in
          section.view?.sendEvent("range", payload: r)
        }
        .listRowInsets(EdgeInsets())
        .listRowBackground(Color.clear)
      }

      Section("Recent workouts") {
        ForEach(workouts, id: \.0) { w in
          Button {
            push(w.0, w.1)
          } label: {
            HStack(spacing: 12) {
              Image(systemName: w.2).foregroundStyle(.secondary).frame(width: 24)
              VStack(alignment: .leading, spacing: 2) {
                Text(w.0).font(AppFont.swiftUI(17)).foregroundStyle(.primary)
                Text(w.1).font(AppFont.swiftUI(14)).foregroundStyle(.secondary)
              }
              Spacer()
              Image(systemName: "chevron.right")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(.tertiary)
            }
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
        }
      }
    }
    .listStyle(.insetGrouped)
    .safeAreaInset(edge: .top, spacing: 0) { header }
  }

  private var header: some View {
    VStack(alignment: .leading, spacing: 12) {
      VStack(alignment: .leading, spacing: 4) {
        Text("Good morning, Ada").font(AppFont.swiftUI(22, .bold))
        Text(model.picked.map { "\($0.name) · \(grouped($0.steps)) steps" } ?? "Tuesday · 6,200 steps so far")
          .font(AppFont.swiftUI(15))
          .foregroundStyle(.secondary)
          .contentTransition(.numericText())
          .animation(reduceMotion ? nil : .easeOut(duration: 0.25), value: model.picked)
          .changeCue(trigger: model.picked, label: "Updated from \(entry.renderer.label)")
          .accessibilityIdentifier("activity-day")
      }
      Picker("Range", selection: $range) {
        Text("Week").tag("week")
        Text("Month").tag("month")
      }
      .pickerStyle(.segmented)
      .accessibilityIdentifier("activity-range")
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(16)
    .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    .padding(.horizontal, 20)
    .padding(.top, 12)
    .padding(.bottom, 4)
    .background(Color(.systemGroupedBackground))
  }

  private func grouped(_ n: Int) -> String {
    let f = NumberFormatter()
    f.numberStyle = .decimal
    return f.string(from: NSNumber(value: n)) ?? String(n)
  }
}

struct EmbedOutlineOverlay: View {
  let label: String

  var body: some View {
    let tint = Color(CatalogViewController.bakeNativeTint)
    RoundedRectangle(cornerRadius: 12)
      .strokeBorder(tint, style: StrokeStyle(lineWidth: 1.5, dash: [5, 4]))
      .overlay(alignment: .topTrailing) {
        Text(label)
          .font(AppFont.swiftUI(11, .semibold))
          .foregroundStyle(.white)
          .padding(.horizontal, 8)
          .frame(height: 18)
          .background(tint, in: Capsule())
          .padding(8)
      }
      .allowsHitTesting(false)
  }
}

@MainActor
final class EmbeddedActivityViewController: UIHostingController<EmbeddedActivityScreen> {
  private let model: ActivityModel

  init(entry: CatalogModel.Entry) {
    var pushClosure: (String, String) -> Void = { _, _ in }
    let model = ActivityModel()
    self.model = model
    super.init(rootView: EmbeddedActivityScreen(entry: entry, push: { pushClosure($0, $1) }, model: model))
    pushClosure = { [weak self] title, detail in
      let vc = UIHostingController(rootView: List { LabeledContent(title, value: detail) }.listStyle(.insetGrouped))
      vc.title = title
      vc.navigationItem.largeTitleDisplayMode = .never
      self?.navigationController?.pushViewController(vc, animated: true)
    }
    title = "Activity"
    navigationItem.largeTitleDisplayMode = .never
    navigationItem.rightBarButtonItem = EmbedBounds.barButton(label: entry.renderer.label) { _ in }
  }

  @available(*, unavailable)
  required dynamic init?(coder: NSCoder) { fatalError("init(coder:) unused") }
}

// MARK: - UIKit: Fixed-Size Offset Card (`case "offset-card":`)

@MainActor
final class EmbeddedOffsetCardViewController: UIViewController {
  private let entry: CatalogModel.Entry
  private let scrollView = UIScrollView()
  private let rootView = BakeNativeRootView()
  private var didLoad = false

  private let cardWidth: CGFloat = 280
  private let cardHeight: CGFloat = 360

  init(entry: CatalogModel.Entry) {
    self.entry = entry
    super.init(nibName: nil, bundle: nil)
    title = entry.title
    navigationItem.largeTitleDisplayMode = .never
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  deinit {
    MainActor.assumeIsolated { rootView.destroy() }
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemGroupedBackground

    let topBar = UIView()
    topBar.translatesAutoresizingMaskIntoConstraints = false
    topBar.backgroundColor = .secondarySystemGroupedBackground

    let hostLabel = UILabel()
    hostLabel.translatesAutoresizingMaskIntoConstraints = false
    hostLabel.text = "Native host above card"
    hostLabel.font = AppFont.font(14, .semibold)

    let scrollBtn = UIButton(type: .system)
    scrollBtn.translatesAutoresizingMaskIntoConstraints = false
    scrollBtn.setTitle("Scroll native host", for: .normal)
    scrollBtn.accessibilityLabel = "Scroll native host"
    scrollBtn.accessibilityIdentifier = "native-scroll-btn"
    scrollBtn.addAction(
      UIAction { [weak self] _ in
        guard let self else { return }
        let maxY = max(0, self.scrollView.contentSize.height - self.scrollView.bounds.height)
        let nextY = min(maxY, self.scrollView.contentOffset.y + 80)
        self.scrollView.setContentOffset(CGPoint(x: 0, y: nextY), animated: false)
      },
      for: .touchUpInside
    )

    topBar.addSubview(hostLabel)
    topBar.addSubview(scrollBtn)
    view.addSubview(topBar)

    scrollView.translatesAutoresizingMaskIntoConstraints = false
    scrollView.accessibilityIdentifier = "native-offset-scroll"
    view.addSubview(scrollView)

    let topSpacer = UIView()
    topSpacer.translatesAutoresizingMaskIntoConstraints = false
    topSpacer.backgroundColor = .tertiarySystemFill
    scrollView.addSubview(topSpacer)

    let leftRail = UIView()
    leftRail.translatesAutoresizingMaskIntoConstraints = false
    leftRail.backgroundColor = .systemFill
    scrollView.addSubview(leftRail)

    rootView.translatesAutoresizingMaskIntoConstraints = false
    rootView.fitsContent = false
    rootView.clipsToBounds = true
    scrollView.addSubview(rootView)

    let bottomSpacer = UIView()
    bottomSpacer.translatesAutoresizingMaskIntoConstraints = false
    scrollView.addSubview(bottomSpacer)
    // Native content below the card: what a layer of the card must not cover, and a window blur must.
    let nativeStrip = UIView(frame: CGRect(x: 32, y: 0, width: 280, height: 80))
    nativeStrip.backgroundColor = .systemRed
    bottomSpacer.addSubview(nativeStrip)

    NSLayoutConstraint.activate([
      topBar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
      topBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      topBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      topBar.heightAnchor.constraint(equalToConstant: 56),

      hostLabel.leadingAnchor.constraint(equalTo: topBar.leadingAnchor, constant: 16),
      hostLabel.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),

      scrollBtn.trailingAnchor.constraint(equalTo: topBar.trailingAnchor, constant: -16),
      scrollBtn.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),

      scrollView.topAnchor.constraint(equalTo: topBar.bottomAnchor),
      scrollView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      scrollView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      scrollView.bottomAnchor.constraint(equalTo: view.bottomAnchor),

      topSpacer.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor),
      topSpacer.leadingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.leadingAnchor),
      topSpacer.trailingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.trailingAnchor),
      topSpacer.widthAnchor.constraint(equalTo: scrollView.frameLayoutGuide.widthAnchor),
      topSpacer.heightAnchor.constraint(equalToConstant: 60),

      leftRail.topAnchor.constraint(equalTo: topSpacer.bottomAnchor, constant: 16),
      leftRail.leadingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.leadingAnchor),
      leftRail.widthAnchor.constraint(equalToConstant: 32),
      leftRail.heightAnchor.constraint(equalToConstant: cardHeight),

      rootView.topAnchor.constraint(equalTo: topSpacer.bottomAnchor, constant: 16),
      rootView.leadingAnchor.constraint(equalTo: leftRail.trailingAnchor),
      rootView.widthAnchor.constraint(equalToConstant: cardWidth),
      rootView.heightAnchor.constraint(equalToConstant: cardHeight),

      bottomSpacer.topAnchor.constraint(equalTo: rootView.bottomAnchor, constant: 16),
      bottomSpacer.leadingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.leadingAnchor),
      bottomSpacer.trailingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.trailingAnchor),
      bottomSpacer.heightAnchor.constraint(equalToConstant: 500),
      bottomSpacer.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor),
    ])
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    if !didLoad && rootView.bounds.width > 0 && rootView.bounds.height > 0 {
      didLoad = true
      rootView.loadBundle(
        at: CatalogModel.bundleDirectory(for: entry),
        initialSize: CGSize(width: cardWidth, height: cardHeight)
      )
    }
  }
}
