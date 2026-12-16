// The engine's options and what a launch runs. Options are JSON: they cross the protocol's
// `initialize`, so the target and the server check the same object.
import { dirname, join, resolve } from 'node:path';
import { ConfigurationError, isRefusedLinkScheme } from '@e2e-dev/core/engine';
import { fail, NAME } from './errors.ts';

export const PROBE = 'bakenative-win-probe.exe';
const OPTIONS = ['exe', 'probe', 'args', 'env', 'ready', 'platform', 'launchTimeoutMs'];
/** When a launch is done: the window lists content, or the window is up. */
const READY = ['content', 'window'];
/** The platform label: `windows`, or `windows-<leg>` for a target only that leg's tests run on. */
const PLATFORM = /^windows(-[a-z0-9]+)*$/;

/** The options as the engine uses them; a wrong or unknown one is a TypeError. */
export function checkOptions(options: any) {
  if (!options || typeof options !== 'object' || Array.isArray(options))
    throw new TypeError(`${NAME}: options are required ({ exe })`);
  const unknown = Object.keys(options).filter((key) => !OPTIONS.includes(key));
  if (unknown.length)
    throw new TypeError(`${NAME}: unknown option ${unknown.join(', ')} (it takes ${OPTIONS.join(', ')})`);
  const { exe, probe, args = [], env = {}, ready = 'content', platform = 'windows', launchTimeoutMs = 30000 } = options;
  if (typeof exe !== 'string' || !exe) throw new TypeError(`${NAME}: exe must be the path of the host's exe`);
  if (probe !== undefined && (typeof probe !== 'string' || !probe))
    throw new TypeError(`${NAME}: probe must be the path of ${PROBE}`);
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== 'string'))
    throw new TypeError(`${NAME}: args must be a list of strings`);
  if (!env || typeof env !== 'object' || Array.isArray(env) || Object.values(env).some((v) => typeof v !== 'string'))
    throw new TypeError(`${NAME}: env must be an object of strings`);
  if (!READY.includes(ready))
    throw new TypeError(`${NAME}: ready must be one of ${READY.join(', ')}, not ${JSON.stringify(ready)}`);
  if (typeof platform !== 'string' || !PLATFORM.test(platform))
    throw new TypeError(
      `${NAME}: platform must be windows, or windows-<leg> in lower case, not ${JSON.stringify(platform)}`,
    );
  if (!Number.isFinite(launchTimeoutMs) || launchTimeoutMs <= 0)
    throw new TypeError(`${NAME}: launchTimeoutMs must be a positive number`);
  return {
    exe,
    ...(probe === undefined ? {} : { probe }),
    args: [...args],
    env: { ...env },
    ready,
    platform,
    launchTimeoutMs,
  };
}

/**
 * What a launch runs: `exe` and `probe` against the project root (the probe next to the exe by
 * default), `args` as given, and the worker's environment under the options' `env`.
 */
export function launchPlan(options: any, projectRoot: string, env: Record<string, string | undefined> = {}) {
  const o = checkOptions(options);
  const exe = resolve(projectRoot, o.exe);
  const merged: Record<string, string> = {};
  for (const [key, value] of Object.entries<string | undefined>({ ...env, ...o.env }))
    if (value !== undefined) merged[key] = value;
  return {
    exe,
    probe: resolve(projectRoot, o.probe ?? join(dirname(exe), PROBE)),
    args: o.args,
    env: merged,
    ready: o.ready,
    launchTimeoutMs: o.launchTimeoutMs,
  };
}

/**
 * A link's query as arguments, in the link's order: `bake-parity5://cell?size=390x844&hold` is
 * `--size 390x844 --hold`. What comes before the query names the launch and is not passed.
 */
export function linkArguments(link: string): string[] {
  let url: URL;
  try {
    url = new URL(link);
  } catch (cause) {
    throw fail('INVALID_STATE', `${JSON.stringify(link)} is not a link the app can be opened with`, cause);
  }
  if (isRefusedLinkScheme(url.protocol))
    throw new ConfigurationError('POLICY_DENIED', `${NAME}: no app is opened with a ${url.protocol} link (${link})`);
  const args: string[] = [];
  for (const [name, value] of url.searchParams) {
    if (!name) throw fail('INVALID_STATE', `${link}: a query entry without a name is no argument`);
    args.push(`--${name}`, ...(value === '' ? [] : [value]));
  }
  return args;
}

/** The arguments of one launch: the options' `args`, then those of the link it opens, if any. */
export function launchArguments(args: readonly string[], link?: string): string[] {
  return link === undefined ? [...args] : [...args, ...linkArguments(link)];
}
