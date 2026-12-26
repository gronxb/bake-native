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
import Vision
// look <pid> <picture>: the windows of the process, and the text that the system reads in the picture
let pid = Int(CommandLine.arguments[1])!, file = CommandLine.arguments[2]
if file == "-" {
  let all = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]] ?? []
  for w in all where w[kCGWindowOwnerPID as String] as? Int == pid {
    let b = w[kCGWindowBounds as String] as? [String: Any] ?? [:]
    print("\(w[kCGWindowNumber as String] ?? 0) \(b["Width"] ?? 0)x\(b["Height"] ?? 0) layer \(w[kCGWindowLayer as String] ?? "?") shown \(w[kCGWindowIsOnscreen as String] ?? 0) title '\(w[kCGWindowName as String] ?? "")'")
  }
} else if let image = NSImage(contentsOfFile: file)?.cgImage(forProposedRect: nil, context: nil, hints: nil) {
  let ask = VNRecognizeTextRequest(); ask.recognitionLevel = .accurate
  try? VNImageRequestHandler(cgImage: image).perform([ask])
  print("picture \(image.width)x\(image.height), text: " + (ask.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: " / "))
} else { print("no picture") }
SWIFT
xcrun swiftc "$W/look.swift" -o "$W/look" || exit 9

run() { # <name> <R> <program that starts it...>
  local name=$1 R=$2; shift 2; echo; echo "== $name"; mkdir -p "$R/home" "$R/app"; ditto "$APP" "$R/app/App.app"
  ( cd "$R" && exec env -i PATH=/usr/bin:/bin USER="$USER" LOGNAME="$USER" HOME="$R/home" CFFIXED_USER_HOME="$R/home" "$@" "$R/app/App.app/Contents/MacOS/$NAME" ) >"$W/log" 2>&1 &
  local p=$!; sleep 30
  if kill -0 $p 2>/dev/null; then echo "RESULT alive after 30 s"; else wait $p; echo "RESULT ENDED BY ITSELF, exit $?"; FAILED=1; fi
  # Under the rule the program is started by sandbox-exec, which becomes it: the same process.
  "$W/look" $p - | tee "$W/windows" | sed 's/^/window /'
  local id; id=$(grep ' layer 0 shown 1' "$W/windows" | head -1 | cut -d' ' -f1)
  if [ -n "$id" ]; then perl -e 'alarm 30; exec @ARGV' screencapture -x -o -l "$id" "$W/s.png" 2>&1; "$W/look" $p "$W/s.png" | tee "$W/text"; rm -f "$W/s.png"
    grep -q "No environments connected" "$W/text" && echo "RESULT the welcome page is there" || { echo "RESULT the welcome page was not read"; FAILED=1; }
  else echo "RESULT NO WINDOW"; FAILED=1; fi
  kill -TERM $p 2>/dev/null; sleep 3; kill -0 $p 2>/dev/null && { echo "still there after 3 s: ended hard"; kill -KILL $p; }; wait $p 2>/dev/null
  echo "-- log of the app"; sed -e "s#$R#R#g" -e "s#$O#O#g" "$W/log" | cut -c1-300 | tail -40
  echo "-- own home"; (cd "$R/home" && find . -type f -exec stat -f '%z %N' {} + | head -60)
  echo "-- T"; [ -d "$T" ] && (cd "$T" && find . | head -30) || echo "not made"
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
