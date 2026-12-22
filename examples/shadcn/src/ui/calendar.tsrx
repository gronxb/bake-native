import { Pressable, View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';
import { buttonVariants } from './button.tsrx';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const monthName = (m) => MONTHS[m];

export function Calendar(props) @{
  const y = props.month.year;
  const m = props.month.month;
  const first = new Date(y, m, 1).getDay();
  const days = new Date(y, m + 1, 0).getDate();
  const weeks = Array.from({ length: Math.ceil((first + days) / 7) }, (_, w) =>
    ({ w, cells: Array.from({ length: 7 }, (_, k) => ({ k, d: w * 7 + k - first + 1 })) }));
  const shift = (n) => {
    const t = new Date(y, m + n, 1);
    props.onMonthChange({ year: t.getFullYear(), month: t.getMonth() });
  };
  <View class={cn('flex flex-col gap-2 p-1', props.class)}>
    <View class="flex flex-row h-8 items-center justify-between">
      <Pressable accessibilityRole="button" accessibilityLabel="Previous month" class={buttonVariants({ variant: 'ghost', size: 'icon' })} onPress={() => shift(-1)}>
        <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6" /></svg>
      </Pressable>
      <View aria-live="polite" class="text-sm font-medium">{MONTHS[m] + ' ' + y}</View>
      <Pressable accessibilityRole="button" accessibilityLabel="Next month" class={buttonVariants({ variant: 'ghost', size: 'icon' })} onPress={() => shift(1)}>
        <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6" /></svg>
      </Pressable>
    </View>
    <View accessibilityRole="grid" accessibilityLabel={MONTHS[m] + ' ' + y} class="flex flex-col gap-y-1">
      <View accessibilityRole="row" class="flex flex-row">
        @for (const [k, w] of WEEKDAYS.entries(); key w) {
          <View accessibilityRole="columnheader" accessibilityLabel={WEEKDAY_NAMES[k]} class="flex flex-row flex-1 h-6 items-center justify-center text-[0.8rem] text-muted-foreground">{w}</View>
        }
      </View>
      @for (const week of weeks; key week.w) {
        <Week cells={week.cells} days={days} month={m} year={y} selected={props.selected} today={props.today} onSelect={props.onSelect} />
      }
    </View>
  </View>
}

// One week: a row of seven gridcells (a component per row and per cell keeps each `@for` row
// one template: strict AOT).
function Week(props) @{
  <View accessibilityRole="row" class="flex flex-row">
    @for (const c of props.cells; key c.k) {
      <Day d={c.d} days={props.days} month={props.month} year={props.year} selected={props.selected} today={props.today} onSelect={props.onSelect} />
    }
  </View>
}

// One day's gridcell: empty before the 1st and after the last day, else the day's button.
function Day(props) @{
  const y = props.year;
  const m = props.month;
  const d = props.d;
  const inMonth = d >= 1 && d <= props.days;
  const same = (a) => a && a.year === y && a.month === m && a.day === d;
  <View accessibilityRole="gridcell" accessibilityState={{ selected: inMonth ? !!same(props.selected) : undefined }} class="flex flex-row size-8 items-center justify-center">
    @if (inMonth) {
      <Pressable
        accessibilityLabel={MONTHS[m] + ' ' + d + ', ' + y}
        class={cn('flex flex-row size-8 items-center justify-center rounded-md border border-transparent text-sm', same(props.selected) ? 'bg-primary text-primary-foreground' : same(props.today) ? 'bg-muted' : '')}
        onPress={() => props.onSelect({ year: y, month: m, day: d })}
      >
        {String(d)}
      </Pressable>
    }
  </View>
}
