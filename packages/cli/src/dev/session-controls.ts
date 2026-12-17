import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DevRunner, EmitFn, NativeSession } from '../dev-native-session.ts';
import { type DevErrorPayload, formatErrorForAgent } from '../dev-symbolicate.ts';
import type { DevToolsServer } from '../devtools/cdp-server.ts';
import { launchChromeDevTools, type LaunchResult } from '../devtools/chrome-launcher.ts';
import { copyTextToClipboard } from '../devtools/clipboard.ts';

export interface DevToolsLaunchPlan {
  url: string;
  mode: 'web-with-devtools' | 'browser-tab' | 'devtools-protocol';
  webOnly: boolean;
}

export interface ErrorStoreFsDeps {
  mkdirSync?: (path: string, options?: { recursive?: boolean }) => void;
  writeFileSync?: (path: string, data: string, encoding: 'utf8') => void;
  rmSync?: (path: string, options?: { force?: boolean }) => void;
}

export interface ErrorStore {
  getLastError(): DevErrorPayload | null;
  recordLastError(payload: DevErrorPayload): void;
  clearLastError(): void;
  copyErrorPromptForAgent(explicitText?: string): void;
}

/** Whether a passing round should clear the stored last error (build errors and web errors clear; native runtime errors persist until cleared by the native session). */
export function shouldClearLastErrorAfterRound(ok: boolean, lastError: DevErrorPayload | null): boolean {
  return Boolean(ok && lastError && (lastError.kind === 'build' || lastError.target === 'web'));
}

/** Whether Chrome DevTools should open automatically after the first passing round. */
export function shouldAutoOpenDevTools(opts: {
  openDevtools?: boolean;
  hasDevtools: boolean;
  once: boolean;
  json: boolean;
  ci?: string;
}): boolean {
  return Boolean(opts.openDevtools && opts.hasDevtools && !opts.once && !opts.json && !opts.ci);
}

/** Picks the Chrome DevTools URL and launch mode for web-only vs native/multi-target sessions. */
export function planDevToolsLaunch(opts: {
  webUrl?: string;
  hasNatives: boolean;
  frontendUrl: string;
}): DevToolsLaunchPlan {
  if (opts.webUrl && !opts.hasNatives) {
    return { url: opts.webUrl, mode: 'web-with-devtools', webOnly: true };
  }
  if (opts.frontendUrl.startsWith('http://')) {
    return { url: opts.frontendUrl, mode: 'browser-tab', webOnly: false };
  }
  return { url: opts.frontendUrl, mode: 'devtools-protocol', webOnly: false };
}

/** Formats the user-facing notice line for a DevTools launch attempt. */
export function formatDevToolsLaunchNotice(
  plan: DevToolsLaunchPlan,
  result: Pick<LaunchResult, 'launched' | 'reason'>,
  frontendUrl: string,
): string {
  if (plan.webOnly) {
    return result.launched
      ? `devtools opening Chrome DevTools for ${plan.url}`
      : `devtools ${frontendUrl}${result.reason ? ` (${result.reason})` : ''}`;
  }
  return result.launched
    ? `devtools opening Chrome DevTools (${plan.url})`
    : `devtools ${plan.url}${result.reason ? ` (${result.reason})` : ''}`;
}

/** Tracks `.bake/last-error.md` and clipboard export of the active AI error prompt. */
export function createErrorStore(opts: {
  root: string;
  getDevtools: () => DevToolsServer | null;
  emit: EmitFn;
  copyToClipboard?: (text: string) => { ok: boolean; reason?: string };
  fs?: ErrorStoreFsDeps;
}): ErrorStore {
  let lastErrorPayload: DevErrorPayload | null = null;
  const lastErrorFile = join(opts.root, '.bake', 'last-error.md');
  const copy = opts.copyToClipboard ?? copyTextToClipboard;
  const mkdir = opts.fs?.mkdirSync ?? mkdirSync;
  const writeFile = opts.fs?.writeFileSync ?? writeFileSync;
  const rm = opts.fs?.rmSync ?? rmSync;

  return {
    getLastError: () => lastErrorPayload,
    recordLastError(payload) {
      lastErrorPayload = payload;
      try {
        mkdir(dirname(lastErrorFile), { recursive: true });
        writeFile(lastErrorFile, (payload.agentPrompt ?? formatErrorForAgent(payload)) + '\n', 'utf8');
      } catch {}
    },
    clearLastError() {
      lastErrorPayload = null;
      opts.getDevtools()?.clearLastError();
      try {
        rm(lastErrorFile, { force: true });
      } catch {}
    },
    copyErrorPromptForAgent(explicitText) {
      const text =
        explicitText ||
        lastErrorPayload?.agentPrompt ||
        (lastErrorPayload ? formatErrorForAgent(lastErrorPayload) : '');
      if (!text) {
        opts.emit({ event: 'notice', message: 'ai       no active error to copy' });
        return;
      }
      const res = copy(text);
      if (res.ok) {
        opts.emit({
          event: 'notice',
          message: 'ai       copied error prompt to clipboard (also saved at .bake/last-error.md)',
        });
      } else {
        opts.emit({
          event: 'notice',
          message: `ai       clipboard unavailable (${res.reason ?? 'unknown'}); prompt saved at .bake/last-error.md`,
        });
      }
    },
  };
}

/** Opens Chrome DevTools for the active web or native dev session and emits a notice. */
export async function openDevToolsForSession(opts: {
  devtools: DevToolsServer | null;
  webUrl?: string;
  hasNatives: boolean;
  emit: EmitFn;
  launch?: (input: { url: string; mode: DevToolsLaunchPlan['mode'] }) => Pick<LaunchResult, 'launched' | 'reason'>;
}): Promise<void> {
  const { devtools, webUrl, hasNatives, emit } = opts;
  const launch = opts.launch ?? launchChromeDevTools;
  if (!devtools) {
    emit({ event: 'notice', message: 'devtools is disabled (--no-devtools)' });
    return;
  }
  if (!(webUrl && !hasNatives) && !devtools.hasFrontend()) {
    await devtools.ensureFrontend();
  }
  const frontendUrl = devtools.devtoolsFrontendUrl();
  const plan = planDevToolsLaunch({ webUrl, hasNatives, frontendUrl });
  const res = launch({ url: plan.url, mode: plan.mode });
  emit({ event: 'notice', message: formatDevToolsLaunchNotice(plan, res, frontendUrl) });
}

/** Routes incoming frames from a connected native host over the dev control server. */
export function dispatchControlFrame(
  host: { platform: string },
  header: Record<string, any>,
  deps: { sessions: Record<string, NativeSession>; runners: Record<string, DevRunner> },
): void {
  if (header.type === 'console') {
    const rawText = String(header.text ?? '');
    if (deps.sessions[host.platform]?.handleBridgeLine(rawText, 'host')) return;
    if (header.level === 'error' && rawText.startsWith('Uncaught ')) {
      deps.sessions[host.platform]?.handleUncaughtConsoleError(rawText);
    }
    const level = header.level === 'warn' || header.level === 'error' ? `${header.level}: ` : '';
    deps.sessions[host.platform]?.log(level + rawText, 'host');
  } else if (header.type === 'shown') {
    deps.runners[host.platform]?.shown?.(Number(header.build), String(header.phase ?? ''), Number(header.ms ?? 0));
  }
}
