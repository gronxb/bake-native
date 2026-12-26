#if canImport(UIKit)
import BakeNativeKit
import Foundation
import UIKit

/// Native rich Markdown view backed by `UITextView` + `NSAttributedString` with GFM support,
/// true inline rich spans (zero mid-sentence line breaks), native text selection, link press
/// interception (`UITextViewDelegate`), and width-dependent auto-height (`BakeNativeCustomViewMeasuring`).
@MainActor
public final class EnrichedMarkdownView: UIView, BakeNativeCustomViewMeasuring, UITextViewDelegate {
  public var onCustomEvent: (@MainActor (_ event: String, _ payloadJson: String?) -> Void)? {
    didSet {
      if onCustomEvent != nil, lastReportedHeight > 0 {
        let w = lastReportedWidth
        let h = lastReportedHeight
        DispatchQueue.main.async { [weak self] in
          self?.emit(event: "contentSizeChange", dict: ["width": Double(w), "height": Double(h)])
        }
      }
    }
  }
  public var onIntrinsicSize: (@MainActor (_ width: CGFloat, _ height: CGFloat) -> Void)?

  private let textView: UITextView
  private var lastPayload: String = ""
  private var lastMarkdown: String = ""
  private var lastStyleKey: String = ""
  /// The space below the last block. `UITextView` leaves it out of its size; the web view has it in its height.
  private var spaceBelow: CGFloat = 0
  private var naturalWidth: CGFloat = 0
  private var lastMeasuredWidth: CGFloat = 0
  private var lastReportedWidth: CGFloat = 0
  private var lastReportedHeight: CGFloat = 0
  private var currentSelectable: Bool = true
  private var currentLinkColor: UIColor = UIColor(red: 96 / 255, green: 165 / 255, blue: 250 / 255, alpha: 1)

  public override init(frame: CGRect) {
    let tv = UITextView(frame: .zero)
    tv.isEditable = false
    tv.isScrollEnabled = false
    tv.isSelectable = true
    tv.backgroundColor = .clear
    tv.textContainerInset = .zero
    tv.textContainer.lineFragmentPadding = 0
    tv.dataDetectorTypes = []
    tv.adjustsFontForContentSizeCategory = false
    self.textView = tv
    super.init(frame: frame)
    backgroundColor = .clear
    clipsToBounds = false
    tv.delegate = self
    addSubview(tv)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    textView.frame = bounds
    if bounds.width > 1 {
      measureAndReportIfNeeded(forWidth: bounds.width)
    }
  }

  public func applyCustomPayload(_ payload: String) {
    guard payload != lastPayload else { return }
    lastPayload = payload
    guard let data = payload.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else {
      return
    }

    let markdown = obj["markdown"] as? String ?? ""
    let selectable = obj["selectable"] as? Bool ?? true
    let styleDict: [String: Any]
    if let dict = obj["markdownStyle"] as? [String: Any] {
      styleDict = dict
    } else if let jsonStr = obj["markdownStyleJson"] as? String,
              let styleData = jsonStr.data(using: .utf8),
              let parsed = try? JSONSerialization.jsonObject(with: styleData) as? [String: Any]
    {
      styleDict = parsed
    } else {
      styleDict = [:]
    }
    let styleKey = (try? String(
      data: JSONSerialization.data(withJSONObject: styleDict, options: [.sortedKeys]),
      encoding: .utf8
    )) ?? ""

    if selectable != currentSelectable {
      currentSelectable = selectable
      textView.isSelectable = selectable
    }

    if markdown != lastMarkdown || styleKey != lastStyleKey {
      lastMarkdown = markdown
      lastStyleKey = styleKey
      let theme = MarkdownTheme(dict: styleDict)
      currentLinkColor = theme.linkColor
      textView.linkTextAttributes = [
        .foregroundColor: theme.linkColor,
        .underlineStyle: theme.linkUnderline ? NSUnderlineStyle.single.rawValue : 0,
      ]
      let (attributed, last) = MarkdownAttributedBuilder(theme: theme).build(markdown: markdown)
      spaceBelow = last.map { markdownSpaceBelow($0, style: styleDict) } ?? 0
      textView.attributedText = attributed
      textView.accessibilityLabel = attributed.string
      let unbounded = textView.sizeThatFits(
        CGSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
      )
      naturalWidth = ceil(max(unbounded.width, lastMarkdown.isEmpty ? 1 : 16))
      let fitW = bounds.width > 1 ? bounds.width : min(naturalWidth, fallbackWidth())
      measureAndReportIfNeeded(forWidth: fitW, force: true)
    }
  }

  private func fallbackWidth() -> CGFloat {
    if let w = window?.bounds.width, w > 32 {
      return w - 32
    }
    return 343
  }

  private func measureAndReportIfNeeded(forWidth width: CGFloat, force: Bool = false) {
    guard width > 1 else { return }
    let maxLineW = max(width, fallbackWidth())
    let desiredW = max(1, min(naturalWidth > 0 ? naturalWidth : width, maxLineW))
    let fitted = textView.sizeThatFits(CGSize(width: width, height: CGFloat.greatestFiniteMagnitude))
    let measuredH = ceil(max(fitted.height + spaceBelow, lastMarkdown.isEmpty ? 1 : 18))
    let changed = force
      || abs(width - lastMeasuredWidth) >= 0.5
      || abs(desiredW - lastReportedWidth) >= 0.5
      || abs(measuredH - lastReportedHeight) >= 0.5
    guard changed else { return }
    lastMeasuredWidth = width
    lastReportedWidth = desiredW
    lastReportedHeight = measuredH
    onIntrinsicSize?(desiredW, measuredH)
    DispatchQueue.main.async { [weak self] in
      self?.emit(event: "contentSizeChange", dict: [
        "width": Double(width),
        "height": Double(measuredH),
      ])
    }
  }

  // MARK: - UITextViewDelegate (link tap interception, zero @objc / NSObject proxy)

  public func textView(
    _ textView: UITextView,
    shouldInteractWith URL: URL,
    in characterRange: NSRange,
    interaction: UITextItemInteraction
  ) -> Bool {
    guard MarkdownAttributedBuilder.isSafeUrl(URL.absoluteString) else { return false }
    let eventName = interaction == .presentActions ? "linkLongPress" : "linkPress"
    emit(event: eventName, dict: ["url": URL.absoluteString])
    return false
  }

  private func emit(event: String, dict: [String: Any]) {
    guard let cb = onCustomEvent,
          let data = try? JSONSerialization.data(withJSONObject: dict, options: [.withoutEscapingSlashes]),
          let json = String(data: data, encoding: .utf8)
    else { return }
    cb(event, json)
  }
}

// MARK: - Space below the last block

/// The space that markdown.web.tsx has below a last block of this kind (its key in `markdownStyle`): the block's own
/// `marginBottom`, else the default. The space of a list collapses with the 4 of its last item.
private func markdownSpaceBelow(_ block: String, style: [String: Any]) -> CGFloat {
  let own = ((style[block] as? [String: Any])?["marginBottom"] as? NSNumber).map { CGFloat(truncating: $0) }
  switch block {
  case "paragraph": return own ?? 8
  case "list": return max(own ?? 8, 4)
  case "codeBlock", "blockquote", "table": return own ?? 10
  case "thematicBreak": return own ?? 12
  default: return own ?? 6 // h1 to h6
  }
}

// MARK: - Theme Parsing

private struct MarkdownTheme {
  let textColor: UIColor
  let fontSize: CGFloat
  let lineHeight: CGFloat
  let paragraphSpacing: CGFloat
  let strongColor: UIColor
  let emColor: UIColor
  let strikeColor: UIColor
  let codeColor: UIColor
  let codeBg: UIColor
  let codeFontSize: CGFloat
  let codeBlockColor: UIColor
  let codeBlockBg: UIColor
  let codeBlockFontSize: CGFloat
  let blockquoteColor: UIColor
  let linkColor: UIColor
  let linkUnderline: Bool
  let listColor: UIColor
  let bulletColor: UIColor
  let tableColor: UIColor
  let hrColor: UIColor
  let headingSizes: [CGFloat]
  let headingColors: [UIColor]

  init(dict: [String: Any]) {
    let p = dict["paragraph"] as? [String: Any] ?? [:]
    let baseColor = Self.parseColor(p["color"]) ?? UIColor(white: 0.96, alpha: 1)
    let baseSize = Self.cgFloat(p["fontSize"]) ?? 15
    let baseLineHeight = Self.cgFloat(p["lineHeight"]) ?? 22
    self.textColor = baseColor
    self.fontSize = baseSize
    self.lineHeight = baseLineHeight
    self.paragraphSpacing = Self.cgFloat(p["marginBottom"]) ?? 8

    let strong = dict["strong"] as? [String: Any] ?? [:]
    self.strongColor = Self.parseColor(strong["color"]) ?? baseColor

    let em = dict["em"] as? [String: Any] ?? [:]
    self.emColor = Self.parseColor(em["color"]) ?? baseColor

    let strike = dict["strikethrough"] as? [String: Any] ?? [:]
    self.strikeColor = Self.parseColor(strike["color"]) ?? baseColor.withAlphaComponent(0.72)

    let code = dict["code"] as? [String: Any] ?? [:]
    self.codeColor = Self.parseColor(code["color"]) ?? baseColor
    self.codeBg = Self.parseColor(code["backgroundColor"]) ?? UIColor(white: 1, alpha: 0.12)
    self.codeFontSize = Self.cgFloat(code["fontSize"]) ?? max(11, baseSize - 1.5)

    let cb = dict["codeBlock"] as? [String: Any] ?? [:]
    self.codeBlockColor = Self.parseColor(cb["color"]) ?? UIColor(white: 0.9, alpha: 1)
    self.codeBlockBg = Self.parseColor(cb["backgroundColor"]) ?? UIColor(white: 1, alpha: 0.07)
    self.codeBlockFontSize = Self.cgFloat(cb["fontSize"]) ?? 13

    let bq = dict["blockquote"] as? [String: Any] ?? [:]
    self.blockquoteColor = Self.parseColor(bq["color"]) ?? UIColor(white: 0.68, alpha: 1)

    let link = dict["link"] as? [String: Any] ?? [:]
    self.linkColor = Self.parseColor(link["color"]) ?? UIColor(red: 96 / 255, green: 165 / 255, blue: 250 / 255, alpha: 1)
    self.linkUnderline = (link["underline"] as? Bool) ?? true

    let list = dict["list"] as? [String: Any] ?? [:]
    self.listColor = Self.parseColor(list["color"]) ?? baseColor
    self.bulletColor = Self.parseColor(list["bulletColor"]) ?? Self.parseColor(list["markerColor"]) ?? baseColor.withAlphaComponent(0.7)

    let table = dict["table"] as? [String: Any] ?? [:]
    self.tableColor = Self.parseColor(table["color"]) ?? baseColor

    let hr = dict["thematicBreak"] as? [String: Any] ?? [:]
    self.hrColor = Self.parseColor(hr["color"]) ?? UIColor(white: 1, alpha: 0.22)

    let defaults: [CGFloat] = [22, 19, 17, 16, 15, 14]
    var hSizes: [CGFloat] = []
    var hColors: [UIColor] = []
    for level in 1...6 {
      let hd = dict["h\(level)"] as? [String: Any] ?? [:]
      hSizes.append(Self.cgFloat(hd["fontSize"]) ?? defaults[level - 1])
      hColors.append(Self.parseColor(hd["color"]) ?? baseColor)
    }
    self.headingSizes = hSizes
    self.headingColors = hColors
  }

  private static func cgFloat(_ val: Any?) -> CGFloat? {
    if let n = val as? NSNumber { return CGFloat(truncating: n) }
    return nil
  }

  static func parseColor(_ val: Any?) -> UIColor? {
    guard let raw = (val as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
      return nil
    }
    if raw.hasPrefix("#") {
      let hex = String(raw.dropFirst())
      guard hex.count == 6 || hex.count == 8,
            hex.unicodeScalars.allSatisfy({
              ($0.value >= 48 && $0.value <= 57) ||
              ($0.value >= 65 && $0.value <= 70) ||
              ($0.value >= 97 && $0.value <= 102)
            }),
            let v = UInt64(hex, radix: 16)
      else { return nil }
      switch hex.count {
      case 6:
        return UIColor(
          red: CGFloat((v >> 16) & 0xFF) / 255,
          green: CGFloat((v >> 8) & 0xFF) / 255,
          blue: CGFloat(v & 0xFF) / 255,
          alpha: 1
        )
      case 8:
        return UIColor(
          red: CGFloat((v >> 24) & 0xFF) / 255,
          green: CGFloat((v >> 16) & 0xFF) / 255,
          blue: CGFloat((v >> 8) & 0xFF) / 255,
          alpha: CGFloat(v & 0xFF) / 255
        )
      default:
        return nil
      }
    }
    if raw.hasPrefix("rgba(") || raw.hasPrefix("rgb(") {
      let inner = raw
        .replacingOccurrences(of: "rgba(", with: "")
        .replacingOccurrences(of: "rgb(", with: "")
        .replacingOccurrences(of: ")", with: "")
      let parts = inner.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
      if parts.count >= 3 {
        let a = parts.count >= 4 ? parts[3] : 1.0
        return UIColor(red: parts[0] / 255, green: parts[1] / 255, blue: parts[2] / 255, alpha: a)
      }
    }
    return nil
  }
}

// MARK: - GFM -> NSAttributedString Builder

private struct MarkdownAttributedBuilder {
  let theme: MarkdownTheme

  /// The text, and the key in `markdownStyle` of its last block.
  func build(markdown: String) -> (text: NSAttributedString, last: String?) {
    let normalized = markdown.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
    let lines = normalized.components(separatedBy: "\n")
    let out = NSMutableAttributedString()
    var i = 0
    var blockCount = 0
    var last: String?

    func appendNewlineIfNeeded(_ block: String) {
      last = block
      if blockCount > 0 {
        out.append(NSAttributedString(string: "\n"))
      }
      blockCount += 1
    }

    while i < lines.count {
      let line = lines[i]
      let trimmed = line.trimmingCharacters(in: .whitespaces)
      if trimmed.isEmpty {
        i += 1
        continue
      }

      // Fenced code block (streaming-safe even when unclosed)
      if trimmed.hasPrefix("```") {
        let lang = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
        var codeLines: [String] = []
        i += 1
        while i < lines.count && !lines[i].trimmingCharacters(in: .whitespaces).hasPrefix("```") {
          codeLines.append(lines[i])
          i += 1
        }
        if i < lines.count { i += 1 }
        appendNewlineIfNeeded("codeBlock")
        let para = NSMutableParagraphStyle()
        para.firstLineHeadIndent = 10
        para.headIndent = 10
        para.tailIndent = -10
        para.paragraphSpacing = theme.paragraphSpacing
        para.minimumLineHeight = theme.codeBlockFontSize * 1.4
        let header = lang.isEmpty ? "" : "\(lang)\n"
        let codeStr = header + codeLines.joined(separator: "\n")
        let attrs: [NSAttributedString.Key: Any] = [
          .font: UIFont.monospacedSystemFont(ofSize: theme.codeBlockFontSize, weight: .regular),
          .foregroundColor: theme.codeBlockColor,
          .backgroundColor: theme.codeBlockBg,
          .paragraphStyle: para,
        ]
        out.append(NSAttributedString(string: codeStr, attributes: attrs))
        continue
      }

      // Horizontal rule
      if isHorizontalRule(trimmed) {
        appendNewlineIfNeeded("thematicBreak")
        let para = NSMutableParagraphStyle()
        para.paragraphSpacing = theme.paragraphSpacing
        out.append(NSAttributedString(
          string: "────────────────────────",
          attributes: [
            .font: UIFont.systemFont(ofSize: 12),
            .foregroundColor: theme.hrColor,
            .paragraphStyle: para,
          ]
        ))
        i += 1
        continue
      }

      // Heading H1..H6
      if let (level, content) = parseHeading(trimmed) {
        appendNewlineIfNeeded("h\(level)")
        let fs = theme.headingSizes[level - 1]
        let color = theme.headingColors[level - 1]
        let para = NSMutableParagraphStyle()
        para.paragraphSpacingBefore = blockCount > 1 ? 6 : 0
        para.paragraphSpacing = 6
        para.minimumLineHeight = fs * 1.32
        let font = UIFont.systemFont(ofSize: fs, weight: .bold)
        out.append(buildInline(content, baseFont: font, baseColor: color, para: para, isBold: true, isItalic: false))
        i += 1
        continue
      }

      // GFM Table
      if line.contains("|"), i + 1 < lines.count, isTableSeparator(lines[i + 1]) {
        appendNewlineIfNeeded("table")
        let headerCells = splitTableRow(line)
        let para = NSMutableParagraphStyle()
        para.paragraphSpacing = 4
        para.minimumLineHeight = 19
        let monoBold = UIFont.monospacedSystemFont(ofSize: 13, weight: .semibold)
        let monoReg = UIFont.monospacedSystemFont(ofSize: 13, weight: .regular)
        out.append(NSAttributedString(
          string: headerCells.joined(separator: "  │  "),
          attributes: [.font: monoBold, .foregroundColor: theme.tableColor, .paragraphStyle: para]
        ))
        i += 2
        while i < lines.count {
          let rowLine = lines[i]
          if rowLine.trimmingCharacters(in: .whitespaces).isEmpty || !rowLine.contains("|") { break }
          let cells = splitTableRow(rowLine)
          out.append(NSAttributedString(
            string: "\n" + cells.joined(separator: "  │  "),
            attributes: [.font: monoReg, .foregroundColor: theme.tableColor, .paragraphStyle: para]
          ))
          i += 1
        }
        continue
      }

      // Blockquote
      if trimmed.hasPrefix(">") {
        var qLines: [String] = []
        while i < lines.count {
          let t = lines[i].trimmingCharacters(in: .whitespaces)
          guard t.hasPrefix(">") else { break }
          var rest = String(t.dropFirst())
          if rest.hasPrefix(" ") { rest = String(rest.dropFirst()) }
          qLines.append(rest)
          i += 1
        }
        appendNewlineIfNeeded("blockquote")
        let para = NSMutableParagraphStyle()
        para.firstLineHeadIndent = 14
        para.headIndent = 14
        para.paragraphSpacing = theme.paragraphSpacing
        para.minimumLineHeight = theme.lineHeight
        let font = UIFont.italicSystemFont(ofSize: theme.fontSize)
        out.append(NSAttributedString(string: "▎ ", attributes: [.font: font, .foregroundColor: theme.blockquoteColor, .paragraphStyle: para]))
        out.append(buildInline(qLines.joined(separator: "\n"), baseFont: font, baseColor: theme.blockquoteColor, para: para, isBold: false, isItalic: true))
        continue
      }

      // Unordered / Task list
      if parseBullet(line) != nil {
        while i < lines.count, let item = parseBullet(lines[i]) {
          appendNewlineIfNeeded("list")
          let indent = CGFloat(item.depth * 14)
          let para = NSMutableParagraphStyle()
          para.firstLineHeadIndent = indent
          para.headIndent = indent + 16
          para.paragraphSpacing = 4
          para.minimumLineHeight = theme.lineHeight
          let font = UIFont.systemFont(ofSize: theme.fontSize, weight: .regular)
          let marker: String
          if let checked = item.checked {
            marker = checked ? "☑ " : "☐ "
          } else {
            marker = "• "
          }
          out.append(NSAttributedString(string: marker, attributes: [.font: font, .foregroundColor: theme.bulletColor, .paragraphStyle: para]))
          out.append(buildInline(item.text, baseFont: font, baseColor: theme.listColor, para: para, isBold: false, isItalic: false))
          i += 1
        }
        continue
      }

      // Ordered list
      if parseOrdered(line) != nil {
        while i < lines.count, let item = parseOrdered(lines[i]) {
          appendNewlineIfNeeded("list")
          let indent = CGFloat(item.depth * 14)
          let para = NSMutableParagraphStyle()
          para.firstLineHeadIndent = indent
          para.headIndent = indent + 20
          para.paragraphSpacing = 4
          para.minimumLineHeight = theme.lineHeight
          let font = UIFont.systemFont(ofSize: theme.fontSize, weight: .regular)
          out.append(NSAttributedString(string: "\(item.index). ", attributes: [.font: font, .foregroundColor: theme.bulletColor, .paragraphStyle: para]))
          out.append(buildInline(item.text, baseFont: font, baseColor: theme.listColor, para: para, isBold: false, isItalic: false))
          i += 1
        }
        continue
      }

      // Paragraph
      var pLines: [String] = [line]
      i += 1
      while i < lines.count {
        let nxt = lines[i]
        let nt = nxt.trimmingCharacters(in: .whitespaces)
        if nt.isEmpty || nt.hasPrefix("```") || isHorizontalRule(nt)
          || parseHeading(nt) != nil || nt.hasPrefix(">")
          || parseBullet(nxt) != nil || parseOrdered(nxt) != nil
          || (nxt.contains("|") && i + 1 < lines.count && isTableSeparator(lines[i + 1]))
        {
          break
        }
        pLines.append(nxt)
        i += 1
      }
      appendNewlineIfNeeded("paragraph")
      let para = NSMutableParagraphStyle()
      para.paragraphSpacing = theme.paragraphSpacing
      para.minimumLineHeight = theme.lineHeight
      let font = UIFont.systemFont(ofSize: theme.fontSize, weight: .regular)
      out.append(buildInline(pLines.joined(separator: "\n"), baseFont: font, baseColor: theme.textColor, para: para, isBold: false, isItalic: false))
    }

    return (out, last)
  }

  private func fontWithTraits(size: CGFloat, bold: Bool, italic: Bool) -> UIFont {
    let base = UIFont.systemFont(ofSize: size, weight: bold ? .bold : .regular)
    if italic {
      var traits = base.fontDescriptor.symbolicTraits
      traits.insert(.traitItalic)
      if bold { traits.insert(.traitBold) }
      if let desc = base.fontDescriptor.withSymbolicTraits(traits) {
        return UIFont(descriptor: desc, size: size)
      }
      return UIFont.italicSystemFont(ofSize: size)
    }
    return base
  }

  private func buildInline(
    _ text: String,
    baseFont: UIFont,
    baseColor: UIColor,
    para: NSParagraphStyle,
    isBold: Bool,
    isItalic: Bool
  ) -> NSAttributedString {
    let out = NSMutableAttributedString()
    let chars = Array(text)
    let n = chars.count
    var i = 0
    var plain = ""

    func flushPlain() {
      if !plain.isEmpty {
        out.append(NSAttributedString(
          string: plain,
          attributes: [
            .font: baseFont,
            .foregroundColor: baseColor,
            .paragraphStyle: para,
          ]
        ))
        plain = ""
      }
    }

    func findSub(_ needle: [Character], from start: Int) -> Int? {
      let m = needle.count
      guard start + m <= n else { return nil }
      for idx in start...(n - m) {
        var matched = true
        for k in 0..<m where chars[idx + k] != needle[k] {
          matched = false
          break
        }
        if matched { return idx }
      }
      return nil
    }

    while i < n {
      let ch = chars[i]

      // Inline code: `...`
      if ch == "`", let close = findSub(["`"], from: i + 1), close > i + 1 {
        flushPlain()
        let code = String(chars[(i + 1)..<close])
        out.append(NSAttributedString(
          string: "\u{00A0}\(code)\u{00A0}",
          attributes: [
            .font: UIFont.monospacedSystemFont(ofSize: theme.codeFontSize, weight: .regular),
            .foregroundColor: theme.codeColor,
            .backgroundColor: theme.codeBg,
            .paragraphStyle: para,
          ]
        ))
        i = close + 1
        continue
      }

      // Markdown link: [label](url)
      if ch == "[", let closeB = findSub(["]"], from: i + 1), closeB > i + 1,
         closeB + 1 < n, chars[closeB + 1] == "(",
         let closeP = findSub([")"], from: closeB + 2), closeP > closeB + 2
      {
        let label = String(chars[(i + 1)..<closeB])
        let urlStr = String(chars[(closeB + 2)..<closeP]).trimmingCharacters(in: .whitespaces)
        if Self.isSafeUrl(urlStr), let url = URL(string: urlStr) {
          flushPlain()
          let inner = NSMutableAttributedString(attributedString: buildInline(label, baseFont: baseFont, baseColor: theme.linkColor, para: para, isBold: isBold, isItalic: isItalic))
          let range = NSRange(location: 0, length: inner.length)
          inner.addAttribute(.link, value: url, range: range)
          inner.addAttribute(.foregroundColor, value: theme.linkColor, range: range)
          if theme.linkUnderline {
            inner.addAttribute(.underlineStyle, value: NSUnderlineStyle.single.rawValue, range: range)
          }
          out.append(inner)
          i = closeP + 1
          continue
        }
      }

      // Bold + italic: ***...***
      if i + 2 < n, chars[i] == "*", chars[i + 1] == "*", chars[i + 2] == "*",
         let close = findSub(["*", "*", "*"], from: i + 3), close > i + 3
      {
        flushPlain()
        let inner = String(chars[(i + 3)..<close])
        let f = fontWithTraits(size: baseFont.pointSize, bold: true, italic: true)
        out.append(buildInline(inner, baseFont: f, baseColor: theme.strongColor, para: para, isBold: true, isItalic: true))
        i = close + 3
        continue
      }

      // Bold: **...** or __...__
      if i + 1 < n, (chars[i] == "*" && chars[i + 1] == "*") || (chars[i] == "_" && chars[i + 1] == "_") {
        let d = [chars[i], chars[i + 1]]
        if var close = findSub(d, from: i + 2), close > i + 2 {
          if chars[i] == "*", close + 2 < n, chars[close + 2] == "*" {
            var stars = 0
            for k in (i + 2)..<close where chars[k] == "*" { stars += 1 }
            if stars % 2 == 1 { close += 1 }
          }
          flushPlain()
          let inner = String(chars[(i + 2)..<close])
          let f = fontWithTraits(size: baseFont.pointSize, bold: true, italic: isItalic)
          out.append(buildInline(inner, baseFont: f, baseColor: theme.strongColor, para: para, isBold: true, isItalic: isItalic))
          i = close + 2
          continue
        }
      }

      // Strikethrough: ~~...~~
      if i + 1 < n, chars[i] == "~", chars[i + 1] == "~",
         let close = findSub(["~", "~"], from: i + 2), close > i + 2
      {
        flushPlain()
        let inner = String(chars[(i + 2)..<close])
        let sub = NSMutableAttributedString(attributedString: buildInline(inner, baseFont: baseFont, baseColor: theme.strikeColor, para: para, isBold: isBold, isItalic: isItalic))
        sub.addAttribute(.strikethroughStyle, value: NSUnderlineStyle.single.rawValue, range: NSRange(location: 0, length: sub.length))
        out.append(sub)
        i = close + 2
        continue
      }

      // Italic: *...*
      if ch == "*", i + 1 < n, chars[i + 1] != " ", chars[i + 1] != "*",
         let close = findSub(["*"], from: i + 1), close > i + 1, chars[close - 1] != " "
      {
        flushPlain()
        let inner = String(chars[(i + 1)..<close])
        let f = fontWithTraits(size: baseFont.pointSize, bold: isBold, italic: true)
        out.append(buildInline(inner, baseFont: f, baseColor: theme.emColor, para: para, isBold: isBold, isItalic: true))
        i = close + 1
        continue
      }

      plain.append(ch)
      i += 1
    }

    flushPlain()
    return out
  }

  static func isSafeUrl(_ url: String) -> Bool {
    let trimmed = url.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return false }
    if trimmed.unicodeScalars.contains(where: { $0.value < 0x20 || $0.value == 0x7F }) { return false }
    let lower = trimmed.lowercased()
    return lower.hasPrefix("https://") || lower.hasPrefix("http://") || lower.hasPrefix("mailto:") || lower.hasPrefix("tel:")
  }

  private func isHorizontalRule(_ trimmed: String) -> Bool {
    guard trimmed.count >= 3, let first = trimmed.first, first == "-" || first == "*" || first == "_" else {
      return false
    }
    return trimmed.allSatisfy { $0 == first }
  }

  private func parseHeading(_ trimmed: String) -> (Int, String)? {
    var level = 0
    for ch in trimmed {
      if ch == "#" { level += 1 } else { break }
    }
    guard level >= 1 && level <= 6 else { return nil }
    let idx = trimmed.index(trimmed.startIndex, offsetBy: level)
    guard idx < trimmed.endIndex, trimmed[idx] == " " else { return nil }
    return (level, String(trimmed[trimmed.index(after: idx)...]).trimmingCharacters(in: .whitespaces))
  }

  private func parseBullet(_ line: String) -> (depth: Int, checked: Bool?, text: String)? {
    var spaces = 0
    for ch in line {
      if ch == " " { spaces += 1 } else { break }
    }
    let rest = String(line.dropFirst(spaces))
    guard rest.count >= 2 else { return nil }
    let first = rest.first!
    let second = rest[rest.index(after: rest.startIndex)]
    guard (first == "-" || first == "*" || first == "+") && second == " " else { return nil }
    let body = String(rest.dropFirst(2))
    if body.hasPrefix("[x] ") || body.hasPrefix("[X] ") {
      return (spaces / 2, true, String(body.dropFirst(4)))
    }
    if body.hasPrefix("[ ] ") {
      return (spaces / 2, false, String(body.dropFirst(4)))
    }
    return (spaces / 2, nil, body)
  }

  private func parseOrdered(_ line: String) -> (depth: Int, index: Int, text: String)? {
    var spaces = 0
    for ch in line {
      if ch == " " { spaces += 1 } else { break }
    }
    let rest = String(line.dropFirst(spaces))
    guard let dot = rest.firstIndex(of: ".") else { return nil }
    let numStr = String(rest[..<dot])
    guard !numStr.isEmpty, let num = Int(numStr) else { return nil }
    let afterDot = rest.index(after: dot)
    guard afterDot < rest.endIndex, rest[afterDot] == " " else { return nil }
    return (spaces / 2, num, String(rest[rest.index(after: afterDot)...]))
  }

  private func isTableSeparator(_ line: String) -> Bool {
    let t = line.trimmingCharacters(in: .whitespaces)
    guard t.contains("|") && t.contains("---") else { return false }
    for ch in t where ch != "|" && ch != "-" && ch != ":" && ch != " " {
      return false
    }
    return true
  }

  private func splitTableRow(_ line: String) -> [String] {
    var t = line.trimmingCharacters(in: .whitespaces)
    if t.hasPrefix("|") { t.removeFirst() }
    if t.hasSuffix("|") { t.removeLast() }
    return t.split(separator: "|", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
  }
}
#endif
