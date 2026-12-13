import { THEMES } from './themes.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { object } from '@optique/core/constructs';
import { message } from '@optique/core/message';
import { optional, withDefault } from '@optique/core/modifiers';
import { argument, flag, option } from '@optique/core/primitives';
import { choice, string, type ValueParser } from '@optique/core/valueparser';
import { run } from '@optique/run';
import {
  APP_ID_PATTERN,
  APP_NAME_PATTERN,
  runCreate,
  DEFAULT_MODULES,
  packageRoot,
  RENDERERS,
  TARGETS,
  TEMPLATES,
  type BakeRenderer,
  type BakeTarget,
  type BakeTemplate,
  type CreateOptions,
} from './create.ts';
import { reporter } from '../../cli/src/terminal.ts';
import * as prompts from './prompts.ts';

const targetList: ValueParser<'sync', BakeTarget[]> = {
  mode: 'sync',
  metavar: 'TARGETS',
  placeholder: ['web'],
  parse(input) {
    const targets: BakeTarget[] = [];
    // PowerShell passes `--targets web,windows` to a .ps1 shim as an array joined with spaces.
    for (const token of input.split(/[\s,]+/).filter(Boolean)) {
      const target = TARGETS.find((platform) => platform === token.trim());
      if (!target) {
        return { success: false, error: message`Unknown target ${token}. Choose from ${TARGETS.join(', ')}.` };
      }
      if (!targets.includes(target)) targets.push(target);
    }
    if (!targets.length) {
      return { success: false, error: message`Specify at least one target from ${TARGETS.join(', ')}.` };
    }
    return { success: true, value: TARGETS.filter((t) => targets.includes(t)) };
  },
  format(value) {
    return value.join(',');
  },
};

const parser = object({
  name: optional(
    argument(
      string({
        metavar: 'NAME',
        pattern: APP_NAME_PATTERN,
        errors: {
          patternMismatch: message`Use a lowercase name of letters, digits and dashes that starts with a letter, such as my-app.`,
        },
      }),
    ),
  ),
  template: optional(
    option('--template', choice([...TEMPLATES, 'tabs'] as const), {
      description: message`App template: ${TEMPLATES.join(', ')} (default: blank).`,
    }),
  ),
  theme: optional(
    option('--theme', choice(THEMES), {
      description: message`React shadcn accent: ${THEMES.join(', ')} (default: teal).`,
    }),
  ),
  renderer: optional(
    option('--renderer', choice(RENDERERS), {
      description: message`Render the app with React (.tsx) or Octane (.tsrx) (default: react).`,
    }),
  ),
  targets: optional(
    option('--targets', targetList, {
      description: message`Comma-separated platforms the app ships on: ${TARGETS.join(', ')} (default: all).`,
    }),
  ),
  dir: optional(
    option('--dir', string({ metavar: 'PATH' }), {
      description: message`Directory to create the app in (default: ./NAME). It must not exist or be empty.`,
    }),
  ),
  appId: optional(
    option('--app-id', string({ metavar: 'ID', pattern: APP_ID_PATTERN }), {
      description: message`Native application identifier (default: com.example.NAME).`,
    }),
  ),
  registry: optional(
    option('--registry', string({ metavar: 'URL' }), {
      description: message`Registry the default modules (${DEFAULT_MODULES.join(', ')}) come from (default: the official one).`,
    }),
  ),
  bakenative: optional(
    option('--bakenative', string({ metavar: 'PATH' }), {
      description: message`BakeNative checkout the native hosts build against (default: this checkout, else prebuilt Apple runtime + ../bakenative).`,
    }),
  ),
  yes: withDefault(
    flag('-y', '--yes', {
      description: message`Skip interactive prompts and use defaults for omitted options.`,
    }),
    false,
  ),
});

export async function main() {
  const version = String(JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')).version);
  const input = run(parser, {
    programName: 'create-bake-app',
    help: { option: { names: ['-h', '--help'] } },
    version,
    errorExitCode: 2,
    showDefault: true,
  });

  const ui = reporter();
  const interactive = !input.yes && ui.prompt;

  let theme = input.theme;
  let name = input.name;
  let template: BakeTemplate | undefined = input.template === 'tabs' ? 'router' : input.template;
  let renderer: BakeRenderer | undefined = input.renderer;
  let targets: BakeTarget[] | undefined = input.targets;

  if (!name && !interactive && !input.yes) {
    console.error(
      'Missing project name. Pass a name (e.g. `pnpm create bake-app my-app`) or run in an interactive terminal.',
    );
    process.exitCode = 2;
    return;
  }

  ui.title('Create BakeNative App', 'v' + version);
  if (interactive) {
    name ??= await prompts.projectName();
    renderer ??= await prompts.renderer();
    template ??= await prompts.template(renderer);
    if (renderer === 'react' && template === 'shadcn') theme ??= await prompts.theme();
    targets ??= await prompts.platforms();
  }

  const options: CreateOptions = {
    name: name ?? 'my-bake-app',
    template: template ?? 'blank',
    theme,
    renderer: renderer ?? 'react',
    targets: targets ?? [...TARGETS],
    dir: input.dir,
    appId: input.appId,
    registry: input.registry,
    bakenative: input.bakenative,
  };

  await runCreate(options, ui);
}
