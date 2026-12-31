// Where a gallery tile really is, by the pixels, to compare with the bounds that the product reports for it.
//   drawnTile(shot, bounds)            the tile around the middle of `bounds` in a full-size screenshot
//   shiftInFrame(frame, shot, tile)    how far the tile lies from there in a recorded (smaller) frame

type Rect = [number, number, number, number];
interface Pixels {
  width: number;
  height: number;
  stride: number;
  data: Uint8Array;
}

/** All pixels of a line have one color (up to 2 steps): the gap beside a tile, never a line through a photo. */
function plain(f: Pixels, count: number, at: (i: number) => number): boolean {
  for (let c = 0; c < 3; c++) {
    let low = 255;
    let high = 0;
    for (let i = 0; i < count; i++) {
      const v = f.data[at(i) + c]!;
      low = Math.min(low, v);
      high = Math.max(high, v);
    }
    if (high - low > 2) return false;
  }
  return true;
}

/** Walks from the middle of `bounds` to the gap or the screen's edge on each side. In pixels of `shot`. */
export function drawnTile(shot: Pixels, [x, y, w, h]: Rect): Rect {
  const cx = Math.round(x + w / 2);
  const cy = Math.round(y + h / 2);
  const [half, tall] = [Math.floor(w * 0.3), Math.floor(h * 0.3)];
  const column = (px: number) =>
    plain(shot, 2 * tall, (i) => Math.min(shot.height - 1, Math.max(0, cy - tall + i)) * shot.stride + px * 3);
  const row = (py: number) =>
    plain(shot, 2 * half, (i) => py * shot.stride + Math.min(shot.width - 1, Math.max(0, cx - half + i)) * 3);
  let [left, right, top, bottom] = [cx, cx, cy, cy];
  while (left > 0 && !column(left - 1)) left--;
  while (right < shot.width && !column(right)) right++;
  while (top > 0 && !row(top - 1)) top--;
  while (bottom < shot.height && !row(bottom)) bottom++;
  return [left, top, right - left, bottom - top];
}

/** The shift [dx, dy], in pixels of `frame`, at which the frame shows the screenshot's `tile` best. */
export function shiftInFrame(frame: Pixels, shot: Pixels, [x, y, w, h]: Rect, reach = 40): [number, number] {
  const scale = frame.width / shot.width;
  const box = Math.max(1, Math.round(1 / scale));
  const points: { x: number; y: number; rgb: number[] }[] = [];
  for (let j = 0; j < 20; j++)
    for (let i = 0; i < 20; i++) {
      const fx = Math.round((x + w * (0.05 + (0.9 * i) / 19)) * scale);
      const fy = Math.round((y + h * (0.05 + (0.9 * j) / 19)) * scale);
      const rgb = [0, 0, 0];
      for (let b = 0; b < box; b++)
        for (let a = 0; a < box; a++) {
          const sx = Math.min(shot.width - 1, Math.floor(fx / scale) + a);
          const sy = Math.min(shot.height - 1, Math.floor(fy / scale) + b);
          for (let c = 0; c < 3; c++) rgb[c]! += shot.data[sy * shot.stride + sx * 3 + c]! / box / box;
        }
      points.push({ x: fx, y: fy, rgb });
    }
  let best: { error: number; at: [number, number] } = { error: Infinity, at: [0, 0] };
  for (let dy = -reach; dy <= reach; dy++)
    for (let dx = -reach; dx <= reach; dx++) {
      let error = 0;
      for (const p of points) {
        const [px, py] = [p.x + dx, p.y + dy];
        if (px < 0 || py < 0 || px >= frame.width || py >= frame.height) error += 765;
        else for (let c = 0; c < 3; c++) error += Math.abs(frame.data[py * frame.stride + px * 3 + c]! - p.rgb[c]!);
        if (error >= best.error) break;
      }
      if (error < best.error) best = { error, at: [dx, dy] };
    }
  return best.at;
}
