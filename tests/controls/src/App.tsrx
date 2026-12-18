import { useState } from 'octane';
import { Picker } from '@bake-native/octane/ui';

// Native controls (class="native"). Every control carries data-expect="native" | "drawn";
// bake-bench --controls checks the role, the view and ControlMetrics' size after every click,
// and that disabled controls send nothing. The "drawn" buttons toggle the state.
export function App() @{
  const [count, setCount] = useState(0);
  const [nat, setNat] = useState(true);
  const [off, setOff] = useState(false);
  const [long, setLong] = useState(false);
  const [paint, setPaint] = useState(false);
  const [theme, setTheme] = useState('system');
  const [pickerEnabled, setPickerEnabled] = useState(true);
  const [cbClicks, setCbClicks, getCbClicks] = useState(0);
  const [radioClicks, setRadioClicks, getRadioClicks] = useState(0);
  const [orderLog, setOrderLog, getOrderLog] = useState('');
  const [preventedLog, setPreventedLog, getPreventedLog] = useState('');
  const [behindRangeVal, setBehindRangeVal] = useState(20);
  const [frontCoverClicks, setFrontCoverClicks, getFrontCoverClicks] = useState(0);

  const appendOrder = (entry: string) => {
    const cur = getOrderLog();
    setOrderLog(cur ? cur + ',' + entry : entry);
  };
  const appendPrevented = (entry: string) => {
    const cur = getPreventedLog();
    setPreventedLog(cur ? cur + ',' + entry : entry);
  };

  <>
    <style>
      .page { display: flex; flex-direction: column; gap: 12px; padding: 16px; font-family: var(--font-sans, system-ui); overflow-y: auto; }
      .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
      .t { padding: 4px 10px; border: 1px solid #888; border-radius: 6px; background: #f2f2f2; }
      .painted { background: #2563eb; color: white; border-radius: 999px; }
      .icon { font-weight: 700; }
      /* A native-look button with an element child is drawn as a CSS box: its user-agent border
         (outset) would be drawn solid, so say solid. */
      .iconic { border-style: solid; }
      .neg-z-block { display: flex; flex-direction: column; gap: 6px; }
      .neg-z-stage { position: relative; width: 280px; height: 48px; }
      .neg-z-front { position: relative; display: flex; align-items: center; justify-content: space-between; width: 280px; height: 48px; padding: 0 8px; background: #e5e7eb; border: 1px solid #9ca3af; border-radius: 6px; box-sizing: border-box; }
      .neg-z-card { flex: 1; height: 100%; display: flex; align-items: center; }
      .neg-z-range { position: absolute; inset: 0; width: 100%; height: 100%; z-index: -1; }
    </style>
    <main class="page">
      <div class="row">
        <button class="t" data-expect="drawn" onClick={() => setNat(!nat)}>toggle native</button>
        <button class="t" data-expect="drawn" onClick={() => setOff(!off)}>toggle disabled</button>
        <button class="t" data-expect="drawn" onClick={() => setLong(!long)}>toggle title</button>
        <button class="t" data-expect="drawn" onClick={() => setPaint(!paint)}>toggle paint</button>
      </div>
      <div class="row">
        <button class="native" data-expect="native" onClick={() => setCount(count + 1)}>{'Clicked ' + count}</button>
        <button class={nat ? 'native' : ''} data-expect={nat ? 'native' : 'drawn'} onClick={() => setCount(count + 1)}>Maybe native</button>
        <button class="native" data-expect="native" disabled={off} onClick={() => setCount(count + 100)}>{long ? 'A much longer native title' : 'Short'}</button>
        <button class={paint ? 'native painted' : 'native'} data-expect={paint ? 'drawn' : 'native'} onClick={() => setCount(count + 1)}>Paint me</button>
        <button class="native iconic" data-expect="drawn" onClick={() => setCount(count + 1)}><span class="icon">+</span> Icon</button>
        <button data-expect="drawn" disabled={off} onClick={() => setCount(count + 1000)}>Drawn, maybe disabled</button>
      </div>
      <div class="row">
        <input class="native" data-expect="native" placeholder="Native field" />
        <input class="native" type="search" data-expect="native" disabled={off} placeholder="Search" />
        <input data-expect="drawn" placeholder="Drawn field" />
        <input class="native" type="checkbox" data-expect="drawn" />
        <textarea class="native" data-expect="drawn" placeholder="Multi-line"></textarea>
      </div>
      <div class="row">
        <Picker accessibilityLabel="Color theme" selectedValue={theme} onValueChange={setTheme} enabled={pickerEnabled}>
          <Picker.Item label="System" value="system" />
          <Picker.Item label="Dark mode" value="dark" />
        </Picker>
        <button class="t" onClick={() => setPickerEnabled(!pickerEnabled)}>{pickerEnabled ? 'Disable theme picker' : 'Enable theme picker'}</button>
        <span>{'Theme setting: ' + theme}</span>
      </div>
      <div class="row">
        <input type="checkbox" aria-label="Click only checkbox" onClick={() => setCbClicks(getCbClicks() + 1)} />
        <span>{'Checkbox clicks: ' + cbClicks}</span>
        <input type="radio" name="click-only-plan" aria-label="Click only radio" onClick={() => setRadioClicks(getRadioClicks() + 1)} />
        <span>{'Radio clicks: ' + radioClicks}</span>
      </div>
      <div class="row">
        <input
          type="checkbox"
          aria-label="Ordered checkbox"
          onClick={(e) => appendOrder('click:' + String(e.target.checked))}
          onChange={(e) => appendOrder('change:' + String(e.target.checked))}
        />
        <span>{'Order: ' + (orderLog || 'none')}</span>
      </div>
      <div class="row">
        <input
          type="checkbox"
          aria-label="Prevented checkbox"
          onClick={(e) => {
            e.preventDefault();
            appendPrevented('click');
          }}
          onChange={() => appendPrevented('change')}
        />
        <span>{'Prevented: ' + (preventedLog || 'none')}</span>
      </div>
      <div class="neg-z-block">
        <div class="row">
          <span>{'Behind range: ' + behindRangeVal}</span>
          <span>{'Front cover clicks: ' + frontCoverClicks}</span>
        </div>
        <div class="neg-z-stage">
          <div class="neg-z-front">
            <div class="neg-z-card">Front cover card</div>
            <button
              class="t"
              onClick={() => setFrontCoverClicks(getFrontCoverClicks() + 1)}
            >
              Front cover button
            </button>
          </div>
          <input
            type="range"
            aria-label="Behind range slider"
            min={0}
            max={100}
            value={behindRangeVal}
            onInput={(e) => setBehindRangeVal(Number(e.target.value))}
            onChange={(e) => setBehindRangeVal(Number(e.target.value))}
            class="neg-z-range"
          />
        </div>
      </div>
    </main>
  </>
}
