// One desktop bundle's app native module plugin, decided and built by the CLI's own code, as
// `bake package desktop` does for a packaged app (packages/cli/cli/desktop-app.ts):
//   1. the built bundle's manifest says which native modules it calls;
//   2. `inspectDesktopCustomRequirements` keeps those the stock host lacks and the example's
//      `native/` folder implements for the target (`resolveDesktopPluginUnits`);
//   3. `buildDesktopModulePlugin` compiles them (cached by the CLI on its inputs' fingerprint).
// The plugin is then copied beside the bundle's files. Started by prepare (desktop-plugins.ts
// `planPlugins`) with `--experimental-transform-types`; prints one `resultLine` at the end.
//   node --experimental-transform-types tests/e2e/prepare/desktop-plugin-job.ts
//        --root <example> --target mac|windows --bundle <example>/dist/<target>
import { existsSync, mkdirSync, readFileSync, rmSync, copyFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tail } from './run.ts';
import {
  type PluginCli,
  type PluginOutcome,
  PLUGIN_FILE,
  decidePlugin,
  isDesktopTarget,
  resultLine,
} from './desktop-plugins.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const cliSrc = join(repo, 'packages', 'cli', 'src');
const cliParent = pathToFileURL(join(cliSrc, 'desktop-plugin-build.ts')).href;

// The CLI's sources import `./x.js` for `./x.ts` (its bundler maps them), and the CLI's own
// dependencies resolve from the CLI package, not from this file.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (specifier.startsWith('.') && specifier.endsWith('.js')) return next(`${specifier.slice(0, -3)}.ts`, context);
      if (!specifier.startsWith('.') && !specifier.startsWith('node:'))
        return next(specifier, { ...context, parentURL: cliParent });
      throw error;
    }
  },
});

const { values } = parseArgs({
  options: { root: { type: 'string' }, target: { type: 'string' }, bundle: { type: 'string' } },
});
const { root, target, bundle } = values;

const finish = (outcome: PluginOutcome): never => {
  console.log(resultLine(outcome));
  process.exit(outcome.status === 'failed' ? 1 : 0);
};

const sameFile = (a: string, b: string) => existsSync(b) && readFileSync(a).equals(readFileSync(b));

try {
  if (!root || !bundle || !target || !isDesktopTarget(target))
    finish({ status: 'failed', error: 'usage: --root <example> --target mac|windows --bundle <dir>' });
  const manifestFile = join(bundle!, 'manifest.json');
  if (!existsSync(manifestFile)) finish({ status: 'failed', error: `no bundle manifest at ${manifestFile}` });
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  const desktopTarget = target as 'mac' | 'windows';

  const plan = await import(pathToFileURL(join(cliSrc, 'desktop-host-plan.ts')).href);
  const build = await import(cliParent);
  // A dependency of the CLI, not of this package: the hook above resolves it from the CLI.
  const codegenPackage = '@bake-native/codegen';
  const codegen = await import(codegenPackage);

  const cli: PluginCli = {
    resolveDesktopPluginUnits: build.resolveDesktopPluginUnits,
    inspectDesktopCustomRequirements: plan.inspectDesktopCustomRequirements,
    appModules: codegen.appModules,
    appViewModules: codegen.appViewModules,
    readText: (file) => readFileSync(file, 'utf8'),
    join,
  };
  const { modules, gaps } = decidePlugin(cli, root!, desktopTarget, manifest);
  const installed = join(bundle!, PLUGIN_FILE[desktopTarget]);

  if (!modules.length) {
    const removed = existsSync(installed);
    if (removed) rmSync(installed, { force: true });
    finish({ status: 'none', gaps, removed });
  }
  const built = build.buildDesktopModulePlugin({ root, target: desktopTarget, selectedModules: modules });
  if (!built) finish({ status: 'failed', error: `the CLI built no plugin for ${modules.join(', ')}` });
  const current = sameFile(built.pluginPath, installed);
  if (!current) {
    mkdirSync(bundle!, { recursive: true });
    copyFileSync(built.pluginPath, installed);
  }
  finish({ status: built.cached && current ? 'kept' : 'built', modules: built.modules, gaps, plugin: installed });
} catch (error) {
  // A ToolError's message carries the command and the tool's whole output: its end says why.
  finish({ status: 'failed', error: tail(error instanceof Error ? error.message : String(error)) });
}
