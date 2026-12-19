import { Pressable, Text, View } from '@bake-native/react';
import { useEffect, useState } from 'react';
import { AppInfo } from '../native/app-info/AppInfo.native';
import { Linking } from '../native/linking/Linking.native';
import { SecureStorage } from '../native/secure-storage/SecureStorage.native';
import { Share } from '../native/share/Share.native';
import { StoreReview } from '../native/store-review/StoreReview.native';
import './styles.css';
import { FoldDemo } from './FoldDemo';
import {
  ALL_MODULES,
  MODULE_CATEGORIES,
  createInitialResults,
  resolveInitialModule,
  runVerifier,
  type ModuleSlug,
} from './verifiers';

interface AppInfoSummary {
  version: string;
  id: string;
  device: string;
  os: string;
}

// React twin of tests/registry-modules: verifies all 20 first-party BakeNative modules
// across web, iOS, macOS, Android and Windows. AppInfo constants are read inside useEffect.
export default function App({ module = '' }: { module?: string } = {}) {
  const [info, setInfo] = useState<AppInfoSummary | null>(null);
  const [review, setReview] = useState('review: not asked');
  const [secure, setSecure] = useState('secure: not read');
  const [settings, setSettings] = useState('settings: not opened');
  const [activeModule, setActiveModule] = useState<ModuleSlug | null>(() => resolveInitialModule(module));
  const [results, setResults] = useState<Record<ModuleSlug, string>>(() => createInitialResults());
  const [summary, setSummary] = useState('all: idle');

  useEffect(() => {
    try {
      const a = AppInfo;
      setInfo({
        version: `${a.appVersion} (${a.buildNumber})`,
        id: String(a.bundleId),
        device: `${a.deviceModel} / ${a.deviceName}`,
        os: `${a.osName} ${a.osVersion}`,
      });
    } catch {
      // Host shells that do not link AppInfo (e.g. minimal brownfield targets) keep placeholder info.
    }
    const resolved = resolveInitialModule(module);
    if (resolved) setActiveModule(resolved);
  }, [module]);

  const setModuleResult = (slug: ModuleSlug, text: string) => {
    setResults((prev) => ({ ...prev, [slug]: text }));
  };

  const runOne = async (slug: ModuleSlug) => {
    setModuleResult(slug, `${slug}: running`);
    const outcome = await runVerifier(slug);
    setModuleResult(slug, outcome.text);
    return outcome;
  };

  const runAll = async () => {
    setSummary('all: running');
    let passed = 0;
    const failed: string[] = [];
    for (const entry of ALL_MODULES) {
      const outcome = await runOne(entry.slug);
      if (outcome.ok) passed += 1;
      else failed.push(entry.slug);
    }
    const suffix = failed.length > 0 ? ` (${failed.join(', ')})` : '';
    setSummary(`all: ${passed}/${ALL_MODULES.length} passed${suffix}`);
  };

  const ask = async () => {
    try {
      const available = await StoreReview.isAvailable();
      if (available) await StoreReview.requestReview();
      setReview(`review: ${available ? 'requested' : 'unavailable'}`);
    } catch (e) {
      const err = e as { code?: string; message?: string } | null;
      setReview(`review: ${err?.code ?? 'error'} ${err?.message ?? e}`);
    }
  };

  const KEY = 'e2e-token';
  const EXPO = { format: 'expo-secure-store' as const };
  const secureCall = async (what: string, run: () => Promise<string>) => {
    try {
      setSecure(`secure: ${await run()}`);
    } catch (e) {
      const err = e as { code?: string } | null;
      setSecure(`secure: ${what} ${err?.code ?? 'error'}`);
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

  const openSettings = async (notifications: boolean) => {
    try {
      await (notifications ? Linking.openNotificationSettings() : Linking.openSettings());
      setSettings(`settings: opened ${notifications ? 'notifications' : 'app'}`);
    } catch (e) {
      const err = e as { code?: string } | null;
      setSettings(`settings: ${err?.code ?? 'error'}`);
    }
  };

  const openShare = async () => {
    try {
      const res = await Share.share({
        title: 'BakeNative',
        text: 'Native modules check',
        url: 'https://bake-native.com/',
      });
      setModuleResult('share', `share: opened action=${res.action}`);
    } catch (e) {
      const err = e as { code?: string; message?: string } | null;
      setModuleResult('share', `share: ${err?.code ?? 'error'} ${err?.message ?? e}`);
    }
  };

  const visibleCategories = activeModule
    ? MODULE_CATEGORIES.map((cat) => ({
        ...cat,
        modules: cat.modules.filter((m) => m.slug === activeModule),
      })).filter((cat) => cat.modules.length > 0)
    : MODULE_CATEGORIES;

  return (
    <View role="main" className="page">
      <View className="header">
        <Text role="heading" aria-level={1} className="title">Registry modules</Text>
        {!activeModule && <FoldDemo />}
        <View className="toolbar">
          <Pressable className="btn" testID="run-all" onPress={runAll}>
            Run all 20 modules
          </Pressable>
          <Text role="paragraph" className="out" testID="run-all-summary">
            {summary}
          </Text>
        </View>
        {activeModule ? (
          <View className="filter-bar">
            <Text role="paragraph" className="out" testID="active-filter">
              {'Focused: ' + activeModule}
            </Text>
            <Pressable className="btn" testID="show-all" onPress={() => setActiveModule(null)}>
              Show all 20
            </Pressable>
          </View>
        ) : null}
      </View>

      {visibleCategories.map((cat) => (
        <View className="category" key={cat.id}>
          <Text role="heading" aria-level={2} className="cat-title">{cat.label}</Text>
          {cat.modules.map((mod) => (
            <View className="card" testID={'card-' + mod.slug} key={mod.slug}>
              <View className="card-head">
                <Text className="card-name">{mod.title}</Text>
                <Pressable className="btn" testID={'test-' + mod.slug} onPress={() => runOne(mod.slug)}>
                  {'Test ' + mod.title}
                </Pressable>
                {mod.slug === 'share' ? (
                  <Pressable className="btn" testID="share-open" onPress={openShare}>
                    Open share sheet
                  </Pressable>
                ) : null}
              </View>
              <Text role="paragraph" className="out" testID={'result-' + mod.slug}>
                {results[mod.slug]}
              </Text>

              {mod.slug === 'app-info' ? (
                <>
                  <Text role="paragraph" className="out" testID="app-version">
                    {'version: ' + (info ? info.version : '…')}
                  </Text>
                  <Text role="paragraph" className="out" testID="bundle-id">
                    {'id: ' + (info ? info.id : '…')}
                  </Text>
                  <Text role="paragraph" className="out" testID="device">
                    {'device: ' + (info ? info.device : '…')}
                  </Text>
                  <Text role="paragraph" className="out" testID="os">
                    {'os: ' + (info ? info.os : '…')}
                  </Text>
                </>
              ) : null}

              {mod.slug === 'store-review' ? (
                <>
                  <View className="row">
                    <Pressable className="btn" testID="review" onPress={ask}>
                      Ask for a review
                    </Pressable>
                  </View>
                  <Text role="paragraph" className="out" testID="review-result">
                    {review}
                  </Text>
                </>
              ) : null}

              {mod.slug === 'secure-storage' ? (
                <>
                  <View className="row">
                    <Pressable className="btn" testID="secure-save" onPress={save}>
                      Save
                    </Pressable>
                    <Pressable className="btn" testID="secure-load" onPress={load}>
                      Load
                    </Pressable>
                    <Pressable className="btn" testID="secure-load-sync" onPress={loadSync}>
                      Load sync
                    </Pressable>
                    <Pressable className="btn" testID="secure-clear" onPress={clear}>
                      Clear
                    </Pressable>
                  </View>
                  <Text role="paragraph" className="out" testID="secure-result">
                    {secure}
                  </Text>
                </>
              ) : null}

              {mod.slug === 'linking' ? (
                <>
                  <View className="row">
                    <Pressable className="btn" testID="settings-app" onPress={() => openSettings(false)}>
                      App settings
                    </Pressable>
                    <Pressable className="btn" testID="settings-notifications" onPress={() => openSettings(true)}>
                      Notification settings
                    </Pressable>
                  </View>
                  <Text role="paragraph" className="out" testID="settings-result">
                    {settings}
                  </Text>
                </>
              ) : null}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}
