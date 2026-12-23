"""Adds two counters to a checkout, the same lines on every side: the commits JavaScript asked for, and the main
thread's CPU time during the scripted scroll of `benchmarks/ios-device`. Usage: scroll_patch.py <checkout>"""
import sys

UIKIT = "native/uikit/Sources/"
CHANGES = {
    UIKIT + "BakeNativeRootView.swift": [
        ("  public var lastHostCalls: UInt32 = 0\n", "  public var gateCommits = 0\n  public var gateHostCalls = 0\n"),
    ],
    UIKIT + "BakeRootEngineSetup.swift": [
        ("      self.metrics.lastHostCalls = total.host_calls\n",
         "      self.metrics.gateCommits += 1\n      self.metrics.gateHostCalls += Int(total.host_calls)\n"),
    ],
    "benchmarks/ios-device/App/App.swift": [
        ("      let scrollStartMs = processAgeMs()\n",
         "      let gateBefore = self.root.metrics\n      let gateCpu = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)\n"
         "      let gateExtra = UInt64(UserDefaults.standard.double(forKey: \"GateExtraMs\") * 1e6)\n"),
        # `gate.py scroll prove` asks for this work on one side. It is 0 in every other run.
        ("          step += 1\n",
         "          let gateBusy = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)\n"
         "          while clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - gateBusy < gateExtra {}\n"),
        ("            let elapsed = CFAbsoluteTimeGetCurrent() - startWall\n            let cpuMsPerSec = elapsed > 0 ? (processCpuMs() - startCpuMs) / elapsed : 0\n",
         "            let gateMs = Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - gateCpu) / 1e6\n"
         "            let gateAfter = self.root.metrics\n"
         "            print(\"GATE_SCROLL steps=\\(step) distance=\\(Int(maxY)) mainCpuMs=\\(gateMs) \" +\n"
         "              \"commits=\\(gateAfter.gateCommits - gateBefore.gateCommits) \" +\n"
         "              \"hostCalls=\\(gateAfter.gateHostCalls - gateBefore.gateHostCalls)\")\n"),
    ],
}
patched = {}  # written only when every line was found
for file, changes in CHANGES.items():
    path = f"{sys.argv[1]}/{file}"
    text = open(path).read()
    for after, new in changes:
        if new in text:
            sys.exit(f"{file} has the counters already")
        if text.count(after) != 1:
            sys.exit(f"{file}: expected this line once, found {text.count(after)}: {after!r}")
        text = text.replace(after, after + new)
    patched[path] = text
for path, text in patched.items():
    open(path, "w").write(text)
