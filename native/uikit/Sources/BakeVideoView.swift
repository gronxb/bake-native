#if canImport(UIKit)
import AVFoundation
import UIKit

// MARK: - BakeVideoView (AVPlayer + AVPlayerLayer)

@MainActor
final class BakeVideoView: BakeView {
  private let playerLayer = AVPlayerLayer()
  private let posterView = UIImageView()
  private let playPauseButton = UIButton(type: .system)
  private var player: AVPlayer?
  nonisolated(unsafe) private var endObserver: NSObjectProtocol?
  nonisolated(unsafe) private var statusObserver: NSKeyValueObservation?
  nonisolated(unsafe) private var timeObserver: Any?
  nonisolated(unsafe) private var timeObserverPlayer: AVPlayer?
  private var currentSrc: String = ""
  private var shouldLoop = false
  private var showControls = true
  private var naturalVideoWidth: Int = 0
  private var naturalVideoHeight: Int = 0
  private var hasEnded = false
  private var metadataEmitted = false
  var bundleDirectory: URL?
  var onNaturalSize: (@MainActor (CGFloat, CGFloat) -> Void)?
  var onMediaEvent: (@MainActor (String, [String: Any]) -> Void)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    clipsToBounds = true
    backgroundColor = .black

    playerLayer.videoGravity = .resizeAspect
    layer.addSublayer(playerLayer)

    posterView.contentMode = .scaleAspectFit
    posterView.clipsToBounds = true
    addSubview(posterView)

    var cfg = UIButton.Configuration.filled()
    cfg.baseBackgroundColor = UIColor.black.withAlphaComponent(0.55)
    cfg.baseForegroundColor = .white
    cfg.cornerStyle = .capsule
    cfg.image = UIImage(systemName: "play.fill")
    playPauseButton.configuration = cfg
    playPauseButton.addAction(UIAction { [weak self] _ in
      self?.togglePlayPause()
    }, for: .touchUpInside)
    addSubview(playPauseButton)
  }

  deinit {
    statusObserver?.invalidate()
    if let obs = timeObserver, let p = timeObserverPlayer {
      p.removeTimeObserver(obs)
    }
    if let obs = endObserver {
      NotificationCenter.default.removeObserver(obs)
    }
  }

  /// The button is a part of the video, so `pointer-events: none` holds for it too.
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    guard let hit = super.hitTest(point, with: event) else { return nil }
    return bakePassesPointerThrough && hit.isDescendant(of: playPauseButton) ? nil : hit
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    layoutVideoLayers()
  }

  override func applyFrame(_ rect: CGRect) {
    super.applyFrame(rect)
    layoutVideoLayers()
  }

  private func layoutVideoLayers() {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    playerLayer.frame = bounds
    CATransaction.commit()
    posterView.frame = bounds
    let btnSize: CGFloat = 44
    playPauseButton.frame = CGRect(
      x: (bounds.width - btnSize) * 0.5,
      y: (bounds.height - btnSize) * 0.5,
      width: btnSize,
      height: btnSize
    )
  }

  private func currentMediaState(
    pausedOverride: Bool? = nil,
    endedOverride: Bool? = nil,
    errorMessage: String? = nil
  ) -> [String: Any] {
    var ct: Double = 0
    if let p = player {
      let s = CMTimeGetSeconds(p.currentTime())
      if s.isFinite && s >= 0 { ct = s }
    }
    var dur: Double?
    if let item = player?.currentItem {
      let d = CMTimeGetSeconds(item.duration)
      if d.isFinite && d >= 0 { dur = d }
    }
    let isPaused = pausedOverride ?? ((player?.rate ?? 0) <= 0)
    let isEnded = endedOverride ?? hasEnded
    var payload: [String: Any] = [
      "currentTime": ct,
      "paused": isPaused,
      "ended": isEnded,
      "videoWidth": naturalVideoWidth,
      "videoHeight": naturalVideoHeight,
    ]
    if let dur {
      payload["duration"] = dur
    } else {
      payload["duration"] = NSNull()
    }
    if let errorMessage {
      payload["error"] = ["code": 4, "message": errorMessage]
    }
    return payload
  }

  private func emitMediaEvent(
    _ type: String,
    pausedOverride: Bool? = nil,
    endedOverride: Bool? = nil,
    errorMessage: String? = nil
  ) {
    let payload = currentMediaState(
      pausedOverride: pausedOverride,
      endedOverride: endedOverride,
      errorMessage: errorMessage
    )
    onMediaEvent?(type, payload)
  }

  func applyObjectFit(_ fit: String) {
    switch fit.lowercased() {
    case "cover":
      playerLayer.videoGravity = .resizeAspectFill
      posterView.contentMode = .scaleAspectFill
    case "fill", "stretch":
      playerLayer.videoGravity = .resize
      posterView.contentMode = .scaleToFill
    default:
      playerLayer.videoGravity = .resizeAspect
      posterView.contentMode = .scaleAspectFit
    }
  }

  func applyPayload(_ json: String) {
    guard let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }

    let src = obj["src"] as? String ?? ""
    let poster = obj["poster"] as? String ?? ""
    let muted = (obj["muted"] as? Bool) ?? false
    let loop = (obj["loop"] as? Bool) ?? false
    let autoplay = (obj["autoplay"] as? Bool) ?? false
    let controls = (obj["controls"] as? Bool) ?? true
    if let fit = obj["objectFit"] as? String, !fit.isEmpty {
      applyObjectFit(fit)
    }

    shouldLoop = loop
    showControls = controls
    playPauseButton.isHidden = !controls

    if !poster.isEmpty, let posterURL = BakeResourceLoader.resolveURL(poster, bundleDirectory: bundleDirectory) {
      if posterURL.isFileURL {
        posterView.image = UIImage(contentsOfFile: posterURL.path)
      }
    } else if poster.isEmpty {
      posterView.image = nil
    }

    if src != currentSrc {
      currentSrc = src
      teardownPlayer()
      if !src.isEmpty, let mediaURL = BakeResourceLoader.resolveURL(src, bundleDirectory: bundleDirectory) {
        let item = AVPlayerItem(url: mediaURL)
        let p = AVPlayer(playerItem: item)
        p.isMuted = muted
        player = p
        playerLayer.player = p

        statusObserver = item.observe(\.status, options: [.initial, .new]) { [weak self] observedItem, _ in
          DispatchQueue.main.async {
            MainActor.assumeIsolated {
              guard let self, self.player?.currentItem === observedItem else { return }
              switch observedItem.status {
              case .readyToPlay:
                let sz = observedItem.presentationSize
                if sz.width > 0 && sz.height > 0 {
                  self.naturalVideoWidth = Int(sz.width.rounded())
                  self.naturalVideoHeight = Int(sz.height.rounded())
                  self.onNaturalSize?(sz.width, sz.height)
                  if !self.metadataEmitted {
                    self.metadataEmitted = true
                    self.emitMediaEvent("loadedmetadata")
                  }
                } else {
                  let asset = observedItem.asset
                  Task { @MainActor [weak self] in
                    guard let self, self.player?.currentItem === observedItem else { return }
                    if let tracks = try? await asset.loadTracks(withMediaType: .video),
                       let track = tracks.first,
                       let natural = try? await track.load(.naturalSize),
                       let prefTransform = try? await track.load(.preferredTransform) {
                      let transformed = natural.applying(prefTransform)
                      let tw = abs(transformed.width)
                      let th = abs(transformed.height)
                      if tw > 0 && th > 0 {
                        self.naturalVideoWidth = Int(tw.rounded())
                        self.naturalVideoHeight = Int(th.rounded())
                        self.onNaturalSize?(tw, th)
                      }
                    }
                    if !self.metadataEmitted {
                      self.metadataEmitted = true
                      self.emitMediaEvent("loadedmetadata")
                    }
                  }
                }
              case .failed:
                let msg = observedItem.error?.localizedDescription ?? "Media playback error"
                self.emitMediaEvent("error", pausedOverride: true, errorMessage: msg)
              default:
                break
              }
            }
          }
        }

        let interval = CMTime(seconds: 0.25, preferredTimescale: 600)
        timeObserverPlayer = p
        timeObserver = p.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] _ in
          MainActor.assumeIsolated {
            guard let self, let curPlayer = self.player, curPlayer.rate > 0 else { return }
            self.emitMediaEvent("timeupdate", pausedOverride: false, endedOverride: false)
          }
        }

        endObserver = NotificationCenter.default.addObserver(
          forName: .AVPlayerItemDidPlayToEndTime,
          object: item,
          queue: .main
        ) { [weak self] _ in
          MainActor.assumeIsolated {
            guard let self else { return }
            self.emitMediaEvent("timeupdate", pausedOverride: false, endedOverride: false)
            if self.shouldLoop {
              self.hasEnded = false
              self.player?.seek(to: .zero)
              self.player?.play()
            } else {
              self.hasEnded = true
              self.updateControlGlyph(playing: false)
              self.emitMediaEvent("pause", pausedOverride: true, endedOverride: true)
              self.emitMediaEvent("ended", pausedOverride: true, endedOverride: true)
            }
          }
        }

        if autoplay {
          play()
        } else {
          updateControlGlyph(playing: false)
        }
      } else if !src.isEmpty {
        emitMediaEvent("error", pausedOverride: true, errorMessage: BakeFileAddress.refusal(of: src) ?? "Unable to resolve media URL: \(src)")
      }
    } else {
      player?.isMuted = muted
    }
  }

  func play() {
    guard let player else { return }
    if hasEnded {
      hasEnded = false
      player.seek(to: .zero)
    }
    posterView.isHidden = true
    player.play()
    updateControlGlyph(playing: true)
    emitMediaEvent("play", pausedOverride: false, endedOverride: false)
  }

  func pause() {
    player?.pause()
    updateControlGlyph(playing: false)
    emitMediaEvent("pause", pausedOverride: true)
  }

  func seek(to seconds: Double) {
    guard let player, seconds.isFinite else { return }
    hasEnded = false
    let time = CMTime(seconds: max(0, seconds), preferredTimescale: 600)
    player.seek(to: time, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          self?.emitMediaEvent("timeupdate")
        }
      }
    }
  }

  private func togglePlayPause() {
    guard let player else { return }
    if player.rate > 0 {
      pause()
    } else {
      play()
    }
  }

  private func updateControlGlyph(playing: Bool) {
    var cfg = playPauseButton.configuration ?? UIButton.Configuration.filled()
    cfg.image = UIImage(systemName: playing ? "pause.fill" : "play.fill")
    playPauseButton.configuration = cfg
    playPauseButton.alpha = playing ? 0.45 : 0.9
  }

  private func teardownPlayer() {
    statusObserver?.invalidate()
    statusObserver = nil
    if let obs = timeObserver, let p = timeObserverPlayer {
      p.removeTimeObserver(obs)
    }
    timeObserver = nil
    timeObserverPlayer = nil
    if let obs = endObserver {
      NotificationCenter.default.removeObserver(obs)
      endObserver = nil
    }
    player?.pause()
    playerLayer.player = nil
    player = nil
    naturalVideoWidth = 0
    naturalVideoHeight = 0
    hasEnded = false
    metadataEmitted = false
    posterView.isHidden = false
  }
}
#endif
