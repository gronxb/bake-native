// Shared by the scheme-auth specs under scenarios/ and platform/.
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';

/** Build a tiny valid solid-color PNG data URI so pixel assertions work identically on every target. */
export function solidPngDataUri(r: number, g: number, b: number): string {
  const png = new PNG({ width: 4, height: 4 });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = r;
    png.data[i + 1] = g;
    png.data[i + 2] = b;
    png.data[i + 3] = 255;
  }
  return `data:image/png;base64,${PNG.sync.write(png).toString('base64')}`;
}

/** Mean RGB of the central 60% of a PNG screenshot (ignoring rounded borders / shadows). */
export function meanCenterRgb(pngPath: string): [number, number, number] {
  const png = PNG.sync.read(readFileSync(pngPath));
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  const y0 = Math.floor(png.height * 0.2);
  const y1 = Math.ceil(png.height * 0.8);
  const x0 = Math.floor(png.width * 0.2);
  const x1 = Math.ceil(png.width * 0.8);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * png.width + x) * 4;
      r += png.data[i];
      g += png.data[i + 1];
      b += png.data[i + 2];
      n++;
    }
  }
  return [r / n, g / n, b / n];
}
