#!/bin/sh
# Installs the APK, runs the probe and prints its lines. Exit 0: both cases passed.
#   sh tests/compose-blur-probe/run.sh <apk>             leases an API 34 emulator, always releases it
#   sh tests/compose-blur-probe/run.sh <apk> <session>   uses the lease that agent-device session has
app=com.bakenative.examples.brownfield
s=${2:-compose-blur-probe-$$}
if [ -z "$2" ]; then
  trap 'agent-device close --session $s >/dev/null 2>&1; agent-device disconnect --session $s >/dev/null 2>&1' EXIT
  trap 'exit 1' INT TERM HUP
  agent-device connect --remote-config ~/.simlock/agent-device-farm.json --session $s >/dev/null || exit 1
  agent-device open --platform android --os 34 --no-test-ime --session $s >/dev/null || exit 1
fi
agent-device install $app "$1" --platform android --session $s || exit 1
agent-device open $app --platform android --session $s >/dev/null || exit 1
agent-device logs clear --restart --session $s >/dev/null || exit 1
agent-device open $app 'bakebrownfield://screen/compose-blur-probe' --platform android --session $s >/dev/null || exit 1
sleep 30 # The two cases take about 25 seconds, one after the other.
out=$(agent-device logs read 500 --session $s | grep -E 'ComposeBlurProbe|FATAL EXCEPTION')
echo "$out"
[ "$(echo "$out" | grep -c 'RESULT PASS')" = 2 ] && echo "PROBE PASS" || { echo "PROBE FAIL"; exit 1; }
