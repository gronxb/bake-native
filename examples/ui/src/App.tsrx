import { KeyboardAvoidingView, KeyboardAwareScrollView, Slider as CoreSlider, Text as CoreText, View } from '@bake-native/octane';
import { useState } from 'octane';
import { Host, BottomSheet, Column, Row, Spacer, Text, Button, Switch, Checkbox, Slider, Picker, TextInput, Header, TabBar } from '@bake-native/octane/ui';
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
} from '@bake-native/octane/ui/swift-ui';
import { MenuRows } from './MenuRows.tsrx';

// One source for every target, written against @bake-native/octane/ui only (the Universal components,
// after @expo/ui). State lives here: each control shows the value it is given and reports a
// change through its callback. Web, macOS and Windows draw the same CSS; the header is the platform's
// navigation bar where there is one, the tab bar a CSS bar on web, macOS and Windows.
const DEFAULT_TAB = 'controls';

function SheetBody(props) @{
  @if (import.meta.env.BAKE_TARGET === 'ios') {
    <Column spacing={12}>{props.children}</Column>
  } @else {
    <KeyboardAvoidingView style={{ gap: 12 }}>{props.children}</KeyboardAvoidingView>
  }
}

export function App() @{
  const [tab, setTab] = useState(DEFAULT_TAB);
  const [notify, setNotify] = useState(true);
  const [sync, setSync] = useState(false);
  const [remember, setRemember] = useState(true);
  const [volume, setVolume] = useState(0.4);
  const [theme, setTheme] = useState('system');
  const [size, setSize] = useState(2);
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

  <KeyboardAwareScrollView style={{ height: '100dvh' }} bottomOffset={16}>
    <Header title={tab === 'controls' ? 'Controls' : 'About'} />
    @if (tab === 'controls') {
      <Host style={{ padding: '16px' }}>
        <Column spacing={16}>
          <Text textStyle={{ fontSize: 22, fontWeight: 'bold', lineHeight: 28 }}>Settings</Text>
          <Text numberOfLines={1} style={{ maxWidth: '300px' }}>One line of text that is far too long to fit, so it ends in an ellipsis</Text>
          <Row spacing={8} alignment="center">
            <Button label="Save" onPress={() => setPresses(presses + 1)} />
            <Button label="Share" variant="outlined" onPress={() => setPresses(presses + 1)} />
            <Button label="Later" variant="text" onPress={() => setPresses(presses + 1)} />
          </Row>
          <Text textStyle={{ color: '#6e6e73' }}>{'Pressed ' + presses + ' times'}</Text>
          <Button label="Edit name" onPress={() => { setOpenedWith(name); setSheet(true); }} />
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
        <BottomSheet isPresented={sheet} onIsPresentedChange={setSheet} preventDismiss={name !== openedWith} accessibilityLabel="Edit name">
          <SheetBody>
            <Text>Display name</Text>
            <TextInput value={name} accessibilityLabel="Display name" onChangeText={setName} enterKeyHint="done" onSubmitEditing={() => setSheet(false)} />
            <Button label="Done" onPress={() => setSheet(false)} />
            <Button label="Close" variant="text" onPress={closeSheet} />
          </SheetBody>
        </BottomSheet>
      </Host>
    } @else if (showMenuRows) {
      <MenuRows />
    } @else {
      <>
        <Host style={{ padding: '16px' }}>
          <Column spacing={8} alignment="center">
            <Text textStyle={{ fontSize: 20, fontWeight: 'bold' }}>@bake-native/octane/ui</Text>
            <Text textStyle={{ textAlign: 'center' }}>{'Theme ' + theme + ', size ' + size + ', volume ' + Math.round(volume * 100) + '%'}</Text>
            {/* A one-line label in a narrow column ends in an ellipsis at the column's edge; a Row
                that aligns its children at the end puts min on the bottom of the large 12. */}
            <Column spacing={8} style={{ width: '240px' }} testID="eta-column">
              <Text testID="one-line-note" numberOfLines={1}>{'Leave the parcel at the front desk and ask the concierge to sign for it.'}</Text>
              <Row spacing={8} alignment="end">
                <Text testID="eta-value" textStyle={{ fontSize: 48, fontWeight: 'bold' }}>{'12'}</Text>
                <Text testID="eta-unit">{'min'}</Text>
              </Row>
            </Column>
          </Column>
        </Host>
        <View style={{ paddingLeft: '16px', paddingRight: '16px', paddingBottom: '16px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
          <Button
            testID="open-slider-width-demo"
            label={showSliderDemo ? 'Hide slider width test' : 'Slider width test'}
            onPress={() => setShowSliderDemo(!showSliderDemo)}
          />
          @if (showSliderDemo) {
            <>
              <View
                testID="slider-padded-row"
                style={{
                  width: sliderWide ? '320px' : '200px',
                  padding: '16px',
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
                <Text>{'Narrow: host'}</Text>
              </Host>
              <Column hidden={sliderWide} testID="narrow-column">
                <Text>{'Narrow: column'}</Text>
              </Column>
              <Row hidden={sliderWide} testID="narrow-row">
                <Text>{'Narrow: row'}</Text>
              </Row>
              <Text hidden={sliderWide} numberOfLines={2} testID="narrow-text">
                {'Narrow: text'}
              </Text>
            </>
          }
          <Button label={iconsOnly ? 'Tabs with names' : 'Tabs as icons'} onPress={() => setIconsOnly(!iconsOnly)} />
          <Button label={controlsOff ? 'Turn Controls on' : 'Turn Controls off'} onPress={() => setControlsOff(!controlsOff)} />
        </View>
        @if (import.meta.env.BAKE_TARGET === 'ios' || import.meta.env.BAKE_TARGET === 'web') {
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
                    <View style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '8px' }}>
                      <View style={{ width: '24px', height: '24px', borderRadius: '12px', backgroundColor: '#007aff', color: '#ffffff', fontSize: '12px', fontWeight: '700', display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>B</View>
                      <CoreText style={{ fontSize: '16px', fontWeight: '700', color: '#111827' }}>Hold for preview</CoreText>
                    </View>
                    <CoreText style={{ fontSize: '13px', color: '#6e6e73' }}>HTML/CSS card inside SwiftUI ContextMenu</CoreText>
                  </BakeView>
                </ContextMenu.Trigger>
                <ContextMenu.Items>
                  <SwiftButton label="Bookmark" systemImage="bookmark" onPress={() => setContextAction('Bookmarked')} />
                  <Divider />
                  <Menu label="More actions" systemImage="ellipsis.circle">
                    <SwiftButton label="Mute" systemImage="speaker.slash" role="destructive" onPress={() => setContextAction('Muted')} />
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
                    <View style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <CoreText style={{ fontSize: '18px', fontWeight: '700', color: '#111827' }}>Expanded post preview</CoreText>
                      <CoreText style={{ fontSize: '11px', fontWeight: '600', color: '#007aff', backgroundColor: '#e8f2ff', padding: '3px 8px', borderRadius: '999px' }}>HTML</CoreText>
                    </View>
                    <CoreText style={{ margin: '0', fontSize: '14px', lineHeight: '20px', color: '#374151' }}>Full HTML and CSS content laid out by Rust Taffy and rendered inside SwiftUI ContextMenu.Preview.</CoreText>
                  </BakeView>
                </ContextMenu.Preview>
              </ContextMenu>
              <SwiftText>{'Context menu: ' + contextAction}</SwiftText>
            </VStack>
          </SwiftHost>
        }
        {/* Last on the page, so that nothing above it moves. */}
        @if (import.meta.env.BAKE_TARGET === 'ios') {
          <Button label="Rows with a menu" variant="text" onPress={() => setShowMenuRows(true)} />
        }
      </>
    }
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
}
