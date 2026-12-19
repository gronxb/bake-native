#if canImport(UIKit)
import CBakeNativeRust
import CryptoKit
import Foundation
import UIKit

extension BakeUIKitHost {
  // MARK: - View Commands & Native Modules

  func invokeViewCommandTyped(
    nodeKey: Double,
    viewName: String,
    command: String,
    args: [Any]
  ) -> ModuleCallResult {
    guard let bits = BakeViewCommandSpec.decodeNodePointerBits(nodeKey),
          let doc = docPtr else { return .sync(nil) }
    // JSI also emits event keys for view commands. Match them only against mounted views.
    let node = bake_native_doc_node_by_id(doc, UInt64(bits))
    guard let viewPtr = bake_native_node_view(node) ?? bake_native_doc_node_view(doc, bits) else {
      return .sync(nil)
    }
    let view = bakeMountedView(viewPtr)
    let spec = BakeViewCommandSpec.parse(viewName: viewName, command: command, args: args)

    if let video = view as? BakeVideoView {
      switch spec {
      case .play:
        video.play()
        return .sync(nil)
      case .pause:
        video.pause()
        return .sync(nil)
      case .seek(let secs):
        if let secs {
          video.seek(to: secs)
        }
        return .sync(nil)
      default:
        break
      }
    } else if let modal = view as? BakeModalView {
      switch spec {
      case .showModal:
        modal.showModal()
        return .sync(nil)
      case .hideOverlay:
        modal.hideOverlay()
        return .sync(nil)
      default:
        break
      }
    }
    return .error("unknown view command: \(viewName).\(command)")
  }

  func invokeModule(reqId: UInt32, module: String, method: String, args: [Any] = []) -> ModuleCallResult {
    // 1. Pluggable per-root sync modules (checked first; returning nil falls through to asyncModules if registered)
    if let syncHandler = syncModules[module] {
      do {
        if let res = try syncHandler(method, args) {
          return .sync(res)
        }
        if asyncModules[module] == nil {
          return .sync(nil)
        }
      } catch {
        return .error(error.localizedDescription)
      }
    }

    // 2. Pluggable per-root async modules
    if let asyncHandler = asyncModules[module] {
      var settled = false
      asyncHandler(method, args) { [weak self] result in
        guard !settled else { return }
        settled = true
        // A handler can complete inline. Hermes installs the promise only after we return.
        Task { @MainActor [weak self] in
          switch result {
          case .success(let value):
            self?.onSettlePromise?(reqId, true, value, nil)
          case .failure(let err):
            self?.onSettlePromise?(reqId, false, nil, err.localizedDescription)
          }
        }
      }
      return .asyncPending
    }

    // 3. Built-in first-party iOS modules (zero JSON across JSI)
    switch "\(module).\(method)" {
    case "Platform.info":
      return .sync([
        "os": "ios",
        "version": UIDevice.current.systemVersion,
        "hostProtocol": 5,
      ])
    case "Platform.getOS":
      return .sync("ios")
    case "Platform.delay":
      let ms: Double = if let num = args.first as? NSNumber, num.doubleValue.isFinite {
        max(0, num.doubleValue)
      } else {
        0
      }
      let start = CFAbsoluteTimeGetCurrent()
      DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000.0) { [weak self] in
        let elapsed = ((CFAbsoluteTimeGetCurrent() - start) * 1000.0 * 100.0).rounded() / 100.0
        self?.onSettlePromise?(reqId, true, elapsed, nil)
      }
      return .asyncPending

    case "BakeDialogs.alert":
      let message = (args.first as? String) ?? ""
      guard rootView?.window != nil, let topVC = BakeResourceLoader.topViewController(from: rootView) else {
        DispatchQueue.main.async { [weak self] in
          self?.onSettlePromise?(reqId, false, nil, "E_UNAVAILABLE: no window to present from")
        }
        return .asyncPending
      }
      let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
      alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak self] _ in
        self?.onSettlePromise?(reqId, true, nil, nil)
      })
      topVC.present(alert, animated: true)
      return .asyncPending

    case "BakeDialogs.confirm":
      let message = (args.first as? String) ?? ""
      guard rootView?.window != nil, let topVC = BakeResourceLoader.topViewController(from: rootView) else {
        DispatchQueue.main.async { [weak self] in
          self?.onSettlePromise?(reqId, false, nil, "E_UNAVAILABLE: no window to present from")
        }
        return .asyncPending
      }
      let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
      alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in
        self?.onSettlePromise?(reqId, true, false, nil)
      })
      alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak self] _ in
        self?.onSettlePromise?(reqId, true, true, nil)
      })
      topVC.present(alert, animated: true)
      return .asyncPending

    case "BakeDialogs.prompt":
      let message = (args.first as? String) ?? ""
      let defaultValue = (args.count > 1 ? args[1] as? String : nil) ?? ""
      guard rootView?.window != nil, let topVC = BakeResourceLoader.topViewController(from: rootView) else {
        DispatchQueue.main.async { [weak self] in
          self?.onSettlePromise?(reqId, false, nil, "E_UNAVAILABLE: no window to present from")
        }
        return .asyncPending
      }
      let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
      alert.addTextField { tf in
        tf.text = defaultValue
      }
      alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in
        self?.onSettlePromise?(reqId, true, nil, nil)
      })
      alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak self, weak alert] _ in
        let val = alert?.textFields?.first?.text ?? ""
        self?.onSettlePromise?(reqId, true, val, nil)
      })
      topVC.present(alert, animated: true)
      return .asyncPending

    case "BakeDialogs.showAlert":
      let raw = (args.first as? String) ?? ""
      guard rootView?.window != nil, let topVC = BakeResourceLoader.topViewController(from: rootView) else {
        DispatchQueue.main.async { [weak self] in
          self?.onSettlePromise?(reqId, false, nil, "E_UNAVAILABLE: no window to present from")
        }
        return .asyncPending
      }
      let spec = BakeAlertSpec.parse(rawJSON: raw)
      let alert = UIAlertController(
        title: spec.title,
        message: spec.message,
        preferredStyle: .alert
      )
      for button in spec.buttons {
        let style: UIAlertAction.Style = switch button.style {
        case .cancel: .cancel
        case .destructive: .destructive
        case .default: .default
        }
        alert.addAction(UIAlertAction(title: button.title, style: style) { [weak self] _ in
          self?.onSettlePromise?(reqId, true, button.index, nil)
        })
      }
      topVC.present(alert, animated: true)
      return .asyncPending

    case "Clipboard.writeText", "Clipboard.setString":
      let text = (args.first as? String) ?? ""
      UIPasteboard.general.string = text
      return .sync(nil)

    case "Clipboard.readText", "Clipboard.getString":
      return .sync(UIPasteboard.general.string ?? "")

    case "Linking.getInitialURL":
      return .sync(BakeNativeLinking.initialURL)

    case "Linking.canOpenURL":
      let urlStr = (args.first as? String) ?? ""
      guard let url = URL(string: urlStr) else { return .sync(false) }
      let canOpen = UIApplication.shared.canOpenURL(url) || BakeFetchRequest.isHttpOrHttps(url)
      return .sync(canOpen)

    case "Linking.openURL":
      let urlStr = (args.first as? String) ?? ""
      guard let url = URL(string: urlStr) else {
        return .error("invalid URL: \(urlStr)")
      }
      UIApplication.shared.open(url, options: [:]) { [weak self] ok in
        DispatchQueue.main.async {
          if ok {
            self?.onSettlePromise?(reqId, true, true, nil)
          } else {
            self?.onSettlePromise?(reqId, false, nil, "Unable to open URL: \(urlStr)")
          }
        }
      }
      return .asyncPending

    case "Linking.openSettings":
      guard let url = URL(string: UIApplication.openSettingsURLString) else {
        return .sync(false)
      }
      UIApplication.shared.open(url, options: [:]) { [weak self] ok in
        DispatchQueue.main.async {
          self?.onSettlePromise?(reqId, true, ok, nil)
        }
      }
      return .asyncPending

    case "Share.share":
      var items: [Any] = []
      if let dict = args.first as? [String: Any] {
        if let title = dict["title"] as? String, !title.isEmpty { items.append(title) }
        if let text = dict["text"] as? String, !text.isEmpty { items.append(text) }
        if let message = dict["message"] as? String, !message.isEmpty { items.append(message) }
        if let urlStr = dict["url"] as? String, let u = URL(string: urlStr) { items.append(u) }
      } else {
        for item in args {
          if let s = item as? String, !s.isEmpty {
            if let u = URL(string: s), u.scheme != nil { items.append(u) } else { items.append(s) }
          }
        }
      }
      guard !items.isEmpty else {
        return .sync(["action": "dismissed"])
      }
      guard let topVC = BakeResourceLoader.topViewController(from: rootView) else {
        return .sync(["action": "shared"])
      }
      let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
      if let pop = sheet.popoverPresentationController {
        pop.sourceView = rootView ?? topVC.view
        pop.sourceRect = CGRect(x: (rootView?.bounds.midX ?? 160), y: (rootView?.bounds.midY ?? 240), width: 1, height: 1)
      }
      sheet.completionWithItemsHandler = { [weak self] _, completed, _, err in
        DispatchQueue.main.async {
          if let err {
            self?.onSettlePromise?(reqId, false, nil, err.localizedDescription)
          } else {
            self?.onSettlePromise?(reqId, true, ["action": completed ? "shared" : "dismissed"], nil)
          }
        }
      }
      topVC.present(sheet, animated: true)
      return .asyncPending

    case "Haptics.impact":
      let styleName = (args.first as? String)?.lowercased() ?? "medium"
      let style: UIImpactFeedbackGenerator.FeedbackStyle = switch styleName {
      case "light": .light
      case "heavy": .heavy
      case "soft": .soft
      case "rigid": .rigid
      default: .medium
      }
      UIImpactFeedbackGenerator(style: style).impactOccurred()
      return .sync(nil)

    case "Haptics.selection":
      UISelectionFeedbackGenerator().selectionChanged()
      return .sync(nil)

    case "Haptics.notification":
      let kind = (args.first as? String)?.lowercased() ?? "success"
      let type: UINotificationFeedbackGenerator.FeedbackType = switch kind {
      case "warning": .warning
      case "error": .error
      default: .success
      }
      UINotificationFeedbackGenerator().notificationOccurred(type)
      return .sync(nil)

    case "Storage.set", "Storage.setItem", "Storage.setItemSync":
      if args.count >= 2, let key = args[0] as? String {
        let valJson = BakeResourceLoader.jsonString(from: args[1])
        UserDefaults.standard.set(valJson, forKey: "bn.\(key)")
      }
      return .sync(nil)

    case "Storage.get", "Storage.getItem", "Storage.getItemSync":
      let key = (args.first as? String) ?? ""
      if let raw = UserDefaults.standard.string(forKey: "bn.\(key)") {
        return .sync(BakeStorageLogic.decodeDiskValue(raw))
      }
      return .sync(nil)

    case "Storage.remove", "Storage.removeItem", "Storage.removeItemSync":
      let key = (args.first as? String) ?? ""
      UserDefaults.standard.removeObject(forKey: "bn.\(key)")
      return .sync(nil)

    case "Crypto.aesGcmEncrypt":
      guard args.count >= 3,
        let keyB64 = args[0] as? String,
        let nonceB64 = args[1] as? String,
        let plaintext = args[2] as? String,
        let keyData = Data(base64Encoded: keyB64, options: .ignoreUnknownCharacters),
        let nonceData = Data(base64Encoded: nonceB64, options: .ignoreUnknownCharacters)
      else {
        return .error("Crypto.aesGcmEncrypt requires (keyB64, nonceB64, plaintext)")
      }
      do {
        let key = SymmetricKey(data: keyData)
        let nonce = try AES.GCM.Nonce(data: nonceData)
        let sealed = try AES.GCM.seal(Data(plaintext.utf8), using: key, nonce: nonce)
        var combined = Data(capacity: sealed.ciphertext.count + sealed.tag.count)
        combined.append(sealed.ciphertext)
        combined.append(sealed.tag)
        return .sync(combined.base64EncodedString())
      } catch {
        return .error("Crypto.aesGcmEncrypt failed: \(error.localizedDescription)")
      }

    case "Crypto.aesGcmDecrypt":
      guard args.count >= 3,
        let keyB64 = args[0] as? String,
        let nonceB64 = args[1] as? String,
        let ciphertextB64 = args[2] as? String,
        let keyData = Data(base64Encoded: keyB64, options: .ignoreUnknownCharacters),
        let nonceData = Data(base64Encoded: nonceB64, options: .ignoreUnknownCharacters),
        let ctData = Data(base64Encoded: ciphertextB64, options: .ignoreUnknownCharacters),
        ctData.count >= 16
      else {
        return .error("Crypto.aesGcmDecrypt requires (keyB64, nonceB64, ciphertextB64)")
      }
      do {
        let key = SymmetricKey(data: keyData)
        let nonce = try AES.GCM.Nonce(data: nonceData)
        let splitIdx = ctData.count - 16
        let box = try AES.GCM.SealedBox(
          nonce: nonce,
          ciphertext: ctData.prefix(splitIdx),
          tag: ctData.suffix(16)
        )
        let plainData = try AES.GCM.open(box, using: key)
        let plainStr = String(decoding: plainData, as: UTF8.self)
        return .sync(plainStr)
      } catch {
        return .error("Crypto.aesGcmDecrypt failed: \(error.localizedDescription)")
      }

    case "Crypto.aesGcmEncryptAsync":
      guard args.count >= 3,
        let keyB64 = args[0] as? String,
        let nonceB64 = args[1] as? String,
        let plaintext = args[2] as? String
      else {
        return .error("Crypto.aesGcmEncryptAsync requires (keyB64, nonceB64, plaintext)")
      }
      DispatchQueue.global(qos: .userInitiated).async { [weak self] in
        do {
          guard let keyData = Data(base64Encoded: keyB64, options: .ignoreUnknownCharacters),
            let nonceData = Data(base64Encoded: nonceB64, options: .ignoreUnknownCharacters)
          else {
            throw NSError(domain: "BakeCrypto", code: 1, userInfo: [NSLocalizedDescriptionKey: "invalid base64"])
          }
          let key = SymmetricKey(data: keyData)
          let nonce = try AES.GCM.Nonce(data: nonceData)
          let sealed = try AES.GCM.seal(Data(plaintext.utf8), using: key, nonce: nonce)
          var combined = Data(capacity: sealed.ciphertext.count + sealed.tag.count)
          combined.append(sealed.ciphertext)
          combined.append(sealed.tag)
          let outB64 = combined.base64EncodedString()
          DispatchQueue.main.async { [weak self] in
            self?.onSettlePromise?(reqId, true, outB64, nil)
          }
        } catch {
          let msg = "Crypto.aesGcmEncryptAsync failed: \(error.localizedDescription)"
          DispatchQueue.main.async { [weak self] in
            self?.onSettlePromise?(reqId, false, nil, msg)
          }
        }
      }
      return .asyncPending

    case "Crypto.aesGcmDecryptAsync":
      guard args.count >= 3,
        let keyB64 = args[0] as? String,
        let nonceB64 = args[1] as? String,
        let ciphertextB64 = args[2] as? String
      else {
        return .error("Crypto.aesGcmDecryptAsync requires (keyB64, nonceB64, ciphertextB64)")
      }
      DispatchQueue.global(qos: .userInitiated).async { [weak self] in
        do {
          guard let keyData = Data(base64Encoded: keyB64, options: .ignoreUnknownCharacters),
            let nonceData = Data(base64Encoded: nonceB64, options: .ignoreUnknownCharacters),
            let ctData = Data(base64Encoded: ciphertextB64, options: .ignoreUnknownCharacters),
            ctData.count >= 16
          else {
            throw NSError(domain: "BakeCrypto", code: 2, userInfo: [NSLocalizedDescriptionKey: "invalid base64 or ciphertext"])
          }
          let key = SymmetricKey(data: keyData)
          let nonce = try AES.GCM.Nonce(data: nonceData)
          let splitIdx = ctData.count - 16
          let box = try AES.GCM.SealedBox(
            nonce: nonce,
            ciphertext: ctData.prefix(splitIdx),
            tag: ctData.suffix(16)
          )
          let plainData = try AES.GCM.open(box, using: key)
          let plainStr = String(decoding: plainData, as: UTF8.self)
          DispatchQueue.main.async { [weak self] in
            self?.onSettlePromise?(reqId, true, plainStr, nil)
          }
        } catch {
          let msg = "Crypto.aesGcmDecryptAsync failed: \(error.localizedDescription)"
          DispatchQueue.main.async { [weak self] in
            self?.onSettlePromise?(reqId, false, nil, msg)
          }
        }
      }
      return .asyncPending

    case "WebSocket.open", "WebSocket.send", "WebSocket.close", "WebSocket.cancel":
      return webSockets.invoke(method, args)

    case "HttpStream.open":
      return openHttpStream(args: args)

    case "HttpStream.abort":
      let sid = BakeHttpStreamRequest.parseAbortStreamId(args: args)
      if _prefetchStore?.abort(streamId: sid) == true {
        return .sync(true)
      }
      if let task = httpStreams.removeValue(forKey: sid) {
        task.cancel()
        return .sync(true)
      }
      return .sync(false)

    case "Keyboard.dismiss", "Keyboard.isVisible", "Keyboard.getHeight", "Keyboard.setAvoidanceMode":
      if let res = onKeyboardCommand?(method, args) {
        return .sync(res)
      }
      if method == "dismiss" {
        rootView?.window?.endEditing(true)
        rootView?.endEditing(true)
        return .sync(true)
      }
      return .sync(method == "isVisible" ? false : method == "getHeight" ? 0.0 : nil)

    default:
      return .error("unknown iOS module call: \(module).\(method)")
    }
  }
}
#endif
