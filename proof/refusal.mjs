// Review-only diagnostic for the preflight. No CLI hook or separate process read.
// The caller supplies the same ps and clock used by the sampler. The gate
// still decides. No process line or identifier is written or returned.
import { createHash, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { interval, look, preflight } from '../benchmarks/text-mount/beside.mjs';
import { processesOf, programOf, safeError } from '../benchmarks/text-mount/host-processes.mjs';

function classes(raw, snapshot, { patterns, self, advisory, user }) {
  const rows = processesOf(raw).filter((p) => p.user === user);
  const byId = new Map(rows.map((p) => [p.pid, p]));
  const isAgent = (p) => patterns.some((rule) => rule.agent && rule.test(p.command));
  const lineage = (p) => {
    const result = new Set();
    for (; p && p.pid > 1 && !result.has(p.pid); p = byId.get(p.parent)) result.add(p.pid);
    return result;
  };
  const me = byId.get(self);
  const mine = lineage(me);
  function relation(p) {
    if (p.pid === self) return 'self';
    if (mine.has(p.pid)) return 'ancestor';
    if (p.parent === self) return 'child';
    if (p.parent > 1 && p.parent === me.parent) return 'sibling';
    for (const id of lineage(p)) {
      if (id === self) return 'descendant';
      if (mine.has(id) && isAgent(byId.get(id))) return 'agent family';
    }
    return 'other';
  }
  const keys = new Map(snapshot.processes.map((x) => [x.key, x]));
  const out = [];
  for (const p of rows) {
    const key = createHash('sha256')
      .update(p.pid + ' ' + p.since)
      .digest('hex');
    const entry = keys.get(key);
    if (!entry) continue;
    const agent = isAgent(p) && !(advisory && mine.has(p.pid));
    if (!agent && !entry.load && !entry.device) continue;
    const exe = basename(programOf(p.command)[0]);
    const type = agent ? 'agent' : entry.device ? 'device' : /^(npm|pnpm|npx|yarn)$/.test(exe) ? 'package' : 'build';
    out.push({ key, ms: entry.ms, agent, kind: type + ' (' + relation(p) + ')' });
  }
  return out;
}

function records(code, previous, current, seen) {
  const active = seen.filter((p) => p.agent === (code === 78));
  if (!active.length) {
    if (!previous) return [];
    const cpu = interval(previous, current);
    return cpu.breach ? [{ kind: 'unlisted', cpu: cpu.sum }] : [];
  }
  const earlier = new Map(previous?.processes.map((p) => [p.key, p.ms]));
  return active.map(({ key, kind, ms }) => ({
    kind,
    cpu: previous ? (100 * (ms - (earlier.get(key) ?? 0))) / (current.at - previous.at) : null,
  }));
}

export function diagnostic({ folder, clock, say, ...input }) {
  let previous, current, seen;
  const now = () => {
    try {
      const raw = input.ps();
      previous = current;
      current = look({ ...input, lanes: [], ps: () => raw });
      seen = classes(raw, current, input);
      return current;
    } catch {
      throw safeError('invalid process sample');
    }
  };
  const code = preflight('', input.advisory, now, clock, say);
  if (code === 0) return 0;
  try {
    const data = records(code, previous, current, seen);
    if (data.length)
      writeFileSync(join(folder, 'refusal-' + randomUUID() + '.local'), JSON.stringify(data) + '\n', {
        mode: 0o600,
        flag: 'wx',
      });
  } catch {
    // No filesystem diagnostics in the shared output. Do not alter the refusal.
  }
  return code;
}
