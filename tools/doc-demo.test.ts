// Unit tests for the docs demo encoder's pure parts: where a demo lives and how ffmpeg is called.

import { describe, expect, it } from 'vitest';
import { demoPaths, posterArgs, registryEntry, videoArgs } from './doc-demo.ts';

describe('demoPaths', () => {
  it('maps an id to the served files and a camelCase registry key', () => {
    expect(demoPaths('reference/ui-picker-ios')).toEqual({
      video: 'docs/public/videos/reference/ui-picker-ios.mp4',
      poster: 'docs/public/images/reference/ui-picker-ios.jpg',
      src: '/videos/reference/ui-picker-ios.mp4',
      posterSrc: '/images/reference/ui-picker-ios.jpg',
      key: 'uiPickerIos',
    });
  });

  it('rejects ids that would leave docs/public or break the registry key', () => {
    for (const id of ['ui-picker-ios', '../x/y', 'reference/UiPicker', 'reference/ui picker', 'reference/'])
      expect(() => demoPaths(id), id).toThrow(/kebab-case/);
  });
});

describe('videoArgs', () => {
  it('holds the last frame, then normalizes to 60 fps and 720 pixels wide without audio', () => {
    const args = videoArgs('raw.mp4', 'out.mp4');
    expect(args[args.indexOf('-vf') + 1]).toBe('tpad=stop_mode=clone:stop_duration=1.5,fps=60,scale=720:-2:flags=lanczos');
    expect(args).toContain('-an');
    expect(args.slice(args.indexOf('-movflags'))).toEqual(['-movflags', '+faststart', 'out.mp4']);
    expect(args).not.toContain('-ss');
    expect(args).not.toContain('-to');
  });

  it('cuts before the input and skips the hold when asked', () => {
    const args = videoArgs('raw.mp4', 'out.mp4', { from: 0.5, to: 6, hold: 0 });
    expect(args.slice(args.indexOf('-ss'), args.indexOf('-i') + 2)).toEqual(['-ss', '0.5', '-to', '6', '-i', 'raw.mp4']);
    expect(args[args.indexOf('-vf') + 1]).toBe('fps=60,scale=720:-2:flags=lanczos');
  });
});

describe('posterArgs and registryEntry', () => {
  it('takes one frame of the finished clip', () => {
    expect(posterArgs('out.mp4', 'out.jpg', 2.5)).toEqual([
      '-y', '-v', 'error', '-ss', '2.5', '-i', 'out.mp4', '-frames:v', '1', '-q:v', '4', 'out.jpg',
    ]);
  });

  it('prints an entry the docs audit can read back', () => {
    const entry = registryEntry(demoPaths('reference/ui-picker-ios'), 'Choosing "Large" on iOS');
    expect(entry).toMatch(/uiPickerIos:\s*\{\s*src:\s*'\/videos\/reference\/ui-picker-ios\.mp4',\s*poster:\s*'\/images\/reference\/ui-picker-ios\.jpg'/);
    expect(entry).toContain('label: "Choosing \\"Large\\" on iOS"');
  });
});
