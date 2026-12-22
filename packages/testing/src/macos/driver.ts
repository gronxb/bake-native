/**
 * macOS real-input driver backed by `real-input.swift`.
 *
 * Compiles `real-input.swift` once per content hash into a cached native binary and talks to a
 * persistent `--serve` process over JSON lines (stdin/stdout) so each click, secondary click,
 * wheel event, drag, and AX hit-test runs in milliseconds with zero cursor warp.
 */
import { type ChildProcessWithoutNullStreams, execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { EngineError } from '@e2e-dev/core/engine';
import type { Point, Rect } from './coordinates.ts';
import type { AxElementInfo, HitTestResult } from './occlusion.ts';

export interface AppTarget {
  readonly appPath?: string;
  readonly pid?: number;
  readonly windowNumber?: number;
  readonly viewportWidth?: number;
  readonly viewportHeight?: number;
}

export interface CallOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly activate?: boolean;
  readonly modifiers?: readonly string[];
}

export interface ActivateResult {
  readonly pid: number;
  readonly windowNumber: number;
  readonly bounds: Rect;
  readonly isActive: boolean;
}

export interface PointerEventResult {
  readonly pid: number;
  readonly windowNumber: number;
  readonly bounds: Rect;
  readonly cursorBefore: Point;
  readonly cursorAfter: Point;
}

export interface ClickOptions extends CallOptions {
  readonly button?: 'left' | 'right';
  readonly clickCount?: number;
  readonly holdMs?: number;
}

export interface WheelOptions extends CallOptions {
  readonly steps?: number;
}

export interface DragOptions extends CallOptions {
  readonly durationMs?: number;
  readonly holdMs?: number;
}

export interface DriverTransport {
  send(
    request: Record<string, unknown>,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<Record<string, unknown>>;
  close(): void;
}

export interface MacInputDriver {
  activate(target: AppTarget, options?: CallOptions): Promise<ActivateResult>;
  hitTest(target: AppTarget, point: Point, options?: CallOptions): Promise<HitTestResult>;
  cursorPosition(options?: Pick<CallOptions, 'signal' | 'timeoutMs'>): Promise<Point>;
  click(target: AppTarget, point: Point, options?: ClickOptions): Promise<PointerEventResult>;
  wheel(
    target: AppTarget,
    point: Point,
    delta: { readonly dx: number; readonly dy: number },
    options?: WheelOptions,
  ): Promise<PointerEventResult>;
  move(target: AppTarget, point: Point, options?: CallOptions): Promise<PointerEventResult>;
  drag(target: AppTarget, from: Point, to: Point, options?: DragOptions): Promise<PointerEventResult>;
  close(): void;
}

const DEFAULT_SWIFT_SOURCE = fileURLToPath(new URL('./real-input.swift', import.meta.url));
const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Compiles `sourcePath` with `swiftc -O` to a content-hashed cached binary in `cacheDir` (default
 * `os.tmpdir()`). Uses atomic temp-file rename so parallel test processes never read a partial binary.
 */
export function ensureCompiledHelper(sourcePath: string = DEFAULT_SWIFT_SOURCE, cacheDir: string = tmpdir()): string {
  if (process.platform !== 'darwin') {
    throw new EngineError(
      'UNSUPPORTED_CAPABILITY',
      `macOS real-input helper requires darwin, got ${process.platform}`,
      {
        retryable: false,
      },
    );
  }
  const source = readFileSync(sourcePath);
  const hash = createHash('sha256').update(source).digest('hex').slice(0, 16);
  const binPath = join(cacheDir, `bake-macos-real-input-${hash}`);
  if (existsSync(binPath)) return binPath;

  const tmpPath = `${binPath}.${process.pid}.${Date.now()}.tmp`;
  try {
    execFileSync('swiftc', ['-O', sourcePath, '-o', tmpPath], { stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      renameSync(tmpPath, binPath);
    } catch {
      if (!existsSync(binPath)) throw new Error(`Failed to move compiled helper into place at ${binPath}`);
      unlinkSync(tmpPath);
    }
    return binPath;
  } catch (error) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new EngineError('ENGINE_FAILURE', `Failed to compile macOS real-input helper: ${detail}`, {
      retryable: false,
      cause: error,
    });
  }
}

/** Persistent JSON-lines transport over a single `--serve` child process. */
export function createStdioTransport(resolveBinary: () => string = ensureCompiledHelper): DriverTransport {
  let child: ChildProcessWithoutNullStreams | null = null;
  let nextId = 1;
  let stderrTail = '';
  const pending = new Map<
    number,
    {
      resolve: (value: Record<string, unknown>) => void;
      reject: (error: unknown) => void;
      timer: ReturnType<typeof setTimeout>;
      cleanup: () => void;
    }
  >();

  const failAll = (error: Error) => {
    for (const [id, entry] of pending) {
      pending.delete(id);
      clearTimeout(entry.timer);
      entry.cleanup();
      entry.reject(error);
    }
  };

  const ensureChild = (): ChildProcessWithoutNullStreams => {
    if (child && !child.killed && child.exitCode === null) return child;
    const bin = resolveBinary();
    stderrTail = '';
    const proc = spawn(bin, ['--serve'], { stdio: ['pipe', 'pipe', 'pipe'] });
    proc.unref();
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk: string) => {
      stderrTail = (stderrTail + chunk).slice(-2000);
    });
    const rl = createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        return;
      }
      const id = typeof parsed.id === 'number' ? parsed.id : undefined;
      if (id === undefined) return;
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      clearTimeout(entry.timer);
      entry.cleanup();
      entry.resolve(parsed);
    });
    proc.on('exit', (code, signal) => {
      if (child === proc) child = null;
      rl.close();
      const why = signal ? `signal ${signal}` : `exit code ${code ?? 'unknown'}`;
      const tail = stderrTail.trim() ? `: ${stderrTail.trim()}` : '';
      failAll(
        new EngineError('ENGINE_FAILURE', `macOS real-input helper exited (${why})${tail}`, { retryable: false }),
      );
    });
    proc.on('error', (error) => {
      if (child === proc) child = null;
      rl.close();
      failAll(
        new EngineError('ENGINE_FAILURE', `macOS real-input helper failed to start: ${error.message}`, {
          retryable: false,
          cause: error,
        }),
      );
    });
    child = proc;
    return proc;
  };

  return {
    send(request, options = {}) {
      const { signal, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
      if (signal?.aborted) {
        return Promise.reject(
          new EngineError('CANCELLED', 'macOS real-input call was cancelled', { retryable: false }),
        );
      }
      const proc = ensureChild();
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const onAbort = () => {
          const entry = pending.get(id);
          if (!entry) return;
          pending.delete(id);
          clearTimeout(entry.timer);
          reject(new EngineError('CANCELLED', 'macOS real-input call was cancelled', { retryable: false }));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        const cleanup = () => signal?.removeEventListener('abort', onAbort);
        const timer = setTimeout(
          () => {
            const entry = pending.get(id);
            if (!entry) return;
            pending.delete(id);
            cleanup();
            reject(
              new EngineError(
                'OPERATION_TIMEOUT',
                `macOS real-input command "${String(request.cmd)}" timed out after ${timeoutMs}ms`,
                {
                  retryable: false,
                },
              ),
            );
          },
          Math.max(50, timeoutMs),
        );
        pending.set(id, { resolve, reject, timer, cleanup });
        proc.stdin.write(`${JSON.stringify({ ...request, id })}\n`);
      });
    },
    close() {
      const proc = child;
      child = null;
      if (proc && proc.exitCode === null) {
        try {
          proc.stdin.end();
        } catch {
          // ignore
        }
        proc.kill('SIGTERM');
      }
      failAll(new EngineError('CANCELLED', 'macOS real-input helper closed', { retryable: false }));
    },
  };
}

/** Translates a helper `{ ok: false, code, error }` envelope into the e2e `EngineError` contract. */
export function translateHelperError(cmd: string, code: string | undefined, message: string | undefined): EngineError {
  const detail = message ?? `macOS real-input "${cmd}" failed (${code ?? 'unknown'})`;
  switch (code) {
    case 'app-not-found':
      return new EngineError('INVALID_STATE', detail, { retryable: false });
    case 'no-window':
    case 'out-of-bounds':
    case 'activation-timeout':
    case 'hit-test-failed':
      return new EngineError('NOT_ACTIONABLE', detail, { retryable: false });
    default:
      return new EngineError('ENGINE_FAILURE', detail, { retryable: false });
  }
}

function targetFields(target: AppTarget, options?: CallOptions): Record<string, unknown> {
  return {
    ...(target.pid !== undefined ? { pid: target.pid } : {}),
    ...(target.appPath !== undefined ? { appPath: target.appPath } : {}),
    ...(target.windowNumber !== undefined ? { windowNumber: target.windowNumber } : {}),
    ...(target.viewportWidth !== undefined ? { viewportWidth: target.viewportWidth } : {}),
    ...(target.viewportHeight !== undefined ? { viewportHeight: target.viewportHeight } : {}),
    ...(options?.activate !== undefined ? { activate: options.activate } : {}),
    ...(options?.timeoutMs !== undefined ? { timeoutMs: Math.min(options.timeoutMs, 5000) } : {}),
    ...(options?.modifiers?.length ? { modifiers: [...options.modifiers] } : {}),
  };
}

/** Creates a typed macOS real-input driver over `transport`. */
export function createMacInputDriver(transport: DriverTransport = createStdioTransport()): MacInputDriver {
  const invoke = async (
    cmd: string,
    payload: Record<string, unknown>,
    options?: Pick<CallOptions, 'signal' | 'timeoutMs'>,
  ): Promise<Record<string, unknown>> => {
    const reply = await transport.send({ cmd, ...payload }, options);
    if (reply.ok !== true) {
      throw translateHelperError(
        cmd,
        typeof reply.code === 'string' ? reply.code : undefined,
        typeof reply.error === 'string' ? reply.error : undefined,
      );
    }
    return reply;
  };

  return {
    async activate(target, options) {
      const reply = await invoke('activate', targetFields(target, options), options);
      return {
        pid: Number(reply.pid),
        windowNumber: Number(reply.windowNumber),
        bounds: reply.bounds as Rect,
        isActive: Boolean(reply.isActive),
      };
    },
    async hitTest(target, point, options) {
      const reply = await invoke('hitTest', { ...targetFields(target, options), x: point.x, y: point.y }, options);
      return {
        appPid: Number(reply.pid),
        ownerPid: Number(reply.ownerPid),
        ownerAppName: typeof reply.ownerAppName === 'string' ? reply.ownerAppName : undefined,
        chain: (Array.isArray(reply.chain) ? reply.chain : []) as AxElementInfo[],
      };
    },
    async cursorPosition(options) {
      const reply = await invoke('cursor', {}, options);
      return reply.cursor as Point;
    },
    async click(target, point, options) {
      const reply = await invoke(
        'click',
        {
          ...targetFields(target, options),
          x: point.x,
          y: point.y,
          button: options?.button ?? 'left',
          clickCount: options?.clickCount ?? 1,
          holdMs: options?.holdMs ?? 30,
        },
        options,
      );
      return {
        pid: Number(reply.pid),
        windowNumber: Number(reply.windowNumber),
        bounds: reply.bounds as Rect,
        cursorBefore: reply.cursorBefore as Point,
        cursorAfter: reply.cursorAfter as Point,
      };
    },
    async wheel(target, point, delta, options) {
      const reply = await invoke(
        'wheel',
        {
          ...targetFields(target, options),
          x: point.x,
          y: point.y,
          dx: delta.dx,
          dy: delta.dy,
          steps: options?.steps ?? 1,
        },
        options,
      );
      return {
        pid: Number(reply.pid),
        windowNumber: Number(reply.windowNumber),
        bounds: reply.bounds as Rect,
        cursorBefore: reply.cursorBefore as Point,
        cursorAfter: reply.cursorAfter as Point,
      };
    },
    async move(target, point, options) {
      const reply = await invoke('move', { ...targetFields(target, options), x: point.x, y: point.y }, options);
      return {
        pid: Number(reply.pid),
        windowNumber: Number(reply.windowNumber),
        bounds: reply.bounds as Rect,
        cursorBefore: reply.cursorBefore as Point,
        cursorAfter: reply.cursorAfter as Point,
      };
    },
    async drag(target, from, to, options) {
      const reply = await invoke(
        'drag',
        {
          ...targetFields(target, options),
          fromX: from.x,
          fromY: from.y,
          toX: to.x,
          toY: to.y,
          durationMs: options?.durationMs ?? 300,
          holdMs: options?.holdMs ?? 0,
        },
        options,
      );
      return {
        pid: Number(reply.pid),
        windowNumber: Number(reply.windowNumber),
        bounds: reply.bounds as Rect,
        cursorBefore: reply.cursorBefore as Point,
        cursorAfter: reply.cursorAfter as Point,
      };
    },
    close() {
      transport.close();
    },
  };
}
