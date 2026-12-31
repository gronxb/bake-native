// Audio on iOS and macOS: AVFoundation (AVPlayer + AVAudioRecorder) using closure/timer APIs
// with zero Objective-C or NSObject delegates. Spec: Audio.native.ts next to this file; bake
// build generates AudioSpec. Copied into the app by `bake add audio` (registry/modules/audio);
// the app owns it.
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import AVFoundation
import Foundation

/// `native.Audio`: audio playback (`AVPlayer`) and microphone recording (`AVAudioRecorder`).
public final class AudioModule: AudioSpec, @unchecked Sendable {
  internal struct RecorderHandle: @unchecked Sendable {
    var currentTime: () -> TimeInterval
    var stop: () -> Void
  }

  internal typealias RecorderFactory = @Sendable (URL) throws -> RecorderHandle

  private let lock = NSLock()
  private let recorderFactory: RecorderFactory
  private var player: AVPlayer?
  private var endObserver: Any?
  private var isLooping = false
  private var volume: Float = 1.0
  private var recorder: RecorderHandle?
  private var recordingURL: URL?
  private var recordingStart: Date?
  /// How often a screen with this module closed.
  private var closes = 0

  /// The microphone is one for the whole app, so these are too: one screen at a time opens it, and
  /// only once the closing ones have let go of it.
  private static let opening = DispatchSemaphore(value: 1)
  private static let closing = DispatchGroup()
  private static let closingLimit: TimeInterval = 3

  public convenience init() {
    self.init(recorderFactory: Self.systemRecorder)
  }

  internal init(recorderFactory: @escaping RecorderFactory) {
    self.recorderFactory = recorderFactory
  }

  private static func systemRecorder(fileURL: URL) throws -> RecorderHandle {
    #if os(iOS)
    let session = AVAudioSession.sharedInstance()
    if session.recordPermission == .denied {
      throw BakeNativeModuleError(code: "E_PERMISSION", "Audio.startRecording: microphone permission denied")
    }
    do {
      try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
      try session.setActive(true)
    } catch {
      throw BakeNativeModuleError(code: "E_FAILED", "Audio.startRecording: \(error.localizedDescription)")
    }
    #endif

    let settings: [String: Any] = [
      AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
      AVSampleRateKey: 44_100.0,
      AVNumberOfChannelsKey: 1,
      AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
    ]
    do {
      let rec = try AVAudioRecorder(url: fileURL, settings: settings)
      guard rec.record() else {
        throw BakeNativeModuleError(code: "E_FAILED", "Audio.startRecording: recorder failed to start")
      }
      return RecorderHandle(currentTime: { rec.currentTime }, stop: { rec.stop() })
    } catch let error as BakeNativeModuleError {
      throw error
    } catch {
      throw BakeNativeModuleError(code: "E_FAILED", "Audio.startRecording: \(error.localizedDescription)")
    }
  }

  deinit {
    if let observer = endObserver {
      NotificationCenter.default.removeObserver(observer)
    }
    player?.pause()
    recorder?.stop()
  }

  public func load(uri: String, options: AudioPlayOptions?) async throws -> AudioStatus {
    let url = try Self.source(uri)
    if let requestedVolume = options?.volume {
      guard requestedVolume.isFinite && requestedVolume >= 0.0 && requestedVolume <= 1.0 else {
        throw BakeNativeModuleError(code: "E_ARGUMENT", "Audio.load: volume must be finite and in [0, 1]")
      }
    }
    #if os(iOS)
    let session = AVAudioSession.sharedInstance()
    try? session.setCategory(.playback, mode: .default)
    try? session.setActive(true)
    #endif

    let item = AVPlayerItem(url: url)
    let newPlayer = AVPlayer(playerItem: item)
    let currentVol = lock.withLock { Double(volume) }
    let vol = Float(options?.volume ?? currentVol)
    let loop = options?.isLooping ?? false
    newPlayer.volume = vol

    let (prevObserver, prevPlayer) = lock.withLock { () -> (Any?, AVPlayer?) in
      let oldObs = endObserver
      let oldPlayer = player
      endObserver = NotificationCenter.default.addObserver(
        forName: .AVPlayerItemDidPlayToEndTime,
        object: item,
        queue: .main
      ) { [weak self, weak newPlayer] _ in
        guard let self, let active = newPlayer else { return }
        let shouldLoop = self.lock.withLock { self.isLooping }
        if shouldLoop {
          active.seek(to: .zero)
          active.play()
        }
      }
      player = newPlayer
      volume = vol
      isLooping = loop
      return (oldObs, oldPlayer)
    }
    if let prevObserver {
      NotificationCenter.default.removeObserver(prevObserver)
    }
    prevPlayer?.pause()

    return currentStatus()
  }

  public func unload() async throws {
    let (prevObserver, active) = lock.withLock { () -> (Any?, AVPlayer?) in
      let oldObs = endObserver
      let oldPlayer = player
      endObserver = nil
      player = nil
      isLooping = false
      return (oldObs, oldPlayer)
    }
    if let prevObserver {
      NotificationCenter.default.removeObserver(prevObserver)
    }
    active?.pause()
  }

  public func play() async throws {
    let active = lock.withLock { player }
    guard let active else {
      throw BakeNativeModuleError(code: "E_FAILED", "Audio.play: no audio source is loaded")
    }
    active.play()
  }

  public func pause() async throws {
    let active = lock.withLock { player }
    active?.pause()
  }

  public func stop() async throws {
    let active = lock.withLock { player }
    active?.pause()
    if let active {
      await active.seek(to: .zero)
    }
  }

  public func seek(seconds: Double) async throws {
    guard seconds.isFinite && seconds >= 0.0 else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Audio.seek: seconds must be finite and >= 0")
    }
    let active = lock.withLock { player }
    guard let active else {
      throw BakeNativeModuleError(code: "E_FAILED", "Audio.seek: no audio source is loaded")
    }
    let target = CMTime(seconds: seconds, preferredTimescale: 1000)
    await active.seek(to: target)
  }

  public func setVolume(volume: Double) async throws {
    guard volume.isFinite && volume >= 0.0 && volume <= 1.0 else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Audio.setVolume: volume must be finite and in [0, 1]")
    }
    let next = Float(volume)
    let active = lock.withLock { () -> AVPlayer? in
      self.volume = next
      return player
    }
    active?.volume = next
  }

  public func getStatus() async throws -> AudioStatus {
    currentStatus()
  }

  public func startRecording() async throws {
    let began = lock.withLock { closes }
    try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, Error>) in
      DispatchQueue.global(qos: .userInitiated).async {
        done.resume(with: Result { try self.openRecorder(began) })
      }
    }
  }

  /// `began`: `closes` when JavaScript asked.
  private func openRecorder(_ began: Int) throws {
    let deadline = DispatchTime.now() + Self.closingLimit
    guard Self.opening.wait(timeout: deadline) == .success else { throw Self.microphoneBusy() }
    defer { Self.opening.signal() }
    guard Self.closing.wait(timeout: deadline) == .success else { throw Self.microphoneBusy() }
    // The random name makes it a new file, so deleting it can never take another one.
    let fileURL = Self.recordings()
      .appendingPathComponent("bakenative-recording-\(UUID().uuidString).m4a")
    let rec = try recorderFactory(fileURL)
    let (closed, previous) = lock.withLock { () -> (Bool, RecorderHandle?) in
      if closes != began { return (true, nil) }
      let old = recorder
      recorder = rec
      recordingURL = fileURL
      recordingStart = Date()
      return (false, old)
    }
    if closed {
      Self.discard(rec, fileURL)
      throw BakeNativeModuleError(
        code: "E_FAILED", "Audio.startRecording: the screen closed before recording started")
    }
    previous?.stop()
  }

  private static func recordings() -> URL {
    #if os(macOS)
    let folder = AppDirectories.current.temporary
    // When this fails, the recorder says why.
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    return folder
    #else
    return FileManager.default.temporaryDirectory
    #endif
  }

  private static func microphoneBusy() -> BakeNativeModuleError {
    BakeNativeModuleError(
      code: "E_FAILED", "Audio.startRecording: another screen has not let go of the microphone yet")
  }

  private static func discard(_ rec: RecorderHandle, _ file: URL) {
    rec.stop()
    try? FileManager.default.removeItem(at: file)
  }

  public func stopRecording() async throws -> AudioRecordingResult {
    let (rec, url, started) = takeRecording()
    guard let rec, let url else {
      throw BakeNativeModuleError(code: "E_FAILED", "Audio.stopRecording: no active recording")
    }
    let recTime = rec.currentTime()
    let duration = recTime > 0 ? recTime : Date().timeIntervalSince(started ?? Date())
    rec.stop()
    return AudioRecordingResult(uri: BakeFileAddress.addressOrPath(of: url.path), durationSeconds: max(0.0, duration))
  }

  /// The screen closed: frees the microphone and deletes the recording that nobody can receive.
  @MainActor public func releaseResources() {
    lock.withLock { closes += 1 }
    let (rec, url, _) = takeRecording()
    guard let rec, let url else { return }
    // A recorder can take a while to stop, and this is the main thread.
    DispatchQueue.global(qos: .userInitiated).async(group: Self.closing) { Self.discard(rec, url) }
  }

  private func takeRecording() -> (RecorderHandle?, URL?, Date?) {
    lock.withLock {
      let recording = (recorder, recordingURL, recordingStart)
      recorder = nil
      recordingURL = nil
      recordingStart = nil
      return recording
    }
  }

  public func onStatusUpdate(emit: @escaping @Sendable (AudioStatus) -> Void) throws -> BakeNativeSubscription {
    let queue = DispatchQueue(label: "bakenative.audio.status", qos: .utility)
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now(), repeating: .milliseconds(250))
    timer.setEventHandler { [weak self] in
      guard let self else { return }
      emit(self.currentStatus())
    }
    timer.resume()
    return BakeNativeSubscription {
      timer.cancel()
    }
  }

  private func currentStatus() -> AudioStatus {
    lock.lock()
    let active = player
    let vol = Double(volume)
    let loop = isLooping
    lock.unlock()

    guard let active else {
      return AudioStatus(
        isLoaded: false,
        isPlaying: false,
        positionSeconds: 0,
        durationSeconds: 0,
        volume: vol,
        isLooping: loop
      )
    }
    let pos = active.currentTime().seconds
    let dur = active.currentItem?.duration.seconds ?? 0
    return AudioStatus(
      isLoaded: true,
      isPlaying: active.timeControlStatus == .playing || active.rate > 0,
      positionSeconds: pos.isFinite ? max(0, pos) : 0,
      durationSeconds: dur.isFinite ? max(0, dur) : 0,
      volume: Double(active.volume),
      isLooping: loop
    )
  }

  static func source(_ uri: String) throws -> URL {
    // Before the trim: the reader refuses a space at the end instead of reading another file.
    if BakeFileAddress.isAddress(uri) {
      do {
        return BakeFileAddress.url(of: try BakeFileAddress.path(of: uri))
      } catch {
        throw BakeNativeModuleError(code: "E_ARGUMENT", "Audio.load: \(error.localizedDescription): \"\(uri)\"")
      }
    }
    let trimmed = uri.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.hasPrefix("/") { return BakeFileAddress.url(of: trimmed) }
    guard trimmed.rangeOfCharacter(from: .whitespacesAndNewlines) == nil,
          let url = URL(string: trimmed),
          let scheme = url.scheme, !scheme.isEmpty else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Audio.load: invalid URI \"\(uri)\"")
    }
    return url
  }
}
