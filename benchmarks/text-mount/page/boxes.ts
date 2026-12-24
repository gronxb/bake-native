// The pages for #1017: boxes without a border, which must not pay for the joins of a border with a color per side.
import { UPDATE } from './rows.ts';

/** Views with a background and nothing else, all of them on the screen: a view beyond it would not be painted. */
export const BOXES = 1000;
export const BOX = { width: 8, height: 9, gap: 1 };
/** px. Fits a 360 px wide screen. */
export const PAGE = 360;
/** The 200 boxes in text: so many paragraphs of one line, each with so many boxes (Boxes.tsrx writes them out). */
export const PARAGRAPHS = 20;
export const SPANS = 10;

/** The background of all boxes after `time` updates. No two updates have the same. */
export const colorAt = (time: number) => `rgb(${time * 4}, 80, 160)`;

/** On the page beside the boxes. android.mjs looks for the last one after the updates. */
export const stepText = (time: number) => `step ${time} of ${UPDATE.times}`;
