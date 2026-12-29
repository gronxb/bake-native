import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { macosApp } from '../control/desktop.ts';

// Keep exact byte comparisons in the same color space as the captured window.
export function desktopColors(srgb: number[][]): number[][] {
  if (process.platform !== 'darwin') return srgb;
  const script = fileURLToPath(new URL('./desktop-colors.swift', import.meta.url));
  const data = execFileSync('/usr/bin/swift', [script, macosApp(), JSON.stringify(srgb)], {
    encoding: 'utf8',
    timeout: 30_000,
  });
  const pixels = JSON.parse(data);
  if (
    !Array.isArray(pixels) ||
    pixels.length !== srgb.length ||
    !pixels.every(
      (rgb) => Array.isArray(rgb) && rgb.length === 3 && rgb.every((v) => Number.isInteger(v) && v >= 0 && v <= 255),
    )
  ) {
    throw new Error('Invalid display RGB conversion');
  }
  return pixels;
}
