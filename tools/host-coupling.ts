#!/usr/bin/env node
// node tools/host-coupling.ts [--history 400] [--ref HEAD] [--base origin/main] [--files | --json]
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { hosts, summarizeChanges, summarizeHistory } from './host-coupling-logic.ts';

function git(...args: string[]) {
  return execFileSync('git', args, {
    cwd: import.meta.dirname,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function main() {
  const { values } = parseArgs({
    options: {
      history: { type: 'string', default: '400' },
      ref: { type: 'string', default: 'HEAD' },
      base: { type: 'string', default: 'origin/main' },
      files: { type: 'boolean' },
      json: { type: 'boolean' },
    },
  });
  const { ref, base } = values;
  const limit = Number(values.history);
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('--history must be a positive integer');
  // Resolve a single commit for each argument so a range cannot change the history window.
  const commit = (name: string) => git('rev-parse', '--verify', '--end-of-options', name + '^{commit}').trim();
  const revision = commit(ref);
  const history = summarizeHistory(
    git('log', '-z', '-n', String(limit), '--format=%x00%H %P%n%s', '--name-only', revision, '--'),
  );
  const diff = git('diff', '--name-only', '-z', commit(base) + '...HEAD', '--');
  const pr = summarizeChanges(diff.split('\0'));
  if (values.json) {
    console.log(JSON.stringify({ history: { ref, revision, limit, ...history }, pr: { base, ...pr } }, null, 2));
    return;
  }
  const ratio = history.multiHostRatio === null ? 'n/a' : (100 * history.multiHostRatio).toFixed(2) + '%';
  console.log(
    `host-coupling (report only)  ${ref} @ ${revision.slice(0, 9)}  ${history.commits}/${limit} commits, ${history.merges} merges excluded`,
  );
  console.log(
    `  fixes ${history.totalFixes} | single-host ${history.singleHost} | multi-host ${history.multiHost} | core-only ${history.coreOnly} | multiHostRatio ${ratio}`,
  );
  const counts = hosts.map((host) => `${host} ${pr.byHost[host]}`).join(', ');
  console.log(
    `  ${base}...HEAD  ${pr.total} production host files (${counts}) | os-binding ${pr.osBinding} | semantic ${pr.semantic}`,
  );
  console.log(
    `  Pure CSS/behavior target: ${pr.target} host files. Path-based estimates. Use --files or --json for reasons.`,
  );
  if (values.files) {
    for (const file of pr.files) console.log(`  ${file.host}  ${file.classification}  ${file.path}  (${file.reason})`);
  }
}

try {
  main();
} catch (error) {
  console.error('host-coupling:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
