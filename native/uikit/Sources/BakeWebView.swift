#if canImport(UIKit)
import UIKit
import WebKit

/// Built-in native WKWebView custom view (`customTypeId = 202`) with bidirectional
/// `window.ReactNativeWebView.postMessage(data)` <-> `onCustomEvent("message", ...)` bridge.
///
/// Payload JSON:
/// `{ "html": "...", "baseUrl": "...", "uri": "...", "backgroundColor": "#191919",
///    "javaScriptEnabled": true, "injectedJavaScript": "...", "evalJs": "...", "evalId": 1 }`
@MainActor
internal final class BakeWebView: UIView, BakeNativeCustomView {
  static let customTypeId: UInt32 = 202
  private static let handlerName = "bakeWebView"

  internal static func isAllowedUrl(_ raw: String) -> Bool {
    guard !raw.isEmpty else { return false }
    if raw.unicodeScalars.contains(where: { $0.value <= 0x1F || $0.value == 0x7F || CharacterSet.whitespacesAndNewlines.contains($0) }) {
      return false
    }
    if raw.lowercased() == "about:blank" { return true }
    guard let url = URL(string: raw), let scheme = url.scheme?.lowercased() else { return false }
    return scheme == "http" || scheme == "https"
  }

  var onCustomEvent: (@MainActor (_ event: String, _ payloadJson: String?) -> Void)?

  private var webView: WKWebView?
  private var messageProxy: MessageProxy?
  private var navProxy: NavigationProxy?
  private(set) var loadedHtml: String?
  private var lastBaseUrl: String?
  private(set) var loadedUri: String?
  private var lastEvalId: Int = -1
  private(set) var injectedJavaScript: String?
  private(set) var injectedJavaScriptBeforeContentLoaded: String?
  private(set) var jsEnabled: Bool = true

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .clear
    clipsToBounds = true
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    webView?.frame = bounds
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil, let wv = webView {
      wv.configuration.userContentController.removeScriptMessageHandler(forName: Self.handlerName)
    } else if window != nil, let wv = webView, let proxy = messageProxy {
      wv.configuration.userContentController.removeScriptMessageHandler(forName: Self.handlerName)
      wv.configuration.userContentController.add(proxy, name: Self.handlerName)
    }
  }

  private func ensureWebView() -> WKWebView {
    if let existing = webView { return existing }

    let ucc = WKUserContentController()
    let bridgeScript = """
      window.ReactNativeWebView = window.ReactNativeWebView || {
        postMessage: function(data) {
          if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.\(Self.handlerName)) {
            window.webkit.messageHandlers.\(Self.handlerName).postMessage(String(data));
          }
        }
      };
      """
    ucc.addUserScript(
      WKUserScript(source: bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: false)
    )
    let proxy = MessageProxy { [weak self] data in
      self?.emitMessage(data)
    }
    ucc.add(proxy, name: Self.handlerName)
    messageProxy = proxy

    let config = WKWebViewConfiguration()
    config.userContentController = ucc
    config.allowsInlineMediaPlayback = true

    let wv = WKWebView(frame: bounds, configuration: config)
    wv.isOpaque = false
    wv.backgroundColor = .clear
    wv.scrollView.backgroundColor = .clear
    wv.autoresizingMask = [.flexibleWidth, .flexibleHeight]

    let nav = NavigationProxy(
      onFinish: { [weak self, weak wv] url in
        guard let self else { return }
        if self.jsEnabled, let script = self.injectedJavaScript, !script.isEmpty {
          wv?.evaluateJavaScript(script, completionHandler: nil)
        }
        self.onCustomEvent?("load", self.encodeJson(["url": url]))
      },
      onFail: { [weak self] code, desc in
        guard let self else { return }
        self.onCustomEvent?("error", self.encodeJson(["code": code, "description": desc]))
      }
    )
    wv.navigationDelegate = nav
    navProxy = nav

    addSubview(wv)
    webView = wv
    return wv
  }

  func applyCustomPayload(_ payload: String) {
    guard !payload.isEmpty,
      let data = payload.data(using: .utf8),
      let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else { return }

    let wv = ensureWebView()

    let prevJsEnabled = jsEnabled
    if let enabled = obj["javaScriptEnabled"] as? Bool {
      jsEnabled = enabled
      wv.configuration.defaultWebpagePreferences.allowsContentJavaScript = enabled
    }

    if let bg = obj["backgroundColor"] as? String, let color = parseHexColor(bg) {
      backgroundColor = color
      wv.backgroundColor = color
      wv.scrollView.backgroundColor = color
    }

    if let injected = obj["injectedJavaScript"] as? String {
      injectedJavaScript = injected
    } else if obj["injectedJavaScript"] is NSNull {
      injectedJavaScript = nil
    }

    let nextBeforeLoad: String?
    if let before = obj["injectedJavaScriptBeforeContentLoaded"] as? String {
      nextBeforeLoad = before
    } else if obj["injectedJavaScriptBeforeContentLoaded"] is NSNull {
      nextBeforeLoad = nil
    } else {
      nextBeforeLoad = injectedJavaScriptBeforeContentLoaded
    }
    if nextBeforeLoad != injectedJavaScriptBeforeContentLoaded || jsEnabled != prevJsEnabled {
      injectedJavaScriptBeforeContentLoaded = nextBeforeLoad
      let ucc = wv.configuration.userContentController
      ucc.removeAllUserScripts()
      if jsEnabled {
        let bridgeScript = """
          window.ReactNativeWebView = window.ReactNativeWebView || {
            postMessage: function(data) {
              if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.\(Self.handlerName)) {
                window.webkit.messageHandlers.\(Self.handlerName).postMessage(String(data));
              }
            }
          };
          """
        ucc.addUserScript(
          WKUserScript(source: bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: false)
        )
        if let before = nextBeforeLoad, !before.isEmpty {
          ucc.addUserScript(
            WKUserScript(source: before, injectionTime: .atDocumentStart, forMainFrameOnly: false)
          )
        }
      }
    }

    let html = obj["html"] as? String
    let baseUrlStr = obj["baseUrl"] as? String
    let uri = obj["uri"] as? String

    if let html {
      if html != loadedHtml || baseUrlStr != lastBaseUrl {
        loadedHtml = html
        lastBaseUrl = baseUrlStr
        loadedUri = nil
        let baseURL = baseUrlStr.flatMap { URL(string: $0) } ?? URL(string: "https://localhost/")
        wv.loadHTMLString(html, baseURL: baseURL)
      }
    } else if let uri, !uri.isEmpty, uri != loadedUri {
      if !Self.isAllowedUrl(uri) {
        onCustomEvent?("error", encodeJson(["code": -1, "description": "Blocked disallowed WebView URL scheme"]))
      } else {
        loadedUri = uri
        loadedHtml = nil
        lastBaseUrl = nil
        if let url = URL(string: uri) {
          wv.load(URLRequest(url: url))
        }
      }
    }

    if jsEnabled, let evalJs = obj["evalJs"] as? String, !evalJs.isEmpty {
      let evalId = (obj["evalId"] as? Int) ?? (obj["evalId"] as? Double).map { Int($0) } ?? -1
      if evalId != lastEvalId {
        lastEvalId = evalId
        wv.evaluateJavaScript(evalJs, completionHandler: nil)
      }
    }
  }

  internal func emitMessage(_ data: String) {
    onCustomEvent?("message", encodeJson(["data": data]))
  }

  private func encodeJson(_ dict: [String: Any]) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: dict, options: [.withoutEscapingSlashes]),
      let str = String(data: data, encoding: .utf8)
    else {
      return "{}"
    }
    return str
  }

  private func parseHexColor(_ raw: String) -> UIColor? {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed.hasPrefix("#") else { return nil }
    let hex = String(trimmed.dropFirst())
    var val: UInt64 = 0
    guard Scanner(string: hex).scanHexInt64(&val) else { return nil }
    if hex.count == 6 {
      let r = CGFloat((val >> 16) & 0xFF) / 255.0
      let g = CGFloat((val >> 8) & 0xFF) / 255.0
      let b = CGFloat(val & 0xFF) / 255.0
      return UIColor(red: r, green: g, blue: b, alpha: 1.0)
    }
    if hex.count == 8 {
      let r = CGFloat((val >> 24) & 0xFF) / 255.0
      let g = CGFloat((val >> 16) & 0xFF) / 255.0
      let b = CGFloat((val >> 8) & 0xFF) / 255.0
      let a = CGFloat(val & 0xFF) / 255.0
      return UIColor(red: r, green: g, blue: b, alpha: a)
    }
    return nil
  }

  @MainActor
  private final class MessageProxy: NSObject, WKScriptMessageHandler {
    private let onMessage: @MainActor (String) -> Void

    init(onMessage: @escaping @MainActor (String) -> Void) {
      self.onMessage = onMessage
    }

    func userContentController(
      _ userContentController: WKUserContentController,
      didReceive message: WKScriptMessage
    ) {
      let body = (message.body as? String) ?? String(describing: message.body)
      onMessage(body)
    }
  }

  @MainActor
  private final class NavigationProxy: NSObject, WKNavigationDelegate {
    private let onFinish: @MainActor (String) -> Void
    private let onFail: @MainActor (Int, String) -> Void

    init(
      onFinish: @escaping @MainActor (String) -> Void,
      onFail: @escaping @MainActor (Int, String) -> Void
    ) {
      self.onFinish = onFinish
      self.onFail = onFail
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
      onFinish(webView.url?.absoluteString ?? "")
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
      let ns = error as NSError
      onFail(ns.code, ns.localizedDescription)
    }

    func webView(
      _ webView: WKWebView,
      didFailProvisionalNavigation navigation: WKNavigation!,
      withError error: Error
    ) {
      let ns = error as NSError
      onFail(ns.code, ns.localizedDescription)
    }
  }
}
#endif
