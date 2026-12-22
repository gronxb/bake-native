import type { Transform } from './transform.js';

/** The existing input or textarea element exposed by a TextInput ref. */
export interface TextInputHandle {
  focus(): void;
  blur(): void;
}

/**
 * What the `ref` of a `View`, `Text`, or `Pressable` holds: direct transform/opacity updates
 * without a render, plus on-demand window measurement via `measureInWindow`.
 *
 *   const trigger = useRef<ViewRef>(null);
 *   <Pressable ref={trigger} onPress={() => {
 *     trigger.current?.measureInWindow((x, y, width, height) => { ... });
 *   }} />
 *
 * `setTransform` and `setOpacity` write the inline style on web and update the native layer
 * directly on native targets (no render, no batch, no restyle, no layout). `measureInWindow`
 * measures the bounding box in OS window CSS px (the same coordinate space `<Modal>` uses),
 * including scroll offsets and transforms.
 */
export interface ViewRef {
  /** Sets the view's transform: `transform().translate(x, y).rotate(deg).scale(s)`. */
  setTransform(transform: Transform): void;
  /** Replaces the transform with a translation, equivalent to setTransform(transform().translate(x, y)). */
  setTransform(x: number, y: number): void;
  /** Sets the view's opacity, 0 ... 1. */
  setOpacity(opacity: number): void;
  /**
   * Measures the view's bounding box in OS window CSS px (matching `<Modal>` coordinates),
   * including scroll offsets and transforms, and invokes `callback(x, y, width, height)`.
   * Calls `callback(0, 0, 0, 0)` if the node is detached or unmounted.
   */
  measureInWindow(callback: (x: number, y: number, width: number, height: number) => void): void;
}
