// One process, one pair: old, new and control (a second copy of old) take turns every few milliseconds,
// so a load on the PC meets all three alike. Started by run.mjs: <pair number> <rounds> <calls>
import { setPriority } from "node:os";
try {
  setPriority(0, -14); // high, so that background work waits for this
} catch {
  // macOS allows this only to root
}
globalThis.__BAKE_DEV__ = false;
globalThis.__BAKE_TARGET__ = "ios";
const k = Number(process.argv[2]);
const ROUNDS = Number(process.argv[3]);
const ORDERS = [
  ["old", "new", "control"],
  ["new", "control", "old"],
  ["control", "old", "new"],
  ["control", "new", "old"],
  ["old", "control", "new"],
  ["new", "old", "control"],
];
let i = 0;
const STYLES = {
  plain: () => ({ width: ++i % 50, height: 20, backgroundColor: "#112233", opacity: 1 }),
  padding: () => ({ padding: ++i % 50, backgroundColor: "#112233", borderRadius: 8 }),
  "padding+flex": () => ({
    padding: ++i % 50,
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
  }),
  conflict: () => ({ padding: ++i % 50, paddingTop: 4, borderTopWidth: 1, borderWidth: 2 }),
};
const paths = {};
for (const v of ORDERS[k % 6]) {
  const src = new URL(`./${v}/src/`, import.meta.url).href;
  const { createStyleEngine } = await import(src + "style.js");
  const { encoderOrder, webSourceOrder } = await import(src + "style-order.js");
  const engine = createStyleEngine(false);
  const view = engine.styleKind("View");
  // A timer of its own for each version, so that none runs with what V8 learned from another.
  const time = new Function(
    "f",
    "g",
    "n",
    `let s = 0; const t = process.hrtime.bigint();
    for (let j = 0; j < n; j++) s += f(g()) === null ? 1 : 0;
    return [Number(process.hrtime.bigint() - t) / n, s]; // ${v}`,
  );
  paths[v] = { time, convert: (s) => engine.hostStyle(view, s), encoderOrder, web: webSourceOrder };
}
const CALLS = Number(process.argv[4]);
const seen = { old: {}, new: {}, control: {} };
for (let round = 0; round < ROUNDS; round++)
  for (const p of ["convert", "encoderOrder", "web"])
    for (const s in STYLES)
      for (const v of ORDERS[(round + k) % 6]) {
        const [ns] = paths[v].time(paths[v][p], STYLES[s], CALLS);
        if (round >= 15) (seen[v][`${p} ${s}`] ??= []).push(ns);
      }
for (const v in seen)
  for (const c in seen[v]) seen[v][c] = seen[v][c].sort((a, b) => a - b)[seen[v][c].length >> 1];
console.log(JSON.stringify(seen));
