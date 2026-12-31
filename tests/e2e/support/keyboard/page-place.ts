// Where the page is in each frame of a keyboard recording, read from more than one label. Android 9 can draw its
// keyboard before the page hears of it: then the keyboard covers a label at the bottom while the page still stands.

type Samples = readonly (number | null)[];

/** The page's place in one frame, and the labels that say so. Null when no label is found, or when two disagree. */
export interface PagePlace {
  at: number | null;
  read: string;
}

/** `found`: how far up each label is in each frame, by the label's name. All labels are rows of the same form. */
export function pagePlaces(found: Readonly<Record<string, Samples>>): PagePlace[] {
  const labels = Object.entries(found);
  const [frames] = labels.map(([, samples]) => samples.length);
  for (const [name, samples] of labels)
    if (samples.length !== frames) throw new Error(`"${name}" has ${samples.length} frames, not ${frames}`);
  return Array.from({ length: frames }, (_, i) => {
    const seen = labels.flatMap(([name, samples]) => (samples[i] === null ? [] : [{ name, at: samples[i] }]));
    if (!seen.length) return { at: null, read: 'no label' };
    if (seen.some(({ at }) => at !== seen[0].at))
      return { at: null, read: `they disagree: ${seen.map(({ name, at }) => `${name} ${at}`).join(', ')}` };
    return { at: seen[0].at, read: seen.map(({ name }) => name).join(' + ') };
  });
}

/** One line for each frame: its number, its time since the first frame if there is one, its place, the labels. */
export function describePlaces(places: readonly PagePlace[], times?: readonly number[]): string {
  return places
    .map(
      ({ at, read }, i) => `${i}: ${times ? `${Math.round(times[i] - times[0])} ms, ` : ''}${at ?? 'null'} (${read})`,
    )
    .join('\n');
}
