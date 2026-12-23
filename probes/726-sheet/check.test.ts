import { expect, test } from 'vitest';
import { check, type Picture, type Place } from './check.ts';

const place = (density: number): Place => ({
  density,
  statusBar: 24 * density,
  navigationBar: 48 * density,
  card: { x: 24 * density, y: 40 * density, width: 1080 - 32 * density, height: 1700 },
});
interface Wrong {
  shift?: number;
  sheetWidth?: number;
  dim?: number;
  icons?: number;
  top?: number;
}
/** A drawn screen, 1080 x 1920. */
function screen(density: number, open: boolean, wrong: Wrong = {}): Picture {
  const { statusBar, navigationBar, card } = place(density);
  const dim = open ? (wrong.dim ?? 0.8) : 1;
  const sheetWidth = wrong.sheetWidth ?? Math.min(1080, 640 * density);
  const left = Math.round((1080 - sheetWidth) / 2) + (wrong.shift ?? 0);
  const top = wrong.top ?? 192;
  const pixel = (x: number, y: number): [number, number, number] => {
    const icon = (y < statusBar || y >= 1920 - navigationBar) && x >= 500 && x < 520 && y % 40 < 20;
    if (icon) return Array(3).fill(wrong.icons ?? 90) as [number, number, number];
    if (open && y >= top && x >= left && x < left + sheetWidth) {
      const pad = 20 * density;
      const pink = y >= top + pad && y < 1920 - navigationBar && x >= left + pad && x < left + sheetWidth - pad;
      return pink ? [0xe1, 0x1d, 0x8f] : [255, 255, 255];
    }
    const inCard = x >= card.x && x < card.x + card.width && y >= card.y && y < card.y + 400 * density;
    const color = inCard ? [0x25, 0x63, 0xeb] : [255, 255, 255];
    return color.map((value) => Math.round(value * dim)) as [number, number, number];
  };
  return { width: 1080, height: 1920, pixel };
}
const failed = (density: number, open: boolean, wrong?: Wrong) =>
  check(screen(density, open, wrong), place(density), open)
    .filter(({ ok }) => !ok)
    .map(({ name }) => name);

test('a right screen passes: closed, as wide as the window, and at the 40rem maximum', () => {
  expect(failed(2.625, false)).toEqual([]);
  expect(failed(2.625, true)).toEqual([]);
  expect(failed(1.5, true)).toEqual([]);
});

test('each fault is found', () => {
  // The two faults of the older sheet window: the card's width at x = 0, and a black page.
  expect(failed(2.625, true, { sheetWidth: 1017, shift: -31 })).toContain('sheet, right side');
  expect(failed(2.625, true, { dim: 0 })).toEqual(
    expect.arrayContaining(['the card behind', 'the native screen beside the card', 'status bar']),
  );
  expect(failed(2.625, true, { dim: 1 })).toContain('the card behind');
  expect(failed(2.625, true, { icons: 255 })).toEqual(['status bar', 'navigation bar']);
  expect(failed(2.625, true, { top: 230 })).toContain('sheet, top side');
  // No maximum width, and a sheet that is not centred.
  expect(failed(1.5, true, { sheetWidth: 1080 })).toContain('sheet, left side');
  expect(failed(1.5, true, { shift: -60 })).toEqual(expect.arrayContaining(['sheet, left side', 'sheet, right side']));
  // A page that never opened its sheet.
  expect(check(screen(2.625, false), place(2.625), true).some(({ ok }) => !ok)).toBe(true);
});
