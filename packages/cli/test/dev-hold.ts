// Loaded into `bake dev` by dev.test.ts (`--import`): a message with a path stops the process until the
// file at that path is gone. What the test saves meanwhile is one burst, however slowly the machine writes.
import { existsSync, writeFileSync } from 'node:fs';
import { isMainThread } from 'node:worker_threads';

if (isMainThread && process.channel) {
  const nothing = new Int32Array(new SharedArrayBuffer(4));
  process.on('message', (gate: string) => {
    writeFileSync(`${gate}.held`, '');
    while (existsSync(gate)) Atomics.wait(nothing, 0, 0, 2);
  });
  process.channel.unref();
}
