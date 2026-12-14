// bake add, bake module <add|diff|status|upgrade|remove>, and bake registry build: native modules
// from a registry, copied into the app as source it owns (docs/design/bake-add.md, guides/bake-add).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { object, or } from '@optique/core/constructs';
import { message } from '@optique/core/message';
import { multiple, optional, withDefault } from '@optique/core/modifiers';
import type { InferValue } from '@optique/core/parser';
import { argument, command, constant, flag, option } from '@optique/core/primitives';
import { string } from '@optique/core/valueparser';
import {
  addModules,
  buildRegistry,
  diffModules,
  removeModule,
  statusModules,
  upgradeModules,
} from '@bake-native/codegen';
import { packageRoot, repo } from '../src/toolchain.js';
import { DEFAULT_CONFIG_TARGETS, loadBakeConfig } from './config.js';
import { moduleNew, moduleGen, moduleTypes } from './native.js';

const path = string({ metavar: 'PATH' });
const moduleSpec = string({ metavar: 'MODULE' });
const moduleName = string({ metavar: 'NAME' });
const root = withDefault(
  option('--root', path, { description: message`The app's directory (its bake.config.ts).` }),
  '.',
);
const registry = optional(
  option('--registry', string({ metavar: 'URL' }), {
    description: message`Use this registry (a URL or a directory with index.json) instead of the one the lock or bake.config.ts names.`,
  }),
);
const json = withDefault(flag('--json', { description: message`Print the result as JSON.` }), false);
const dryRun = withDefault(flag('--dry-run', { description: message`Show what would change; write nothing.` }), false);

function addParser<C extends 'add' | 'module add'>(cmd: C) {
  return command(
    'add',
    object({
      command: constant(cmd),
      modules: multiple(
        argument(moduleSpec, {
          description: message`Module specifier: name, name@1.2.3, registry/name, or registry/name@1.2.3.`,
        }),
        { min: 1 },
      ),
      root,
      registry,
      overwrite: withDefault(
        flag('--overwrite', {
          description: message`Replace files that differ from the registry's copy (restores deleted ones too).`,
        }),
        false,
      ),
      dryRun,
      json,
    }),
    {
      brief: message`Install modules and views from a registry into native/<name>/.`,
      description: message`Copies each module's spec and the implementations of the targets in bake.config.ts into native/<name>/ and records the version and file hashes in bake-modules.json. MODULE is name, name@1.2.3, registry/name, or registry/name@1.2.3 with a registry from bake.config.ts registries. Greenfield hosts register them on rebuild. Brownfield hosts choose what to register. A file that differs from the registry's copy is never overwritten without --overwrite.`,
    },
  );
}

export const add = addParser('add');

export const moduleDiff = command(
  'diff',
  object({
    command: constant('module diff'),
    name: optional(
      argument(moduleName, { description: message`Installed module name in bake-modules.json (default: all).` }),
    ),
    root,
    registry,
    stat: withDefault(flag('--stat', { description: message`File summary only, no patches.` }), false),
    json,
  }),
  {
    brief: message`Show local edits and registry changes of the app's modules.`,
    description: message`For each module in bake-modules.json (or NAME): the app's edits against the version it took, and the registry's changes from that version to its latest, as unified diffs.`,
  },
);

export const moduleStatus = command(
  'status',
  object({
    command: constant('module status'),
    name: optional(
      argument(moduleName, { description: message`Installed module name in bake-modules.json (default: all).` }),
    ),
    root,
    json,
  }),
  {
    brief: message`Show each registry module's version and whether the app edited it.`,
    description: message`For each module in bake-modules.json (or NAME): the version it came from, and whether the app modified, deleted or added files since. An edited copy is labelled <version>+dirty.<hash>, the hash of its files. Reads only the lock and the files, never the registry.`,
  },
);

export const moduleUpgrade = command(
  'upgrade',
  object({
    command: constant('module upgrade'),
    name: optional(
      argument(moduleName, { description: message`Installed module name in bake-modules.json (default: all).` }),
    ),
    root,
    registry,
    to: optional(
      option(
        '--to',
        string({
          metavar: 'VERSION',
          pattern: /^\d+\.\d+\.\d+$/,
          errors: { patternMismatch: message`Expected a semantic version, such as 1.2.3.` },
        }),
        {
          description: message`Upgrade NAME to this exact version instead of the latest (requires NAME).`,
        },
      ),
    ),
    dryRun,
    json,
  }),
  {
    brief: message`Merge the registry's latest version into the app's modules.`,
    description: message`A three-way merge per file: the locked version is the base, the app's file one side, the registry's new version the other. A region both changed differently is left with conflict markers, the command exits 1 and bake build refuses the file until it is resolved. Nothing is overwritten silently.`,
  },
);

export const moduleRemove = command(
  'remove',
  object({
    command: constant('module remove'),
    name: argument(moduleName, { description: message`Installed module name in bake-modules.json.` }),
    root,
    force: withDefault(
      flag('--force', { description: message`Also delete edited files and the app's own files in the folder.` }),
      false,
    ),
    dryRun,
    json,
  }),
  { brief: message`Remove a registry module from native/ and bake-modules.json.` },
);

export const moduleCommand = command(
  'module',
  or(moduleNew, moduleGen, moduleTypes, addParser('module add'), moduleDiff, moduleStatus, moduleUpgrade, moduleRemove),
  { brief: message`Create modules from TypeScript specs or manage registry installs.` },
);

export const registryCommand = command(
  'registry',
  command(
    'build',
    object({
      command: constant('registry build'),
      dir: withDefault(
        option('--dir', path, { description: message`The registry directory (with modules/<name>/).` }),
        'registry',
      ),
      check: withDefault(
        flag('--check', { description: message`Fail when r/index.json or an item is out of date; write nothing.` }),
        false,
      ),
      json,
    }),
    {
      brief: message`Build a registry's r/index.json and version items from modules/<name>/.`,
      description: message`Writes r/index.json and r/<name>/<version>.json. A published version never changes: a module whose files changed needs a new version in module.json.`,
    },
  ),
  { brief: message`Build a native module registry.` },
);

export const modulesParser = or(add, moduleCommand, registryCommand);
type Input = InferValue<typeof modulesParser>;

const bakeVersion = () => String(JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')).version);

async function context(o: { root: string; registry?: string }) {
  const dir = resolve(o.root);
  const config = await loadBakeConfig(dir);
  return {
    root: dir,
    targets: config?.targets ?? [...DEFAULT_CONFIG_TARGETS],
    registries: config?.registries ?? {},
    repo,
    registry: o.registry,
    bakeVersion: bakeVersion(),
  };
}

export async function modulesCommand(o: Input) {
  const quiet = 'json' in o && o.json;
  const log: (line: string) => void = quiet ? () => {} : (line) => console.log(line);
  let result: unknown;
  switch (o.command) {
    case 'add':
    case 'module add':
      result = await addModules(o.modules, { ...(await context(o)), overwrite: o.overwrite, dryRun: o.dryRun, log });
      break;
    case 'module diff':
      result = await diffModules(o.name, { ...(await context(o)), stat: o.stat, log });
      break;
    case 'module status':
      result = statusModules(o.name, { root: resolve(o.root), log });
      break;
    case 'module upgrade': {
      if (o.to && !o.name) {
        throw new Error('--to requires a module name (bake module upgrade <name> --to <version>).');
      }
      const r = await upgradeModules(o.name, { ...(await context(o)), dryRun: o.dryRun, to: o.to, log });
      if (r.conflicts) process.exitCode = 1;
      result = r;
      break;
    }
    case 'module remove':
      result = removeModule(o.name, { root: resolve(o.root), force: o.force, dryRun: o.dryRun, log });
      break;
    case 'registry build': {
      const r = buildRegistry(resolve(o.dir), { check: o.check });
      const isStale = o.check && r.stale.length > 0;
      if (o.json) {
        console.log(JSON.stringify({ ok: !isStale, ...r }, null, 2));
      } else if (isStale) {
        console.error(`the registry is out of date (run bake registry build): ${r.stale.join(', ')}`);
      } else {
        console.log(
          `✓ ${o.dir}  ${r.modules.length} modules${o.check ? ' (up to date)' : r.written.length ? ` (${r.written.length} written)` : ' (unchanged)'}`,
        );
      }
      if (isStale) process.exitCode = 1;
      return;
    }
  }
  if (quiet) console.log(JSON.stringify(result, null, 2));
}
