type StyleObject = Record<string, unknown>;

/** Writes the declarations of `part` after those of `style`. */
export function addDeclarations(style: StyleObject, part: StyleObject): StyleObject;
/** For the encoder: writes a padding, margin or flex declaration after those of `style`, a number as its longhands. */
export function addLonghands(style: StyleObject, name: string, value: unknown): void;
/** For the web: the same under its own name. Only an axis becomes its two sides, and a number for flex a CSS text. */
export function addWhole(style: StyleObject, name: string, value: unknown): void;
/** Whether another name in `style` sets a side that the property `written` sets, one of the two being a shorthand. */
export function overlapsStyle(style: StyleObject, written: string, before?: boolean): boolean;
/** `style` with each side that two names set written once, by the later one. The same object when there is none. */
export function inSourceOrder<T extends StyleObject>(style: T): T;
/** As `inSourceOrder`, but only for a shorthand after a longhand: the core reads a longhand over its shorthand. */
export function encoderOrder<T extends StyleObject>(style: T): T;
/** For the web: `style` with the variable that controls.css gives the placeholder of a text field as its color. */
export function withPlaceholderColor<T>(style: T, color: string | null | undefined): T | StyleObject;
/** `base` and then each of `parts`, as one style in source order. */
export function mergeStyle(base: StyleObject, ...parts: (StyleObject | null | undefined)[]): StyleObject;
/** The value without the comment that `webSourceOrder` wrote. */
export function unmarked<T>(value: T): T;
/**
 * For a renderer that writes only the property that changed to a DOM element: where two names set one side, each
 * value of the family carries the text of the family as a comment. Nothing is split.
 */
export function webSourceOrder<T extends StyleObject>(style: T): T;
