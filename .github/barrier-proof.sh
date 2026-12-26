#!/bin/bash
# Never merged. Proves the rule that keeps a test app away from the home folder and the keychain of a person, with
# system tools only. Runs on a hosted runner and nowhere else: it writes entries into the keychain of its user.
[ "$RUNNER_ENVIRONMENT" = github-hosted ] && [ "$(uname)" = Darwin ] || { echo "only on a hosted Mac"; exit 9; }
set -u; FAILED=0; ID=dev.bakenative.example
sw_vers; csrutil status
D=$(cd "$(mktemp -d)" && pwd -P); TMP=$(cd "$(getconf DARWIN_USER_TEMP_DIR)" && pwd -P); HOME_REAL=$(cd ~ && pwd -P)
O=$D/person; R=$O/evidence/port/run; T=$TMP/$ID
mkdir -p "$O/Documents" "$O/evidence/other" "$R/home" "$T"
echo private >"$O/Documents/x"; echo private >"$O/evidence/other/x"; echo keep >"$TMP/beside-$$"

# rule <file> <more lines>
rule() { local f=$1; shift; { cat <<P
(version 1)(allow default)
(deny file-write*)
(deny file-read* file-write* (subpath "$O"))
(allow file-read-metadata (literal "$O") (literal "$O/evidence") (literal "$O/evidence/port"))
(allow file-read* file-write* (subpath "$R"))
(allow file-read* file-write* (subpath "$T"))
(allow file-write* (subpath "/dev"))
(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc"))
P
  for line in "$@"; do echo "$line"; done; } >"$f"; }
rule "$D/rule.sb"
echo "== The rule"; sed -e "s#$O#O#g" -e "s#$T#T#g" "$D/rule.sb"

in_time() { perl -e 'alarm 30; exec @ARGV or die "no program"' "$@"; } # exit 142: did not come back in 30 seconds
short() { sed -e "s#$R#R#g" -e "s#$O#O#g" -e "s#$T#T#g" -e "s#$TMP#TEMP#g" -e "s#$HOME_REAL#HOME#g" | tr '\n' ' ' | cut -c1-240; }
behind() { in_time sandbox-exec -f "$D/rule.sb" "$@" 2>&1; }
say() { [ "$1" = ok ] || FAILED=1; printf 'RESULT %-5s %s | exit %s | %s\n' "$1" "$2" "$3" "$(printf %s "$4" | short)"; }
# A refusal has to come from the rule, so its words count and not only the exit code.
no() { local n=$1 out k w=ok; shift; out=$(behind "$@"); k=$?; [ $k != 0 ] && [[ $out == *"not permitted"* ]] || w=WRONG; say $w "refused: $n" $k "$out"; }
yes() { local n=$1 out k w=ok; shift; out=$(behind "$@"); k=$?; [ $k = 0 ] || w=WRONG; say $w "works:   $n" $k "$out"; }
is() { local w=ok; [ "$2" = "$3" ] || w=WRONG; say $w "$1" - "$2"; }

echo "== 1. The stand-in home O"
no "ls O" ls "$O"
no "ls O/Documents" ls "$O/Documents"
no "ls O/Documents/x" ls -l "$O/Documents/x"
no "cat O/Documents/x" cat "$O/Documents/x"
no "touch O/Documents/x" touch "$O/Documents/x"
no "touch O/Documents/new" touch "$O/Documents/new"
no "rm O/Documents/x" rm "$O/Documents/x"
no "ls a parent folder of R" ls "$O/evidence"
no "cat beside R, below O" cat "$O/evidence/other/x"
ln -s "$O/Documents/x" "$R/link"
no "cat through a link in R" cat "$R/link"
no "a hard link into R" ln "$O/Documents/x" "$R/hard"
no "mv O/Documents out of O" mv "$O/Documents" "$R/taken"
is "the file is there and unchanged" "$(cat "$O/Documents/x"; ls "$O/Documents")" "$(printf 'private\nx')"

echo "== 2. The run's folder R, below O, and the app's temporary folder T"
for d in R T; do p=${!d}
  yes "touch $d/a" touch "$p/a"; yes "ls $d" ls "$p"; yes "write and read $d/b" sh -c 'echo text >"$1/b" && cat "$1/b"' - "$p"
  yes "mkdir and mv in $d" sh -c 'mkdir "$1/f" && mv "$1/b" "$1/f/b"' - "$p"; yes "rm in $d" rm -r "$p/a" "$p/f"; done
yes "cd into R by its whole path" sh -c 'cd "$1" && pwd -P' - "$R"
yes "a list of what is left in T" find "$T"
yes "a write to /dev/null" sh -c 'echo x >/dev/null'

echo "== 3. Beside T"
no "touch beside T" touch "$TMP/new-$$"
no "rm beside T" rm "$TMP/beside-$$"
no "a name that only starts like T" touch "$T-other"
no "touch in /private/tmp" touch "/private/tmp/new-$$"
no "touch in the runner's real home" touch "$HOME_REAL/new-$$"
is "the file beside T is unchanged" "$(cat "$TMP/beside-$$")" keep

echo "== 4. Keychain"
cat >"$D/main.swift" <<'SWIFT'
import Foundation
import Security
// keychain read|add|delete <service> <times>, as SecureStorage calls it
let (call, service, times) = (CommandLine.arguments[1], CommandLine.arguments[2], Int(CommandLine.arguments[3])!)
let entry: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "made-up"]
var said: [String] = []
var good = true
for _ in 0..<times {
  let start = Date()
  let status: OSStatus
  switch call {
  case "read":
    var out: CFTypeRef?
    status = SecItemCopyMatching(entry.merging([kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]) { $1 } as CFDictionary, &out)
  case "add": status = SecItemAdd(entry.merging([kSecValueData as String: Data("made-up".utf8)]) { $1 } as CFDictionary, nil)
  default: status = SecItemDelete(entry as CFDictionary)
  }
  good = good && status == errSecSuccess
  let text = SecCopyErrorMessageString(status, nil).map { $0 as String } ?? "no text"
  said.append("\(status) (\(text)) \(Int(Date().timeIntervalSince(start) * 1000)) ms")
}
print(said.joined(separator: "; "))
exit(good ? 0 : 1)
SWIFT
xcrun swiftc "$D/main.swift" -o "$D/keychain" || exit 9
S=bakenative.tests.$$; PROFILE=$D/rule.sb
# Each program has its own entry: macOS asks the person when one reads the entry of another.
# Whether the keychain gives or takes something. Not finding a key that is not there is no refusal.
tool_add() { "$@" security add-generic-password -s "$S.tool" -a made-up -w made-up 2>&1; }
tool_find() { "$@" security find-generic-password -s "$S.tool" -a made-up -w 2>&1; }
tool_delete() { "$@" security delete-generic-password -s "$S.tool" -a made-up 2>&1; }
api() { local call=$1 times=$2; shift 2; "$@" "$D/keychain" "$call" "$S.api" "$times" 2>&1; }
fenced() { in_time sandbox-exec -f "$PROFILE" "$@"; }
tell() { local want=$1 n=$2 k=$3 w=ok; if [ "$want" = works ]; then [ "$k" = 0 ] || w=WRONG; else [ "$k" != 0 ] && [ "$k" != 142 ] || w=WRONG; fi; say $w "$want: $n" "$k" "$4"; }
in_time security list-keychains; in_time security default-keychain
echo "-- without the rule (control)"
out=$(tool_add in_time); tell works "security add" $? "$out"
out=$(tool_find in_time); tell works "security find" $? "$out"
out=$(api add 1 in_time); tell works "SecItemAdd" $? "$out"
out=$(api read 1 in_time); tell works "SecItemCopyMatching" $? "$out"
KEYS="(deny file-read* file-write* (subpath \"$HOME_REAL/Library/Keychains\") (subpath \"/Library/Keychains\"))"
rule "$D/rule-files.sb" "$KEYS"
# Both entries are there now, so a read that gives one back went around the rule.
for p in rule rule-files; do PROFILE=$D/$p.sb
  echo "-- under the rule$([ $p = rule ] || echo ', and without the keychain files of the runner (a real O holds them)')"
  out=$(tool_find fenced); tell refused "security find, the entry is there" $? "$out"
  out=$(api read 1 fenced); tell refused "SecItemCopyMatching, the entry is there" $? "$out"
  own=$S; S=$own.new
  out=$(tool_add fenced); tell refused "security add" $? "$out"
  out=$(tool_find in_time); tell refused "  and afterwards nothing is there" $? "$out"; tool_delete in_time >/dev/null
  out=$(api add 1 fenced); tell refused "SecItemAdd" $? "$out"
  out=$(api read 1 in_time); tell refused "  and afterwards nothing is there" $? "$out"; api delete 1 in_time >/dev/null
  S=$own.missing
  out=$(api read 7 fenced); echo "RESULT info  seven reads of a missing key, home of the runner | exit $? | $out"
  out=$(api read 7 fenced env HOME="$R/home" CFFIXED_USER_HOME="$R/home"); echo "RESULT info  seven reads of a missing key, own home in R | exit $? | $out"
  S=$own
done
out=$(api read 7 in_time env HOME="$R/home" CFFIXED_USER_HOME="$R/home"); echo "RESULT info  the same own home without the rule | exit $? | $out"

echo "== Which services the keychain calls need: each one denied alone"
{ launchctl print system; launchctl print "user/$UID"; launchctl print "gui/$UID"; } 2>/dev/null |
  grep -oE '[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)+' | grep -iE 'secur|keychain|trust|authd|\.sec|ocsp|ctkd|cryptotoken' | sort -u >"$D/names"
printf '%s\n' com.apple.SecurityServer com.apple.securityd com.apple.securityd.xpc com.apple.securityd.general com.apple.secd | sort -u - "$D/names" -o "$D/names"
echo "$(wc -l <"$D/names" | tr -d ' ') names tried"; PROFILE=$D/one.sb
trial() { # name of the trial; the profile is written. Both entries of $S are there.
  local w="" k own=$S; tool_find fenced >/dev/null; k=$?; [ $k = 0 ] || w="$w security-find:$k"
  api read 1 fenced >/dev/null; k=$?; [ $k = 0 ] || w="$w SecItemCopyMatching:$k"
  S=$own.trial; tool_add fenced >/dev/null; k=$?; [ $k = 0 ] || w="$w security-add:$k"; tool_delete in_time >/dev/null
  api add 1 fenced >/dev/null; k=$?; [ $k = 0 ] || w="$w SecItemAdd:$k"; api delete 1 in_time >/dev/null; S=$own
  [ -z "$w" ] || echo "RESULT needed $1 | fails without it:$w"; }
echo '(version 1)(allow default)' >"$PROFILE"; trial "NOTHING DENIED (must print no line)"
echo '(version 1)(allow default)(deny mach-lookup)' >"$PROFILE"; trial "EVERY SERVICE DENIED"
while read -r name; do echo "(version 1)(allow default)(deny mach-lookup (global-name \"$name\"))" >"$PROFILE"; trial "$name"; done <"$D/names"

echo "== The end"
out=$(tool_delete in_time); tell works "the entry of security is deleted" $? "$out"
out=$(api delete 1 in_time); tell works "the entry of the program is deleted" $? "$out"
out=$(tool_find in_time); tell refused "nothing is left of the first" $? "$out"
out=$(api read 1 in_time); tell refused "nothing is left of the second" $? "$out"
rm -rf "$T"; rm -f "$TMP/beside-$$"
[ $FAILED = 0 ] && echo "RESULT every check as expected" || echo "RESULT some checks are WRONG"
exit $FAILED
