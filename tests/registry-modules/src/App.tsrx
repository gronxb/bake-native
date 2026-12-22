import { Pressable, Text, View } from '@bake-native/octane';
import { useEffect, useState } from 'octane';
import { AppInfo } from '../native/app-info/AppInfo.native';
import { Linking } from '../native/linking/Linking.native';
import { SecureStorage } from '../native/secure-storage/SecureStorage.native';
import { Share } from '../native/share/Share.native';
import { StoreReview } from '../native/store-review/StoreReview.native';
import { FoldDemo } from './FoldDemo.tsrx';
import {
  ALL_MODULES,
  MODULE_CATEGORIES,
  createInitialResults,
  resolveInitialModule,
  runVerifier,
} from './verifiers';

const SYSTEM_SLUGS = new Set(MODULE_CATEGORIES[0].modules.map((m) => m.slug));
const BEHAVIOR_MODULES = MODULE_CATEGORIES[1].modules;
const DEVICE_MODULES = MODULE_CATEGORIES[2].modules;
const STORAGE_MODULES = MODULE_CATEGORIES[3].modules;

// Verifies all 20 first-party BakeNative registry modules (System, Behavior Primitives,
// Device & Hardware, Storage & Security) across web, iOS, macOS, Android and Windows.
// AppInfo constants are read inside useEffect after the first commit (never during bake).
export function App({ module = undefined }) @{
  const [info, setInfo] = useState(null);
  const [review, setReview] = useState('review: not asked');
  const [secure, setSecure] = useState('secure: not read');
  const [settings, setSettings] = useState('settings: not opened');
  const [activeModule, setActiveModule] = useState(() => resolveInitialModule(module));
  const [results, setResults, getResults] = useState(() => createInitialResults());
  const [summary, setSummary] = useState('all: idle');

  useEffect(() => {
    const a = AppInfo;
    setInfo({
      version: `${a.appVersion} (${a.buildNumber})`,
      id: String(a.bundleId),
      device: `${a.deviceModel} / ${a.deviceName}`,
      os: `${a.osName} ${a.osVersion}`,
    });
    const resolved = resolveInitialModule(module);
    if (resolved) setActiveModule(resolved);
  }, []);

  const setModuleResult = (slug, text) => {
    setResults({ ...getResults(), [slug]: text });
  };

  const runOne = async (slug) => {
    setModuleResult(slug, `${slug}: running`);
    const outcome = await runVerifier(slug);
    setModuleResult(slug, outcome.text);
    return outcome;
  };

  const runAll = async () => {
    setSummary('all: running');
    let passed = 0;
    const failed = [];
    for (const entry of ALL_MODULES) {
      const outcome = await runOne(entry.slug);
      if (outcome.ok) passed += 1;
      else failed.push(entry.slug);
    }
    const suffix = failed.length > 0 ? ` (${failed.join(', ')})` : '';
    setSummary(`all: ${passed}/${ALL_MODULES.length} passed${suffix}`);
  };

  // StoreReview: rating prompt (StoreKit, Play In-App Review), or unavailable.
  const ask = async () => {
    try {
      const available = await StoreReview.isAvailable();
      if (available) await StoreReview.requestReview();
      setReview(`review: ${available ? 'requested' : 'unavailable'}`);
    } catch (e) {
      setReview(`review: ${e?.code ?? 'error'} ${e?.message ?? e}`);
    }
  };

  // SecureStorage: default layout and expo-secure-store layout across relaunches.
  const KEY = 'e2e-token';
  const EXPO = { format: 'expo-secure-store' };
  const secureCall = async (what, run) => {
    try {
      setSecure(`secure: ${await run()}`);
    } catch (e) {
      setSecure(`secure: ${what} ${e?.code ?? 'error'}`);
    }
  };
  const save = () =>
    secureCall('save', async () => {
      await SecureStorage.setItem(KEY, 'secret-1');
      await SecureStorage.setItem(KEY, 'expo-1', EXPO);
      return 'saved';
    });
  const load = () =>
    secureCall(
      'load',
      async () =>
        `${await SecureStorage.getItem(KEY)} / ${await SecureStorage.getItem(KEY, EXPO)}`,
    );
  const loadSync = () =>
    secureCall(
      'load',
      async () =>
        `${SecureStorage.getItemSync(KEY)} / ${SecureStorage.getItemSync(KEY, EXPO)} (sync)`,
    );
  const clear = () =>
    secureCall('clear', async () => {
      await SecureStorage.deleteItem(KEY);
      await SecureStorage.deleteItem(KEY, EXPO);
      return 'cleared';
    });

  // Linking.openSettings / openNotificationSettings.
  const openSettings = async (notifications) => {
    try {
      await (notifications ? Linking.openNotificationSettings() : Linking.openSettings());
      setSettings(`settings: opened ${notifications ? 'notifications' : 'app'}`);
    } catch (e) {
      setSettings(`settings: ${e?.code ?? 'error'}`);
    }
  };

  // Interactive Share sheet trigger (non-blocking contract check lives in test-share).
  const openShare = async () => {
    try {
      const res = await Share.share({
        title: 'BakeNative',
        text: 'Native modules check',
        url: 'https://bake-native.com/',
      });
      setModuleResult('share', `share: opened action=${res.action}`);
    } catch (e) {
      setModuleResult('share', `share: ${e?.code ?? 'error'} ${e?.message ?? e}`);
    }
  };

  const showSystem = !activeModule || SYSTEM_SLUGS.has(activeModule);
  const visibleBehavior = activeModule
    ? BEHAVIOR_MODULES.filter((m) => m.slug === activeModule)
    : BEHAVIOR_MODULES;
  const visibleDevice = activeModule
    ? DEVICE_MODULES.filter((m) => m.slug === activeModule)
    : DEVICE_MODULES;
  const visibleStorage = activeModule
    ? STORAGE_MODULES.filter((m) => m.slug === activeModule)
    : STORAGE_MODULES;

  <>
    <style>
      .page {
        display: flex;
        flex-direction: column;
        gap: 12px;
        padding: 16px;
        font-family: system-ui;
      }
      .header {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .title {
        font-size: 20px;
        font-weight: 700;
        margin: 0;
      }
      .toolbar {
        display: flex;
        flex-direction: row;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
      }
      .filter-bar {
        display: flex;
        flex-direction: row;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        padding: 8px 10px;
        border: 1px solid #cbd5e1;
        border-radius: 8px;
        background-color: #f1f5f9;
      }
      .category {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .cat-title {
        font-size: 15px;
        font-weight: 600;
        margin: 4px 0 0 0;
        color: #334155;
      }
      .card {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 10px 12px;
        border: 1px solid #d4d4d8;
        border-radius: 8px;
        background-color: #fafafa;
      }
      .card-head {
        display: flex;
        flex-direction: row;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
      }
      .card-name {
        font-size: 14px;
        font-weight: 600;
        margin: 0;
      }
      .row {
        display: flex;
        flex-direction: row;
        flex-wrap: wrap;
        gap: 8px;
      }
      .btn {
        padding: 6px 10px;
        border: 1px solid #94a3b8;
        border-radius: 6px;
        background-color: #ffffff;
        color: #0f172a;
        font-size: 13px;
        align-items: center;
        justify-content: center;
      }
      .out {
        margin: 0;
        font-size: 13px;
        color: #1e293b;
      }
    </style>
    <View accessibilityRole="main" class="page">
      <View class="header">
        <Text accessibilityRole="heading" aria-level={1} class="title">{'Registry modules'}</Text>
        @if (!activeModule) { <FoldDemo /> }
        <View class="toolbar">
          <Pressable class="btn" testID="run-all" onPress={runAll}>{'Run all 20 modules'}</Pressable>
          <Text accessibilityRole="paragraph" class="out" testID="run-all-summary">{summary}</Text>
        </View>
        @if (activeModule) {
          <View class="filter-bar">
            <Text accessibilityRole="paragraph" class="out" testID="active-filter">{'Focused: ' + activeModule}</Text>
            <Pressable class="btn" testID="show-all" onPress={() => setActiveModule(null)}>{'Show all 20'}</Pressable>
          </View>
        }
      </View>

      @if (showSystem) {
        <View class="category">
          <Text accessibilityRole="heading" aria-level={2} class="cat-title">{'System (7)'}</Text>

          @if (!activeModule || activeModule === 'app-info') {
            <View class="card" testID="card-app-info">
              <View class="card-head">
                <Text class="card-name">{'AppInfo'}</Text>
                <Pressable class="btn" testID="test-app-info" onPress={() => runOne('app-info')}>
                  {'Test AppInfo'}
                </Pressable>
              </View>
              <Text accessibilityRole="paragraph" class="out" testID="result-app-info">{results['app-info']}</Text>
              <Text accessibilityRole="paragraph" class="out" testID="app-version">{'version: ' + (info ? info.version : '…')}</Text>
              <Text accessibilityRole="paragraph" class="out" testID="bundle-id">{'id: ' + (info ? info.id : '…')}</Text>
              <Text accessibilityRole="paragraph" class="out" testID="device">{'device: ' + (info ? info.device : '…')}</Text>
              <Text accessibilityRole="paragraph" class="out" testID="os">{'os: ' + (info ? info.os : '…')}</Text>
            </View>
          }

          @if (!activeModule || activeModule === 'store-review') {
            <View class="card" testID="card-store-review">
              <View class="card-head">
                <Text class="card-name">{'StoreReview'}</Text>
                <Pressable class="btn" testID="test-store-review" onPress={() => runOne('store-review')}>
                  {'Test StoreReview'}
                </Pressable>
              </View>
              <Text accessibilityRole="paragraph" class="out" testID="result-store-review">{results['store-review']}</Text>
              <View class="row">
                <Pressable class="btn" testID="review" onPress={ask}>{'Ask for a review'}</Pressable>
              </View>
              <Text accessibilityRole="paragraph" class="out" testID="review-result">{review}</Text>
            </View>
          }

          @if (!activeModule || activeModule === 'secure-storage') {
            <View class="card" testID="card-secure-storage">
              <View class="card-head">
                <Text class="card-name">{'SecureStorage'}</Text>
                <Pressable class="btn" testID="test-secure-storage" onPress={() => runOne('secure-storage')}>
                  {'Test SecureStorage'}
                </Pressable>
              </View>
              <Text accessibilityRole="paragraph" class="out" testID="result-secure-storage">{results['secure-storage']}</Text>
              <View class="row">
                <Pressable class="btn" testID="secure-save" onPress={save}>{'Save'}</Pressable>
                <Pressable class="btn" testID="secure-load" onPress={load}>{'Load'}</Pressable>
                <Pressable class="btn" testID="secure-load-sync" onPress={loadSync}>{'Load sync'}</Pressable>
                <Pressable class="btn" testID="secure-clear" onPress={clear}>{'Clear'}</Pressable>
              </View>
              <Text accessibilityRole="paragraph" class="out" testID="secure-result">{secure}</Text>
            </View>
          }

          @if (!activeModule || activeModule === 'linking') {
            <View class="card" testID="card-linking">
              <View class="card-head">
                <Text class="card-name">{'Linking'}</Text>
                <Pressable class="btn" testID="test-linking" onPress={() => runOne('linking')}>
                  {'Test Linking'}
                </Pressable>
              </View>
              <Text accessibilityRole="paragraph" class="out" testID="result-linking">{results['linking']}</Text>
              <View class="row">
                <Pressable class="btn" testID="settings-app" onPress={() => openSettings(false)}>
                  {'App settings'}
                </Pressable>
                <Pressable class="btn" testID="settings-notifications" onPress={() => openSettings(true)}>
                  {'Notification settings'}
                </Pressable>
              </View>
              <Text accessibilityRole="paragraph" class="out" testID="settings-result">{settings}</Text>
            </View>
          }

          @if (!activeModule || activeModule === 'clipboard') {
            <View class="card" testID="card-clipboard">
              <View class="card-head">
                <Text class="card-name">{'Clipboard'}</Text>
                <Pressable class="btn" testID="test-clipboard" onPress={() => runOne('clipboard')}>
                  {'Test Clipboard'}
                </Pressable>
              </View>
              <Text accessibilityRole="paragraph" class="out" testID="result-clipboard">{results['clipboard']}</Text>
            </View>
          }

          @if (!activeModule || activeModule === 'haptics') {
            <View class="card" testID="card-haptics">
              <View class="card-head">
                <Text class="card-name">{'Haptics'}</Text>
                <Pressable class="btn" testID="test-haptics" onPress={() => runOne('haptics')}>
                  {'Test Haptics'}
                </Pressable>
              </View>
              <Text accessibilityRole="paragraph" class="out" testID="result-haptics">{results['haptics']}</Text>
            </View>
          }

          @if (!activeModule || activeModule === 'share') {
            <View class="card" testID="card-share">
              <View class="card-head">
                <Text class="card-name">{'Share'}</Text>
                <Pressable class="btn" testID="test-share" onPress={() => runOne('share')}>
                  {'Test Share'}
                </Pressable>
                <Pressable class="btn" testID="share-open" onPress={openShare}>{'Open share sheet'}</Pressable>
              </View>
              <Text accessibilityRole="paragraph" class="out" testID="result-share">{results['share']}</Text>
            </View>
          }
        </View>
      }

      @if (visibleBehavior.length > 0) {
        <View class="category">
          <Text accessibilityRole="heading" aria-level={2} class="cat-title">{'Behavior Primitives (4)'}</Text>
          @for (const mod of visibleBehavior; key mod.slug) {
            <View class="card" testID={'card-' + mod.slug}>
              <View class="card-head">
                <Text class="card-name">{mod.title}</Text>
                <Pressable class="btn" testID={'test-' + mod.slug} onPress={() => runOne(mod.slug)}>
                  {'Test ' + mod.title}
                </Pressable>
              </View>
              <Text accessibilityRole="paragraph" class="out" testID={'result-' + mod.slug}>{results[mod.slug]}</Text>
            </View>
          }
        </View>
      }

      @if (visibleDevice.length > 0) {
        <View class="category">
          <Text accessibilityRole="heading" aria-level={2} class="cat-title">{'Device & Hardware (7)'}</Text>
          @for (const mod of visibleDevice; key mod.slug) {
            <View class="card" testID={'card-' + mod.slug}>
              <View class="card-head">
                <Text class="card-name">{mod.title}</Text>
                <Pressable class="btn" testID={'test-' + mod.slug} onPress={() => runOne(mod.slug)}>
                  {'Test ' + mod.title}
                </Pressable>
              </View>
              <Text accessibilityRole="paragraph" class="out" testID={'result-' + mod.slug}>{results[mod.slug]}</Text>
            </View>
          }
        </View>
      }

      @if (visibleStorage.length > 0) {
        <View class="category">
          <Text accessibilityRole="heading" aria-level={2} class="cat-title">{'Storage & Security (2)'}</Text>
          @for (const mod of visibleStorage; key mod.slug) {
            <View class="card" testID={'card-' + mod.slug}>
              <View class="card-head">
                <Text class="card-name">{mod.title}</Text>
                <Pressable class="btn" testID={'test-' + mod.slug} onPress={() => runOne(mod.slug)}>
                  {'Test ' + mod.title}
                </Pressable>
              </View>
              <Text accessibilityRole="paragraph" class="out" testID={'result-' + mod.slug}>{results[mod.slug]}</Text>
            </View>
          }
        </View>
      }
    </View>
  </>
}
