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
         "      let gateBefore = self.root.metrics\n      let gateCpu = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)\n"),
        ("            let elapsed = CFAbsoluteTimeGetCurrent() - startWall\n            let cpuMsPerSec = elapsed > 0 ? (processCpuMs() - startCpuMs) / elapsed : 0\n",
         "            let gateMs = Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - gateCpu) / 1e6\n"
         "            let gateAfter = self.root.metrics\n"
         "            print(\"GATE_SCROLL steps=\\(step) distance=\\(Int(maxY)) mainCpuMs=\\(gateMs) \" +\n"
         "              \"commits=\\(gateAfter.gateCommits - gateBefore.gateCommits) \" +\n"
         "              \"hostCalls=\\(gateAfter.gateHostCalls - gateBefore.gateHostCalls)\")\n"),
    ],
}
for file, changes in CHANGES.items():
    path = f"{sys.argv[1]}/{file}"
    text = open(path).read()
    if "gateC" in text:
        sys.exit(f"{file} has the counters already")
    for after, new in changes:
        if text.count(after) != 1:
            sys.exit(f"{file}: expected this line once, found {text.count(after)}: {after!r}")
        text = text.replace(after, after + new)
    open(path, "w").write(text)
