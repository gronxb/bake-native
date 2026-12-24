// The conditions of #995: images that Android 9 may not draw in a card that is turned. The first one has the values of
// the back of a card in examples/holo-cards. Each `card-…` changes ONE thing of it, so a condition that is
// drawn names what the loss needs. The screens (../react, ../octane) show one at a time, because the number of
// layers on the screen is a condition itself. tests/e2e/scenarios/tilted-images reads all of them in one run.
//
// EXPECTED on Android 9 (API 28, Skia renderer), written before the first run. `lost`: the blue of the stage shows
// instead of the photo. Seen in Holo Cards itself: only that the back is lost. Everything else follows from the
// reading that a half-transparent box with `overflow: hidden` is the trigger, because it gets a layer of its own.
//   lost    card, card-half, card-no-image-inside, card-one-copy, card-no-skew, card-still, card-small,
//           simple, simple-eight, card-again
//   drawn   card-opaque, card-image-alpha, simple-straight
//   open    card-clip-group and card-group: the same veil in a layer made by saveLayerAlpha, clipped and not.
//           card-straight and card-square: whether the turned clip or its round corners are needed too.
// Every other platform, and Android 9 with the OpenGL renderer: all drawn. The control: drawn everywhere.

export interface Condition {
  id: string;
  /** How many tiles lie in one place. The card has eight, each with its own half-transparent box. */
  copies: number;
  /** The clip around the print is turned by 30 degrees, and its content back. */
  turned: boolean;
  /** The tile has an uneven scale between two turns, which is a turn by 8 degrees and a skew. */
  skewed: boolean;
  /** Print, photo and veil have round corners: a clip by a path instead of a rectangle. */
  rounded: boolean;
  /**
   * What lies over the photo at `alpha`: `clip` a box with `overflow: hidden` (Android's own layer for the view),
   * `clip-group` the same with an outline, which makes BakeView.draw use saveLayerAlpha instead, `group` a box
   * without `overflow: hidden` (saveLayerAlpha too), `none` the green image alone, without a box.
   */
  veil: 'clip' | 'clip-group' | 'group' | 'none';
  /** What is in the veil: an image, or a plain colored view. */
  inside: 'image' | 'view';
  alpha: number;
  /** The tile and a small view in the veil move in every frame, so its layer is drawn again each time. */
  moving: boolean;
  /** 160 x 200 instead of 280 x 390. */
  small: boolean;
}

const card: Condition = {
  id: 'card',
  copies: 8,
  turned: true,
  skewed: true,
  rounded: true,
  veil: 'clip',
  inside: 'image',
  alpha: 0.08,
  moving: true,
  small: false,
};
const simple: Condition = { ...card, id: 'simple', copies: 1, skewed: false, alpha: 0.5, moving: false, small: true };

export const CONDITIONS: readonly Condition[] = [
  card,
  { ...card, id: 'card-opaque', alpha: 1 },
  { ...card, id: 'card-half', alpha: 0.5 },
  { ...card, id: 'card-clip-group', veil: 'clip-group' },
  { ...card, id: 'card-group', veil: 'group' },
  { ...card, id: 'card-image-alpha', veil: 'none' },
  { ...card, id: 'card-no-image-inside', inside: 'view' },
  { ...card, id: 'card-one-copy', copies: 1 },
  { ...card, id: 'card-no-skew', skewed: false },
  { ...card, id: 'card-straight', turned: false, skewed: false },
  { ...card, id: 'card-square', rounded: false },
  { ...card, id: 'card-still', moving: false },
  { ...card, id: 'card-small', small: true },
  simple,
  { ...simple, id: 'simple-eight', copies: 8 },
  { ...simple, id: 'simple-straight', turned: false },
  // The first one once more. A different answer means that the order of the conditions matters.
  { ...card, id: 'card-again' },
];
