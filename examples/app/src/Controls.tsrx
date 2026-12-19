import { useState, useEffect } from 'octane';
import { NativeModuleRegistry } from '@bake-native/octane';

// Standard form controls. The browser draws its own control on web; iOS and macOS draw the
// system control (UISwitch / NSSwitch, UISlider / NSSlider, a pop-up menu, date pickers, a
// color well). `accent-color` tints browser controls. Native controls use the system tint.
// Every initial value is a constant: the first screen is baked at build time.
const SIZES = [
  { value: 's', label: 'Small' },
  { value: 'm', label: 'Medium' },
  { value: 'l', label: 'Large' },
];

const THEMES = [
  { value: 'system', label: 'Match system' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export function Controls() @{
  const [notify, setNotify] = useState(true);
  const [sync, setSync] = useState(false);
  const [volume, setVolume] = useState(60);
  const [theme, setTheme] = useState('system');
  const [remember, setRemember] = useState(true);
  // Controlled and held off: a tap checks it, then JS puts it back (the host must show that).
  const [locked, setLocked] = useState(false);
  useEffect(() => {
    if (locked) setLocked(false);
  }, [locked]);
  const [day, setDay] = useState('2026-12-24');
  const [time, setTime] = useState('09:30');
  const [accent, setAccent] = useState('#ff415a');
  const [renderingOpen, setRenderingOpen] = useState(false);
  const [startupOpen, setStartupOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [rating, setRating] = useState(4);
  const [notes, setNotes] = useState('');
  const [size, setSize] = useState('m');
  const [reminder, setReminder] = useState('2026-12-24T18:00');
  // Native module (iOS, macOS and Windows hosts): called in an effect, never during render.
  const [host, setHost] = useState('');
  useEffect(() => {
    const platform = NativeModuleRegistry.get<{
      info(): { os: string; version: string; hostProtocol: string };
      delay(ms: number): Promise<number>;
    }>('Platform');
    if (!platform) return;
    const info = platform.info();
    setHost(info.os + ' ' + info.version + ' · protocol ' + info.hostProtocol);
    platform.delay(20).then((ms) => setHost((h) => h + ' · delay ' + Math.round(ms) + ' ms'));
  }, []);

  const themeLabel = THEMES.find((t) => t.value === theme)?.label ?? '';

  <>
    <style>
      .settings {
        overflow: hidden;
      }
      .setting {
        display: flex;
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-2);
        min-height: 52px;
        padding: var(--space-1) var(--space-2);
        border-top: 1px solid var(--border);
      }
      .setting-first {
        border-top-color: transparent;
      }
      .setting-text {
        display: flex;
        flex: 1;
        min-width: 0;
        flex-direction: column;
      }
      .setting-label {
        margin: 0;
        font-size: var(--text-md);
        line-height: 22px;
      }
      .setting-note {
        margin: 0;
        color: var(--text-secondary);
        font-size: var(--text-sm);
        line-height: 18px;
      }
      .setting-stack {
        display: flex;
        flex-direction: column;
        align-items: stretch;
        gap: var(--space-1);
        padding: var(--space-2);
        border-top: 1px solid var(--border);
      }
      .setting-row {
        display: flex;
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
      }
      .slider {
        width: 100%;
      }
      .progress {
        width: 100%;
      }
      .notes {
        box-sizing: border-box;
        width: 100%;
        padding: 10px 12px;
        border: 1px solid var(--border-strong);
        border-radius: var(--radius-md);
        background-color: var(--surface-subtle);
        color: var(--text);
        font-size: var(--text-md);
        line-height: 22px;
      }
      .faq {
        padding: 12px var(--space-2);
        border-top: 1px solid var(--border);
      }
      .faq-first {
        border-top-color: transparent;
      }
      .faq-q {
        display: flex;
        flex-direction: row;
        justify-content: space-between;
        gap: var(--space-2);
        font-size: var(--text-md);
        font-weight: 600;
        line-height: 22px;
      }
      .faq-a {
        margin: var(--space-1) 0 0;
        color: var(--text-secondary);
        font-size: var(--text-sm);
        line-height: 20px;
      }
      @supports not (-bake-native: true) {
        .controls-demo {
          accent-color: var(--control-accent);
        }
      }
      .sheet-title {
        margin: 0 0 var(--space-half);
        font-size: var(--text-lg);
        font-weight: 700;
        line-height: 26px;
      }
      .sheet-body {
        margin: 0 0 var(--space-2);
        color: var(--text-secondary);
        font-size: var(--text-sm);
        line-height: 20px;
      }
      .sheet-row {
        display: flex;
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-2);
        margin-bottom: var(--space-2);
      }
      .sheet-actions {
        display: flex;
        flex-direction: row;
        gap: var(--space-1);
      }
      .sheet-action {
        flex: 1;
      }
      .value {
        margin: 0;
        color: var(--text-secondary);
        font-size: var(--text-sm);
        line-height: 20px;
      }
    </style>
    <main class="demo controls-demo" style={{ '--control-accent': accent }}>
      <div class="demo-heading">
        <h2 class="demo-title">Controls</h2>
        <p class="demo-sub">
          Plain HTML form controls. Your browser draws them here; iOS and macOS draw their own system controls.
        </p>
      </div>

      <section class="section">
        <p class="eyebrow">Switches and checkboxes</p>
        <div class="card settings">
          <label class="setting setting-first">
            <span class="setting-text">
              <span class="setting-label">Notifications</span>
              <span class="setting-note">{notify ? 'On: we will ping you' : 'Off'}</span>
            </span>
            <input type="checkbox" switch checked={notify} onChange={(e) => setNotify(e.target.checked)} />
          </label>
          <label class="setting">
            <span class="setting-text">
              <span class="setting-label">Sync in background</span>
              <span class="setting-note">{sync ? 'Syncing…' : 'Paused'}</span>
            </span>
            @if (sync) {
              <progress aria-label="Syncing" />
            }
            <input type="checkbox" switch checked={sync} onChange={(e) => setSync(e.target.checked)} />
          </label>
          <label class="setting">
            <span class="setting-text">
              <span class="setting-label">Remember this device</span>
            </span>
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          </label>
          <label class="setting">
            <span class="setting-text">
              <span class="setting-label">Share usage data</span>
            </span>
            <input type="checkbox" checked={locked} onChange={(e) => setLocked(e.target.checked)} />
          </label>
        </div>
      </section>

      <section class="section">
        <p class="eyebrow">Values</p>
        <div class="card settings">
          <div class="setting-stack" style={{ 'border-top-color': 'transparent' }}>
            <div class="setting-row">
              <span class="setting-label">Volume</span>
              <p class="value">{volume + '%'}</p>
            </div>
            <input
              class="slider"
              type="range"
              min="0"
              max="100"
              step="5"
              value={volume}
              aria-label="Volume"
              onInput={(e) => setVolume(Number(e.target.value))}
            />
            <progress class="progress" max="100" value={volume} aria-label="Level" />
          </div>
          <label class="setting">
            <span class="setting-label">Theme</span>
            <select value={theme} onChange={(e) => setTheme(e.target.value)}>
              @for (const t of THEMES; key t.value) {
                <option value={t.value}>{t.label as string}</option>
              }
            </select>
          </label>
          <label class="setting">
            <span class="setting-label">Accent</span>
            <input type="color" value={accent} onInput={(e) => setAccent(e.target.value)} />
          </label>
        </div>
      </section>

      <section class="section">
        <p class="eyebrow">Choices</p>
        <div class="card settings">
          @for (const s of SIZES; key s.value) {
            <label class={s.value === 's' ? 'setting setting-first' : 'setting'}>
              <span class="setting-label">{s.label as string}</span>
              <input type="radio" name="size" value={s.value} checked={size === s.value} onChange={(e) => setSize(e.target.value)} />
            </label>
          }
          <div class="setting-stack">
            <div class="setting-row">
              <span class="setting-label">Storage</span>
              <p class="value">{'Size ' + size.toUpperCase()}</p>
            </div>
            <meter class="progress" min="0" max="1" value={size === 's' ? 0.25 : size === 'm' ? 0.5 : 0.9} aria-label="Storage" />
          </div>
        </div>
      </section>

      <section class="section">
        <p class="eyebrow">Dates</p>
        <div class="card settings">
          <label class="setting setting-first">
            <span class="setting-label">Day</span>
            <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          </label>
          <label class="setting">
            <span class="setting-label">Time</span>
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
          <label class="setting">
            <span class="setting-label">Reminder</span>
            <input type="datetime-local" value={reminder} onChange={(e) => setReminder(e.target.value)} />
          </label>
        </div>
        <p class="value">{'Theme ' + themeLabel + ' · ' + day + ' at ' + time}</p>
        <p class="value">{'Reminder ' + reminder + ' · accent ' + accent + ' · remember ' + (remember ? 'yes' : 'no')}</p>
        @if (host) {
          <p class="value">{'Host ' + host}</p>
        }
      </section>

      <section class="section">
        <p class="eyebrow">Text</p>
        <textarea
          class="notes"
          rows="3"
          maxlength="140"
          placeholder="Notes: several lines, wraps and scrolls"
          aria-label="Notes"
          value={notes}
          onInput={(e) => setNotes(e.target.value)}
        />
        <p class="value">{notes.length + ' / 140'}</p>
        <input class="notes" type="password" placeholder="Password" aria-label="Password" autocomplete="new-password" />
      </section>

      <section class="section">
        <p class="eyebrow">Disclosure</p>
        <div class="card">
          <details class="faq faq-first" open={renderingOpen}>
            <summary
              class="faq-q"
              onClick={(e) => {
                e.preventDefault();
                setRenderingOpen(!renderingOpen);
              }}
            >
              <span>What draws these controls?</span>
              <span>{renderingOpen ? '−' : '+'}</span>
            </summary>
            <p class="faq-a">On iOS and macOS, SwiftUI. In your browser, the browser. The markup is the same.</p>
          </details>
          <details class="faq" open={startupOpen}>
            <summary
              class="faq-q"
              onClick={(e) => {
                e.preventDefault();
                setStartupOpen(!startupOpen);
              }}
            >
              <span>Does the first screen wait for JavaScript?</span>
              <span>{startupOpen ? '−' : '+'}</span>
            </summary>
            <p class="faq-a">No. It is baked at build time and drawn before Hermes starts.</p>
          </details>
        </div>
      </section>

      <section class="section">
        <p class="eyebrow">Sheets</p>
        <button class="btn btn-primary" onClick={() => setSheet(true)}>Rate this demo</button>
        <p class="value">{'Rating: ' + rating + ' / 5'}</p>
      </section>

      <dialog open={sheet} aria-label="Rate this demo" onClose={() => setSheet(false)}>
        <h3 class="sheet-title">Rate this demo</h3>
        <p class="sheet-body">
          A plain dialog element. iOS and macOS present it as a SwiftUI sheet sized to its content; your browser pins it to the bottom.
        </p>
        <div class="sheet-row">
          <span class="setting-label">{rating + ' / 5'}</span>
          <input
            class="slider"
            type="range"
            min="1"
            max="5"
            value={rating}
            aria-label="Rating"
            style={{ width: '60%' }}
            onInput={(e) => setRating(Number(e.target.value))}
          />
        </div>
        <div class="sheet-actions">
          <button class="btn sheet-action" onClick={() => setSheet(false)}>Close</button>
          <button class="btn btn-primary sheet-action" onClick={() => setSheet(false)}>Done</button>
        </div>
      </dialog>
    </main>
  </>
}
