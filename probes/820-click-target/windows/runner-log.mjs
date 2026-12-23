// Loaded into the E2E runner with NODE_OPTIONS=--import. It writes one line to $RUNNER_LOG before each request
// to the Windows probe: the request, its time, and the inputs it should cause. The runner itself is unchanged.
import childProcess from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { expectedInputs, isProbe } from './input-rule.mjs';

const { spawn } = childProcess;
childProcess.spawn = function (file, ...rest) {
  const child = spawn.call(this, file, ...rest);
  if (!isProbe(file)) return child;
  const write = child.stdin.write;
  child.stdin.write = function (line, ...args) {
    const at = Date.now();
    const { cmd, pattern } = JSON.parse(line);
    appendFileSync(process.env.RUNNER_LOG, `${JSON.stringify({ at, cmd, pattern, inputs: expectedInputs(line, at) })}\n`);
    return write.call(this, line, ...args);
  };
  return child;
};
syncBuiltinESMExports();
