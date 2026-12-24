// Test only, for #477, never merge. Reads one Android screen: the controls from `uiautomator dump`, their fill from `screencap`.

export interface Control {
  id: string;
  label: string;
  box: { left: number; top: number; right: number; bottom: number };
}
export type Fill = 'green' | 'grey' | 'unknown';

const unescape = (text: string) =>
  text
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/** The nodes with an area. The dump has the active window only, so a modal hides the page behind it. */
export function parseControls(xml: string): Control[] {
  return [...xml.matchAll(/<node ([^>]*)>/g)].flatMap(([, attributes]) => {
    const read = (name: string) => unescape(new RegExp(` ${name}="([^"]*)"`).exec(` ${attributes}`)?.[1] ?? '');
    const bounds = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(read('bounds'));
    if (!bounds) return [];
    const [left, top, right, bottom] = bounds.slice(1).map(Number);
    if (right <= left || bottom <= top) return [];
    const id = read('resource-id').split('/').at(-1)!;
    return [{ id, label: read('text') || read('content-desc'), box: { left, top, right, bottom } }];
  });
}

/** The largest node with this test id, or with this label when no node has the id. */
export function find(controls: Control[], id: string, label: string): Control | undefined {
  const area = ({ box }: Control) => (box.right - box.left) * (box.bottom - box.top);
  const byId = controls.filter((control) => control.id === id);
  const found = byId.length ? byId : controls.filter((control) => control.label === label);
  return found.sort((a, b) => area(b) - area(a))[0];
}

/** Raw `screencap`: a header of 12 or 16 bytes (width, height, format, color space), then RGBA. */
export function fillOf(raw: Buffer, { box }: Control): Fill {
  const width = raw.readUInt32LE(0);
  const height = raw.readUInt32LE(4);
  const header = raw.length - width * height * 4;
  if (header !== 12 && header !== 16) throw new Error(`screencap: ${raw.length} bytes do not fit ${width}x${height}`);
  // The four corners, inside the border and away from the text.
  const inset = 8;
  const fills = [box.left + inset, box.right - 1 - inset].flatMap((x) =>
    [box.top + inset, box.bottom - 1 - inset].map((y): Fill => {
      if (x < 0 || y < 0 || x >= width || y >= height) return 'unknown';
      const [r, g, b] = raw.subarray(header + (y * width + x) * 4);
      if (g - r > 90 && g - b > 60) return 'green'; // #16a34a
      if (Math.max(r, g, b) - Math.min(r, g, b) < 20 && g > 195 && g < 230) return 'grey'; // #d1d5db
      return 'unknown';
    }),
  );
  return fills.every((fill) => fill === fills[0]) ? fills[0] : 'unknown';
}
