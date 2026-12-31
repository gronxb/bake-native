// What a saved parity5 cell was: the state its name stands for, the captures its folder still has, and
// what the host itself reported. Everything the leg gave `judge()`, so that a cell judged again is
// compared with the same page (rejudge.ts).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { actionCells, scrollCells } from './variants.ts';

const SCHEME_AND_SIZE = /^(light|dark)-(phone|phone-native|tablet|desktop|text|bigtext)$/;

/**
 * The scroll or action state of `cell`, `{}` for a plain one. The state stands before the scheme and the
 * size (`showcase-scrolled-light-desktop`), in an iOS scroll cell at the end
 * (`showcase-light-text-scrolled`). A name that says neither throws: Chromium would show another screen.
 */
export function savedState(variant, cell) {
  const rest = cell.startsWith(`${variant}-`) ? cell.slice(variant.length + 1) : '';
  if (SCHEME_AND_SIZE.test(rest)) return {};
  for (const { suffix, innerScroll, actions } of [...scrollCells(variant), ...actionCells(variant)]) {
    const before = rest.startsWith(`${suffix}-`) && rest.slice(suffix.length + 1);
    const after = rest.endsWith(`-${suffix}`) && rest.slice(0, -suffix.length - 1);
    if (SCHEME_AND_SIZE.test(before || after || '')) return { innerScroll, actions };
  }
  throw new Error(`${cell} is no cell of ${variant}: its scroll or action state is unknown`);
}

/** A capture that lies next to the report (iOS) or in `raw/` (the other legs): `{ dump, png }`. */
export function savedCapture(src, name) {
  for (const dir of [join(src, 'raw'), src]) {
    const json = join(dir, `${name}.json`),
      png = join(dir, `${name}.png`);
    if (existsSync(json) && existsSync(png)) return { dump: JSON.parse(readFileSync(json, 'utf8')), png };
  }
  return undefined;
}

// Findings of the host and the leg at the capture. No judge can make them again from the pictures.
const AT_CAPTURE =
  /^(phase .* after hydration|adoption check: |host errors: |no snapshot frame|no held snapshot|the snapshot frame was not captured|\d+ view\(s\) created on adoption|\S+ capture \S+ px, the cell asked for |viewport \S+, the cell asked for )/;

/** The failures of the old report that belong to the capture and still count. */
export const captureFindings = (failures: string[] = []) => failures.filter((f) => AT_CAPTURE.test(f));
