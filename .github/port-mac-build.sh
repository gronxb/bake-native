#!/bin/bash
# Never merged. Engine of this commit + the example app at APP_COMMIT -> $RUNNER_TEMP/port/out. Prints its SHA-256.
[ "$RUNNER_ENVIRONMENT" = github-hosted ] && [ "$(uname)" = Darwin ] || { echo "only on a hosted Mac"; exit 9; }
set -euo pipefail
APP_REPO=https://github.com/gronxb/t3code-bake APP_COMMIT=25546f46a45d1f80e4204efe59035710c6adfaaa
E=$PWD; W=$RUNNER_TEMP/port; mkdir -p "$W/packs/x"
step() { echo "== $(date +%T) $*"; }

step "engine $(git rev-parse HEAD), based on main; packages"
pnpm install --frozen-lockfile >"$W/i.log" 2>&1 || { tail -40 "$W/i.log"; exit 1; }
pnpm build --parallel=2 >"$W/b.log" 2>&1 || { tail -40 "$W/b.log"; exit 1; }
for p in core react screens cli compiler codegen bundler-vite debugger-frontend; do (cd "packages/$p" && pnpm pack --pack-destination "$W/packs" >/dev/null); done
for f in "$W"/packs/*.tgz; do n=$(basename "$f" .tgz); mkdir "$W/packs/x/$n"; tar xzf "$f" -C "$W/packs/x/$n" --strip-components=1; done

step "host"
cargo build --locked --release --manifest-path native/rust/Cargo.toml --target-dir "$W/target" -p bake-host-gpui --bin bakenative-app >"$W/c.log" 2>&1 || { tail -60 "$W/c.log"; exit 1; }
HOST=$W/target/release/bakenative-app; shasum -a 256 "$HOST"; otool -L "$HOST" | grep -v /System | head

step "app $APP_COMMIT"
git init -q "$W/app" && cd "$W/app" && git fetch -q --depth 1 "$APP_REPO" "$APP_COMMIT" && git checkout -q FETCH_HEAD
# Its own pnpm, and no install scripts: nothing of the app's repository runs but the build of the phone app.
npx --yes pnpm@12.26.0 install --frozen-lockfile --ignore-scripts --filter '@t3tools/mobile...' >"$W/a.log" 2>&1 || { tail -40 "$W/a.log"; exit 1; }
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
BAKE_MAC_HOST=$HOST BAKE_HERMES_ARTIFACTS=$E/native/hermes/artifacts node node_modules/bake-native/dist/bake.js package desktop --target mac --no-sign --out "$W/out" >"$W/p.log" 2>&1 || { tail -60 "$W/p.log"; exit 1; }
grep -v 'third-party notices' "$W/p.log" | tail -15
find "$W/out" -name '*.app' -prune -print
