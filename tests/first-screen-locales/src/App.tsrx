import { useState } from 'octane';
import { locale, setLocale } from '@bake-native/octane';
import { STRINGS } from './strings.js';

// One screen per locale (bake.config.ts locales: en, ko, ar): the build bakes app.baked (en),
// app.ko.baked and app.ar.baked (right to left: <html dir="rtl">), the device opens the one its
// languages pick, and JS renders the same text, so the first screen is adopted as it is (no
// remount, nothing moves). The action saves Korean or clears that choice when already in Korean.
// The next launch opens the first screen baked for the saved or OS-selected language.
export function App() @{
  const tag = locale();
  const t = STRINGS[tag] ?? STRINGS.en;
  const [saved, setSaved] = useState(false);
  const save = () => {
    setLocale(tag === 'ko' ? null : 'ko');
    setSaved(true);
  };

  <>
    <style>
      .page { display: flex; flex-direction: column; gap: 12px; padding: 24px 16px; font-family: system-ui; }
      .title { font-size: 28px; font-weight: 700; }
      .sub { color: #555; font-size: 15px; }
      .row { padding: 12px; border: 1px solid #ddd; border-radius: 10px; font-size: 17px; }
      .action { align-self: flex-start; padding: 10px 16px; border-radius: 999px; background: #111; }
      .action-text { color: #fff; font-size: 15px; }
    </style>
    <view accessibilityRole="main" class="page" testID="page" data-locale={tag}>
      <text accessibilityRole="heading" class="title" testID="title">{t.title}</text>
      <text class="sub" testID="subtitle">{t.subtitle}</text>
      @for (const r of t.rows; key r) {
        <text class="row" testID="row">{r}</text>
      }
      <pressable accessibilityRole="button" class="action" testID="action" onPress={save}>
        <text class="action-text">{saved ? t.saved : t.action}</text>
      </pressable>
    </view>
  </>
}
