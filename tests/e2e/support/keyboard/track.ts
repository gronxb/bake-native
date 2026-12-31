// Where a label is in each frame of a keyboard recording. Frames are gray and FRAME_WIDTH pixels wide.
import type { RawFrame } from '../raw-frames.ts';

export const FRAME_WIDTH = 400;

type Box = { x: number; y: number; width: number; height: number };

/** The part of each frame to look at: the label's columns, from `range` pixels above it to 4 below. */
export interface LabelCrop {
  x: number;
  y: number;
  width: number;
  height: number;
  labelHeight: number;
  range: number;
}

/** `label` and `travel` are in the units of a viewport that is `width` wide. */
export function labelCrop(label: Box, width: number, travel: number): LabelCrop {
  const scale = FRAME_WIDTH / width;
  const labelHeight = Math.round(label.height * scale);
  const range = Math.round(travel * scale) + 4;
  return {
    x: Math.round(label.x * scale),
    y: Math.round(label.y * scale) - range,
    width: Math.min(90, Math.round(label.width * scale)),
    height: labelHeight + range + 4,
    labelHeight,
    range,
  };
}

/** The crop of every raw frame, as gray bytes one after the other. */
export function cropRawFrames(frames: readonly RawFrame[], crop: LabelCrop): Buffer {
  const out = Buffer.alloc(frames.length * crop.width * crop.height);
  let at = 0;
  for (const { width, height, stride, data } of frames) {
    if (width !== FRAME_WIDTH) throw new Error(`Expected frames ${FRAME_WIDTH} px wide, got ${width}`);
    if (crop.x < 0 || crop.y < 0 || crop.x + crop.width > width || crop.y + crop.height > height)
      throw new Error(`The label's way ${JSON.stringify(crop)} is outside the ${width}x${height} frame`);
    for (let y = crop.y; y < crop.y + crop.height; y++)
      for (let x = crop.x; x < crop.x + crop.width; x++) {
        const i = y * stride + x * 3;
        out[at++] = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      }
  }
  return out;
}

/** How far up the label is in each frame, against the first frame. Null where it is not visible. */
export function labelPositions(bytes: Buffer, crop: LabelCrop): (number | null)[] {
  const { width: w, height, labelHeight, range } = crop;
  const ink = Array.from({ length: w * labelHeight }, (_, i) => i).filter((i) => bytes[range * w + i] < 170);
  if (ink.length <= 30) throw new Error(`The first frame shows only ${ink.length} dark pixels of the label`);
  const samples: (number | null)[] = [];
  for (let offset = 0; offset < bytes.length; offset += w * height) {
    let best = Infinity;
    let shift = 0;
    for (let row = 0; row <= range + 4; row++) {
      let error = 0;
      for (const i of ink) error += Math.abs(bytes[offset + row * w + i] - bytes[range * w + i]);
      if (error < best) {
        best = error;
        shift = range - row;
      }
    }
    samples.push(best / ink.length < 50 ? shift : null);
  }
  return samples;
}
