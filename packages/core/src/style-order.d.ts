type StyleObject = Record<string, unknown>;

/** Writes the declarations of `part` after those of `style`. */
export function addDeclarations(style: StyleObject, part: StyleObject): StyleObject;
/** Writes one padding, margin or flex declaration after those of `style`, a shorthand as its longhands. */
export function addLonghands(style: StyleObject, name: string, value: unknown): void;
/** Whether another name in `style` sets a side that the property `written` sets, one of the two being a shorthand. */
export function overlapsStyle(style: StyleObject, written: string, before?: boolean): boolean;
/** `style` with each side that two names set written once, by the later one. The same object when there is none. */
export function inSourceOrder<T extends StyleObject>(style: T): T;
/** As `inSourceOrder`, but only for a shorthand after a longhand: the core reads a longhand over its shorthand. */
export function encoderOrder<T extends StyleObject>(style: T): T;
/** `base` and then each of `parts`, as one style in source order. */
export function mergeStyle(base: StyleObject, ...parts: (StyleObject | null | undefined)[]): StyleObject;
/** As `inSourceOrder`, for a renderer that writes only the property that changed to a DOM element. */
export function webSourceOrder<T extends StyleObject>(style: T): T;
