// Shared by the product-detail specs under scenarios/ and platform/.
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';

export function cover(red: number, green: number, blue: number) {
  const png = new PNG({ width: 2, height: 2 });
  png.data.fill(Buffer.from([red, green, blue, 255]));
  return 'data:image/png;base64,' + PNG.sync.write(png).toString('base64');
}

export function centerColor(path: string): number[] {
  const { width, height, data } = PNG.sync.read(readFileSync(path));
  const offset = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
  return [...data.subarray(offset, offset + 3)];
}

/** The deep link every product-detail test opens: a product id with a title and cover to show first. */
export const launch = {
  screen: '/product',
  screenParams: {
    id: '80',
    title: 'Weekend offer',
    imageUrl: cover(220, 38, 38),
  },
};
