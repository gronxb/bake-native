import { Pressable, Text, TextInput, View } from '@bake-native/react';
import { part } from '../../src/sdk.ts';
import { Popup } from './anchor';
import { RangeSlider } from './Widgets';

export function Overlays({
  shown,
  modal,
  strategyItems,
  strategyValue,
  canaryState,
  canary,
  canaryAria,
  dismiss,
  deployNext,
  notify,
  rollbackDeploy,
  setDeploys,
  sheetService,
  paletteQuery,
  onPalette,
  commands,
  toasts,
  region,
}: any) {
  return (
    <>
      <Popup
        open={shown('deploy')}
        onClose={part(modal, 'scrim').onPress}
        className="dialog"
        role="dialog"
        modal
        aria-labelledby="deploy-title"
      >
        {shown('deploy') ? (
          <>
            <View className="dialog-title" nativeID="deploy-title">
              Deploy checkout-api v413
            </View>
            <View className="muted">Choose how traffic moves to the new version.</View>
            <View className="choices" accessibilityRole="radiogroup" accessibilityLabel="Strategy">
              {strategyItems.map((st) => (
                <Pressable
                  key={st.value}
                  className={st.checked ? 'choice choice-on' : 'choice'}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: st.checked }}
                  onPress={st.onPress}
                >
                  <View className={st.checked ? 'radio radio-on' : 'radio'}>
                    <View className={st.checked ? 'radio-dot' : 'radio-dot radio-dot-off'} />
                  </View>
                  <View className="row-main">
                    <View className="choice-title">{st.label}</View>
                    <View className="row-sub">{st.note}</View>
                  </View>
                </Pressable>
              ))}
            </View>
            {strategyValue === 'canary' ? (
              <View className="field">
                <View className="field-head">
                  <Text className="field-label" nativeID="canary-label">
                    Canary traffic
                  </Text>
                  <Text className="muted">{canaryState.value + '%'}</Text>
                </View>
                <RangeSlider instance={canary} aria={canaryAria} labelledby="canary-label" />
              </View>
            ) : null}
            <View className="dialog-actions">
              <Pressable className="button button-quiet" onPress={dismiss}>
                <Text className="button-label">Cancel</Text>
              </Pressable>
              <Pressable
                className="button button-primary"
                onPress={() => {
                  dismiss();
                  deployNext();
                  notify({
                    title: 'Deploy queued',
                    body:
                      strategyValue === 'canary'
                        ? 'checkout-api v413 to ' + canaryState.value + '% first'
                        : 'checkout-api v413, ' + strategyValue,
                  });
                }}
              >
                <Text className="button-label">Deploy</Text>
              </Pressable>
            </View>
          </>
        ) : null}
      </Popup>

      <Popup
        open={shown('rollback')}
        onClose={part(modal, 'scrim').onPress}
        className="dialog dialog-narrow"
        role="alertdialog"
        modal
        aria-labelledby="rollback-title"
        aria-describedby="rollback-desc"
      >
        {shown('rollback') && rollbackDeploy ? (
          <>
            <View className="dialog-title" nativeID="rollback-title">
              {'Roll back ' + rollbackDeploy.service + '?'}
            </View>
            <View className="muted" nativeID="rollback-desc">
              Traffic returns to the previous version in every region. The deploy stays in the history.
            </View>
            <View className="dialog-actions">
              <Pressable className="button button-quiet" onPress={dismiss}>
                <Text className="button-label">Cancel</Text>
              </Pressable>
              <Pressable
                className="button button-danger"
                onPress={() => {
                  const d = rollbackDeploy;
                  dismiss();
                  setDeploys((list) => list.map((x) => (x.id === d.id ? { ...x, status: 'rolled back' } : x)));
                  notify({
                    title: d.service + ' rolled back',
                    body: 'Every region is on the previous version.',
                    tone: 'bad',
                  });
                }}
              >
                <Text className="button-label">Roll back</Text>
              </Pressable>
            </View>
          </>
        ) : null}
      </Popup>

      <Popup
        open={shown('service')}
        onClose={part(modal, 'scrim').onPress}
        className="sheet"
        role="dialog"
        modal
        aria-labelledby="sheet-title"
      >
        {shown('service') && sheetService ? (
          <>
            <View className="sheet-handle" />
            <View className="card-head">
              <View className="card-titles">
                <View className="dialog-title" nativeID="sheet-title">
                  {sheetService.name}
                </View>
                <View className="muted">{sheetService.region + ' · ' + sheetService.version}</View>
              </View>
              <Pressable
                className="icon-button"
                accessibilityRole="button"
                accessibilityLabel="Close"
                onPress={part(modal, 'close').onPress}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                >
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </Pressable>
            </View>
            <View className="facts">
              <View className="fact">
                <View className="row-sub">p95 latency</View>
                <View className={sheetService.healthy ? 'fact-value' : 'fact-value fact-bad'}>
                  {sheetService.latency}
                </View>
              </View>
              <View className="fact">
                <View className="row-sub">Status</View>
                <View className={sheetService.healthy ? 'fact-value' : 'fact-value fact-bad'}>
                  {sheetService.healthy ? 'Healthy' : 'Degraded'}
                </View>
              </View>
              <View className="fact">
                <View className="row-sub">Instances</View>
                <View className="fact-value">{sheetService.healthy ? '6 of 6' : '4 of 6'}</View>
              </View>
            </View>
            <View className="note">
              <View className="note-title">
                {sheetService.healthy ? 'No open incidents' : 'Incident inc-42 is open'}
              </View>
              <View className="note-body">
                {sheetService.healthy
                  ? 'Last deploy went out without errors.'
                  : 'A cold cache after v57 sends resizes to origin.'}
              </View>
            </View>
            <View className="dialog-actions">
              <Pressable className="button button-quiet" onPress={dismiss}>
                <Text className="button-label">Close</Text>
              </Pressable>
              <Pressable
                className="button button-primary"
                onPress={() => {
                  const n = sheetService.name;
                  dismiss();
                  notify({ title: 'Restarting ' + n, body: 'Instances cycle one at a time.' });
                }}
              >
                <Text className="button-label">Restart</Text>
              </Pressable>
            </View>
          </>
        ) : null}
      </Popup>

      <Popup
        open={shown('palette')}
        onClose={part(modal, 'scrim').onPress}
        className="dialog palette palette-top"
        role="dialog"
        modal
        aria-label="Command palette"
      >
        {shown('palette') ? (
          <>
            <View className="palette-field">
              <svg
                className="search-icon"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.5-3.5" />
              </svg>
              <TextInput
                className="search-input"
                accessibilityLabel="Search commands"
                placeholder="Search views, services, actions"
                value={paletteQuery}
                onChangeText={onPalette}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && commands[0]) {
                    dismiss();
                    commands[0].run();
                  }
                }}
              />
            </View>
            <View className="palette-list" accessibilityRole="listbox" accessibilityLabel="Commands">
              {commands.map((c) => (
                <Pressable
                  key={c.id}
                  className={c.id === commands[0].id ? 'palette-item selected' : 'palette-item'}
                  accessibilityRole="option"
                  accessibilityState={{ selected: c.id === commands[0].id }}
                  onPress={() => {
                    dismiss();
                    c.run();
                  }}
                >
                  <Text className={c.id === commands[0].id ? 'palette-label palette-label-on' : 'palette-label'}>
                    {c.label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <View className={commands.length === 0 ? 'palette-empty' : 'palette-empty link-hidden'}>
              No command matches.
            </View>
          </>
        ) : null}
      </Popup>

      <Popup
        manual
        open={(toasts as any).get().toasts.length > 0}
        raise={(toasts as any).get().toasts.at(-1)?.id ?? 0}
        className="toaster"
        role={region.role}
        aria-live={region['aria-live']}
      >
        {(toasts as any).get().toasts.map((t) => (
          <View key={t.id} className="toast">
            <View className={t.tone === 'bad' ? 'toast-dot toast-dot-bad' : 'toast-dot'} />
            <View className="row-main">
              <View className="toast-title">{t.title}</View>
              <View className="row-sub">{t.body ?? ''}</View>
            </View>
          </View>
        ))}
      </Popup>
    </>
  );
}
