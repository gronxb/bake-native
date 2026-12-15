import { useState } from 'react';
import {
  Host,
  BottomSheet,
  Column,
  Row,
  Spacer,
  Text,
  Button,
  Switch,
  Checkbox,
  Slider,
  Picker,
  TextInput,
  Header,
  TabBar,
} from '@bake-native/react/ui';
import {
  Host as SwiftHost,
  BakeView,
  ContextMenu,
  VStack,
  Text as SwiftText,
  Button as SwiftButton,
  Divider,
  Menu,
  padding,
} from '@bake-native/react/ui/swift-ui';
import '../../src/styles.css';

// The React version of examples/ui (src/App.tsrx), on the same stylesheet: one source for every
// target, written against @bake-native/react/ui only. State lives here: each control shows the
// value it is given and reports a change through its callback.
const DEFAULT_TAB = 'controls';

export default function App() {
  const [tab, setTab] = useState(DEFAULT_TAB);
  const [notify, setNotify] = useState(true);
  const [sync, setSync] = useState(false);
  const [remember, setRemember] = useState(true);
  const [volume, setVolume] = useState(0.4);
  const [theme, setTheme] = useState<string | number>('system');
  const [size, setSize] = useState<string | number>(2);
  const [name, setName] = useState('Ada');
  const [sheet, setSheet] = useState(false);
  const [notes, setNotes] = useState('');
  const [presses, setPresses] = useState(0);
  const [contextAction, setContextAction] = useState('idle');

  return (
    <>
      <Header title={tab === 'controls' ? 'Controls' : 'About'} />
      {tab === 'controls' ? (
        <Host style={{ padding: '16px' }}>
          <Column spacing={16}>
            <Text textStyle={{ fontSize: 22, fontWeight: 'bold', lineHeight: 28 }}>Settings</Text>
            <Text numberOfLines={1} style={{ maxWidth: '300px' }}>
              One line of text that is far too long to fit, so it ends in an ellipsis
            </Text>
            <Row spacing={8} alignment="center">
              <Button label="Save" onPress={() => setPresses(presses + 1)} />
              <Button label="Share" variant="outlined" onPress={() => setPresses(presses + 1)} />
              <Button label="Later" variant="text" onPress={() => setPresses(presses + 1)} />
            </Row>
            <Text textStyle={{ color: '#6e6e73' }}>{'Pressed ' + presses + ' times'}</Text>
            <Button label="Edit name" onPress={() => setSheet(true)} />
            <Switch label="Notifications" value={notify} onValueChange={setNotify} />
            <Switch label="Sync over cellular" value={sync} onValueChange={setSync} />
            <Checkbox label="Remember me" value={remember} onValueChange={setRemember} />
            <Row spacing={12} alignment="center">
              <Text>Volume</Text>
              <Slider value={volume} min={0} max={1} step={0.1} onValueChange={setVolume} />
              <Text>{Math.round(volume * 100) + '%'}</Text>
            </Row>
            <Row spacing={12} alignment="center">
              <Text>Theme</Text>
              <Picker selectedValue={theme} onValueChange={setTheme} accessibilityLabel="Theme">
                <Picker.Item label="System" value="system" />
                <Picker.Item label="Light" value="light" />
                <Picker.Item label="Dark" value="dark" />
              </Picker>
              <Picker selectedValue={size} onValueChange={setSize} appearance="wheel" accessibilityLabel="Size">
                <Picker.Item label="Small" value={1} />
                <Picker.Item label="Medium" value={2} />
                <Picker.Item label="Large" value={3} />
              </Picker>
            </Row>
            <TextInput value={name} placeholder="Name" onChangeText={setName} autoCapitalize="words" />
            <TextInput value={notes} placeholder="Notes" multiline rows={3} onChangeText={setNotes} />
            <Row spacing={8} alignment="center">
              <Button label="Disabled" disabled />
              <Spacer size={24} />
              <Text>{'Hello, ' + (name || 'nobody')}</Text>
            </Row>
          </Column>
          <BottomSheet isPresented={sheet} onIsPresentedChange={setSheet} accessibilityLabel="Edit name">
            <Column spacing={12}>
              <Text>Display name</Text>
              <TextInput
                value={name}
                accessibilityLabel="Display name"
                onChangeText={setName}
                enterKeyHint="done"
                onSubmitEditing={() => setSheet(false)}
              />
              <Button label="Done" onPress={() => setSheet(false)} />
            </Column>
          </BottomSheet>
        </Host>
      ) : (
        <>
          <Host style={{ padding: '16px' }}>
            <Column spacing={8} alignment="center">
              <Text textStyle={{ fontSize: 20, fontWeight: 'bold' }}>@bake-native/react/ui</Text>
              <Text textStyle={{ textAlign: 'center' }}>
                {'Theme ' + theme + ', size ' + size + ', volume ' + Math.round(volume * 100) + '%'}
              </Text>
              {/* A one-line label in a narrow column ends in an ellipsis at the column's edge; a Row
                  that aligns its children at the end puts min on the bottom of the large 12. */}
              <Column spacing={8} style={{ width: '240px' }} testID="eta-column">
                <Text testID="one-line-note" numberOfLines={1}>
                  Leave the parcel at the front desk and ask the concierge to sign for it.
                </Text>
                <Row spacing={8} alignment="end">
                  <Text testID="eta-value" textStyle={{ fontSize: 48, fontWeight: 'bold' }}>
                    12
                  </Text>
                  <Text testID="eta-unit">min</Text>
                </Row>
              </Column>
            </Column>
          </Host>
          {import.meta.env.BAKE_TARGET === 'ios' ? (
            <SwiftHost matchContents={{ vertical: true }}>
              <VStack alignment="leading" spacing={12} modifiers={[padding({ all: 16 })]}>
                <ContextMenu>
                  <ContextMenu.Trigger>
                    <BakeView
                      style={{
                        padding: '14px 16px',
                        backgroundColor: '#ffffff',
                        borderRadius: '14px',
                        border: '1px solid #d1d1d6',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '4px',
                      }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '8px' }}>
                        <div
                          style={{
                            width: '24px',
                            height: '24px',
                            borderRadius: '12px',
                            backgroundColor: '#007aff',
                            color: '#ffffff',
                            fontSize: '12px',
                            fontWeight: 700,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          B
                        </div>
                        <span style={{ fontSize: '16px', fontWeight: 700, color: '#111827' }}>Hold for preview</span>
                      </div>
                      <span style={{ fontSize: '13px', color: '#6e6e73' }}>
                        HTML/CSS card inside SwiftUI ContextMenu
                      </span>
                    </BakeView>
                  </ContextMenu.Trigger>
                  <ContextMenu.Items>
                    <SwiftButton
                      label="Bookmark"
                      systemImage="bookmark"
                      onPress={() => setContextAction('Bookmarked')}
                    />
                    <Divider />
                    <Menu label="More actions" systemImage="ellipsis.circle">
                      <SwiftButton
                        label="Mute"
                        systemImage="speaker.slash"
                        role="destructive"
                        onPress={() => setContextAction('Muted')}
                      />
                    </Menu>
                  </ContextMenu.Items>
                  <ContextMenu.Preview>
                    <BakeView
                      style={{
                        width: '320px',
                        padding: '18px',
                        backgroundColor: '#ffffff',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '10px',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                        }}
                      >
                        <span style={{ fontSize: '18px', fontWeight: 700, color: '#111827' }}>
                          Expanded post preview
                        </span>
                        <span
                          style={{
                            fontSize: '11px',
                            fontWeight: 600,
                            color: '#007aff',
                            backgroundColor: '#e8f2ff',
                            padding: '3px 8px',
                            borderRadius: '999px',
                          }}
                        >
                          HTML
                        </span>
                      </div>
                      <p style={{ margin: 0, fontSize: '14px', lineHeight: '20px', color: '#374151' }}>
                        Full HTML and CSS content laid out by Rust Taffy and rendered inside SwiftUI
                        ContextMenu.Preview.
                      </p>
                    </BakeView>
                  </ContextMenu.Preview>
                </ContextMenu>
                <SwiftText>{'Context menu: ' + contextAction}</SwiftText>
              </VStack>
            </SwiftHost>
          ) : null}
        </>
      )}
      <TabBar
        tabs={[
          { id: 'controls', title: 'Controls', icon: 'settings' },
          { id: 'about', title: 'About', icon: 'star', badge: notify ? 1 : undefined },
        ]}
        selected={tab}
        onSelect={(id) => setTab(id)}
      />
    </>
  );
}
