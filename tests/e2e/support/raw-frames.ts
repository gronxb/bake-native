// The stream of `screenrecord --output-format=frames`: one raw RGB frame each time the display's content
// changes. SurfaceFlinger feeds it directly, so a device without a video encoder can record too.
// A record: u32 length (of the rest), u32 width, u32 height, u32 stride, u32 format (3: RGB 888), then
// the pixels. On stdout the stream may start with a driver's warning line.

export interface RawFrame {
  width: number;
  height: number;
  stride: number;
  data: Buffer;
  /** The offset in the stream after this frame. */
  end: number;
}

const HEADER = 20;
const RGB_888 = 3;

/** Whether a frame's header starts at `p`. */
function startsFrame(buf: Buffer, p: number): boolean {
  if (p + HEADER > buf.length) return false;
  const [length, width, height, stride, format] = [0, 4, 8, 12, 16].map((at) => buf.readUInt32LE(p + at));
  return format === RGB_888 && stride === width * 3 && length === HEADER - 4 + stride * height;
}

/** The whole frames of a recorded stream. The last one is left out when the recording stopped inside it. */
export function parseRawFrames(buf: Buffer): RawFrame[] {
  const frames: RawFrame[] = [];
  let p = startsFrame(buf, 0) ? 0 : buf.indexOf(10) + 1;
  while (startsFrame(buf, p)) {
    const end = p + 4 + buf.readUInt32LE(p);
    if (end > buf.length) break;
    frames.push({
      width: buf.readUInt32LE(p + 4),
      height: buf.readUInt32LE(p + 8),
      stride: buf.readUInt32LE(p + 12),
      data: buf.subarray(p + HEADER, end),
      end,
    });
    p = end;
  }
  return frames;
}
