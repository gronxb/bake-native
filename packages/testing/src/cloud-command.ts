import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

// Node rejects npm's Windows .cmd shims with EINVAL. Invoke the JS entry directly
// so that launch arguments and user-entered text never pass through a shell.
export function cloudCommand(binary: string, args: string[], exists = existsSync) {
  if (basename(binary).toLowerCase() === 'agent-device.cmd') {
    const dir = dirname(binary);
    for (const base of ['node_modules', '..']) {
      const entry = join(dir, base, 'agent-device', 'bin', 'agent-device.mjs');
      if (exists(entry)) return { file: process.execPath, args: [entry, ...args] };
    }
  }
  return { file: binary, args };
}
