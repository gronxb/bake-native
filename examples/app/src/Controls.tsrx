import { Picker, Slider } from '@bake-native/octane/ui';
import { useState, useEffect } from 'octane';
import { ActivityIndicator, Modal, Pressable, Switch, Text, TextInput, View, NativeModuleRegistry } from '@bake-native/octane';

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

  const storage = size === 's' ? 0.25 : size === 'm' ? 0.5 : 0.9;
  const themeLabel = THEMES.find((t) => t.value === theme)?.label ?? '';

  <>
    <View accessibilityRole="main" class="demo controls-demo" style={{ '--control-accent': accent }}>
      <View class="demo-heading">
        <Text accessibilityRole="heading" class="demo-title">Controls</Text>
        <Text class="demo-sub">
          Try the switches, sliders, and text fields. Changes appear below each group.
        </Text>
      </View>

      <View class="section">
        <Text class="eyebrow">Switches and checkboxes</Text>
        <View class="card settings">
          <View class="setting setting-first">
            <View class="setting-text">
              <Text class="setting-label">Notifications</Text>
              <Text class="setting-note">{notify ? 'On: we will ping you' : 'Off'}</Text>
            </View>
            <Switch accessibilityLabel="Notifications" value={notify} onValueChange={setNotify} />
          </View>
          <View class="setting">
            <View class="setting-text">
              <Text class="setting-label">Sync in background</Text>
              <Text class="setting-note">{sync ? 'Syncing…' : 'Paused'}</Text>
            </View>
            @if (sync) {
              <ActivityIndicator accessibilityLabel="Syncing" />
            }
            <Switch accessibilityLabel="Sync in background" value={sync} onValueChange={setSync} />
          </View>
          <View class="setting">
            <View class="setting-text">
              <Text class="setting-label">Remember this device</Text>
            </View>
            <Pressable accessibilityLabel="Remember this device" accessibilityRole="checkbox" accessibilityState={{ checked: remember }} onPress={() => setRemember(!remember)}><Text>{remember ? '☑' : '☐'}</Text></Pressable>
          </View>
          <View class="setting">
            <View class="setting-text">
              <Text class="setting-label">Share usage data</Text>
            </View>
            <Pressable accessibilityLabel="Share usage data" accessibilityRole="checkbox" accessibilityState={{ checked: locked }} onPress={() => setLocked(!locked)}><Text>{locked ? '☑' : '☐'}</Text></Pressable>
          </View>
        </View>
      </View>

      <View class="section">
        <Text class="eyebrow">Values</Text>
        <View class="card settings">
          <View class="setting-stack" style={{ 'border-top-color': 'transparent' }}>
            <View class="setting-row">
              <Text class="setting-label">Volume</Text>
              <Text class="controls-value">{volume + '%'}</Text>
            </View>
            <View accessibilityLabel="Volume" class="slider"><Slider min={0} max={100} step={5} value={volume} onValueChange={setVolume} /></View>
            <View class="progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={volume} accessibilityRole="progressbar" accessibilityLabel="Level"><View class="controls-fill" style={{ width: volume + "%" }} /></View>
          </View>
          <View class="setting">
            <Text class="setting-label">Theme</Text>
            <Picker accessibilityLabel="Theme" selectedValue={theme} onValueChange={setTheme}>
              @for (const t of THEMES; key t.value) {
                <Picker.Item value={t.value} label={t.label as string} />
              }
            </Picker>
          </View>
          <View class="setting">
            <Text class="setting-label">Accent</Text>
            <TextInput accessibilityLabel="Accent" value={accent} onChangeText={setAccent} />
          </View>
        </View>
      </View>

      <View class="section">
        <Text class="eyebrow">Choices</Text>
        <View class="card settings">
          @for (const s of SIZES; key s.value) {
            <SizeOption option={s} size={size} setSize={setSize} />
          }
          <View class="setting-stack">
            <View class="setting-row">
              <Text class="setting-label">Storage</Text>
              <Text class="controls-value">{'Size ' + size.toUpperCase()}</Text>
            </View>
            <View class="progress" aria-valuemin={0} aria-valuemax={1} aria-valuenow={storage} accessibilityRole="meter" accessibilityLabel="Storage"><View class="controls-fill" style={{ width: storage * 100 + "%" }} /></View>
          </View>
        </View>
      </View>

      <View class="section">
        <Text class="eyebrow">Dates</Text>
        <View class="card settings">
          <View class="setting setting-first">
            <Text class="setting-label">Day</Text>
            <TextInput accessibilityLabel="Day" value={day} onChangeText={setDay} />
          </View>
          <View class="setting">
            <Text class="setting-label">Time</Text>
            <TextInput accessibilityLabel="Time" value={time} onChangeText={setTime} />
          </View>
          <View class="setting">
            <Text class="setting-label">Reminder</Text>
            <TextInput accessibilityLabel="Reminder" value={reminder} onChangeText={setReminder} />
          </View>
        </View>
        <Text class="controls-value">{'Theme ' + themeLabel + ' · ' + day + ' at ' + time}</Text>
        <Text class="controls-value">{'Reminder ' + reminder + ' · accent ' + accent + ' · remember ' + (remember ? 'yes' : 'no')}</Text>
        @if (host) {
          <Text class="controls-value">{'Host ' + host}</Text>
        }
      </View>

      <View class="section">
        <Text class="eyebrow">Text</Text>
        <TextInput multiline
          class="notes"
          maxLength={140}
          placeholder="Notes: several lines, wraps and scrolls"
          accessibilityLabel="Notes"
          value={notes}
          onChangeText={setNotes}
        />
        <Text class="controls-value">{notes.length + ' / 140'}</Text>
        <TextInput class="notes" secureTextEntry placeholder="Password" accessibilityLabel="Password" />
      </View>

      <View class="section">
        <Text class="eyebrow">Disclosure</Text>
        <View class="card">
          <View class="faq faq-first">
            <Pressable
              class="faq-q"
              accessibilityState={{ expanded: renderingOpen }}
              onPress={() => {
                setRenderingOpen(!renderingOpen);
              }}
            >
              <Text>What draws these controls?</Text>
              <Text>{renderingOpen ? '−' : '+'}</Text>
            </Pressable>
            @if (renderingOpen) { <Text class="faq-a">BakeNative renders these controls on each platform.</Text> }
          </View>
          <View class="faq">
            <Pressable
              class="faq-q"
              accessibilityState={{ expanded: startupOpen }}
              onPress={() => {
                setStartupOpen(!startupOpen);
              }}
            >
              <Text>Does the first screen wait for JavaScript?</Text>
              <Text>{startupOpen ? '−' : '+'}</Text>
            </Pressable>
            @if (startupOpen) { <Text class="faq-a">No. It is baked at build time and drawn before Hermes starts.</Text> }
          </View>
        </View>
      </View>

      <View class="section">
        <Text class="eyebrow">Sheets</Text>
        <Pressable class="btn btn-primary" onPress={() => setSheet(true)}>Rate this demo</Pressable>
        <Text class="controls-value">{'Rating: ' + rating + ' / 5'}</Text>
      </View>

      <Modal transparent visible={sheet} accessibilityLabel="Rate this demo" onRequestClose={() => setSheet(false)}>
        <Pressable tabIndex={-1} class="sheet-backdrop" accessibilityLabel="Dismiss" onPress={() => setSheet(false)} />
        <View class="rating-sheet">
          <Text accessibilityRole="heading" class="sheet-title">Rate this demo</Text>
          <Text class="sheet-body">
            Choose a rating, then press Done.
          </Text>
          <View class="sheet-row">
            <Text class="setting-label">{rating + ' / 5'}</Text>
            <View accessibilityLabel="Rating" class="slider"><Slider min={1} max={5} step={1} value={rating} onValueChange={setRating} /></View>
          </View>
          <View class="sheet-actions">
            <Pressable class="btn sheet-action" onPress={() => setSheet(false)}>Close</Pressable>
            <Pressable class="btn btn-primary sheet-action" onPress={() => setSheet(false)}>Done</Pressable>
          </View>
        </View>
      </Modal>
    </View>
  </>
}

function SizeOption(props) @{
  const { option: s, size, setSize } = props;
  <View class={s.value === 's' ? 'setting setting-first' : 'setting'}>
    <Text class="setting-label">{s.label as string}</Text>
    <Pressable accessibilityRole="radio" accessibilityLabel={s.label} accessibilityState={{ checked: size === s.value }} onPress={() => setSize(s.value)}><Text>{size === s.value ? "◉" : "○"}</Text></Pressable>
  </View>
}
