import BakeNativeKit
import Darwin
import QuartzCore
import UIKit

private func physFootprintMb() -> Double {
  var info = task_vm_info_data_t()
  var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.size)
  let kr = withUnsafeMutablePointer(to: &info) { ptr in
    ptr.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
      task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
    }
  }
  guard kr == KERN_SUCCESS else { return -1 }
  return Double(info.phys_footprint) / (1024.0 * 1024.0)
}

/// Whole-process CPU time (user + system, live + terminated threads) in milliseconds.
private func processCpuMs() -> Double {
  var totalMs: Double = 0
  var basic = mach_task_basic_info_data_t()
  var basicCount = mach_msg_type_number_t(MemoryLayout<mach_task_basic_info_data_t>.size / MemoryLayout<integer_t>.size)
  let krBasic = withUnsafeMutablePointer(to: &basic) { ptr in
    ptr.withMemoryRebound(to: integer_t.self, capacity: Int(basicCount)) {
      task_info(mach_task_self_, task_flavor_t(MACH_TASK_BASIC_INFO), $0, &basicCount)
    }
  }
  if krBasic == KERN_SUCCESS {
    totalMs += Double(basic.user_time.seconds) * 1000.0 + Double(basic.user_time.microseconds) / 1000.0
    totalMs += Double(basic.system_time.seconds) * 1000.0 + Double(basic.system_time.microseconds) / 1000.0
  }
  var live = task_thread_times_info_data_t()
  var liveCount = mach_msg_type_number_t(MemoryLayout<task_thread_times_info_data_t>.size / MemoryLayout<integer_t>.size)
  let krLive = withUnsafeMutablePointer(to: &live) { ptr in
    ptr.withMemoryRebound(to: integer_t.self, capacity: Int(liveCount)) {
      task_info(mach_task_self_, task_flavor_t(TASK_THREAD_TIMES_INFO), $0, &liveCount)
    }
  }
  if krLive == KERN_SUCCESS {
    totalMs += Double(live.user_time.seconds) * 1000.0 + Double(live.user_time.microseconds) / 1000.0
    totalMs += Double(live.system_time.seconds) * 1000.0 + Double(live.system_time.microseconds) / 1000.0
  }
  return totalMs
}

private func launchArg(_ key: String) -> String? {
  let args = ProcessInfo.processInfo.arguments
  guard let idx = args.firstIndex(of: key), idx + 1 < args.count else { return nil }
  return args[idx + 1]
}

/// Exact elapsed wall-clock milliseconds since XNU kernel process birth (`kp_proc.p_starttime`).
private func processAgeMs() -> Double {
  var kinfo = kinfo_proc()
  var size = MemoryLayout<kinfo_proc>.stride
  var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
  let res = mib.withUnsafeMutableBufferPointer { ptr in
    sysctl(ptr.baseAddress, u_int(ptr.count), &kinfo, &size, nil, 0)
  }
  guard res == 0 else { return -1 }
  let startTv = kinfo.kp_proc.p_starttime
  var nowTv = timeval()
  gettimeofday(&nowTv, nil)
  let startSec = Double(startTv.tv_sec) + Double(startTv.tv_usec) / 1_000_000.0
  let nowSec = Double(nowTv.tv_sec) + Double(nowTv.tv_usec) / 1_000_000.0
  return (nowSec - startSec) * 1000.0
}

@MainActor
private final class BenchTraceRecorder {
  private var events: [[String: Any]] = []
  private var emitted = false

  init() {
    recordInstant(name: "process_start", cat: "lifecycle", tsMs: 0, tid: 1)
  }

  func recordInstant(
    name: String,
    cat: String,
    tsMs: Double,
    tid: Int = 1,
    args: [String: Any]? = nil
  ) {
    var ev: [String: Any] = [
      "name": name,
      "cat": cat,
      "ph": "i",
      "tsUs": max(0, Int64((tsMs * 1000.0).rounded())),
      "tid": tid,
    ]
    if let args, !args.isEmpty {
      ev["args"] = args
    }
    events.append(ev)
  }

  func recordSpan(
    name: String,
    cat: String,
    startMs: Double,
    durMs: Double,
    tid: Int = 1,
    args: [String: Any]? = nil
  ) {
    var ev: [String: Any] = [
      "name": name,
      "cat": cat,
      "ph": "X",
      "tsUs": max(0, Int64((startMs * 1000.0).rounded())),
      "durUs": max(0, Int64((durMs * 1000.0).rounded())),
      "tid": tid,
    ]
    if let args, !args.isEmpty {
      ev["args"] = args
    }
    events.append(ev)
  }

  func emitOnce() {
    guard !emitted else { return }
    emitted = true
    let payload: [String: Any] = ["events": events]
    if let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
       let json = String(data: data, encoding: .utf8)
    {
      print("BAKE_IOS_TRACE \(json)")
      fflush(stdout)
    }
  }
}

@MainActor
private final class ColdStartProbe {
  private let label: String
  private let mode: String
  private let kind: String // "balls" | "norrow" | "coinlist"
  private let didLoadMs: Double
  private let onReady: ((Double, Double, Int, Int, Int, Double) -> Void)?
  private var timer: Timer?
  private var windowProvider: (() -> UIWindow?)?
  private var fired = false

  init(
    label: String,
    mode: String,
    kind: String,
    didLoadMs: Double,
    onReady: ((Double, Double, Int, Int, Int, Double) -> Void)? = nil
  ) {
    self.label = label
    self.mode = mode
    self.kind = kind
    self.didLoadMs = didLoadMs
    self.onReady = onReady
  }

  func start(windowProvider: @escaping () -> UIWindow?) {
    self.windowProvider = windowProvider
    if checkWindow(windowProvider()) { return }
    self.timer = Timer.scheduledTimer(withTimeInterval: 0.001, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.poll()
      }
    }
  }

  private func poll() {
    if checkWindow(windowProvider?()) {
      timer?.invalidate()
      timer = nil
    }
  }

  @discardableResult
  func checkWindow(_ window: UIWindow?) -> Bool {
    guard !fired, let window, !window.isHidden, window.bounds.height >= 200 else { return false }
    let (matched, total, loadedImages) = Self.countContent(in: window, kind: kind)
    let ready: Bool
    if kind == "balls" {
      ready = matched >= 100
    } else if kind == "norrow" {
      ready = total >= 40 && loadedImages >= 4
    } else if kind == "large20" {
      ready = Self.containsVisibleText("Catalog 20", in: window)
        && Self.containsVisibleText("Count: 0", in: window)
        && Self.containsVisibleText("Increment", in: window)
    } else {
      ready = matched >= 30
    }
    guard ready else { return false }
    fired = true
    timer?.invalidate()
    timer = nil
    let laidOutMs = processAgeMs()
    CATransaction.flush()
    let committedMs = processAgeMs()
    let memMb = physFootprintMb()
    print(
      "BAKE_IOS_COLD label=\(label) mode=\(mode) didLoadMs=\(String(format: "%.2f", didLoadMs)) " +
      "firstLaidOutMs=\(String(format: "%.2f", laidOutMs)) " +
      "firstCommittedMs=\(String(format: "%.2f", committedMs)) " +
      "matchedViews=\(matched) totalViews=\(total) loadedImages=\(loadedImages) memMb=\(String(format: "%.2f", memMb))"
    )
    fflush(stdout)
    onReady?(laidOutMs, committedMs, matched, total, loadedImages, memMb)
    return true
  }

  private static func countVisibleDescendants(in view: UIView) -> Int {
    var count = 0
    for sub in view.subviews {
      if sub.isHidden || sub.alpha <= 0.01 { continue }
      let b = sub.bounds
      if b.width >= 4 && b.height >= 4 {
        count += 1
      }
      count += countVisibleDescendants(in: sub)
    }
    return count
  }

  private static func countContent(in root: UIView, kind: String) -> (matched: Int, total: Int, loadedImages: Int) {
    var total = 0
    var circles = 0
    var maxScrollChildren = 0
    var loadedImages = 0
    func walk(_ v: UIView) {
      if v.isHidden || v.alpha <= 0.01 { return }
      let b = v.bounds
      if b.width > 0 && b.height > 0 {
        total += 1
        if let iv = v as? UIImageView, iv.image != nil, b.width >= 40, b.height >= 40 {
          loadedImages += 1
        }
        if kind == "balls" {
          if b.width >= 10 && b.width <= 40 && b.height >= 10 && b.height <= 40 {
            circles += 1
          }
        } else if kind == "coinlist", let sv = v as? UIScrollView, b.height >= 200 {
          let c = countVisibleDescendants(in: sv)
          if c > maxScrollChildren { maxScrollChildren = c }
        }
      }
      for sub in v.subviews {
        walk(sub)
      }
    }
    walk(root)
    let matched = kind == "balls" ? circles : (kind == "norrow" ? loadedImages : (kind == "large20" ? total : maxScrollChildren))
    return (matched, total, loadedImages)
  }

  private static func containsVisibleText(_ needle: String, in root: UIView) -> Bool {
    if root.isHidden || root.alpha <= 0.01 { return false }
    if let lbl = root as? UILabel, let t = lbl.text, t.localizedCaseInsensitiveContains(needle) { return true }
    if let tv = root as? UITextView, let t = tv.text, t.localizedCaseInsensitiveContains(needle) { return true }
    if let acc = root.accessibilityLabel, acc.localizedCaseInsensitiveContains(needle) { return true }
    for sub in root.subviews {
      if containsVisibleText(needle, in: sub) { return true }
    }
    return false
  }
}

@MainActor
private final class DisplayProbe {
  private var link: CADisplayLink?
  private var targetObj: DisplayLinkTarget?
  private var durationsMs: [Double] = []
  private var lastTs: CFTimeInterval = 0
  private var startWall: CFAbsoluteTime = 0
  private var startCpuMs: Double = 0
  private var durationSec: Double = 10.0
  private var onFinish: ((Double, Double, Double, Double, Double, Int, Double, Double, Int) -> Void)?

  private final class DisplayLinkTarget: NSObject {
    let cb: @MainActor (CADisplayLink) -> Void
    init(_ cb: @escaping @MainActor (CADisplayLink) -> Void) { self.cb = cb }
    @objc @MainActor func tick(_ link: CADisplayLink) { cb(link) }
  }

  func start(
    durationSec: Double,
    onFinish: @escaping (Double, Double, Double, Double, Double, Int, Double, Double, Int) -> Void
  ) {
    self.durationSec = durationSec
    self.onFinish = onFinish
    self.durationsMs.removeAll(keepingCapacity: true)
    self.lastTs = 0
    self.startWall = CFAbsoluteTimeGetCurrent()
    self.startCpuMs = processCpuMs()
    let t = DisplayLinkTarget { [weak self] dl in
      self?.onTick(dl)
    }
    self.targetObj = t
    let dl = CADisplayLink(target: t, selector: #selector(DisplayLinkTarget.tick(_:)))
    dl.add(to: .main, forMode: .common)
    self.link = dl
  }

  private func onTick(_ dl: CADisplayLink) {
    let ts = dl.timestamp
    if lastTs > 0 {
      durationsMs.append((ts - lastTs) * 1000.0)
    }
    lastTs = ts
    let elapsed = CFAbsoluteTimeGetCurrent() - startWall
    if elapsed >= durationSec {
      link?.invalidate()
      link = nil
      targetObj = nil
      let cpuDelta = processCpuMs() - startCpuMs
      let cpuMsPerSec = elapsed > 0 ? cpuDelta / elapsed : 0
      let sorted = durationsMs.sorted()
      let n = sorted.count
      let fps = elapsed > 0 ? Double(n) / elapsed : 0
      let p50 = n > 0 ? sorted[n / 2] : 0
      let p95 = n > 0 ? sorted[min(n - 1, Int(Double(n) * 0.95))] : 0
      let p99 = n > 0 ? sorted[min(n - 1, Int(Double(n) * 0.99))] : 0
      let late25 = sorted.filter { $0 > 25.0 }.count
      let memMb = physFootprintMb()
      onFinish?(fps, p50, p95, p99, cpuMsPerSec, late25, memMb, elapsed, n)
    }
  }
}

@MainActor
private final class BenchController: UIViewController {
  private let root = BakeNativeRootView()
  private let trace = BenchTraceRecorder()
  private let didFinishLaunchingMs: Double
  private var tLaunch: CFAbsoluteTime = 0
  private var tFirstLayout: CFAbsoluteTime = 0
  private var memBeforeHermesMb: Double = 0
  private var quoteSamples: [String] = []
  private var benchDone = false
  private var coldReady = false
  private var isHydrated = false
  private var hydratedProcessMs: Double = 0
  private var bakedLoadStartMs: Double = 0
  private var scrollTimer: Timer?
  private var interactionTimer: Timer?
  private var displayProbe: DisplayProbe?
  private var coldProbe: ColdStartProbe?
  private var isLightBg = false
  private let benchMode: String = launchArg("-BenchMode") ?? "coinlist"
  private let benchCount: Int? = launchArg("-BenchCount").flatMap(Int.init)
  private let benchTapDelayMs: Double = launchArg("-BenchTapDelayMs").flatMap(Double.init) ?? 0
  private let benchLabel: String = launchArg("-BenchLabel") ?? "default"

  init(didFinishLaunchingMs: Double) {
    self.didFinishLaunchingMs = didFinishLaunchingMs
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func viewDidLoad() {
    super.viewDidLoad()
    tLaunch = CFAbsoluteTimeGetCurrent()
    trace.recordSpan(name: "native_init", cat: "lifecycle", startMs: 0, durMs: didFinishLaunchingMs, tid: 1)
    let coldKind = (benchMode == "balls" || benchMode == "cold-balls")
      ? "balls"
      : (benchMode == "large20"
        ? "large20"
        : ((benchMode == "cold-norrow" || benchMode == "first-interaction") ? "norrow" : "coinlist"))
    let cProbe = ColdStartProbe(
      label: benchLabel,
      mode: benchMode,
      kind: coldKind,
      didLoadMs: didFinishLaunchingMs
    ) { [weak self] laidOutMs, committedMs, matched, total, imgs, memMb in
      guard let self else { return }
      self.coldReady = true
      self.trace.recordInstant(name: "first_layout", cat: "render", tsMs: laidOutMs, tid: 1)
      self.trace.recordInstant(
        name: "first_content",
        cat: "render",
        tsMs: committedMs,
        tid: 1,
        args: [
          "matchedViews": matched,
          "totalViews": total,
          "loadedImages": imgs,
          "didLoadMs": self.didFinishLaunchingMs,
          "memAtFirstMb": memMb,
        ]
      )
      if self.benchMode == "first-interaction" || self.benchMode == "large20" {
        self.startFirstInteractionProbe(firstContentMs: committedMs)
      } else if self.benchMode.hasPrefix("cold-"), self.isHydrated {
        self.trace.emitOnce()
      }
    }
    self.coldProbe = cProbe
    cProbe.start { [weak self] in self?.view.window }
    let isLightMode =
      benchMode == "cold-norrow" || benchMode == "coinlist" || benchMode == "first-interaction" || benchMode == "large20"
    isLightBg = isLightMode
    overrideUserInterfaceStyle = isLightMode ? .light : .dark
    view.backgroundColor = isLightMode ? .white : UIColor(red: 11/255, green: 14/255, blue: 16/255, alpha: 1)
    let mode = benchMode
    let screenBounds = UIScreen.main.bounds
    let topInset: CGFloat = 47
    let bottomInset: CGFloat = mode == "balls" ? 34 : 0
    root.frame = CGRect(
      x: 0,
      y: topInset,
      width: max(320, screenBounds.width),
      height: max(400, screenBounds.height - topInset - bottomInset)
    )
    root.translatesAutoresizingMaskIntoConstraints = true
    view.addSubview(root)

    let baseResURL = Bundle.main.resourceURL?.appendingPathComponent("BenchAssets")
    let resURL: URL? = if let sub = launchArg("-BenchBundle"), !sub.isEmpty {
      baseResURL?.appendingPathComponent(sub)
    } else {
      baseResURL
    }
    guard let resURL else {
      fputs("BAKE_IOS_ERROR missing BenchAssets\n", stderr)
      fflush(stderr)
      return
    }
    let hbcURL = resURL.appendingPathComponent("app.hbc")
    let jsURL = resURL.appendingPathComponent("app.js")
    guard FileManager.default.fileExists(atPath: hbcURL.path)
      || FileManager.default.fileExists(atPath: jsURL.path) else {
      fputs("BAKE_IOS_ERROR missing app.hbc/app.js\n", stderr)
      fflush(stderr)
      return
    }

    root.onJsLog = { [weak self] _, msg in
      if msg.hasPrefix("quoteTick=") || msg.hasPrefix("BAKE_BALLS_") {
        self?.quoteSamples.append(msg)
      }
    }
    root.onHydrated = { [weak self] metrics in
      guard let self else { return }
      let memAfterMb = physFootprintMb()
      let hydratedMs = (CFAbsoluteTimeGetCurrent() - self.tLaunch) * 1000.0
      let processHydratedMs = processAgeMs()
      self.isHydrated = true
      self.hydratedProcessMs = processHydratedMs
      let jsStartMs = max(0, processHydratedMs - metrics.hermesCreateMs - metrics.evalMs)
      if metrics.firstCommitMs > 0 {
        self.trace.recordSpan(
          name: "snapshot_decode_commit",
          cat: "baked",
          startMs: self.bakedLoadStartMs,
          durMs: metrics.firstCommitMs,
          tid: 1,
          args: [
            "bakedLoaded": metrics.bakedLoaded,
            "viewsBeforeHermes": metrics.viewsBeforeHermes,
          ]
        )
      }
      self.trace.recordSpan(name: "hermes_init", cat: "hermes", startMs: jsStartMs, durMs: metrics.hermesCreateMs, tid: 2)
      self.trace.recordSpan(name: "boot_eval", cat: "hermes", startMs: jsStartMs + metrics.hermesCreateMs, durMs: metrics.evalMs, tid: 2)
      self.trace.recordInstant(
        name: "js_ready",
        cat: "hermes",
        tsMs: processHydratedMs,
        tid: 2,
        args: [
          "viewsCreatedOnAdopt": metrics.viewsCreatedOnAdopt,
          "adoptedNodes": metrics.adoptedNodes,
          "viewsBeforeHermes": metrics.viewsBeforeHermes,
          "firstCommitMs": metrics.firstCommitMs,
          "memBeforeHermesMb": self.memBeforeHermesMb,
          "memAfterHydrateMb": memAfterMb,
        ]
      )
      print(
        "BAKE_IOS_HYDRATED label=\(self.benchLabel) mode=\(self.benchMode) baked=\(metrics.bakedLoaded) " +
        "viewsBeforeHermes=\(metrics.viewsBeforeHermes) " +
        "viewsCreatedOnAdopt=\(metrics.viewsCreatedOnAdopt) adoptedNodes=\(metrics.adoptedNodes) " +
        "firstCommitMs=\(String(format: "%.3f", metrics.firstCommitMs)) " +
        "hermesCreateMs=\(String(format: "%.3f", metrics.hermesCreateMs)) " +
        "evalMs=\(String(format: "%.3f", metrics.evalMs)) " +
        "totalHydratedMs=\(String(format: "%.3f", hydratedMs)) " +
        "processHydratedMs=\(String(format: "%.2f", processHydratedMs)) " +
        "memBeforeHermesMb=\(String(format: "%.2f", self.memBeforeHermesMb)) " +
        "memAfterHydrateMb=\(String(format: "%.2f", memAfterMb))"
      )
      fflush(stdout)
      if self.benchMode == "first-interaction" || self.benchMode == "large20" {
        self.coldProbe?.checkWindow(self.view.window)
      } else if self.benchMode.hasPrefix("cold-") {
        self.coldProbe?.checkWindow(self.view.window)
        if self.coldReady {
          self.trace.emitOnce()
        }
      } else if self.benchMode == "balls" {
        self.runBallsBenchmark()
      } else {
        self.runScrollBenchmark()
      }
    }

    let sz: CGSize = if benchMode == "balls" {
      CGSize(width: view.bounds.size.width > 0 ? view.bounds.size.width : 390,
             height: view.bounds.size.height > 0 ? max(400, view.bounds.size.height - 81) : 763)
    } else {
      CGSize(width: view.bounds.size.width > 0 ? view.bounds.size.width : 390,
             height: view.bounds.size.height > 0 ? max(400, view.bounds.size.height - 47) : 797)
    }
    if let count = benchCount, count > 0 {
      root.initialProps = ["ballCount": count]
    }
    root.isAppRoot = true
    bakedLoadStartMs = processAgeMs()
    root.loadBundle(at: resURL, initialSize: sz, deferHermes: true)
    if let firstBg = root.subviews.first?.backgroundColor, firstBg != .clear {
      view.backgroundColor = firstBg
      var lum: CGFloat = 0
      if firstBg.getWhite(&lum, alpha: nil) {
        isLightBg = lum > 0.5
        overrideUserInterfaceStyle = isLightBg ? .light : .dark
        setNeedsStatusBarAppearanceUpdate()
      }
    }
    memBeforeHermesMb = physFootprintMb()
  }

  private func syncRootFrameToSafeArea() {
    let b = view.bounds
    guard b.width > 0 && b.height > 0 else { return }
    let top = view.safeAreaInsets.top > 0 ? view.safeAreaInsets.top : 47
    let bottom: CGFloat = benchMode == "balls"
      ? (view.safeAreaInsets.bottom > 0 ? view.safeAreaInsets.bottom : 34)
      : 0
    let target = CGRect(x: 0, y: top, width: b.width, height: max(400, b.height - top - bottom))
    if abs(root.frame.origin.y - target.origin.y) > 0.5
      || abs(root.frame.width - target.width) > 0.5
      || abs(root.frame.height - target.height) > 0.5
    {
      root.frame = target
    }
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    syncRootFrameToSafeArea()
  }

  func onWindowAttached(_ win: UIWindow) {
    syncRootFrameToSafeArea()
    coldProbe?.checkWindow(win)
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    coldProbe?.checkWindow(view.window)
    if tFirstLayout == 0 {
      tFirstLayout = CFAbsoluteTimeGetCurrent()
      let firstAppearMs = (tFirstLayout - tLaunch) * 1000.0
      print("BAKE_IOS_FIRST_APPEAR label=\(benchLabel) ms=\(String(format: "%.3f", firstAppearMs)) processAgeMs=\(String(format: "%.2f", processAgeMs()))")
      fflush(stdout)
    }
  }

  private func findScrollable(in v: UIView) -> UIScrollView? {
    if let l = v as? BakeCollectionList { return l }
    var fallback: UIScrollView?
    for sub in v.subviews {
      if let found = findScrollable(in: sub) {
        if found is BakeCollectionList { return found }
        if fallback == nil { fallback = found }
      }
    }
    if let fallback { return fallback }
    if let s = v as? UIScrollView { return s }
    return nil
  }

  private func findRateText(in v: UIView) -> String? {
    if let lbl = v as? UILabel, let t = lbl.text, t.contains("rAF") { return t }
    if let tv = v as? UITextView, let t = tv.text, t.contains("rAF") { return t }
    if let acc = v.accessibilityLabel, acc.contains("rAF") { return acc }
    if let sublayers = v.layer.sublayers {
      for layer in sublayers {
        if let tl = layer as? CATextLayer {
          if let s = tl.string as? String, s.contains("rAF") { return s }
          if let s = (tl.string as? NSAttributedString)?.string, s.contains("rAF") { return s }
        }
      }
    }
    for sub in v.subviews {
      if let found = findRateText(in: sub) { return found }
    }
    return nil
  }

  private func snapshotBallPositions(in root: UIView) -> [ObjectIdentifier: (Double, Double)] {
    var out: [ObjectIdentifier: (Double, Double)] = [:]
    func walk(_ v: UIView) {
      if v.isHidden || v.alpha <= 0.01 { return }
      let b = v.bounds
      if v.subviews.isEmpty
        && b.width >= 10 && b.width <= 40
        && b.height >= 10 && b.height <= 40
        && abs(b.width - b.height) <= 1.0
        && (v.layer.cornerRadius >= min(b.width, b.height) * 0.35 || v.layer.mask != nil)
      {
        let p = v.layer.convert(CGPoint(x: b.midX, y: b.midY), to: root.layer)
        out[ObjectIdentifier(v)] = (Double(p.x), Double(p.y))
      }
      for sub in v.subviews {
        walk(sub)
      }
    }
    walk(root)
    return out
  }

  private func runBallsBenchmark() {
    guard !benchDone else { return }
    benchDone = true
    // 2.0s warm-up, then 8.0s steady-state Mach CPU + phys_footprint + CADisplayLink + ball render/motion verification
    DispatchQueue.main.asyncAfter(deadline: .now() + 2.0) { [weak self] in
      guard let self else { return }
      let startBalls = self.snapshotBallPositions(in: self.root)
      var movedIds = Set<ObjectIdentifier>()
      DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { [weak self] in
        guard let self else { return }
        let midBalls = self.snapshotBallPositions(in: self.root)
        for (id, pos) in startBalls {
          if let mid = midBalls[id], hypot(mid.0 - pos.0, mid.1 - pos.1) > 0.5 {
            movedIds.insert(id)
          }
        }
      }
      let probe = DisplayProbe()
      self.displayProbe = probe
      let ballsStartMs = processAgeMs()
      probe.start(durationSec: 8.0) { [weak self] fps, p50, p95, p99, cpuMsPerSec, late25, memMb, elapsed, frames in
        guard let self else { return }
        let endBalls = self.snapshotBallPositions(in: self.root)
        for (id, pos) in startBalls {
          if let end = endBalls[id], hypot(end.0 - pos.0, end.1 - pos.1) > 0.5 {
            movedIds.insert(id)
          }
        }
        let renderedBalls = endBalls.count
        let movedBalls = movedIds.count
        let rateLabel = (self.findRateText(in: self.root) ?? "?").replacingOccurrences(of: "\n", with: " ")
        let thermalState = ProcessInfo.processInfo.thermalState.rawValue
        self.trace.recordSpan(
          name: "balls_window",
          cat: "window",
          startMs: ballsStartMs,
          durMs: elapsed * 1000.0,
          tid: 3,
          args: [
            "frames": frames,
            "fps": fps,
            "p50Ms": p50,
            "p95Ms": p95,
            "p99Ms": p99,
            "drops25": late25,
            "cpuMsPerSec": cpuMsPerSec,
            "memEndMb": memMb,
            "renderedBalls": renderedBalls,
            "movedBalls": movedBalls,
            "thermalState": thermalState,
            "rateText": rateLabel,
          ]
        )
        print(
          "BAKE_IOS_BALLS label=\(self.benchLabel) frames=\(frames) elapsedS=\(String(format: "%.2f", elapsed)) " +
          "fps=\(String(format: "%.2f", fps)) p50Ms=\(String(format: "%.2f", p50)) " +
          "p95Ms=\(String(format: "%.2f", p95)) p99Ms=\(String(format: "%.2f", p99)) " +
          "late25=\(late25) cpuMsPerSec=\(String(format: "%.2f", cpuMsPerSec)) " +
          "memEndMb=\(String(format: "%.2f", memMb)) renderedBalls=\(renderedBalls) movedBalls=\(movedBalls) " +
          "thermalState=\(thermalState) rateText=\(rateLabel) jsLogs=\(self.quoteSamples.suffix(3).joined(separator: ";"))"
        )
        fflush(stdout)
        self.trace.emitOnce()
      }
    }
  }

  /// Prints how many layers and masks the page has, in all and in each visible row. A mask is counted as a mask, not as
  /// a layer. It runs outside the timed part.
  private func printLayers(_ at: String, in list: UIScrollView) {
    func count(_ layer: CALayer) -> (layers: Int, masks: Int) {
      var n = (layers: 1, masks: layer.mask == nil ? 0 : 1)
      for child in layer.sublayers ?? [] {
        let more = count(child)
        n = (n.layers + more.layers, n.masks + more.masks)
      }
      return n
    }
    let all = count(root.layer)
    let rows = ((list as? UICollectionView)?.visibleCells ?? []).map { count($0.layer) }
    let layers = rows.map { $0.layers }, masks = rows.map { $0.masks }
    print(
      "GATE_LAYERS label=\(benchLabel) at=\(at) layers=\(all.layers) masks=\(all.masks) rows=\(rows.count) " +
      "rowLayers=\(layers.min() ?? -1)-\(layers.max() ?? -1) rowMasks=\(masks.min() ?? -1)-\(masks.max() ?? -1)"
    )
  }

  private func runScrollBenchmark() {
    guard !benchDone else { return }
    benchDone = true
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
      guard let self, let list = self.findScrollable(in: self.root) else {
        print("BAKE_IOS_SCROLL_ERR label=\(self?.benchLabel ?? "") scrollable not found")
        fflush(stdout)
        return
      }
      // Sweep smoothly down then pause then smoothly back up (480 frames @ 60fps = 8s)
      // Measure Mach whole-process CPU + CADisplayLink cadence concurrently!
      var frameDurationsMs: [Double] = []
      var step = 0
      let totalSteps = 480
      let contentH = max(list.contentSize.height, list.subviews.map { $0.frame.maxY }.max() ?? 0)
      if contentH > list.contentSize.height {
        list.contentSize = CGSize(width: list.bounds.width, height: contentH)
      }
      let maxY = min(max(0, list.contentSize.height - list.bounds.height), 9600.0)
      self.printLayers("before", in: list)
      var lastTs = CFAbsoluteTimeGetCurrent()
      let startWall = lastTs
      let scrollStartMs = processAgeMs()
      let startCpuMs = processCpuMs()
      self.scrollTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 60.0, repeats: true) { [weak self] _ in
        MainActor.assumeIsolated {
          guard let self else { return }
          let now = CFAbsoluteTimeGetCurrent()
          if step > 0 {
            frameDurationsMs.append((now - lastTs) * 1000.0)
          }
          lastTs = now
          step += 1
          let y: CGFloat
          if step <= 210 {
            let u = CGFloat(step) / 210.0
            let ease = u < 0.5 ? 2 * u * u : 1 - pow(-2 * u + 2, 2) / 2
            y = maxY * ease
          } else if step <= 270 {
            y = maxY
          } else {
            let u = CGFloat(step - 270) / 210.0
            let ease = u < 0.5 ? 2 * u * u : 1 - pow(-2 * u + 2, 2) / 2
            y = maxY * (1.0 - ease)
          }
          list.setContentOffset(CGPoint(x: 0, y: y), animated: false)
          list.layoutIfNeeded()
          if step >= totalSteps {
            self.scrollTimer?.invalidate()
            self.scrollTimer = nil
            let elapsed = CFAbsoluteTimeGetCurrent() - startWall
            let cpuMsPerSec = elapsed > 0 ? (processCpuMs() - startCpuMs) / elapsed : 0
            let sorted = frameDurationsMs.sorted()
            let n = sorted.count
            let avg = sorted.reduce(0, +) / Double(max(1, n))
            let fps = avg > 0 ? min(120.0, 1000.0 / avg) : 0
            let p50 = n > 0 ? sorted[n / 2] : 0
            let p95 = n > 0 ? sorted[min(n - 1, Int(Double(n) * 0.95))] : 0
            let p99 = n > 0 ? sorted[min(n - 1, Int(Double(n) * 0.99))] : 0
            let late25 = sorted.filter { $0 > 25.0 }.count
            let janky = sorted.filter { $0 > 18.0 }.count
            let memEndMb = physFootprintMb()
            self.trace.recordSpan(
              name: "scroll_window",
              cat: "window",
              startMs: scrollStartMs,
              durMs: elapsed * 1000.0,
              tid: 3,
              args: [
                "frames": n,
                "fps": fps,
                "p50Ms": p50,
                "p95Ms": p95,
                "p99Ms": p99,
                "drops25": late25,
                "cpuMsPerSec": cpuMsPerSec,
                "memEndMb": memEndMb,
              ]
            )
            self.printLayers("after", in: list)
            print(
              "BAKE_IOS_SCROLL label=\(self.benchLabel) frames=\(n) fps=\(String(format: "%.2f", fps)) " +
              "p50Ms=\(String(format: "%.2f", p50)) p95Ms=\(String(format: "%.2f", p95)) " +
              "p99Ms=\(String(format: "%.2f", p99)) janky=\(janky) late25=\(late25) " +
              "cpuMsPerSec=\(String(format: "%.2f", cpuMsPerSec)) " +
              "memEndMb=\(String(format: "%.2f", memEndMb)) " +
              "quoteTicks=\(self.quoteSamples.prefix(3).joined(separator: ";"))"
            )
            fflush(stdout)
            self.trace.emitOnce()
          }
        }
      }
    }
  }

  private func textContent(of view: UIView) -> String? {
    if let lbl = view as? UILabel, let t = lbl.text, !t.isEmpty { return t }
    if let tv = view as? UITextView, let t = tv.text, !t.isEmpty { return t }
    if let acc = view.accessibilityLabel, !acc.isEmpty { return acc }
    return nil
  }

  private func findViewByText(_ target: String, in root: UIView) -> UIView? {
    if !root.isHidden, root.alpha > 0.01, let t = textContent(of: root), t.trimmingCharacters(in: .whitespacesAndNewlines) == target {
      return root
    }
    for sub in root.subviews {
      if let found = findViewByText(target, in: sub) { return found }
    }
    return nil
  }

  private func containsVisibleText(_ needle: String, in root: UIView) -> Bool {
    if root.isHidden || root.alpha <= 0.01 { return false }
    if let t = textContent(of: root), t.localizedCaseInsensitiveContains(needle) {
      return true
    }
    for sub in root.subviews {
      if containsVisibleText(needle, in: sub) { return true }
    }
    return false
  }

  @discardableResult
  private func activateViewTree(_ leaf: UIView) -> Bool {
    // First pass: find the nearest ancestor with an actual tap gesture or UIControl
    // so we never call UIView.accessibilityActivate() on inert child labels (which lazily loads UIAccessibility).
    var cur: UIView? = leaf
    while let v = cur {
      if let gestures = v.gestureRecognizers, gestures.contains(where: { $0 is UITapGestureRecognizer && $0.isEnabled }) {
        if v.accessibilityActivate() { return true }
      }
      if let ctrl = v as? UIControl {
        ctrl.sendActions(for: .touchUpInside)
        return true
      }
      cur = v.superview
    }
    return false
  }

  private func startFirstInteractionProbe(firstContentMs: Double) {
    guard !benchDone else { return }
    benchDone = true
    let isLarge20 = benchMode == "large20"
    let firstTarget = isLarge20 ? "Increment" : "Orders"
    let firstVerify = isLarge20 ? "Count: 1" : "Past orders"
    let secondTarget = isLarge20 ? "Increment" : "Shop"
    let secondVerify = isLarge20 ? "Count: 2" : "Popular this week"
    let delaySec = max(0, benchTapDelayMs) / 1000.0
    let performFirstTap = { [weak self] in
      guard let self else { return }
      let inputMs = processAgeMs()
      let queuedBeforeJs = !self.isHydrated
      self.trace.recordInstant(
        name: "first_user_input",
        cat: "interaction",
        tsMs: inputMs,
        tid: 1,
        args: ["tapDelayMs": self.benchTapDelayMs, "target": firstTarget]
      )
      if queuedBeforeJs {
        self.trace.recordInstant(
          name: "event_queued",
          cat: "interaction",
          tsMs: inputMs,
          tid: 1,
          args: ["reason": "pre-hermes"]
        )
      }
      let targetView = self.findViewByText(firstTarget, in: self.root)
      let activated = targetView.map { self.activateViewTree($0) } ?? false
      let deadline = CFAbsoluteTimeGetCurrent() + 4.0
      self.interactionTimer?.invalidate()
      self.interactionTimer = Timer.scheduledTimer(withTimeInterval: 0.001, repeats: true) { [weak self] _ in
        MainActor.assumeIsolated {
          guard let self else { return }
          if activated && self.containsVisibleText(firstVerify, in: self.root) {
            self.interactionTimer?.invalidate()
            self.interactionTimer = nil
            CATransaction.flush()
            let presentedMs = processAgeMs()
            let firstTapLatencyMs = max(0, presentedMs - inputMs)
            let execStartMs = max(inputMs, self.hydratedProcessMs > 0 ? self.hydratedProcessMs : inputMs)
            self.trace.recordSpan(
              name: "handler_exec",
              cat: "interaction",
              startMs: execStartMs,
              durMs: max(0, presentedMs - execStartMs),
              tid: 2
            )
            self.trace.recordInstant(
              name: "first_interaction_presented",
              cat: "interaction",
              tsMs: presentedMs,
              tid: 1,
              args: [
                "tapDelayMs": self.benchTapDelayMs,
                "firstContentMs": firstContentMs,
                "firstInputMs": inputMs,
                "firstTapLatencyMs": firstTapLatencyMs,
                "earlyTapCaptured": true,
                "eventQueuedBeforeJs": queuedBeforeJs,
              ]
            )
            // Warm second tap after 250ms
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
              guard let self else { return }
              let secondInputMs = processAgeMs()
              self.trace.recordInstant(name: "second_user_input", cat: "interaction", tsMs: secondInputMs, tid: 1)
              let secondView = self.findViewByText(secondTarget, in: self.root)
              let secondActivated = secondView.map { self.activateViewTree($0) } ?? false
              let secondDeadline = CFAbsoluteTimeGetCurrent() + 2.0
              self.interactionTimer?.invalidate()
              self.interactionTimer = Timer.scheduledTimer(withTimeInterval: 0.001, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated {
                  guard let self else { return }
                  if secondActivated && self.containsVisibleText(secondVerify, in: self.root) {
                    self.interactionTimer?.invalidate()
                    self.interactionTimer = nil
                    CATransaction.flush()
                    let secondPresentedMs = processAgeMs()
                    let secondLatencyMs = max(0, secondPresentedMs - secondInputMs)
                    let memMb = physFootprintMb()
                    self.trace.recordSpan(
                      name: "second_handler_exec",
                      cat: "interaction",
                      startMs: secondInputMs,
                      durMs: secondLatencyMs,
                      tid: 2
                    )
                    self.trace.recordInstant(
                      name: "second_interaction_presented",
                      cat: "interaction",
                      tsMs: secondPresentedMs,
                      tid: 1,
                      args: ["secondTapLatencyMs": secondLatencyMs]
                    )
                    print(
                      "BAKE_IOS_INTERACTION label=\(self.benchLabel) target=\(firstTarget) tapDelayMs=\(Int(self.benchTapDelayMs)) " +
                      "firstContentMs=\(String(format: "%.2f", firstContentMs)) " +
                      "firstInputMs=\(String(format: "%.2f", inputMs)) " +
                      "firstInteractionMs=\(String(format: "%.2f", presentedMs)) " +
                      "firstTapLatencyMs=\(String(format: "%.2f", firstTapLatencyMs)) " +
                      "earlyTapCaptured=true eventQueuedBeforeJs=\(queuedBeforeJs) " +
                      "secondInputMs=\(String(format: "%.2f", secondInputMs)) " +
                      "secondInteractionMs=\(String(format: "%.2f", secondPresentedMs)) " +
                      "secondTapLatencyMs=\(String(format: "%.2f", secondLatencyMs)) " +
                      "memMb=\(String(format: "%.2f", memMb))"
                    )
                    fflush(stdout)
                    self.trace.emitOnce()
                  } else if CFAbsoluteTimeGetCurrent() >= secondDeadline {
                    self.interactionTimer?.invalidate()
                    self.interactionTimer = nil
                    let memMb = physFootprintMb()
                    print(
                      "BAKE_IOS_INTERACTION label=\(self.benchLabel) target=\(firstTarget) tapDelayMs=\(Int(self.benchTapDelayMs)) " +
                      "firstContentMs=\(String(format: "%.2f", firstContentMs)) " +
                      "firstInputMs=\(String(format: "%.2f", inputMs)) " +
                      "firstInteractionMs=\(String(format: "%.2f", presentedMs)) " +
                      "firstTapLatencyMs=\(String(format: "%.2f", firstTapLatencyMs)) " +
                      "earlyTapCaptured=true eventQueuedBeforeJs=\(queuedBeforeJs) " +
                      "memMb=\(String(format: "%.2f", memMb))"
                    )
                    fflush(stdout)
                    self.trace.emitOnce()
                  }
                }
              }
            }
          } else if CFAbsoluteTimeGetCurrent() >= deadline {
            self.interactionTimer?.invalidate()
            self.interactionTimer = nil
            let memMb = physFootprintMb()
            self.trace.recordInstant(
              name: "first_interaction_dropped",
              cat: "interaction",
              tsMs: inputMs,
              tid: 1,
              args: [
                "tapDelayMs": self.benchTapDelayMs,
                "firstContentMs": firstContentMs,
                "firstInputMs": inputMs,
                "earlyTapCaptured": false,
                "eventQueuedBeforeJs": queuedBeforeJs,
              ]
            )
            print(
              "BAKE_IOS_INTERACTION label=\(self.benchLabel) target=\(firstTarget) tapDelayMs=\(Int(self.benchTapDelayMs)) " +
              "firstContentMs=\(String(format: "%.2f", firstContentMs)) " +
              "firstInputMs=\(String(format: "%.2f", inputMs)) " +
              "earlyTapCaptured=false eventQueuedBeforeJs=\(queuedBeforeJs) " +
              "memMb=\(String(format: "%.2f", memMb))"
            )
            fflush(stdout)
            self.trace.emitOnce()
          }
        }
      }
    }
    if delaySec <= 0 {
      performFirstTap()
    } else {
      DispatchQueue.main.asyncAfter(deadline: .now() + delaySec, execute: performFirstTap)
    }
  }
  override var preferredStatusBarStyle: UIStatusBarStyle {
    isLightBg ? .darkContent : .lightContent
  }
}

@main
@MainActor
final class BenchAppDelegate: UIResponder, UIApplicationDelegate {
  fileprivate static var sharedController: BenchController?
  var window: UIWindow?

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let didFinishMs = processAgeMs()
    let vc = BenchController(didFinishLaunchingMs: didFinishMs)
    BenchAppDelegate.sharedController = vc
    vc.loadViewIfNeeded()
    return true
  }

  func application(
    _ application: UIApplication,
    configurationForConnecting connectingSceneSession: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    let cfg = UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
    cfg.delegateClass = BenchSceneDelegate.self
    return cfg
  }
}

@MainActor
final class BenchSceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene else { return }
    let win = UIWindow(windowScene: windowScene)
    let mode = launchArg("-BenchMode") ?? "coinlist"
    win.backgroundColor = (mode == "coinlist" || mode == "cold-norrow" || mode == "first-interaction" || mode == "large20")
      ? .white
      : UIColor(red: 11/255, green: 14/255, blue: 16/255, alpha: 1)
    let vc = BenchAppDelegate.sharedController ?? BenchController(didFinishLaunchingMs: processAgeMs())
    win.rootViewController = vc
    win.makeKeyAndVisible()
    self.window = win
    vc.onWindowAttached(win)
  }
}
