#!/usr/bin/env node
// Turns a raw device recording into a docs demo: a 720-pixel-wide H.264 clip and its poster at the
// paths <TeaserVideo> serves, plus the registry entry to paste into
// docs/src/components/demo-clips.ts.
//
//   node tools/doc-demo.ts <raw.mp4> <group>/<name> --label "…" [--from S] [--to S] [--hold S] [--poster S]
//
// A simulator recording stops at its last changed frame, so the result would flash by when the clip
// loops. --hold (default 1.5) keeps the last frame on screen that many seconds.

import { spawnSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEMO_WIDTH = 720;
export const DEMO_FPS = 60;

export interface DemoPaths {
  video: string;
  poster: string;
  src: string;
  posterSrc: string;
  key: string;
}

/** `reference/ui-picker-ios` → the files under docs/public and the registry key `uiPickerIos`. */
export function demoPaths(id: string): DemoPaths {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*(\/[a-z0-9]+(-[a-z0-9]+)*)+$/.test(id))
    throw new Error(`demo id must be <group>/<name> in kebab-case (reference/ui-picker-ios), got ${JSON.stringify(id)}`);
  const name = id.slice(id.lastIndexOf('/') + 1);
  return {
    video: `docs/public/videos/${id}.mp4`,
    poster: `docs/public/images/${id}.jpg`,
    src: `/videos/${id}.mp4`,
    posterSrc: `/images/${id}.jpg`,
    key: name.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase()),
  };
}

export interface Cut {
  from?: number;
  to?: number;
  hold?: number;
}

/** ffmpeg arguments for the clip: cut, hold the last frame, 60 fps, 720 wide, no audio, streamable. */
export function videoArgs(input: string, output: string, { from, to, hold = 1.5 }: Cut = {}): string[] {
  const filters = [
    ...(hold > 0 ? [`tpad=stop_mode=clone:stop_duration=${hold}`] : []),
    `fps=${DEMO_FPS}`,
    `scale=${DEMO_WIDTH}:-2:flags=lanczos`,
  ];
  return [
    '-y', '-v', 'error',
    ...(from !== undefined ? ['-ss', String(from)] : []),
    ...(to !== undefined ? ['-to', String(to)] : []),
    '-i', input,
    '-vf', filters.join(','),
    '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    output,
  ];
}

/** ffmpeg arguments for the poster: one frame of the finished clip, `at` seconds in. */
export const posterArgs = (clip: string, output: string, at: number): string[] => [
  '-y', '-v', 'error', '-ss', String(at), '-i', clip, '-frames:v', '1', '-q:v', '4', output,
];

/** The literal entry the docs audit reads back (tools/doc-evidence.ts videoRegistry). */
export const registryEntry = ({ key, src, posterSrc }: DemoPaths, label: string): string =>
  `  ${key}: {\n    src: '${src}',\n    poster: '${posterSrc}',\n    label: ${JSON.stringify(label)},\n    portrait: true,\n  },`;

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args.splice(i, 2)[1];
}

const seconds = (text: string | undefined) => (text === undefined ? undefined : Number(text));

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const [from, to, hold, at] = ['--from', '--to', '--hold', '--poster'].map((name) => seconds(flag(args, name)));
  const label = flag(args, '--label');
  const [input, id] = args;
  if (!input || !id || !label || [from, to, hold, at].some((n) => n !== undefined && !Number.isFinite(n))) {
    console.error('usage: node tools/doc-demo.ts <raw.mp4> <group>/<name> --label "…" [--from S] [--to S] [--hold S] [--poster S]');
    process.exit(2);
  }
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const paths = demoPaths(id);
  const video = resolve(repo, paths.video);
  const poster = resolve(repo, paths.poster);
  for (const file of [video, poster]) mkdirSync(dirname(file), { recursive: true });
  const run = (argv: string[]) => {
    const done = spawnSync('ffmpeg', argv, { stdio: 'inherit' });
    if (done.status !== 0) process.exit(done.status ?? 1);
  };
  run(videoArgs(input, video, { from, to, hold }));
  run(posterArgs(video, poster, at ?? 0));
  console.error(`${paths.video}  ${Math.round(statSync(video).size / 1024)} KB`);
  console.error(`${paths.poster}  ${Math.round(statSync(poster).size / 1024)} KB`);
  console.log(registryEntry(paths, label));
}
