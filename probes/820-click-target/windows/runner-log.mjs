// Loaded into the E2E runner with NODE_OPTIONS=--import. It writes one line to $RUNNER_LOG before each request
// that acts on the Windows probe: the time, the request, and whether it calls Invoke. The runner is unchanged.
import childProcess from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { createInterface } from 'node:readline';
import { createInvokes, isProbe } from './input-rule.mjs';

const { spawn } = childProcess;
childProcess.spawn = function (file, ...rest) {
  const child = spawn.call(this, file, ...rest);
  if (!isProbe(file)) return child;
  const invokes = createInvokes();
  createInterface({ input: child.stdout }).on('line', (line) => invokes.reply(line));
  const write = child.stdin.write;
  child.stdin.write = function (line, ...args) {
    const { cmd, pattern } = JSON.parse(line);
    const invoke = invokes.isInvoke(line);
    appendFileSync(process.env.RUNNER_LOG, `${JSON.stringify({ at: Date.now(), cmd, pattern, invoke })}\n`);
    return write.call(this, line, ...args);
  };
  return child;
};
syncBuiltinESMExports();
