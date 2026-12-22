import { Pressable, Text, View } from '@bake-native/octane';
import { useState } from 'octane';

// Tidewater Line ridership. All numbers are generated from a fixed seed, so the first
// frame is identical at build time and at launch.
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const PATTERN = [2380, 2610, 2720, 2890, 3040, 1460, 1190];

// 30 days ending Sun, Nov 23 (so day 0 is Sat, Bake 25).
const DAYS_30 = (() => {
  let seed = 11;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const out = [];
  for (let i = 0; i < 30; i++) {
    const dow = (5 + i) % 7;
    const d = 25 + i;
    const date = d <= 31 ? 'Bake ' + d : 'Nov ' + (d - 31);
    const trend = 0.93 + (0.07 * i) / 29;
    out.push({ day: WEEKDAYS[dow], date, riders: Math.round(PATTERN[dow] * (0.92 + 0.16 * rnd()) * trend) });
  }
  return out;
})();

const RANGES = [
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
];

const META = {
  '7d': { prior: '+4.2% vs prior 7 days', onTime: '96.4', trip: '21', tripNote: 'Same as prior 7 days' },
  '30d': { prior: '+2.7% vs prior 30 days', onTime: '94.8', trip: '22', tripNote: '+1 min vs prior 30 days' },
};
const ON_TIME_TARGET = 95;

const STATIONS = [
  { id: 'bayfront', name: 'Bayfront', share: 0.24 },
  { id: 'riverside', name: 'Riverside', share: 0.18 },
  { id: 'quarry', name: 'Old Quarry', share: 0.15 },
  { id: 'northgate', name: 'Northgate', share: 0.14 },
  { id: 'linden', name: 'Linden Ave', share: 0.1 },
];

// Chart geometry in viewBox units; the svg scales to the card width.
const VB_W = 600;
const VB_H = 180;

function commas(n) {
  const s = String(Math.round(n));
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ',';
    out += s[i];
  }
  return out;
}

// A bar with rounded top corners, anchored to the baseline.
function barPath(x, w, h) {
  const r = Math.min(5, w / 2, h);
  const y = VB_H - h;
  return (
    'M' + x + ' ' + VB_H +
    'V' + (y + r) +
    'Q' + x + ' ' + y + ' ' + (x + r) + ' ' + y +
    'H' + (x + w - r) +
    'Q' + (x + w) + ' ' + y + ' ' + (x + w) + ' ' + (y + r) +
    'V' + VB_H + 'Z'
  );
}

export function Stats() @{
  const [range, setRange] = useState('7d');
  const [picked, setPicked] = useState(-1);

  const series = range === '7d' ? DAYS_30.slice(23) : DAYS_30;
  const n = series.length;
  const selected = picked >= 0 && picked < n ? picked : n - 1;
  const total = series.reduce((sum, d) => sum + d.riders, 0);
  const peak = Math.max(...series.map((d) => d.riders));
  const scaleMax = Math.ceil(peak / 1000) * 1000;
  const slot = VB_W / n;
  const barW = Math.max(2, slot - (n > 10 ? 6 : 24));
  const bars = series.map((d, i) => ({
    id: d.date,
    d: barPath(i * slot + (slot - barW) / 2, barW, Math.max(2, (d.riders / scaleMax) * VB_H)),
  }));
  const meta = META[range];
  const belowTarget = Number(meta.onTime) < ON_TIME_TARGET;
  const ticks =
    range === '7d'
      ? series.map((d) => ({ id: d.date, label: d.day, span: 'tick' }))
      : [
          { id: 'lead', label: '', span: 'tick-lead' },
          { id: 'Bake 27', label: 'Bake 27', span: 'tick-week' },
          { id: 'Nov 3', label: 'Nov 3', span: 'tick-week' },
          { id: 'Nov 10', label: 'Nov 10', span: 'tick-week' },
          { id: 'Nov 17', label: 'Nov 17', span: 'tick-week' },
        ];
  const pick = series[selected];

  <>
    <View accessibilityRole="main" class="demo">
      <View class="demo-head">
        <View class="demo-heading">
          <Text accessibilityRole="heading" class="demo-title">Ridership</Text>
          <Text class="demo-sub">Tidewater Line, all stations. Sample data.</Text>
        </View>
        <View class="segmented seg-2 range">
          @for (const r of RANGES; key r.id) {
            <Pressable
              class={r.id === range ? 'segment segment-on' : 'segment'}
              onPress={() => {
                setRange(r.id);
                setPicked(-1);
              }}
            >
              {r.label as string}
            </Pressable>
          }
        </View>
      </View>

      <View class="kpis">
        <View class="card kpi">
          <Text class="eyebrow">Riders</Text>
          <View class="stats-value">
            <Text class="num">{(total / 1000).toFixed(1) as string}</Text>
            <Text class="unit">k</Text>
          </View>
          <Text class="note">{meta.prior as string}</Text>
        </View>
        <View class="card kpi">
          <Text class="eyebrow">Daily average</Text>
          <View class="stats-value">
            <Text class="num">{commas(total / n) as string}</Text>
            <Text class="unit">/day</Text>
          </View>
          <Text class="note">{'Peak ' + commas(peak) + ' riders'}</Text>
        </View>
        <View class="card kpi">
          <Text class="eyebrow">On time</Text>
          <View class="stats-value">
            <Text class="num">{meta.onTime as string}</Text>
            <Text class="unit">%</Text>
          </View>
          <Text class={belowTarget ? 'note note-alert' : 'note'}>
            {(belowTarget ? 'Below the ' : 'Above the ') + ON_TIME_TARGET + '% target'}
          </Text>
        </View>
        <View class="card kpi">
          <Text class="eyebrow">Average trip</Text>
          <View class="stats-value">
            <Text class="num">{meta.trip as string}</Text>
            <Text class="unit">min</Text>
          </View>
          <Text class="note">{meta.tripNote as string}</Text>
        </View>
      </View>

      <View class="card chart-card">
        <View class="readout">
          <View class="demo-heading">
            <Text class="eyebrow">Daily riders</Text>
            <Text class="readout-value">{commas(pick.riders) as string}</Text>
          </View>
          <Text class="readout-date">{pick.day + ', ' + pick.date}</Text>
        </View>
        <View class="plot">
          <svg class="bars" viewBox={'0 0 ' + VB_W + ' ' + VB_H} aria-hidden="true">
            <path d={bars.map((bar) => bar.d).join(' ')} fill="currentColor" />
          </svg>
          <svg class="bars bars-on" viewBox={'0 0 ' + VB_W + ' ' + VB_H} aria-hidden="true">
            <path d={bars[selected].d} fill="currentColor" />
          </svg>
          <View class={n === 7 ? 'hits cols-7' : 'hits cols-30'}>
            @for (const d of series; key d.date) {
              <Pressable
                class="stats-hit"
                accessibilityRole="button"
                accessibilityLabel={d.day + ' ' + d.date + ': ' + d.riders + ' riders'}
                onPress={() => setPicked(series.indexOf(d))}
              />
            }
          </View>
        </View>
        <View class={n === 7 ? 'ticks cols-7' : 'ticks cols-30'}>
          @for (const t of ticks; key t.id) {
            <Text class={t.span}>{t.label as string}</Text>
          }
        </View>
      </View>

      <View class="section">
        <View class="section-head">
          <Text class="eyebrow">Busiest stations</Text>
          <Text class="eyebrow">{range === '7d' ? 'Last 7 days' : 'Last 30 days'}</Text>
        </View>
        <View accessibilityRole="list" class="card table">
          <View accessibilityRole="listitem" class="tr th">
            <Text class="eyebrow station-name">Station</Text>
            <Text class="eyebrow station-share">Share</Text>
            <Text class="eyebrow th-right">Riders</Text>
          </View>
          @for (const s of STATIONS; key s.id) {
            <View accessibilityRole="listitem" class="tr">
              <Text class="td-name">{s.name as string}</Text>
              <View class="track">
                <View class="stats-fill" style={{ width: Math.round((s.share / STATIONS[0].share) * 100) + '%' }} />
              </View>
              <Text class="td-num">{commas(total * s.share) as string}</Text>
            </View>
          }
        </View>
      </View>
    </View>
  </>
}
