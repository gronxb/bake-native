// Runs the child processes of tests/e2e/prepare.ts: one at a time with the terminal (cargo, the
// Brownfield host builds) or several at once with their output kept for the failure report (the
// `bake build`s). The spawner is a parameter, so the pool is tested without starting a process.
import { spawn } from 'node:child_process';

export interface Job {
  id: string;
  command: string;
  args: string[];
  cwd?: string;
  /** Added to the environment the spawner starts from. */
  env?: Record<string, string | undefined>;
}

export interface Outcome {
  /** The exit code, or null when the process did not start or was stopped. */
  code: number | null;
  /** stdout and stderr in the order they arrived (empty when the child had the terminal). */
  output: string;
  /** Why there is no exit code. */
  error?: string;
}

export type Spawner = (job: Job) => Promise<Outcome>;

export interface JobResult<J extends Job = Job> extends Outcome {
  job: J;
  ok: boolean;
  startedAt: number;
  finishedAt: number;
}

/**
 * Runs every job, at most `concurrency` at a time, and returns their results in the jobs' order.
 * A job that fails, or a spawner that throws, never stops the others.
 */
export async function runPool<J extends Job>(
  jobs: readonly J[],
  options: {
    concurrency: number;
    spawner: Spawner;
    now?: () => number;
    onDone?: (result: JobResult<J>) => void;
  },
): Promise<JobResult<J>[]> {
  const { spawner, onDone, now = Date.now } = options;
  const results: JobResult<J>[] = [];
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const index = next++;
      const job = jobs[index];
      const startedAt = now();
      let outcome: Outcome;
      try {
        outcome = await spawner(job);
      } catch (error) {
        outcome = { code: null, output: '', error: error instanceof Error ? error.message : String(error) };
      }
      const result = { ...outcome, job, ok: outcome.code === 0, startedAt, finishedAt: now() };
      results[index] = result;
      onDone?.(result);
    }
  };
  const workers = Math.max(1, Math.min(Math.floor(options.concurrency) || 1, jobs.length));
  await Promise.all(Array.from({ length: workers }, worker));
  return results;
}

/** The last lines of a child's output, for a failure report. */
export function tail(text: string, maxLines = 25, maxChars = 4000): string {
  const lines = text.replaceAll('\r\n', '\n').trimEnd().split('\n');
  const kept = lines.slice(-maxLines).join('\n');
  return kept.length > maxChars ? kept.slice(-maxChars) : kept;
}

/** The newest `limit` characters of a stream, so a chatty child cannot hold the whole log in memory. */
function keepNewest(limit: number) {
  let text = '';
  return {
    add(chunk: string) {
      text += chunk;
      if (text.length > limit * 2) text = text.slice(-limit);
    },
    read: () => text.slice(-limit),
  };
}

/** A child whose output is kept, not shown. Stopped after `timeoutMs`. */
export function captured(base: NodeJS.ProcessEnv = process.env, timeoutMs = 600_000): Spawner {
  return (job) =>
    new Promise((done) => {
      const log = keepNewest(256 * 1024);
      const child = spawn(job.command, job.args, {
        cwd: job.cwd,
        env: { ...base, ...job.env },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let stopped: string | undefined;
      const timer = setTimeout(() => {
        stopped = `stopped after ${Math.round(timeoutMs / 1000)} s`;
        child.kill();
      }, timeoutMs);
      // A child that did not start reports `error`, and may or may not report `close` after it.
      const finish = (outcome: Outcome) => {
        clearTimeout(timer);
        done(outcome);
      };
      child.stdout.setEncoding('utf8').on('data', log.add);
      child.stderr.setEncoding('utf8').on('data', log.add);
      child.on('error', (e) => finish({ code: null, output: log.read(), error: e.message }));
      child.on('close', (code, signal) =>
        finish({
          code: stopped ? null : code,
          output: log.read(),
          ...(stopped || code === null ? { error: stopped ?? `stopped by ${signal}` } : {}),
        }),
      );
    });
}

/** A child that has the terminal: its output is the progress report. */
export function inherited(base: NodeJS.ProcessEnv = process.env): Spawner {
  return (job) =>
    new Promise((done) => {
      const child = spawn(job.command, job.args, { cwd: job.cwd, env: { ...base, ...job.env }, stdio: 'inherit' });
      child.on('error', (e) => done({ code: null, output: '', error: e.message }));
      child.on('close', (code, signal) =>
        done({ code, output: '', ...(code === null ? { error: `stopped by ${signal}` } : {}) }),
      );
    });
}
