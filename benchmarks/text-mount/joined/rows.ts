// Words whose letters change their form next to each other. App.tsrx and picture.mjs both read them.

export interface Word {
  name: string;
  /** Before the text inside, the text inside, after it. A plain word has only the first. */
  parts: [string] | [string, string, string];
  serif?: boolean;
}

export const WIDTH = 300;
/** px. Every row has this height. */
export const HEIGHT = 76;
/** px. A bar in a colour of its own above the rows: picture.mjs finds the page in a picture by it. */
export const MARK = { height: 8, color: '#ff00ff' };

export const WORDS: Word[] = [
  { name: 'arabic-plain', parts: ['\u0645\u062d\u0645\u062f'] },
  { name: 'arabic-middle-coloured', parts: ['\u0645', '\u062d\u0645', '\u062f'] },
  { name: 'fi-plain', parts: ['find'] },
  { name: 'fi-coloured', parts: ['f', 'in', 'd'] },
  { name: 'fi-serif-plain', parts: ['find'], serif: true },
  { name: 'fi-serif-coloured', parts: ['f', 'in', 'd'], serif: true },
];
