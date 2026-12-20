import { transform } from '@bake-native/react';
import { Pose } from './views';

// The tilted card of ../../src/perspective.js: the print in two triangles per quarter, each
// triangle's affine map from the projected corners.

const degrees = 180 / Math.PI;
const divisions = 2;

export type Tile = ReturnType<typeof makeTiles>[number];

export function makeTiles() {
  // Two triangles share a diagonal. Both use exactly the same projected vertices along every seam.
  return Array.from({ length: divisions * divisions * 2 }, (_, i) => {
    const col = Math.floor(i / 2) % divisions,
      row = Math.floor(i / (2 * divisions));
    return {
      i,
      col,
      row,
      upper: i % 2 === 0,
      left: (col * 50 + '%') as `${number}%`,
      top: (row * 50 + '%') as `${number}%`,
      sheetLeft: `${((1 - col) * 100) / 3}%` as const,
      sheetTop: `${((1 - row) * 100) / 3}%` as const,
      pose: new Pose(),
      clip: new Pose(),
      unclip: new Pose(),
    };
  });
}

export function sizeClips(tiles: Tile[], width: number, height: number) {
  const angle = Math.atan2(height, width);
  for (const tile of tiles) {
    // A rotated, clipped rectangle cuts the print on its diagonal; its child cancels the rotation.
    const offset = (tile.upper ? -1 : 1) * ((1.5 * height) / divisions - 0.28);
    const tx = -Math.sin(angle) * offset,
      ty = Math.cos(angle) * offset;
    tile.clip.set(
      transform()
        .translate(tx, ty)
        .rotate(angle * degrees),
    );
    tile.unclip.set(
      transform()
        .rotate(-angle * degrees)
        .translate(-tx, -ty),
    );
  }
}

export function projectTiles(tiles: Tile[], width: number, height: number, touchX: number, touchY: number) {
  const yaw = touchX * 0.37,
    pitch = touchY * 0.37;
  const cx = Math.cos(yaw),
    sx = Math.sin(yaw),
    cy = Math.cos(pitch),
    sy = Math.sin(pitch);
  const focal = 1.48 * height,
    w = width / divisions,
    h = height / divisions;
  const points = [];
  for (let row = 0; row <= divisions; row++) {
    for (let col = 0; col <= divisions; col++) {
      const x = col * w - width / 2,
        y = row * h - height / 2;
      // Positive depth brings the touched corner toward the viewer.
      const scale = focal / (focal - sx * x - cx * sy * y);
      points.push({ x: (cx * x - sx * sy * y) * scale, y: cy * y * scale });
    }
  }
  for (const tile of tiles) {
    const i = tile.row * (divisions + 1) + tile.col;
    const tl = points[i],
      br = points[i + divisions + 2];
    const tr = points[i + 1],
      bl = points[i + divisions + 1];
    const a = (tile.upper ? tr.x - tl.x : br.x - bl.x) / w;
    const b = (tile.upper ? tr.y - tl.y : br.y - bl.y) / w;
    const c = (tile.upper ? br.x - tr.x : bl.x - tl.x) / h;
    const d = (tile.upper ? br.y - tr.y : bl.y - tl.y) / h;
    const x = (tl.x + br.x) / 2 - ((tile.col + 0.5) * w - width / 2);
    const y = (tl.y + br.y) / 2 - ((tile.row + 0.5) * h - height / 2);
    // Decompose the triangle's affine map into the renderer's rotation and scale primitives.
    const sum = Math.hypot(a + d, b - c),
      diff = Math.hypot(a - d, b + c);
    const l = Math.atan2(b - c, a + d),
      r = Math.atan2(b + c, a - d);
    tile.pose.set(
      transform()
        .translate(x, y)
        .rotate(((l + r) * degrees) / 2)
        .scale((sum + diff) * 0.501, (sum - diff) * 0.501)
        .rotate(((l - r) * degrees) / 2),
    );
  }
}

// Intersect the touch ray with the tilted card so the light stays under the contact.
export function surfacePoint(height: number, touchX: number, touchY: number, x: number, y: number) {
  const cx = Math.cos(touchX * 0.37),
    sx = Math.sin(touchX * 0.37);
  const cy = Math.cos(touchY * 0.37),
    sy = Math.sin(touchY * 0.37);
  const focal = 1.48 * height;
  const a = cx + (x * sx) / focal,
    b = -sx * sy + (x * cx * sy) / focal;
  const c = (y * sx) / focal,
    d = cy + (y * cx * sy) / focal;
  const det = a * d - b * c;
  return { x: (d * x - b * y) / det, y: (a * y - c * x) / det };
}
