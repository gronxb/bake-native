export interface FirstFrame {
  frames: number;
  fps: number;
  /** First frame that differs from the first one (the list reacting to the tap); -1: none. */
  tapFrame: number;
  /** First frame of the new screen's content (not blank, far from the list over most of the
   *  area's height, so not the tapped row's highlight); -1: none. */
  contentFrame: number;
  /** Flat frames (white or one color) between the tap and the content. */
  blankFrames: number;
  /** The gray level of the first blank frames (255: white). */
  blankLevels: number[];
  tapToContentMs: number | null;
  /** Frames from the content on that differ from the last frame (another screen first). */
  jumpFrames: number;
}
/** A part of the picture, in shares of its width and height. */
export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface FirstFrameOptions {
  fps?: number;
  afterMs?: number;
  top?: number;
  /** Share of the height left out at the bottom when looking for blank frames and content. */
  bottom?: number;
  /** The same for the tap (0: the tapped row can stand at the very bottom). */
  tapBottom?: number;
  blank?: number;
  content?: number;
  band?: number;
  /** Where the system marks the touch: only a change there starts the clock. */
  startArea?: Area;
}
export const W: number;
export const H: number;
export function analyzeFirstFrame(video: string, options?: FirstFrameOptions): FirstFrame;
/** `start`: the frames of the start area, of any one size. */
export function analyzeFrames(
  frames: Uint8Array[],
  options?: Omit<FirstFrameOptions, 'startArea'> & { start?: Uint8Array[] },
): FirstFrame;
export function areaFrames(video: string, area: Area, fps?: number): Uint8Array[];
export function changedBand(a: Uint8Array, b: Uint8Array, y0: number, y1: number): number;
export function grayFrames(video: string, fps?: number): Uint8Array[];
