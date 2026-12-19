import type { NativeView } from '@bake-native/core';

export type Preload = 'auto' | 'metadata' | 'none';

export interface Metadata {
  duration: number;
  width: number;
  height: number;
}

export interface Progress {
  currentTime: number;
  duration: number;
}

export interface Failure {
  code: string;
  message: string;
}

/**
 * The platform player behind the built-in <video> element (bake_document::media): AVPlayerLayer on iOS / macOS, MediaPlayer + TextureView on Android, Media Foundation in a child window on Windows. Internal: apps write <video>; the core turns its attributes, CSS and state into these props and the player's events into the element's DOM events. No system controls.
 * @role group
 * @size 300 150 reports
 * @element bake-view-video
 */
export interface Video extends NativeView {
  /** The media URL as the host opens it: asset://<file> (a bundle asset), https: or a path next to the bundle. */
  source?: string;
  /**
   * Start playing once the media can play (the player attaches after hydration, so never on the baked first frame).
   * @default false
   */
  autoplay?: boolean;
  /**
   * @default false
   */
  muted?: boolean;
  /**
   * @default false
   */
  loop?: boolean;
  /**
   * 'none': open the source only on play().
   * @default 'auto'
   */
  preload?: Preload;
  /**
   * Show the picture once a frame is decoded. False while the core draws the poster (until the first play).
   * @default false
   */
  showFrames?: boolean;
  /** The picture's rect (CSS px, from the content box's top-left), from object-fit / object-position. It may overflow the box: the view clips it. Unset: the whole box. */
  fitX?: number;
  fitY?: number;
  fitWidth?: number;
  fitHeight?: number;
  /** The media's duration (s) and natural size (px) are known. */
  onLoadedMetadata(event: Metadata): void;
  /** Playback started (play(), autoplay); a loop restarting is not a new play. */
  onPlay(): void;
  /** Playback paused (pause(), or the end without loop: then onEnded follows). */
  onPause(): void;
  /** Playback reached the end (not while looping). */
  onEnded(): void;
  /**
   * The playback position moved (at most every 250 ms; the last position always arrives).
   * @throttle 250
   */
  onTimeUpdate(event: Progress): void;
  /** The media failed to load or play. */
  onError(event: Failure): void;
  /** Starts playback; resolves once the player accepted it (before the media is ready, once it is). */
  play(): Promise<void>;
  pause(): Promise<void>;
  /** Moves the playback position (currentTime = seconds); resolves once the frame there is shown. */
  seek(seconds: number): Promise<void>;
}
