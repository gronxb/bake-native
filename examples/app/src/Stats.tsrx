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
    <style>
      .kpis {
        display: flex;
        flex-direction: row;
        flex-wrap: wrap;
        gap: var(--space-1);
      }
      .kpi {
        flex: 1 1 calc(50% - 4px);
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: var(--space-1);
        padding: var(--space-2);
      }
      .value {
        display: flex;
        flex-direction: row;
        align-items: flex-end;
        gap: 2px;
      }
      .num {
        margin: 0;
        font-size: var(--text-2xl);
        font-weight: 700;
        line-height: 36px;
        letter-spacing: -0.02em;
      }
      .unit {
        margin: 0;
        padding-bottom: 3px;
        color: var(--text-secondary);
        font-size: var(--text-md);
        font-weight: 600;
        line-height: 24px;
      }
      .note {
        margin: 0;
        color: var(--text-secondary);
        font-size: var(--text-xs);
        line-height: 16px;
      }
      .note-alert {
        color: var(--accent-text);
        font-weight: 600;
      }
      .range {
        flex-shrink: 0;
        width: 11rem;
      }
      .chart-card {
        display: flex;
        flex-direction: column;
        gap: 12px;
        padding: var(--space-2);
      }
      .readout {
        display: flex;
        flex-direction: row;
        align-items: flex-end;
        justify-content: space-between;
        gap: var(--space-2);
      }
      .readout-value {
        margin: 0;
        font-size: var(--text-lg);
        font-weight: 700;
        line-height: 28px;
      }
      .readout-date {
        margin: 0;
        color: var(--text-secondary);
        font-size: var(--text-sm);
        line-height: 20px;
      }
      .plot {
        position: relative;
        border-bottom: 1px solid var(--border-strong);
      }
      @supports not (-bake-native: true) {
        .bars {
          display: block;
        }
        .hit {
          cursor: pointer;
        }
        .table {
          list-style: none;
        }
      }
      .bars {
        width: 100%;
        height: auto;
        color: var(--chart-bar);
      }
      .bars-on {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        color: var(--accent);
      }
      .hits {
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        bottom: 0;
      }
      .hits,
      .ticks {
        display: flex;
        flex-direction: row;
      }
      .hit,
      .tick {
        flex: 1;
        min-width: 0;
      }
      .tick {
        margin: 0;
        color: var(--text-tertiary);
        font-size: var(--text-xs);
        line-height: 16px;
        text-align: center;
      }
      .tick-lead {
        flex: 2;
      }
      .tick-week {
        flex: 7;
        min-width: 0;
        margin: 0;
        color: var(--text-tertiary);
        font-size: var(--text-xs);
        line-height: 16px;
      }
      .table {
        margin: 0;
        padding: 0;
      }
      .tr {
        display: flex;
        flex-direction: row;
        align-items: center;
        gap: var(--space-2);
        padding: 10px var(--space-2);
        border-top: 1px solid var(--border);
      }
      .th {
        border-top-color: transparent;
        padding-top: 12px;
        padding-bottom: var(--space-1);
      }
      .station-name,
      .td-name {
        flex: 1;
        min-width: 0;
      }
      .station-share,
      .track {
        flex: 0 0 6rem;
      }
      .th-right,
      .td-num {
        flex: 0 0 4.5rem;
        text-align: right;
      }
      .td-name {
        margin: 0;
        font-size: var(--text-sm);
        font-weight: 500;
        line-height: 20px;
      }
      .td-num {
        margin: 0;
        font-size: var(--text-sm);
        font-weight: 600;
        line-height: 20px;
      }
      .track {
        height: 6px;
        border-radius: 3px;
        background-color: var(--surface);
        overflow: hidden;
      }
      .fill {
        height: 6px;
        border-radius: 3px;
        background-color: var(--text-tertiary);
      }
    </style>
    <main class="demo">
      <div class="demo-head">
        <div class="demo-heading">
          <h2 class="demo-title">Ridership</h2>
          <p class="demo-sub">Tidewater Line, all stations. Sample data.</p>
        </div>
        <div class="segmented range">
          @for (const r of RANGES; key r.id) {
            <button
              class={r.id === range ? 'segment segment-on' : 'segment'}
              onClick={() => {
                setRange(r.id);
                setPicked(-1);
              }}
            >
              {r.label as string}
            </button>
          }
        </div>
      </div>

      <div class="kpis">
        <div class="card kpi">
          <p class="eyebrow">Riders</p>
          <div class="value">
            <p class="num">{(total / 1000).toFixed(1) as string}</p>
            <p class="unit">k</p>
          </div>
          <p class="note">{meta.prior as string}</p>
        </div>
        <div class="card kpi">
          <p class="eyebrow">Daily average</p>
          <div class="value">
            <p class="num">{commas(total / n) as string}</p>
            <p class="unit">/day</p>
          </div>
          <p class="note">{'Peak ' + commas(peak) + ' riders'}</p>
        </div>
        <div class="card kpi">
          <p class="eyebrow">On time</p>
          <div class="value">
            <p class="num">{meta.onTime as string}</p>
            <p class="unit">%</p>
          </div>
          <p class={belowTarget ? 'note note-alert' : 'note'}>
            {(belowTarget ? 'Below the ' : 'Above the ') + ON_TIME_TARGET + '% target'}
          </p>
        </div>
        <div class="card kpi">
          <p class="eyebrow">Average trip</p>
          <div class="value">
            <p class="num">{meta.trip as string}</p>
            <p class="unit">min</p>
          </div>
          <p class="note">{meta.tripNote as string}</p>
        </div>
      </div>

      <div class="card chart-card">
        <div class="readout">
          <div class="demo-heading">
            <p class="eyebrow">Daily riders</p>
            <p class="readout-value">{commas(pick.riders) as string}</p>
          </div>
          <p class="readout-date">{pick.day + ', ' + pick.date}</p>
        </div>
        <div class="plot">
          <svg class="bars" viewBox={'0 0 ' + VB_W + ' ' + VB_H} aria-hidden="true">
            @for (const b of bars; key b.id) {
              <path d={b.d} fill="currentColor" />
            }
          </svg>
          <svg class="bars bars-on" viewBox={'0 0 ' + VB_W + ' ' + VB_H} aria-hidden="true">
            <path d={bars[selected].d} fill="currentColor" />
          </svg>
          <div class="hits">
            @for (const d of series; key d.date) {
              <div
                class="hit"
                role="button"
                aria-label={d.day + ' ' + d.date + ': ' + d.riders + ' riders'}
                onClick={() => setPicked(series.indexOf(d))}
              />
            }
          </div>
        </div>
        <div class="ticks">
          @for (const t of ticks; key t.id) {
            <p class={t.span}>{t.label as string}</p>
          }
        </div>
      </div>

      <section class="section">
        <div class="section-head">
          <p class="eyebrow">Busiest stations</p>
          <p class="eyebrow">{range === '7d' ? 'Last 7 days' : 'Last 30 days'}</p>
        </div>
        <ul class="card table">
          <li class="tr th">
            <p class="eyebrow station-name">Station</p>
            <p class="eyebrow station-share">Share</p>
            <p class="eyebrow th-right">Riders</p>
          </li>
          @for (const s of STATIONS; key s.id) {
            <li class="tr">
              <p class="td-name">{s.name as string}</p>
              <div class="track">
                <div class="fill" style={{ width: Math.round((s.share / STATIONS[0].share) * 100) + '%' }} />
              </div>
              <p class="td-num">{commas(total * s.share) as string}</p>
            </li>
          }
        </ul>
      </section>
    </main>
  </>
}
