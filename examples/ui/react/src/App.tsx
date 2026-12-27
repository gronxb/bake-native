import {
  KeyboardAvoidingView,
  KeyboardAwareScrollView,
  Slider as CoreSlider,
  Text as CoreText,
  View,
} from '@bake-native/react';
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
import { MenuRows } from './MenuRows';
import '../../src/styles.css';

// The React version of examples/ui (src/App.tsrx), on the same stylesheet: one source for every
// target, written against @bake-native/react/ui only. State lives here: each control shows the
// value it is given and reports a change through its callback.
const DEFAULT_TAB = 'controls';

function SheetBody({ children }: { children: React.ReactNode }) {
  if (import.meta.env.BAKE_TARGET === 'ios') {
    return <Column spacing={12}>{children}</Column>;
  }
  return <KeyboardAvoidingView style={{ gap: 12 }}>{children}</KeyboardAvoidingView>;
}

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
  const [openedWith, setOpenedWith] = useState(name);
  const [notes, setNotes] = useState('');
  const [presses, setPresses] = useState(0);
  const [contextAction, setContextAction] = useState('idle');
  const [showMenuRows, setShowMenuRows] = useState(false);
  const [showSliderDemo, setShowSliderDemo] = useState(false);
  const [iconsOnly, setIconsOnly] = useState(false);
  const [controlsOff, setControlsOff] = useState(false);
  const [sliderWide, setSliderWide] = useState(true);
  const [widthSlider, setWidthSlider] = useState(50);
  const closeSheet = async () => {
    if (name !== openedWith && !(await confirm('Discard your changes?'))) return;
    setName(openedWith);
    setSheet(false);
  };

  return (
    <KeyboardAwareScrollView style={{ height: '100dvh' }} bottomOffset={16}>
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
            <Button
              label="Edit name"
              onPress={() => {
                setOpenedWith(name);
                setSheet(true);
              }}
            />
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
          <BottomSheet
            isPresented={sheet}
            onIsPresentedChange={setSheet}
            preventDismiss={name !== openedWith}
            accessibilityLabel="Edit name"
          >
            <SheetBody>
              <Text>Display name</Text>
              <TextInput
                value={name}
                accessibilityLabel="Display name"
                onChangeText={setName}
                enterKeyHint="done"
                onSubmitEditing={() => setSheet(false)}
              />
              <Button label="Done" onPress={() => setSheet(false)} />
              <Button label="Close" variant="text" onPress={closeSheet} />
            </SheetBody>
          </BottomSheet>
        </Host>
      ) : showMenuRows ? (
        <MenuRows />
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
              <Column spacing={8} style={{ width: 240 }} testID="eta-column">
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
          <View
            style={{
              paddingHorizontal: 16,
              paddingBottom: 16,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <Button
              testID="open-slider-width-demo"
              label={showSliderDemo ? 'Hide slider width test' : 'Slider width test'}
              onPress={() => setShowSliderDemo(!showSliderDemo)}
            />
            {showSliderDemo ? (
              <>
                <View
                  testID="slider-padded-row"
                  style={{
                    width: sliderWide ? 320 : 200,
                    padding: 16,
                    display: 'flex',
                    flexDirection: 'row',
                    alignItems: 'center',
                  }}
                >
                  <CoreSlider
                    testID="width-slider"
                    accessibilityLabel="Width slider"
                    value={widthSlider}
                    min={0}
                    max={100}
                    step={5}
                    style={{ width: '100%' }}
                    onValueChange={setWidthSlider}
                  />
                </View>
                <CoreText testID="width-slider-value">{'Slider value: ' + Math.round(widthSlider) + '%'}</CoreText>
                <Button
                  testID="toggle-slider-width"
                  label={sliderWide ? 'Narrow row' : 'Wide row'}
                  onPress={() => setSliderWide(!sliderWide)}
                />
                <Host hidden={sliderWide} testID="narrow-host">
                  <Text>Narrow: host</Text>
                </Host>
                <Column hidden={sliderWide} testID="narrow-column">
                  <Text>Narrow: column</Text>
                </Column>
                <Row hidden={sliderWide} testID="narrow-row">
                  <Text>Narrow: row</Text>
                </Row>
                <Text hidden={sliderWide} numberOfLines={2} testID="narrow-text">
                  Narrow: text
                </Text>
              </>
            ) : null}
            <Button label={iconsOnly ? 'Tabs with names' : 'Tabs as icons'} onPress={() => setIconsOnly(!iconsOnly)} />
            <Button
              label={controlsOff ? 'Turn Controls on' : 'Turn Controls off'}
              onPress={() => setControlsOff(!controlsOff)}
            />
          </View>
          {import.meta.env.BAKE_TARGET === 'ios' ? (
            <SwiftHost matchContents={{ vertical: true }}>
              <VStack alignment="leading" spacing={12} modifiers={[padding({ all: 16 })]}>
                <ContextMenu>
                  <ContextMenu.Trigger>
                    <BakeView
                      style={{
                        padding: '14px 16px',
                        backgroundColor: '#ffffff',
                        borderRadius: 14,
                        border: '1px solid #d1d1d6',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                      }}
                    >
                      <View style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <View
                          style={{
                            width: 24,
                            height: 24,
                            borderRadius: 12,
                            backgroundColor: '#007aff',
                            display: 'flex',
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <CoreText style={{ color: '#ffffff', fontSize: 12, fontWeight: 700 }}>B</CoreText>
                        </View>
                        <CoreText style={{ fontSize: 16, fontWeight: 700, color: '#111827' }}>
                          Hold for preview
                        </CoreText>
                      </View>
                      <CoreText style={{ fontSize: 13, color: '#6e6e73' }}>
                        HTML/CSS card inside SwiftUI ContextMenu
                      </CoreText>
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
                        width: 320,
                        padding: '18px',
                        backgroundColor: '#ffffff',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10,
                      }}
                    >
                      <View
                        style={{
                          display: 'flex',
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                        }}
                      >
                        <CoreText style={{ fontSize: 18, fontWeight: 700, color: '#111827' }}>
                          Expanded post preview
                        </CoreText>
                        <CoreText
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            color: '#007aff',
                            backgroundColor: '#e8f2ff',
                            paddingVertical: 3,
                            paddingHorizontal: 8,
                            borderRadius: 999,
                          }}
                        >
                          HTML
                        </CoreText>
                      </View>
                      <CoreText style={{ margin: 0, fontSize: 14, lineHeight: 20, color: '#374151' }}>
                        Full HTML and CSS content laid out by Rust Taffy and rendered inside SwiftUI
                        ContextMenu.Preview.
                      </CoreText>
                    </BakeView>
                  </ContextMenu.Preview>
                </ContextMenu>
                <SwiftText>{'Context menu: ' + contextAction}</SwiftText>
              </VStack>
            </SwiftHost>
          ) : null}
          {/* Last on the page, so that nothing above it moves. */}
          {import.meta.env.BAKE_TARGET === 'ios' ? (
            <Button label="Rows with a menu" variant="text" onPress={() => setShowMenuRows(true)} />
          ) : null}
        </>
      )}
      <TabBar
        tabs={[
          { id: 'controls', title: 'Controls', icon: 'settings', disabled: controlsOff },
          { id: 'about', title: 'About', icon: 'star', badge: notify ? 1 : undefined },
        ]}
        labeled={!iconsOnly}
        selected={tab}
        onSelect={(id) => setTab(id)}
      />
    </KeyboardAwareScrollView>
  );
}
