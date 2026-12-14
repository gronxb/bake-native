// `bake symbolicate`: symbolicate production Hermes/JS crash stack traces back to original
// TS/TSX/TSRX source files, inspect `dist/symbols/<target>/symbols.json`, or verify symbol integrity.
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { object } from '@optique/core/constructs';
import { message } from '@optique/core/message';
import { optional, withDefault } from '@optique/core/modifiers';
import type { InferValue } from '@optique/core/parser';
import { argument, command, constant, flag, option } from '@optique/core/primitives';
import { choice, integer, string } from '@optique/core/valueparser';
import { TARGETS } from './config.js';
import {
  formatSymbolicatedText,
  loadSymbolicationContext,
  symbolicateCrash,
  verifySymbolsDir,
} from '../src/symbolication/index.ts';

const pathParser = string({ metavar: 'PATH' });

export const symbolicate = command(
  'symbolicate',
  object({
    command: constant('symbolicate'),
    file: optional(
      argument(pathParser, {
        description: message`Crash log file containing a stack trace (reads stdin when omitted).`,
      }),
    ),
    map: optional(
      option('--map', pathParser, {
        description: message`Path to a composed .hbc.map / .js.map file or symbols directory (e.g. dist/symbols/ios).`,
      }),
    ),
    target: optional(
      option('-t', '--target', choice(TARGETS, { metavar: 'TARGET' }), {
        description: message`Target to load symbols for (ios, android, mac, windows, web) from dist/symbols/<target>.`,
      }),
    ),
    stack: optional(
      option('--stack', string({ metavar: 'TRACE' }), {
        description: message`Inline stack trace string to symbolicate instead of reading a file or stdin.`,
      }),
    ),
    debugId: optional(
      option('--debug-id', string({ metavar: 'UUID' }), {
        description: message`Prefer the source map matching this ECMA-426 / Sentry Debug ID.`,
      }),
    ),
    root: withDefault(
      option('--root', pathParser, {
        description: message`App directory (used to locate dist/symbols and fallback source files).`,
      }),
      '.',
    ),
    out: withDefault(
      option('--out', pathParser, {
        description: message`Build output directory, relative to --root.`,
      }),
      'dist',
    ),
    context: withDefault(
      option('--context', integer({ min: 0, max: 20 }), {
        description: message`Lines of source context printed around the top app frame (0 to disable).`,
      }),
      3,
    ),
    info: withDefault(
      flag('--info', {
        description: message`Print the Debug IDs and source map entries in dist/symbols/<target>/symbols.json.`,
      }),
      false,
    ),
    verify: withDefault(
      flag('--verify', {
        description: message`Verify symbols.json, Source Map v3 integrity, Debug IDs, and .hbc SHA-256 pairing.`,
      }),
      false,
    ),
    json: withDefault(flag('--json', { description: message`Print structured JSON output.` }), false),
  }),
  {
    brief: message`Symbolicate production Hermes or web crash stack traces back to original TS/TSX/TSRX sources.`,
  },
);

export type SymbolicateInput = InferValue<typeof symbolicate>;

async function readStdinText(): Promise<string> {
  if (process.stdin.isTTY) return '';
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function symbolicateCommand(input: SymbolicateInput): Promise<void> {
  const root = resolve(input.root);
  const outDir = resolve(root, input.out);

  if (input.verify) {
    if (input.target === 'web' && !input.map) {
      throw new Error(
        '--verify validates native dist/symbols/<target>/symbols.json manifests (web builds emit hidden .js.map files under dist/web/assets/).',
      );
    }
    const symbolsDir = input.map ? resolve(input.map) : input.target ? join(outDir, 'symbols', input.target) : null;
    if (!symbolsDir) {
      throw new Error('Pass --target <ios|android|mac|windows> or --map <symbols-dir> with --verify.');
    }
    const bundleDir = input.target && input.target !== 'web' ? join(outDir, input.target) : undefined;
    const report = verifySymbolsDir(symbolsDir, bundleDir && existsSync(bundleDir) ? bundleDir : undefined);
    if (input.json) {
      process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    } else if (report.ok) {
      console.log(
        `✓ ${relative(process.cwd(), symbolsDir) || symbolsDir} (${report.checkedBundles} bundle${report.checkedBundles === 1 ? '' : 's'} verified)`,
      );
    } else {
      console.error(`✗ Symbol verification failed for ${symbolsDir}:`);
      for (const issue of report.issues) console.error(`  - ${issue.bundle}: ${issue.message}`);
    }
    if (!report.ok) process.exitCode = 1;
    return;
  }

  const ctx = loadSymbolicationContext({
    mapPath: input.map,
    target: input.target,
    root,
    out: input.out,
  });

  if (input.info) {
    const summary = {
      target: ctx.manifest?.target ?? input.target ?? null,
      hbcIdentity: ctx.manifest?.hbcIdentity ?? null,
      bundles: ctx.maps.map((m) => ({
        id: m.id,
        map: relative(process.cwd(), m.filePath) || m.filePath,
        debugId: m.debugId ?? null,
        sources: m.map.sources.length,
        hasHermesOffsets: Boolean(m.map.x_hermes_function_offsets),
      })),
    };
    if (input.json) {
      process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
    } else {
      for (const b of summary.bundles) {
        const idPart = b.debugId ? `  debugId=${b.debugId}` : '';
        console.log(`${b.id}  ->  ${b.map}  (${b.sources} sources${idPart})`);
      }
    }
    return;
  }

  let stackText = input.stack ?? '';
  if (!stackText && input.file) {
    const filePath = resolve(input.file);
    if (!existsSync(filePath)) throw new Error(`Crash trace file not found: ${filePath}`);
    stackText = readFileSync(filePath, 'utf8');
  } else if (!stackText) {
    stackText = await readStdinText();
  }

  if (!stackText.trim()) {
    throw new Error('No crash stack trace provided. Pass a file path, --stack "<trace>", or pipe a trace via stdin.');
  }

  const result = symbolicateCrash(stackText, ctx, {
    root,
    contextLines: input.context,
    debugId: input.debugId,
  });

  if (input.json) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } else {
    process.stdout.write(formatSymbolicatedText(result) + '\n');
  }
}
