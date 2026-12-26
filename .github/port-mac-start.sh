#!/bin/bash
# Never merged. Starts the packaged app twice with an empty home of its own and presses nothing: first without the rule
# (the keychain of the runner answers "no value"), then under the rule. Lines only; the picture never leaves the runner.
[ "$RUNNER_ENVIRONMENT" = github-hosted ] && [ "$(uname)" = Darwin ] || { echo "only on a hosted Mac"; exit 9; }
set -u; FAILED=0; ID=dev.bakenative.threaddesk; W=$RUNNER_TEMP/port
APP=$(find "$W/out" -name '*.app' -prune -print | head -1); [ -d "$APP" ] || { echo "no app"; exit 9; }
NAME=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP/Contents/Info.plist")
echo "app $(basename "$APP"), program $NAME, id $(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Contents/Info.plist")"
# An Apple processor runs only signed code; a local signature without an identity is enough.
codesign --verify --deep "$APP" 2>&1 || { echo "sign without an identity"; codesign --force --deep --sign - "$APP" 2>&1; }
echo "SHA-256 $(shasum -a 256 "$APP/Contents/MacOS/$NAME" | cut -d' ' -f1)"
O=$(cd ~ && pwd -P); TMP=$(cd "$(getconf DARWIN_USER_TEMP_DIR)" && pwd -P); T=$TMP/$ID
[ ! -e "$T" ] || { echo "there already: T"; exit 9; }

cat >"$W/look.swift" <<'SWIFT'
import AppKit
import ApplicationServices
import Vision
// look <pid> windows | tree        the windows of the process, or what it tells a screen reader
// look 0 <picture>                 size, colours, a coarse drawing in letters, and the text the system reads in it
// look 0 known                     a window with a known text for 25 s, to test the picture and the reader
let pid = Int32(CommandLine.arguments[1])!, what = CommandLine.arguments[2]
setvbuf(stdout, nil, _IONBF, 0)

func tree(_ element: AXUIElement, _ depth: Int, _ left: inout Int) {
  if left <= 0 || depth > 40 { return }
  func text(_ name: String) -> String {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? (value as? String ?? "") : ""
  }
  let words = [kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute].map { text($0) }.filter { !$0.isEmpty }
  if depth < 2 || !words.isEmpty { print("tree \(String(repeating: " ", count: min(depth, 12)))\(text(kAXRoleAttribute)) \(words.joined(separator: " | "))"); left -= 1 }
  var children: CFTypeRef?
  AXUIElementCopyAttributeValue(element, kAXChildrenAttribute as CFString, &children)
  for child in children as? [AXUIElement] ?? [] { tree(child, depth + 1, &left) }
}

func picture(_ image: CGImage) {
  let w = image.width, h = image.height
  var bytes = [UInt8](repeating: 0, count: w * h * 4)
  let context = CGContext(data: &bytes, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
  var count: [UInt32: Int] = [:]
  for i in stride(from: 0, to: bytes.count, by: 4) {
    var color: UInt32 = 0
    for j in 0..<4 { color = color << 8 | UInt32(bytes[i + j]) }
    count[color, default: 0] += 1
  }
  let most = count.sorted { $0.value > $1.value }.prefix(4).map { String(format: "#%08x %.2f%%", $0.key, 100 * Double($0.value) / Double(w * h)) }
  print("picture \(w)x\(h), \(count.count) colours, most: \(most.joined(separator: ", "))")
  // One letter for each cell: how far its darkest and its lightest point are apart.
  for row in 0..<24 {
    print("drawing " + (0..<80).map { column -> String in
      var low = 765, high = 0
      for y in (row * h / 24)..<((row + 1) * h / 24) { for x in (column * w / 80)..<((column + 1) * w / 80) {
        let i = (y * w + x) * 4, sum = Int(bytes[i]) + Int(bytes[i + 1]) + Int(bytes[i + 2]); low = min(low, sum); high = max(high, sum)
      } }
      return high - low < 12 ? "." : high - low < 120 ? "-" : high - low < 400 ? "+" : "#"
    }.joined())
  }
  let ask = VNRecognizeTextRequest(); ask.recognitionLevel = .accurate; ask.recognitionLanguages = ["en-US"]
  do { try VNImageRequestHandler(cgImage: image).perform([ask]) } catch { print("the reader failed: \(error)") }
  print("text: " + (ask.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: " / "))
}

switch what {
case "windows":
  for w in CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]] ?? [] where w[kCGWindowOwnerPID as String] as? Int32 == pid {
    let b = w[kCGWindowBounds as String] as? [String: Any] ?? [:]
    print("\(w[kCGWindowNumber as String] ?? 0) \(b["Width"] ?? 0)x\(b["Height"] ?? 0) layer \(w[kCGWindowLayer as String] ?? "?") shown \(w[kCGWindowIsOnscreen as String] ?? 0) title '\(w[kCGWindowName as String] ?? "")'")
  }
case "tree":
  print("allowed: pictures of the screen \(CGPreflightScreenCaptureAccess()), other programs' controls \(AXIsProcessTrusted())")
  let app = AXUIElementCreateApplication(pid); AXUIElementSetMessagingTimeout(app, 5)
  var left = 120; tree(app, 0, &left)
case "known":
  let app = NSApplication.shared; app.setActivationPolicy(.regular)
  let window = NSWindow(contentRect: NSRect(x: 100, y: 100, width: 500, height: 160), styleMask: [.titled], backing: .buffered, defer: false)
  window.title = "Known window"
  let label = NSTextField(labelWithString: "The reader works"); label.font = .systemFont(ofSize: 20); label.frame = NSRect(x: 30, y: 60, width: 440, height: 40)
  window.contentView!.addSubview(label); window.orderFrontRegardless()
  DispatchQueue.main.asyncAfter(deadline: .now() + 25) { exit(0) }
  app.run()
default:
  if let image = NSImage(contentsOfFile: what)?.cgImage(forProposedRect: nil, context: nil, hints: nil) { picture(image) } else { print("no picture") }
}
SWIFT
xcrun swiftc "$W/look.swift" -o "$W/look" || exit 9
snap() { perl -e 'alarm 30; exec @ARGV' screencapture -x "$@" "$W/s.png" 2>&1; "$W/look" 0 "$W/s.png"; rm -f "$W/s.png"; }

echo; echo "== 0. A known window, to test the picture and the reader"
"$W/look" 0 known & K=$!; sleep 5; "$W/look" $K windows | tee "$W/windows" | sed 's/^/window /'
snap -o -l "$(grep ' layer 0 shown 1' "$W/windows" | head -1 | cut -d' ' -f1)" | tee "$W/text"
grep -q "The reader works" "$W/text" && echo "RESULT the reader works" || { echo "RESULT THE READER DOES NOT WORK HERE"; FAILED=1; }
kill $K 2>/dev/null; wait $K 2>/dev/null

run() { # <name> <R> <program that starts it...>
  local name=$1 R=$2; shift 2; echo; echo "== $name"; mkdir -p "$R/home" "$R/app"; ditto "$APP" "$R/app/App.app"
  ( cd "$R" && exec env -i PATH=/usr/bin:/bin USER="$USER" LOGNAME="$USER" HOME="$R/home" CFFIXED_USER_HOME="$R/home" "$@" "$R/app/App.app/Contents/MacOS/$NAME" ) >"$W/log" 2>&1 &
  local p=$!; sleep 30
  if kill -0 $p 2>/dev/null; then echo "RESULT alive after 30 s"; else wait $p; echo "RESULT ENDED BY ITSELF, exit $?"; FAILED=1; fi
  # Under the rule the program is started by sandbox-exec, which becomes it: the same process.
  "$W/look" $p windows | tee "$W/windows" | sed 's/^/window /'
  local id; id=$(grep ' layer 0 shown 1' "$W/windows" | head -1 | cut -d' ' -f1)
  if [ -n "$id" ]; then
    echo "-- the window alone"; snap -o -l "$id" | tee "$W/text"; echo "-- the whole screen"; snap | tee -a "$W/text"
    echo "-- what it tells a screen reader"; "$W/look" $p tree | tee -a "$W/text"
    grep -q "No environments connected" "$W/text" && echo "RESULT the welcome page is there"
    grep -q "Loading threads" "$W/text" && echo "RESULT the list that waits for the store is there"
    grep -q "No environments connected\|Loading threads" "$W/text" || { echo "RESULT no page of the app was read"; FAILED=1; }
  else echo "RESULT NO WINDOW"; FAILED=1; fi
  kill -TERM $p 2>/dev/null; sleep 3; kill -0 $p 2>/dev/null && { echo "still there after 3 s: ended hard"; kill -KILL $p; }; wait $p 2>/dev/null
  echo "-- log of the app"; sed -e "s#$R#R#g" -e "s#$O#O#g" "$W/log" | cut -c1-300 | tail -40
  echo "-- own home"; (cd "$R/home" && find . -type f -exec stat -f '%z %N' {} + | head -60)
  echo "-- T"; [ -d "$T" ] && (cd "$T" && find . | head -30) || echo "not made"
  local own="$O/Library/Preferences/$ID.plist"
  [ -e "$own" ] && { echo "RESULT the system wrote a preferences file for the app into the real home:"; plutil -p "$own" | cut -c1-200 | head -20; defaults delete "$ID" 2>/dev/null; rm -f "$own"; } || echo "RESULT no preferences file in the real home"
  rm -rf "$T"
}

touch "$W/before"; sleep 1
run "1. An own home, no rule" "$O/evidence/port/one"

R=$O/evidence/port/two; mkdir -p "$R"
cat >"$W/rule.sb" <<P
(version 1)(allow default)
(deny file-write*)
(deny file-read* file-write* (subpath "$O"))
(allow file-read-metadata (literal "$O") (literal "$O/evidence") (literal "$O/evidence/port"))
(allow file-read* file-write* (subpath "$R"))
(allow file-read* file-write* (subpath "$T"))
(allow file-write* (subpath "/dev"))
(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc"))
P
echo private >"$O/evidence/private"; ls "$O" >/dev/null || exit 9
behind=$(sandbox-exec -f "$W/rule.sb" cat "$O/evidence/private" 2>&1); [[ $behind == *"not permitted"* ]] && echo "RESULT the rule refuses" || { echo "RESULT THE RULE DOES NOT REFUSE: $behind"; exit 1; }
run "2. An own home, under the rule" "$R" sandbox-exec -f "$W/rule.sb"

echo; echo "== What else changed in the real home since the first start, outside the two runs (other programs of the runner write too)"
find "$O" -newer "$W/before" -type f \( -ipath '*bakenative*' -o -ipath '*threaddesk*' \) -not -path "$O/evidence/*" -not -path "$W/*" 2>/dev/null | sed "s#$O#O#" | head -20
rm -rf "$O/evidence"
echo; [ $FAILED = 0 ] && echo "RESULT both starts as expected" || echo "RESULT something is missing, see above"
exit $FAILED
