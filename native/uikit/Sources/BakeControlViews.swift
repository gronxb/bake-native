#if canImport(UIKit)
import CBakeNativeRust
import UIKit

// MARK: - BakeControlContainer (Switch/Checkbox/Radio, Slider, Select/Picker, Spinner, Progress/Meter)

/// A mask with no content: what it masks is not drawn, but stays hit-testable and accessible.
@MainActor
final class BakeTransparentMask: CALayer {}

@MainActor
final class BakeControlContainer: UIView, BakeFramedView {
  private var activeKind: BakeControlKind = .toggle
  private var switchControl: UISwitch?
  private var checkButton: UIButton?
  private var radioButton: UIButton?
  private var radioDotView: UIView?
  private var radioTapGesture: BakeNativeTapGesture?
  private var sliderControl: UISlider?
  private var selectButton: UIButton?
  /// A select whose box is the author's (`appearance: none` or author paint) shows the label the
  /// core sends as text over the author's box; the menu button stays, drawing nothing, for the
  /// picker on tap. `nil` for any other control.
  private(set) var authorLabel: BakeText?
  private var spinnerControl: UIActivityIndicatorView?
  private var progressControl: UIProgressView?

  private var isChecked: Bool = false
  private var controlApplyGeneration: UInt64 = 0
  private var sliderMin: Double = 0
  private var sliderMax: Double = 1
  private var sliderStep: Double = 0
  private var hasExplicitSliderRange: Bool = false
  private var selectOptions: [BakeSelectOption] = []
  private var selectedValue: String = ""
  private var isDisabled: Bool = false

  private var a11yIdentifier: String?
  private var a11yLabel: String?
  private var a11yTraits: UIAccessibilityTraits?
  private var a11yValue: String?
  private var a11yIsCustomTraitRole: Bool = false

  private var onControlPress: (@MainActor (Bool) -> Bool)?
  private var onToggleInput: (@MainActor (Bool) -> Void)?
  private var onToggleChange: (@MainActor (Bool) -> Void)?
  private var onSliderInput: (@MainActor (Double) -> Void)?
  private var onSliderChange: (@MainActor (Double) -> Void)?
  private var onSelectChange: (@MainActor (String) -> Void)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    isMultipleTouchEnabled = true
    isOpaque = false
    ensureControl(kind: .toggle)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func layoutSubviews() {
    super.layoutSubviews()
    layoutActiveControl()
  }

  func applyFrame(_ rect: CGRect) {
    bakeApplyFrame(self, rect)
    layoutActiveControl()
  }

  /// The control's box (background, border, radius, shadow) behind the platform control, for
  /// every kind: the core leaves the background out where Chromium paints none (bake-core
  /// `paints_background`: a checkbox, radio, switch or slider with `appearance: auto`, a
  /// progress bar), as on Android (BakeControlView) and the GPUI host.
  func applyVisual(_ visual: bake_applied_visual) {
    applyCommonVisual(self, visual)
    isUserInteractionEnabled = (visual.border_curve & 0x08) == 0
    // `opacity: 0` hides a control from sight only: Chromium still hit-tests it and exposes it to
    // accessibility (a transparent <select> laid over a drawn field opens the platform's menu).
    // UIKit drops a view under 0.01 alpha from both, so the control is drawn through an empty
    // mask instead.
    if visual.opacity < 0.01 {
      alpha = 1
      if !(layer.mask is BakeTransparentMask) { layer.mask = BakeTransparentMask() }
    } else if layer.mask is BakeTransparentMask {
      layer.mask = nil
    }
  }

  func applyA11y(
    identifier: String?,
    label: String?,
    traits: UIAccessibilityTraits,
    value: String?,
    overrideNativeTraits: Bool
  ) {
    a11yIdentifier = identifier
    a11yLabel = label
    a11yTraits = traits
    a11yValue = value
    a11yIsCustomTraitRole = overrideNativeTraits
    syncControlA11y()
  }

  private func syncControlA11y() {
    // A radio or a checkbox is the container, not its UIButton: XCTest and the accessibility
    // inspector type an element by its class, and a UIButton always reads as a button.
    if activeKind == .radio || activeKind == .checkbox {
      isAccessibilityElement = true
      if let sub = activeSubview() {
        sub.isAccessibilityElement = false
      }
      accessibilityIdentifier = a11yIdentifier
      accessibilityLabel = a11yLabel
      var traits = a11yTraits ?? (isChecked ? [.selected] : [])
      traits.remove(.button)
      accessibilityTraits = traits
      let role = activeKind == .radio ? "radio button" : "checkbox"
      accessibilityValue = a11yValue ?? "\(role), \(isChecked ? "checked" : "unchecked")"
      return
    }
    isAccessibilityElement = false
    accessibilityIdentifier = nil
    accessibilityLabel = nil
    accessibilityTraits = []
    accessibilityValue = nil
    guard let sub = activeSubview() else { return }
    sub.isAccessibilityElement = true
    sub.accessibilityIdentifier = a11yIdentifier
    if let lbl = a11yLabel, !lbl.isEmpty {
      sub.accessibilityLabel = lbl
    }
    if activeKind == .checkbox || a11yIsCustomTraitRole {
      if let t = a11yTraits {
        sub.accessibilityTraits = t
      }
      if let v = a11yValue {
        sub.accessibilityValue = v
      }
    }
  }

  private var lastRadioActivateTime: CFTimeInterval = 0

  override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    if activeKind == .radio || activeKind == .checkbox {
      return bounds.insetBy(dx: -8, dy: -8).contains(point)
    }
    return super.point(inside: point, with: event)
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
    if (activeKind == .radio || activeKind == .checkbox) && !isDisabled, let touch = touches.first {
      let pt = touch.location(in: self)
      if bounds.insetBy(dx: -12, dy: -12).contains(pt) {
        activateCheckable(kind: activeKind)
        return
      }
    }
    super.touchesEnded(touches, with: event)
  }

  private func applyCheckableVisualAndA11y(checked: Bool, kind: BakeControlKind) {
    isChecked = checked
    if kind == .radio {
      updateRadioAppearance()
    } else if kind == .checkbox {
      updateCheckboxAppearance()
    }
    if var t = a11yTraits {
      if checked {
        t.insert(.selected)
      } else {
        t.remove(.selected)
      }
      t.remove(.button)
      a11yTraits = t
    }
    let role = kind == .radio ? "radio button" : "checkbox"
    if a11yValue == "\(role), checked" || a11yValue == "\(role), unchecked" {
      a11yValue = "\(role), \(checked ? "checked" : "unchecked")"
    }
    syncControlA11y()
  }

  private func activateCheckable(kind: BakeControlKind, bypassDebounce: Bool = false) {
    guard activeKind == kind,
          let plan = BakeControlLogic.planActivation(kind: kind, isChecked: isChecked, isDisabled: isDisabled)
    else { return }
    if kind == .radio && !bypassDebounce {
      let now = CACurrentMediaTime()
      if now - lastRadioActivateTime < 0.05 { return }
      lastRadioActivateTime = now
    }
    if plan.stateChanged {
      applyCheckableVisualAndA11y(checked: plan.nextChecked, kind: kind)
    }
    let genBefore = controlApplyGeneration
    let allowed = onControlPress?(plan.nextChecked) ?? true
    let outcome = BakeControlLogic.resolveActivationOutcome(plan: plan, clickAllowed: allowed)
    if outcome.shouldRevertChecked {
      if controlApplyGeneration == genBefore {
        applyCheckableVisualAndA11y(checked: plan.wasChecked, kind: kind)
      }
      return
    }
    for event in outcome.followUpEvents {
      switch event {
      case .input(let checked): onToggleInput?(checked)
      case .change(let checked): onToggleChange?(checked)
      }
    }
  }

  override func accessibilityActivate() -> Bool {
    if (activeKind == .radio || activeKind == .checkbox) && !isDisabled {
      activateCheckable(kind: activeKind, bypassDebounce: true)
      return true
    }
    return super.accessibilityActivate()
  }

  func setControlHandlers(
    onPress: (@MainActor (Bool) -> Bool)? = nil,
    onToggleInput: (@MainActor (Bool) -> Void)? = nil,
    onToggle: (@MainActor (Bool) -> Void)?,
    onSliderInput: (@MainActor (Double) -> Void)?,
    onSliderChange: (@MainActor (Double) -> Void)?,
    onSelect: (@MainActor (String) -> Void)?
  ) {
    self.onControlPress = onPress
    self.onToggleInput = onToggleInput
    self.onToggleChange = onToggle
    self.onSliderInput = onSliderInput
    self.onSliderChange = onSliderChange
    self.onSelectChange = onSelect
  }

  private func snappedSliderValue(_ raw: Float) -> Double {
    BakeControlLogic.snappedSliderValue(raw, min: sliderMin, max: sliderMax, step: sliderStep)
  }

  private func updateCheckboxAppearance() {
    guard let btn = checkButton else { return }
    btn.isEnabled = !isDisabled
    btn.alpha = isDisabled ? 0.45 : 1.0
    if isChecked {
      btn.backgroundColor = .systemBlue
      btn.layer.borderColor = UIColor.systemBlue.cgColor
      btn.layer.borderWidth = 0
      let boxSide = BakeControlLogic.checkboxBoxSide(bounds: bounds)
      let symSize = BakeControlLogic.checkboxSymbolSize(boxSide: boxSide)
      let img = UIImage(
        systemName: "checkmark",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: symSize, weight: .bold)
      )?.withRenderingMode(.alwaysTemplate)
      btn.setImage(img, for: .normal)
      btn.tintColor = .white
    } else {
      btn.backgroundColor = .clear
      btn.layer.borderColor = UIColor.secondaryLabel.cgColor
      btn.layer.borderWidth = 1.5
      btn.setImage(nil, for: .normal)
    }
  }

  private func updateRadioAppearance() {
    guard let btn = radioButton, let dot = radioDotView else { return }
    btn.isEnabled = !isDisabled
    btn.alpha = isDisabled ? 0.45 : 1.0
    if isChecked {
      btn.layer.borderColor = UIColor.systemBlue.cgColor
      btn.layer.borderWidth = 2.0
      dot.backgroundColor = .systemBlue
      dot.isHidden = false
    } else {
      btn.layer.borderColor = UIColor.secondaryLabel.cgColor
      btn.layer.borderWidth = 1.5
      dot.isHidden = true
    }
  }

  /// ControlKind codes from `bake-core/src/controls.rs`:
  /// 1=Toggle, 2=Checkbox, 3=Slider, 4=Select, 5=Progress, 6=Spinner, 7=Meter, 12=Radio
  func applyControl(kind: UInt8, value: String, checked: Bool, disabled: Bool, numericValue: Double) {
    controlApplyGeneration &+= 1
    isDisabled = disabled
    let mapped = BakeControlKind(coreKind: kind)
    ensureControl(kind: mapped)

    switch mapped {
    case .toggle:
      guard let sw = switchControl else { return }
      sw.isEnabled = !disabled
      if sw.isOn != checked { sw.setOn(checked, animated: false) }
    case .checkbox:
      isChecked = checked
      updateCheckboxAppearance()
      syncControlA11y()
    case .radio:
      isChecked = checked
      updateRadioAppearance()
      syncControlA11y()
    case .slider:
      guard let sl = sliderControl else { return }
      sl.isEnabled = !disabled
      if hasExplicitSliderRange {
        sl.minimumValue = Float(sliderMin)
        sl.maximumValue = Float(max(sliderMin, sliderMax))
      }
      let v = BakeControlLogic.resolveSliderValue(numericValue: numericValue, textValue: value, fallbackMin: sliderMin)
      if !hasExplicitSliderRange {
        let adjusted = BakeControlLogic.resolveAutoSliderBounds(
          value: v,
          currentMin: sl.minimumValue,
          currentMax: sl.maximumValue
        )
        if adjusted.max != sl.maximumValue {
          sl.maximumValue = adjusted.max
          sliderMax = Double(adjusted.max)
        }
        if adjusted.min != sl.minimumValue {
          sl.minimumValue = adjusted.min
          sliderMin = Double(adjusted.min)
        }
      }
      if !sl.isTracking && abs(sl.value - v) > 0.0001 {
        sl.value = v
      }
    case .select:
      selectedValue = value
      selectButton?.isEnabled = !disabled
      rebuildSelectMenu()
    case .spinner:
      if disabled {
        spinnerControl?.stopAnimating()
      } else {
        spinnerControl?.startAnimating()
      }
    case .progress:
      guard let pv = progressControl else { return }
      pv.progress = BakeControlLogic.normalizedProgress(numericValue: numericValue, textValue: value)
    }
    layoutActiveControl()
    syncControlA11y()
  }

  func applyPayload(_ json: String, authorAppearance: Bool = false) {
    guard let payload = BakeControlLogic.parsePayload(json) else { return }

    // Select / Picker payload: { options: [{value, label} | string], value: "..." }
    if let parsedOptions = payload.options {
      ensureControl(kind: .select)
      setAuthorAppearance(authorAppearance)
      selectOptions = parsedOptions
      if let v = payload.selectedValue {
        selectedValue = v
      } else if selectedValue.isEmpty, let first = selectOptions.first {
        selectedValue = first.value
      }
      rebuildSelectMenu()
    }

    // Slider range payload: { min, max, step, value }
    if payload.hasSliderRange {
      if let minV = payload.sliderMin { sliderMin = minV }
      if let maxV = payload.sliderMax { sliderMax = maxV }
      if let stepV = payload.sliderStep { sliderStep = stepV }
      hasExplicitSliderRange = true
    }
    if let sl = sliderControl {
      if let minV = payload.sliderMin { sl.minimumValue = Float(minV) }
      if let maxV = payload.sliderMax { sl.maximumValue = Float(max(sliderMin, maxV)) }
      if let val = payload.sliderValue, !sl.isTracking {
        sl.value = Float(val)
      }
    }
  }

  private func ensureControl(kind: BakeControlKind) {
    if activeKind == kind && activeSubview() != nil { return }
    activeSubview()?.removeFromSuperview()
    if let tap = radioTapGesture {
      removeGestureRecognizer(tap)
      radioTapGesture = nil
    }
    authorLabel?.removeFromSuperview()
    authorLabel = nil
    switchControl = nil
    checkButton = nil
    radioButton = nil
    radioDotView = nil
    sliderControl = nil
    selectButton = nil
    spinnerControl = nil
    progressControl = nil
    activeKind = kind

    switch kind {
    case .toggle:
      let sw = UISwitch()
      sw.addAction(UIAction { [weak self] _ in
        guard let self, let s = self.switchControl,
              let plan = BakeControlLogic.planActivation(kind: .toggle, isChecked: !s.isOn, isDisabled: self.isDisabled)
        else { return }
        let genBefore = self.controlApplyGeneration
        let allowed = self.onControlPress?(plan.nextChecked) ?? true
        let outcome = BakeControlLogic.resolveActivationOutcome(plan: plan, clickAllowed: allowed)
        if outcome.shouldRevertChecked {
          if self.controlApplyGeneration == genBefore {
            s.setOn(plan.wasChecked, animated: false)
          }
          return
        }
        for event in outcome.followUpEvents {
          switch event {
          case .input(let checked): self.onToggleInput?(checked)
          case .change(let checked): self.onToggleChange?(checked)
          }
        }
      }, for: .valueChanged)
      addSubview(sw)
      switchControl = sw

    case .checkbox:
      let btn = UIButton(type: .custom)
      btn.layer.cornerRadius = 5
      btn.layer.cornerCurve = .continuous
      btn.clipsToBounds = true
      btn.addAction(UIAction { [weak self] _ in
        self?.activateCheckable(kind: .checkbox)
      }, for: .touchUpInside)
      addSubview(btn)
      checkButton = btn
      updateCheckboxAppearance()

    case .radio:
      let btn = UIButton(type: .custom)
      btn.backgroundColor = .clear
      btn.isAccessibilityElement = false
      btn.isUserInteractionEnabled = false
      let dot = UIView()
      dot.isUserInteractionEnabled = false
      dot.isHidden = true
      btn.addSubview(dot)
      addSubview(btn)
      let tap = BakeNativeTapGesture { [weak self] _ in
        self?.activateCheckable(kind: .radio)
      }
      addGestureRecognizer(tap)
      radioTapGesture = tap
      radioButton = btn
      radioDotView = dot
      updateRadioAppearance()

    case .slider:
      let sl = UISlider()
      sl.minimumValue = Float(sliderMin)
      sl.maximumValue = Float(max(sliderMin, sliderMax))
      sl.addAction(UIAction { [weak self] _ in
        guard let self, let s = self.sliderControl else { return }
        let snapped = self.snappedSliderValue(s.value)
        if self.sliderStep > 0 && abs(Double(s.value) - snapped) > 0.0001 {
          s.value = Float(snapped)
        }
        self.onSliderInput?(snapped)
      }, for: .valueChanged)
      let commitAction = UIAction { [weak self] _ in
        guard let self, let s = self.sliderControl else { return }
        let snapped = self.snappedSliderValue(s.value)
        if self.sliderStep > 0 && abs(Double(s.value) - snapped) > 0.0001 {
          s.value = Float(snapped)
        }
        self.onSliderChange?(snapped)
      }
      sl.addAction(commitAction, for: .touchUpInside)
      sl.addAction(commitAction, for: .touchUpOutside)
      sl.addAction(commitAction, for: .touchCancel)
      addSubview(sl)
      sliderControl = sl

    case .select:
      let btn = UIButton(type: .system)
      btn.configuration = Self.platformSelectConfiguration()
      btn.showsMenuAsPrimaryAction = true
      btn.changesSelectionAsPrimaryAction = false
      addSubview(btn)
      selectButton = btn
      rebuildSelectMenu()

    case .spinner:
      let ai = UIActivityIndicatorView(style: .medium)
      if spinnerArgb >> 24 != 0 { ai.color = bakeColor(spinnerArgb) }
      ai.startAnimating()
      addSubview(ai)
      spinnerControl = ai

    case .progress:
      let pv = UIProgressView(progressViewStyle: .default)
      addSubview(pv)
      progressControl = pv
    }
    layoutActiveControl()
    syncControlA11y()
  }

  static func spinnerStyle(boxSide: CGFloat) -> UIActivityIndicatorView.Style {
    switch BakeControlLogic.spinnerSizeTier(boxSide: boxSide) {
    case .large: .large
    case .medium: .medium
    }
  }

  /// The spinner's CSS `color` (RN ActivityIndicator `color`), from its text meta.
  /// Kept for a spinner created after its color arrives.
  func applySpinnerColor(_ argb: UInt32) {
    spinnerArgb = argb
    if let ai = spinnerControl { ai.color = argb >> 24 == 0 ? nil : bakeColor(argb) }
  }
  private var spinnerArgb: UInt32 = 0

  private func activeSubview() -> UIView? {
    switch activeKind {
    case .toggle: switchControl
    case .checkbox: checkButton
    case .radio: radioButton
    case .slider: sliderControl
    case .select: selectButton
    case .spinner: spinnerControl
    case .progress: progressControl
    }
  }

  private static func platformSelectConfiguration() -> UIButton.Configuration {
    var cfg = UIButton.Configuration.gray()
    cfg.cornerStyle = .medium
    cfg.image = UIImage(systemName: "chevron.up.chevron.down", withConfiguration: UIImage.SymbolConfiguration(pointSize: 11, weight: .semibold))
    cfg.imagePlacement = .trailing
    cfg.imagePadding = 6
    cfg.contentInsets = NSDirectionalEdgeInsets(top: 4, leading: 10, bottom: 4, trailing: 10)
    return cfg
  }

  /// The author's select: the button draws nothing (no title, chevron or fill) over the author's
  /// box and `authorLabel`, and still opens the menu on tap.
  private func setAuthorAppearance(_ author: Bool) {
    guard let btn = selectButton, author != (authorLabel != nil) else { return }
    if author {
      var cfg = UIButton.Configuration.plain()
      cfg.background.backgroundColor = .clear
      btn.configuration = cfg
      let label = BakeText()
      // The button is the select for VoiceOver: its label, and the selected option as its value.
      label.isAccessibilityElement = false
      label.accessibilityElementsHidden = true
      label.isUserInteractionEnabled = false
      insertSubview(label, belowSubview: btn)
      authorLabel = label
    } else {
      btn.configuration = Self.platformSelectConfiguration()
      authorLabel?.removeFromSuperview()
      authorLabel = nil
    }
    rebuildSelectMenu()
    layoutActiveControl()
  }

  private func rebuildSelectMenu() {
    guard let btn = selectButton else { return }
    let currentLabel = BakeControlLogic.resolveSelectedLabel(options: selectOptions, selectedValue: selectedValue)
    if authorLabel == nil {
      var cfg = btn.configuration ?? Self.platformSelectConfiguration()
      cfg.title = currentLabel
      btn.configuration = cfg
      btn.accessibilityValue = nil
    } else {
      btn.accessibilityValue = currentLabel
    }

    if !selectOptions.isEmpty {
      let actions = selectOptions.map { opt in
        UIAction(
          title: opt.label,
          state: opt.value == selectedValue ? .on : .off
        ) { [weak self] _ in
          guard let self else { return }
          self.selectedValue = opt.value
          self.rebuildSelectMenu()
          self.onSelectChange?(opt.value)
        }
      }
      btn.menu = UIMenu(children: actions)
      btn.showsMenuAsPrimaryAction = true
    } else {
      btn.menu = nil
    }
  }

  private func layoutActiveControl() {
    switch activeKind {
    case .toggle:
      guard let sw = switchControl else { return }
      sw.sizeToFit()
      sw.center = CGPoint(x: bounds.midX, y: bounds.midY)
    case .checkbox:
      guard let btn = checkButton else { return }
      let clampedSide = BakeControlLogic.checkboxBoxSide(bounds: bounds)
      btn.frame = CGRect(
        x: (bounds.width - clampedSide) * 0.5,
        y: (bounds.height - clampedSide) * 0.5,
        width: clampedSide,
        height: clampedSide
      )
      btn.layer.cornerRadius = min(5, clampedSide * 0.25)
      if isChecked {
        updateCheckboxAppearance()
      }
    case .radio:
      guard let btn = radioButton else { return }
      let clampedSide = BakeControlLogic.checkboxBoxSide(bounds: bounds)
      btn.frame = CGRect(
        x: (bounds.width - clampedSide) * 0.5,
        y: (bounds.height - clampedSide) * 0.5,
        width: clampedSide,
        height: clampedSide
      )
      btn.layer.cornerRadius = clampedSide * 0.5
      if let dot = radioDotView {
        let dotSide = (clampedSide * 0.5).rounded()
        dot.frame = CGRect(
          x: (clampedSide - dotSide) * 0.5,
          y: (clampedSide - dotSide) * 0.5,
          width: dotSide,
          height: dotSide
        )
        dot.layer.cornerRadius = dotSide * 0.5
      }
    case .slider:
      sliderControl?.frame = bounds
    case .select:
      selectButton?.frame = bounds
      authorLabel?.applyFrame(bounds)
    case .spinner:
      guard let ai = spinnerControl else { return }
      // RN's ActivityIndicator: 'large' (a 36-point box) is UIKit's large style, else medium.
      ai.style = Self.spinnerStyle(boxSide: min(bounds.width, bounds.height))
      ai.sizeToFit()
      ai.center = CGPoint(x: bounds.midX, y: bounds.midY)
    case .progress:
      guard let pv = progressControl else { return }
      let h = max(4, pv.intrinsicContentSize.height)
      pv.frame = CGRect(x: 0, y: (bounds.height - h) * 0.5, width: bounds.width, height: h)
    }
  }
}
#endif
