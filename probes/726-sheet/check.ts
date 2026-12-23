// What a screenshot of the tall BottomSheet must show. All values are in device px.
export interface Picture {
  width: number;
  height: number;
  pixel: (x: number, y: number) => [number, number, number];
}
export interface Place {
  /** Device px per dp. */
  density: number;
  statusBar: number;
  navigationBar: number;
  card: { x: number; y: number; width: number; height: number };
}
export interface Check {
  name: string;
  want: string;
  got: string;
  ok: boolean;
}

const BLUE = [0x25, 0x63, 0xeb];
const PINK = [0xe1, 0x1d, 0x8f];
const WHITE = [255, 255, 255];
/** The backdrop is 20 % black: every channel keeps 80 %. */
const dimmed = (color: number[]) => color.map((value) => Math.round(value * 0.8));
const near = (a: number[], b: number[], by: number) => a.every((value, i) => Math.abs(value - b[i]) <= by);
const luminance = ([r, g, b]: number[]) => {
  const [lr, lg, lb] = [r, g, b].map((v) =>
    v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
};
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** The strongest contrast that at least 0.1 % of a bar's pixels have against its most common color. */
export function barContrast({ pixel }: Picture, left: number, right: number, top: number, bottom: number) {
  const counts = new Map<number, number>();
  for (let y = top; y < bottom; y++)
    for (let x = left; x < right; x++) {
      const [r, g, b] = pixel(x, y);
      const key = (r << 16) | (g << 8) | b;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  const rgb = (key: number) => [key >> 16, (key >> 8) & 255, key & 255];
  const [ground] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a), [0, 0]);
  const base = luminance(rgb(ground));
  const colors = [...counts].map(([key, n]) => ({
    n,
    dark: luminance(rgb(key)) < base,
    by: contrast(luminance(rgb(key)), base),
  }));
  colors.sort((a, b) => b.by - a.by);
  let left0 = (right - left) * (bottom - top) * 0.001;
  for (const color of colors) {
    left0 -= color.n;
    if (left0 <= 0) return { ground: rgb(ground), contrast: color.by, dark: color.dark };
  }
  return { ground: rgb(ground), contrast: 1, dark: false };
}

export function check(picture: Picture, place: Place, open: boolean): Check[] {
  const { width, height, pixel } = picture;
  const { density, card } = place;
  const out: Check[] = [];
  const add = (name: string, want: string, got: string, ok: boolean) => out.push({ name, want, got, ok });
  const color = (name: string, x: number, y: number, want: number[], by: number) => {
    const got = pixel(Math.round(x), Math.round(y));
    add(name, want.join(' '), got.join(' '), near(got, want, by));
  };
  const small = card.x > 0 && card.y > place.statusBar && card.width < width && card.height < height;
  add('the card is offset and smaller', 'yes', JSON.stringify(card), small);

  // Just under the card's top edge: the sheet starts below it. Its shadow may add a little.
  const y = card.y + 4 * density;
  const by = open ? 12 : 2;
  color('the card behind', card.x + 10 * density, y, open ? dimmed(BLUE) : BLUE, by);
  color('the native screen beside the card', card.x / 2, y, open ? dimmed(WHITE) : WHITE, by);

  const sheetWidth = Math.min(width, 640 * density);
  const left = open ? Math.round((width - sheetWidth) / 2) : 0;
  const right = open ? Math.round(left + sheetWidth) : width;
  if (open) {
    // The sheet is white, with a pink block at its top. In its middle row, find its two sides.
    const sheet = (x: number, row: number) => near(pixel(x, row), WHITE, 4) || near(pixel(x, row), PINK, 4);
    const middle = Math.round(height / 2);
    let from = 0;
    while (from < width && !sheet(from, middle)) from++;
    let to = width;
    while (to > from && !sheet(to - 1, middle)) to--;
    const px = Math.max(2, density);
    add('sheet, left side', `${left}`, `${from}`, Math.abs(from - left) <= px);
    add('sheet, right side', `${right}`, `${to}`, Math.abs(to - right) <= px);
    let whole = true;
    for (let x = from; x < to; x++) whole &&= sheet(x, middle);
    add('sheet, no gap between them', 'yes', whole ? 'yes' : 'no', whole);
    // max-height is 90dvh and the content is taller, so the top tenth of the window stays free.
    const center = Math.round(width / 2);
    let top = middle;
    while (top > 0 && sheet(center, top - 1)) top--;
    add('sheet, top side', `${Math.round(height / 10)}`, `${top}`, Math.abs(top - height / 10) <= 2 * density);
    color('sheet, last row of the window over the left edge', left + 4 * density, height - 1, WHITE, 4);
  }
  const bar = (name: string, x0: number, x1: number, y0: number, y1: number, ground: number[]) => {
    const got = barContrast(picture, x0, x1, y0, y1);
    const ok = got.dark && got.contrast >= 3 && near(got.ground, ground, 6);
    const text = `ground ${got.ground.join(' ')}, ${got.dark ? 'dark' : 'white'} icons, ${got.contrast.toFixed(1)}:1`;
    add(name, `ground ${ground.join(' ')}, dark icons, 3:1 or more`, text, ok);
  };
  bar('status bar', 0, width, 0, place.statusBar, open ? dimmed(WHITE) : WHITE);
  bar('navigation bar', left, right, height - place.navigationBar, height, WHITE);
  return out;
}
