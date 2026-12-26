#!/bin/bash
# Never merged. The engine of this commit + the example app at APP_COMMIT -> $RUNNER_TEMP/port/out. Prints its SHA-256.
[ "$RUNNER_ENVIRONMENT" = github-hosted ] || { echo "only on a hosted runner"; exit 9; }
set -euo pipefail
APP_REPO=https://github.com/gronxb/t3code-bake APP_COMMIT=eae5fcb874e933ee1e1940eaa70eb73837e73dd5
case "$(uname)" in Darwin) TARGET=mac EXE= ;; MINGW*) TARGET=windows EXE=.exe ;; *) exit 9 ;; esac
E=$PWD; T=$RUNNER_TEMP; [ $TARGET = windows ] && { T=$(cygpath -m "$T"); E=$(cygpath -m "$E"); }
# In a bash step Git's /usr/bin stands before the Visual Studio of msvc-dev-cmd, and Rust, which finds that environment,
# takes the first link.exe on the PATH. The E2E job on main builds from PowerShell and has no /usr/bin there.
[ $TARGET = windows ] && { export PATH="$(cygpath -u "$VCToolsInstallDir")bin/HostX64/x64:$PATH"; echo "linker: $(command -v link)"; }
# "port-build.sh linker": only a small Rust program, before anything long.
if [ "${1:-}" = linker ]; then
  echo 'fn main() { println!("Rust links and runs"); }' >"$T/small.rs"; rustc "$T/small.rs" -o "$T/small.exe"; exec "$T/small.exe"
fi
W=$T/port; mkdir -p "$W/packs/x"
step() { echo "== $(date +%T) $*"; }
quiet() { local log=$1; shift; "$@" >"$log" 2>&1 || { tail -60 "$log"; exit 1; }; }

step "engine $(git rev-parse HEAD); packages and test server"
quiet "$W/i.log" pnpm install --frozen-lockfile
quiet "$W/b.log" pnpm build --parallel=2
for p in core react screens cli compiler codegen bundler-vite debugger-frontend; do (cd "packages/$p" && pnpm pack --pack-destination "$W/packs" >/dev/null); done
for f in "$W"/packs/*.tgz; do n=$(basename "$f" .tgz); mkdir "$W/packs/x/$n"; tar xzf - -C "$W/packs/x/$n" --strip-components=1 <"$f"; done
(cd examples/t3-client && quiet "$W/s.log" node scripts/fetch-source.ts)

step "host"
quiet "$W/c.log" cargo build --locked --release --manifest-path native/rust/Cargo.toml --target-dir "$W/target" -p bake-host-gpui --bin bakenative-app
mkdir "$W/host"; cp "$W/target/release/bakenative-app$EXE" "$W/host/"
[ $TARGET = windows ] && cp native/hermes/artifacts/windows/x64/{hermesvm,bakenative_hermes}.dll "$W/host/"
sha256sum "$W"/host/* 2>/dev/null | sed "s#$W/##" || shasum -a 256 "$W"/host/*

step "app $APP_COMMIT"
git init -q "$W/app" && cd "$W/app" && git config core.longpaths true && git config core.autocrlf false
git fetch -q --depth 1 "$APP_REPO" "$APP_COMMIT" && git checkout -q FETCH_HEAD
# Its own pnpm, and no install scripts: nothing of the app's repository runs but the build of the phone app.
quiet "$W/a.log" npx --yes pnpm@12.26.0 install --frozen-lockfile --ignore-scripts --filter '@t3tools/mobile...'
cat >"$W/swap.mjs" <<'JS'
// The packed engine packages in place of the published ones that the app's lockfile names.
import fs from 'node:fs'; import path from 'node:path';
const [store, packs] = process.argv.slice(2);
for (const d of fs.readdirSync(packs)) {
  const src = path.join(packs, d), pkg = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8'));
  const found = fs.readdirSync(store).filter((n) => n.startsWith(pkg.name.replace('/', '+') + '@'));
  for (const v of found) {
    const at = path.join(store, v, 'node_modules', pkg.name), old = JSON.parse(fs.readFileSync(path.join(at, 'package.json'), 'utf8'));
    for (const k of ['dependencies', 'peerDependencies'])
      if (JSON.stringify(old[k]) !== JSON.stringify(pkg[k])) console.log('differs', pkg.name, k, JSON.stringify(old[k]), '->', JSON.stringify(pkg[k]));
    const own = path.join(at, 'node_modules'), kept = at + '.nm';
    if (fs.existsSync(own)) fs.renameSync(own, kept);
    fs.rmSync(at, { recursive: true }); fs.cpSync(src, at, { recursive: true });
    if (fs.existsSync(kept)) fs.renameSync(kept, own);
  }
  console.log(found.length ? 'swapped' : 'NOT IN THE APP', pkg.name, pkg.version);
}
JS
node "$W/swap.mjs" node_modules/.pnpm "$W/packs/x"

step "package"
cd apps/mobile
if [ $TARGET = mac ]; then export BAKE_MAC_HOST=$W/host/bakenative-app BAKE_HERMES_ARTIFACTS=$E/native/hermes/artifacts
else export BAKE_WINDOWS_HOST=$W/host/bakenative-app.exe; fi
quiet "$W/p.log" node node_modules/bake-native/dist/bake.js package desktop --target $TARGET --no-sign --out "$W/out"
grep -v 'third-party notices' "$W/p.log" | tail -8 | sed "s#$W/##g"
