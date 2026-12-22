#!/bin/sh
# Builds the Signal Engine bundles of the Brownfield app for iOS, one folder per home tab:
# the React rows into App/ReactBundle/<name>/ and the Octane rows into App/OctaneBundle/<name>/
# (app.hbc, app.css, frame.baked, manifest.json, assets/, fonts/), each folder with the
# examples.json its tab shows. Run before `xcodegen generate` / `xcodebuild`:
#   examples/ios-brownfield/build-octane.sh                  both tabs
#   BAKE_APP=<dir> examples/ios-brownfield/build-octane.sh   just that app, in the Octane tab
#   BAKE_FONT=system examples/ios-brownfield/build-octane.sh each example's own font
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
catalog="$here/../brownfield-catalog.ts"

hermesc="${HERMESC:-}"
if [ -z "$hermesc" ] && [ -n "${BAKE_HERMES_ARTIFACTS:-}" ] && [ -x "$BAKE_HERMES_ARTIFACTS/bin/hermesc" ]; then
  hermesc="$BAKE_HERMES_ARTIFACTS/bin/hermesc"
elif [ -z "$hermesc" ] && [ -x "$repo/native/hermes/artifacts/bin/hermesc" ]; then
  hermesc="$repo/native/hermes/artifacts/bin/hermesc"
fi

bake_cli="$repo/packages/cli/dist/bake.js"

node "$repo/examples/brownfield-modules.ts" ios

testlist=""
[ -n "${BAKE_EXAMPLES:-}${BAKE_APP:-}" ] && testlist=1

font="${BAKE_FONT:-geist}"
[ -n "${BAKE_EXAMPLES:-}" ] && font="${BAKE_FONT:-system}"

unset BAKE_FRAME

list="$(mktemp)"
trap 'rm -f "$list"' EXIT

build_one() {
  name="$1"; dir="$2"; flags="$3"; dest="$4"
  case "$dir" in /*) project="$dir" ;; *) project="$repo/$dir" ;; esac
  set --
  case ",$flags," in *,own-font,*) own=1 ;; *) own="" ;; esac
  if [ "$font" = geist ] && [ -z "$own" ]; then
    set -- --style "$repo/packages/core/fonts/geist.css"
    case ",$flags," in *,mono,*) set -- "$@" --style "$repo/packages/core/fonts/geist-mono.css" ;; esac
    set -- "$@" --style "$here/geist.css"
  fi
  if [ -n "$hermesc" ]; then
    node "$bake_cli" build --root "$project" --target ios --hermesc "$hermesc" "$@" >/dev/null
  else
    node "$bake_cli" build --root "$project" --target ios "$@" >/dev/null
  fi
  if [ ! -f "$project/dist/ios/app.hbc" ]; then
    echo "error: $project/dist/ios/app.hbc was not produced" >&2
    exit 1
  fi
  mkdir -p "$dest/$name"
  cp "$project/dist/ios/app.hbc" "$dest/$name/"
  [ -f "$project/dist/ios/manifest.json" ] && cp "$project/dist/ios/manifest.json" "$dest/$name/"
  [ -f "$project/dist/ios/app.css" ] && cp "$project/dist/ios/app.css" "$dest/$name/"
  [ -f "$project/dist/ios/frame.baked" ] && cp "$project/dist/ios/frame.baked" "$dest/$name/"
  for chunk in "$project/dist/ios/chunks/"*.hbc; do
    [ -f "$chunk" ] || continue
    mkdir -p "$dest/$name/chunks"
    cp "$chunk" "$dest/$name/chunks/"
  done
  [ -d "$project/dist/ios/frames" ] && cp -R "$project/dist/ios/frames" "$dest/$name/"
  for f in "$project/dist/ios"/frame.*.baked; do [ -f "$f" ] && cp "$f" "$dest/$name/"; done
  [ -d "$project/dist/ios/assets" ] && cp -R "$project/dist/ios/assets" "$dest/$name/"
  [ -d "$project/dist/ios/fonts" ] && cp -R "$project/dist/ios/fonts" "$dest/$name/"
  [ -d "$project/fonts" ] && cp -R "$project/fonts" "$dest/$name/"
  echo "✓ $name ($dir)"
}

commit="$(git -C "$repo" rev-parse --short=8 HEAD 2>/dev/null || echo unknown)"
git -C "$repo" diff --quiet HEAD 2>/dev/null || commit="$commit+dirty"

for renderer in react octane vanilla; do
  case "$renderer" in
    vanilla) dest="$here/App/VanillaBundle" ;;
    react) dest="$here/App/ReactBundle" ;;
    octane) dest="$here/App/OctaneBundle" ;;
  esac
  if [ "$renderer" != octane ] && [ -n "$testlist" ]; then
    rm -rf "$dest"
    mkdir -p "$dest"
    printf '[]\n' > "$dest/examples.json"
    printf '{"commit":"%s"}\n' "$commit" > "$dest/build.json"
    echo "$renderer bundles -> $dest (empty: test list)"
    continue
  fi
  EXAMPLES="$(node "$catalog" ios bundles --renderer "$renderer")"
  [ -n "${BAKE_EXAMPLES:-}" ] && EXAMPLES="$BAKE_EXAMPLES"
  [ "$renderer" = octane ] && [ -n "${BAKE_EXTRA_EXAMPLES:-}" ] && EXAMPLES="$EXAMPLES
$BAKE_EXTRA_EXAMPLES"
  if [ -n "${BAKE_APP:-}" ]; then
    name="$(basename "$BAKE_APP")"
    EXAMPLES="$name|$BAKE_APP|$name|$BAKE_APP|"
    embedded="$(node "$catalog" ios embedded --renderer octane)"
    case "$embedded" in "$name|"*) ;; *) EXAMPLES="$EXAMPLES
$embedded" ;; esac
  fi
  rm -rf "$dest"
  mkdir -p "$dest"
  printf '%s\n' "$EXAMPLES" > "$list"
  while IFS='|' read -r name dir title subtitle flags; do
    [ -n "$name" ] || continue
    build_one "$name" "$dir" "$flags" "$dest"
  done < "$list"

  if [ -n "$testlist" ]; then
    {
      printf '['
      echo "$EXAMPLES" | awk -F'|' 'NF >= 4 { gsub(/\\"/, "\"", $4); gsub(/"/, "\\\"", $3); gsub(/"/, "\\\"", $4);
        printf "%s{\"name\":\"%s\",\"title\":\"%s\",\"subtitle\":\"%s\"}", (n++ ? "," : ""), $1, $3, $4 }'
      printf ']\n'
    } > "$dest/examples.json"
  else
    node "$catalog" ios json --renderer "$renderer" > "$dest/examples.json"
    if [ "$renderer" = octane ] && [ -n "${BAKE_EXTRA_EXAMPLES:-}" ]; then
      printf '%s\n' "$BAKE_EXTRA_EXAMPLES" | node -e '
        const fs = require("fs");
        const file = process.argv[1];
        const list = JSON.parse(fs.readFileSync(file, "utf8"));
        for (const l of fs.readFileSync(0, "utf8").split("\n")) {
          const [name, , title, ...subtitle] = l.split("|");
          if (name && title) list.push({ name, title, subtitle: subtitle.join("|"), section: "screen", bundle: name, edgeToEdge: false, promo: false });
        }
        fs.writeFileSync(file, JSON.stringify(list, null, 2) + "\n");' "$dest/examples.json"
    fi
  fi
  printf '{"commit":"%s"}\n' "$commit" > "$dest/build.json"
  echo "$renderer bundles -> $dest"
done

ls "$here/App/ReactBundle" "$here/App/OctaneBundle"
