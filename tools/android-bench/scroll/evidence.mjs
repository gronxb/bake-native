// Single-use campaign storage. This module has no device or sampler dependency.
import { createHash } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

function writeOnce(path, value) {
  const fd = openSync(path, 'wx', 0o600);
  try {
    writeFileSync(fd, value);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function claim(ledger, folder, seal, session) {
  if (!/^[a-f0-9]{64}$/.test(seal) || !session || (resolve(ledger) + sep).startsWith(resolve(folder) + sep)) {
    throw new Error('invalid campaign identity or ledger');
  }
  mkdirSync(ledger, { recursive: true, mode: 0o700 });
  if (existsSync(join(ledger, seal))) throw new Error('previously consumed seal');
  writeOnce(join(ledger, 'recovery-required'), session);
  writeOnce(join(ledger, seal), session);
}

const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

// The supervisor calls this only after device release, lock removal and successful cleanup.
// Only the final rename creates the public completion marker. Never publish an interrupted job.
export function publish(ledger, folder, seal, session) {
  const path = (key) => join(folder, 'observations', key);
  const receipt = JSON.parse(readFileSync(join(folder, 'released.json'), 'utf8'));
  const source = path('result.pending');
  const result = JSON.parse(readFileSync(source, 'utf8'));
  const hashes = path('hashes.json');
  const entries = JSON.parse(readFileSync(hashes, 'utf8'));
  const codes = ['pass', 'over', 'cannot answer'];
  if (!codes.includes(result.report?.decision) || codes[receipt.code] !== result.report.decision ||
      receipt.seal !== seal || receipt.hashes !== sha(hashes) || entries['result.json'] !== sha(source) ||
      readFileSync(join(ledger, seal), 'utf8') !== session || readFileSync(join(ledger, seal + '.started'), 'utf8') !== session ||
      readFileSync(join(folder, 'session'), 'utf8') !== session) throw new Error('incomplete release or changed evidence');
  for (const [name, digest] of Object.entries(entries)) {
    if (name !== 'result.json' && sha(path(name)) !== digest) throw new Error('raw input changed');
  }
  if (existsSync(join(ledger, 'recovery-required')) || existsSync(path('result.json')) ||
      existsSync(path('stop.json')) || existsSync(join(folder, 'CANCEL'))) throw new Error('unsafe or duplicate completion');
  renameSync(source, path('result.json'));
}

// The end look may already have advanced the installed sampler before throwing.
// A summary-write failure on the first look still needs a final observation.
export function lookSequence(sample, summary, diagnostic) {
  let finalNeeded = false;
  let index = 0;
  function look(phase) {
    if (phase !== 'midpoint') finalNeeded = false;
    let step = 'sampler';
    try {
      const report = sample(phase);
      if (phase === 'baseline') finalNeeded = true;
      if (!report) throw new Error('empty sampler response');
      step = 'summary';
      summary(report);
    } catch (error) {
      diagnostic({ phase, index, step, exit: error.status ?? null });
      throw error;
    }
  }
  return {
    baseline: () => look('baseline'),
    begin(i) { index = i; finalNeeded = true; },
    midpoint: () => look('midpoint'),
    end: () => look('end'),
    finish() { if (finalNeeded) look('interrupted'); },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action, ledger, folder, seal, session] = process.argv.slice(2);
  if (action === 'claim') claim(ledger, folder, seal, session);
  else if (action === 'publish') publish(ledger, folder, seal, session);
  else throw new Error('unknown supervisor action');
}
