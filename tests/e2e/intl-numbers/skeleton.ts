import type { Options } from './options.ts';

// prettier-ignore
const UNIT_TYPES: Record<string, string> = {
  area: 'acre hectare', concentr: 'percent', mass: 'gram kilogram ounce pound stone', temperature: 'celsius fahrenheit',
  digital: 'bit byte gigabit gigabyte kilobit kilobyte megabit megabyte petabyte terabit terabyte', angle: 'degree',
  duration: 'day hour microsecond millisecond minute month nanosecond second week year',
  length: 'centimeter foot inch kilometer meter mile mile-scandinavian millimeter yard',
  volume: 'fluid-ounce gallon liter milliliter',
};
const unitId = (name: string) =>
  `${Object.keys(UNIT_TYPES).find((type) => UNIT_TYPES[type].split(' ').includes(name))}-${name}`;

/**
 * The ICU number skeleton that Hermes sends for these options: `initializeSkeleton` in
 * tools/build-hermes/intl/PlatformIntlBake.cpp, with the digits the standard gives when the options set none.
 */
export function skeleton(o: Options): string {
  const tokens: string[] = [];
  const notation = o.notation ?? 'standard';
  if (o.style === 'currency') {
    tokens.push(`currency/${o.currency}`);
    const width = { code: 'iso-code', narrowSymbol: 'narrow', name: 'full-name' }[o.currencyDisplay as string];
    if (width) tokens.push(`unit-width-${width}`);
  } else if (o.style === 'percent') tokens.push('percent', 'scale/100');
  else if (o.style === 'unit') {
    const [unit, per] = o.unit!.split('-per-');
    tokens.push(`measure-unit/${unitId(unit)}`);
    if (per) tokens.push(`per-measure-unit/${unitId(per)}`);
    tokens.push(`unit-width-${{ narrow: 'narrow', long: 'full-name' }[o.unitDisplay as string] ?? 'short'}`);
  }
  if (notation === 'compact') tokens.push(o.compactDisplay === 'long' ? 'compact-long' : 'compact-short');
  else if (notation !== 'standard') tokens.push(notation);
  tokens.push(...digits(o, notation), 'rounding-mode-half-up');
  if ((o.minimumIntegerDigits ?? 1) > 1) tokens.push(`integer-width/+${'0'.repeat(o.minimumIntegerDigits!)}`);
  if (o.useGrouping === false) tokens.push('group-off');
  const accounting = o.style === 'currency' && o.currencySign === 'accounting';
  const sign = { never: 'never', always: 'always', exceptZero: 'except-zero' }[o.signDisplay as string];
  if (sign === 'never') tokens.push('sign-never');
  else if (sign) tokens.push(`sign-${accounting ? 'accounting-' : ''}${sign}`);
  else if (accounting) tokens.push('sign-accounting');
  return tokens.join(' ');
}

function digits(o: Options, notation: string): string[] {
  const { minimumSignificantDigits: minimum, maximumSignificantDigits: maximum } = o;
  if (minimum !== undefined || maximum !== undefined)
    return ['@'.repeat(minimum ?? 1) + '#'.repeat((maximum ?? 21) - (minimum ?? 1))];
  if (notation === 'compact' && o.minimumFractionDigits === undefined && o.maximumFractionDigits === undefined)
    return [];
  // The currency's own digits count only in the standard notation.
  const own = o.style === 'currency' && notation === 'standard' ? ({ KRW: 0, KWD: 3 }[o.currency!] ?? 2) : undefined;
  const least = o.minimumFractionDigits ?? Math.min(own ?? 0, o.maximumFractionDigits ?? Infinity);
  const most = o.maximumFractionDigits ?? Math.max(own ?? (o.style === 'percent' ? 0 : 3), least);
  return [most === 0 ? 'precision-integer' : `.${'0'.repeat(least)}${'#'.repeat(most - least)}`];
}
