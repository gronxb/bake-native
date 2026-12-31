#!/usr/bin/env node
// What a built runtime AAR contains, as a Markdown report:
//   node tools/build-android-aar/report.ts <file.aar> --require arm64-v8a,armeabi-v7a [--baseline <sizes.json>]
// Fails when a required ABI is missing or empty, or when an ABI of the baseline (another build's
// build/android-runtime/sizes.json) grew by more than 3%. build.ts checks the CPU, the API level and
// the symbols of each library (elf.ts) before it packs them.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { parseAndroidAbis } from '../../packages/codegen/src/link/android-abis.ts';
import { zipEntries } from '../release/stage-toolchain.ts';

export const GROWTH_LIMIT = 0.03;
type Sizes = Record<string, { bytes: number; gzip: number }>;

/** The size of libbakenative.so for each ABI in the AAR. */
export function aarSizes(aar: Buffer): Sizes {
  const sizes: Sizes = {};
  for (const [name, read] of zipEntries(aar)) {
    const abi = name.match(/^jni\/([^/]+)\/libbakenative\.so$/)?.[1];
    if (!abi) continue;
    const so = read();
    sizes[abi] = { bytes: so.length, gzip: gzipSync(so, { level: 9 }).length };
  }
  return sizes;
}

/** The report and what is wrong (empty: it passes). */
export function sizeReport(sizes: Sizes, required: string[], baseline: Sizes = {}) {
  const errors = required
    .filter((abi) => !sizes[abi]?.bytes)
    .map((abi) => `the AAR has no jni/${abi}/libbakenative.so`);
  const rows = Object.entries(sizes).map(([abi, { bytes, gzip }]) => {
    const before = baseline[abi]?.bytes;
    const growth = before ? bytes / before - 1 : undefined;
    if (growth !== undefined && growth > GROWTH_LIMIT)
      errors.push(`${abi} grew by ${(growth * 100).toFixed(2)}% (limit ${GROWTH_LIMIT * 100}%)`);
    const change = growth === undefined ? '-' : `${growth >= 0 ? '+' : ''}${(growth * 100).toFixed(2)}%`;
    return `| ${abi} | ${bytes} | ${gzip} | ${before ?? '-'} | ${change} |`;
  });
  const text = ['| ABI | Bytes | gzip | Baseline bytes | Change |', '|---|---|---|---|---|', ...rows].join('\n');
  return { text, errors };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { require: { type: 'string', default: '' }, baseline: { type: 'string' } },
  });
  const required = parseAndroidAbis(values.require).map(({ abi }) => abi);
  const baseline = values.baseline ? JSON.parse(readFileSync(values.baseline, 'utf8')) : {};
  const { text, errors } = sizeReport(aarSizes(readFileSync(positionals[0])), required, baseline);
  console.log(text);
  for (const error of errors) console.error(`report.ts: ${error}`);
  process.exit(errors.length ? 1 : 0);
}
