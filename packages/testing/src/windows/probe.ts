// `bakenative-win-probe` (native/rust/crates/bake-win-probe): one process per attempt, one JSON
// request per line, answered by id.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { BUILD, fail } from './errors.ts';
import { PROBE } from './options.ts';

/** The engine error of each failure the probe names; any other is the engine's own failure. */
const PROBE_CODES: Record<string, string> = {
  stale: 'NODE_STALE',
  'no-window': 'INVALID_STATE',
  'no-pattern': 'NOT_ACTIONABLE',
  'no-key': 'UNSUPPORTED_CAPABILITY',
  'pointer-over': 'INVALID_STATE',
};

export interface Probe {
  /** One command; a failure rejects with an EngineError that carries the probe's `probeCode`. */
  call(cmd: string, args?: Record<string, unknown>): Promise<any>;
  close(): void;
}

/**
 * The probe's requests and replies over one line stream: `send` writes a request line, `receive`
 * takes each reply line, and `end` fails what is waiting once the process is gone.
 */
export function probeCalls(send: (line: string) => void) {
  const waiting = new Map<number, { cmd: string; resolve: (reply: any) => void; reject: (error: Error) => void }>();
  let next = 1;
  let dead: string | null = null;
  return {
    call(cmd: string, args: Record<string, unknown> = {}): Promise<any> {
      if (dead) return Promise.reject(fail('ENGINE_FAILURE', `${PROBE} ${dead}`));
      const id = next++;
      return new Promise((resolve, reject) => {
        waiting.set(id, { cmd, resolve, reject });
        send(`${JSON.stringify({ id, cmd, ...args })}\n`);
      });
    },
    receive(line: string) {
      let reply: any;
      try {
        reply = JSON.parse(line);
      } catch {
        return;
      }
      const call = waiting.get(reply?.id);
      if (!call) return;
      waiting.delete(reply.id);
      if (reply.ok) call.resolve(reply);
      else
        call.reject(
          Object.assign(fail(PROBE_CODES[reply.code] ?? 'ENGINE_FAILURE', `${call.cmd}: ${reply.error}`), {
            probeCode: reply.code,
          }),
        );
    },
    end(reason: string) {
      dead ??= reason;
      for (const call of waiting.values()) call.reject(fail('ENGINE_FAILURE', `${PROBE} ${dead}`));
      waiting.clear();
    },
    get ended() {
      return dead !== null;
    },
  };
}

/** Starts the probe at `path`. */
export function startProbe(path: string): Probe {
  if (!existsSync(path)) throw fail('ENGINE_FAILURE', `the probe ${path} is missing: ${BUILD}`);
  const child = spawn(path, [], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const calls = probeCalls((line) => child.stdin.write(line));
  createInterface({ input: child.stdout }).on('line', calls.receive);
  child.on('error', (error) => calls.end(`did not start: ${error.message}`));
  child.on('exit', (code) => calls.end(`exited with ${code}`));
  // A probe that died takes the write with it; the call was already rejected.
  child.stdin.on('error', () => {});
  return {
    call: calls.call,
    close() {
      if (calls.ended) return;
      calls.end('closed');
      child.stdin.end();
      const kill = setTimeout(() => child.kill(), 2000).unref();
      child.once('exit', () => clearTimeout(kill));
    },
  };
}
