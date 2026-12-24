// Speed of #688: old against new, one process per pair (one.mjs), 12 cases, limit 3 %.
// A second copy of old is the control: its difference is the noise.
// Usage: node run.mjs <bake-native clone> [pairs=40] [rounds=90] [calls per sample=3000]
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { fileURLToPath } from "node:url";
const [repo, pairsArg = "40", rounds = "90", calls = "3000"] = process.argv.slice(2);
if (!repo) throw new Error("usage: node run.mjs <bake-native clone> [pairs] [rounds] [calls]");
const pairs = Number(pairsArg);
const here = fileURLToPath(new URL(".", import.meta.url));
const OLD = "21df253a08dd5a9be53ce1ac6da1450c59520432";
const NEW = "beb3f16230c35454fe265808d4f43a6105524354";
for (const [dir, commit] of [
  ["old", OLD],
  ["new", NEW],
  ["control", OLD],
]) {
  rmSync(here + dir, { recursive: true, force: true });
  mkdirSync(here + dir);
  const tar = execFileSync("git", ["-C", repo, "archive", commit + ":packages/core", "src"], {
    maxBuffer: 1 << 28,
  });
  execFileSync("tar", ["-xf", "-"], { cwd: here + dir, input: tar });
}
const one = (k) =>
  JSON.parse(
    execFileSync(process.execPath, [here + "one.mjs", String(k), rounds, calls], {
      encoding: "utf8",
    }),
  );
// CPU seconds of every build or node process, to name what worked between the start and the end.
const NAMES = /(^|\/)(node|cargo|rustc|java|clang|ld|swift-frontend|xcodebuild|tsc|adb|Simulator)$/;
const seconds = (t) => t.split(/[-:]/).reduce((sum, part) => sum * 60 + Number(part), 0);
const work = () =>
  new Map(
    execFileSync("ps", ["-axo", "pid=,time=,comm="], { encoding: "utf8" })
      .split("\n")
      .map((l) => l.trim().match(/^(\d+)\s+(\S+)\s+(.*)$/))
      .filter((m) => m && NAMES.test(m[3]))
      .map((m) => [m[1], [seconds(m[2]), m[3]]]),
  );
const workBefore = work();
const ticks = () =>
  cpus().reduce(
    (a, { times: t }) => [a[0] + t.idle, a[1] + t.idle + t.user + t.sys + t.irq],
    [0, 0],
  );
const load = async (ms) => {
  const a = ticks();
  await new Promise((r) => setTimeout(r, ms));
  const b = ticks();
  return Math.round(100 * (1 - (b[0] - a[0]) / (b[1] - a[1])));
};
const before = await load(3000);
const rows = [];
const loads = [];
const seenWork = new Map();
for (let k = 0; k < pairs; k++) {
  const t0 = ticks();
  const row = one(k);
  const t1 = ticks();
  loads.push(Math.round(100 * (1 - (t1[0] - t0[0]) / (t1[1] - t0[1]))));
  // Between two pairs, so that the look itself is in no measurement.
  for (const [id, [t, c]] of work()) {
    const p = seenWork.get(id) ?? { c, first: k, from: workBefore.get(id)?.[0] ?? 0 };
    p.to = t;
    p.last = k;
    seenWork.set(id, p);
  }
  rows.push(row);
}
const after = await load(3000);
const worked = [...seenWork]
  .filter(([id]) => id !== String(process.pid))
  .map(([id, p]) => [p.to - p.from, id, `pairs ${p.first}-${p.last}  ${p.c}`])
  .filter(([t, id]) => t > 1 || !workBefore.has(id))
  .sort((a, b) => b[0] - a[0]);
const mid = (a) => {
  const s = [...a].sort((x, y) => x - y),
    h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};
// 95 % interval of the median paired change, by resampling with a fixed seed.
let seed = 1;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const range = (d) => {
  const m = Array.from({ length: 2000 }, () =>
    mid(d.map(() => d[Math.floor(rnd() * d.length)])),
  ).sort((x, y) => x - y);
  return [m[50], m[1949]];
};
const pc = (x) => (x >= 0 ? "+" : "") + x.toFixed(1) + " %";
console.log(
  `${process.version} ${process.platform} ${cpus()[0].model}; ${rounds} rounds, ${calls} calls per sample`,
);
console.log(`CPU load ${before} % before, ${after} % after; ${pairs} pairs`);
console.log("load during each pair (own process included):", loads.join(" "));
console.log(
  "node or build processes that started, or used over 1 s CPU:",
  worked.length
    ? "\n" + worked.map(([t, id, c]) => `  ${t.toFixed(1)} s  ${id}  ${c.slice(0, 160)}`).join("\n")
    : "none",
);
console.log(
  "case".padEnd(28) + "old ns  new ns  change   95 % interval         control (old/old)  verdict",
);
for (const c of Object.keys(rows[0].old)) {
  const change = (v) => rows.map((r) => 100 * (r[v][c] / r.old[c] - 1));
  const [lo, hi] = range(change("new"));
  const [cl, ch] = range(change("control"));
  const m = mid(change("new"));
  const noisy = Math.max(-cl, ch) > 3 ? ", control too wide" : "";
  const verdict =
    hi <= 3 ? "ok" : lo > 3 ? "ABOVE 3 %" : m > 3 ? "ABOVE 3 % (not certain)" : "not certain";
  console.log(
    c.padEnd(28) +
      mid(rows.map((r) => r.old[c]))
        .toFixed(0)
        .padStart(6) +
      mid(rows.map((r) => r.new[c]))
        .toFixed(0)
        .padStart(8) +
      pc(m).padStart(9) +
      `   ${pc(lo)} to ${pc(hi)}`.padEnd(24) +
      `${pc(cl)} to ${pc(ch)}`.padEnd(19) +
      verdict +
      noisy,
  );
}
writeFileSync(
  here + `result-${Date.now()}.json`,
  JSON.stringify({ before, after, loads, worked, rows }),
);
