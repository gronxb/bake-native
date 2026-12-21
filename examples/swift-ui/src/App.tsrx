import { useState } from 'octane';
import {
  Host, TabView, Tab, NavigationStack, ToolbarItem, Form, Section, VStack, HStack, Spacer, Text, Label, Image,
  Button, Toggle, Slider, Picker, TextField, ProgressView, Menu, Divider, BottomSheet, Group, GlassEffectContainer,
  navigationTitle, buttonStyle, glassEffect, padding, font, foregroundStyle, tag, pickerStyle, presentationDetents,
  presentationDragIndicator, frame, controlSize, tint, toolbarBackground, environment, background, ScrollView, BakeView,
} from '@bake-native/octane/ui/swift-ui';

// The whole screen is SwiftUI: a TabView (system tab bar), a NavigationStack per tab (system
// navigation bar), a Form with native controls and a bottom sheet with detents. State lives here.
export function App() @{
  const [tab, setTab] = useState('home');
  const [sheet, setSheet] = useState(false);
  const [wifi, setWifi] = useState(true);
  const [volume, setVolume] = useState(0.6);
  const [theme, setTheme] = useState('system');
  const [name, setName] = useState('');
  const [count, setCount] = useState(0);

  <Host style={{ height: '100vh' }}>
    <TabView selection={tab} onSelectionChange={setTab}>
      <Tab value="home" title="Home" systemImage="house.fill">
        <NavigationStack>
          <Form modifiers={[navigationTitle('BakeNative')]}>
            <Section title="Liquid Glass">
              <GlassEffectContainer spacing={12}>
                <HStack spacing={12}>
                  <Button label="Glass" systemImage="sparkles" onPress={() => setCount(count + 1)} modifiers={[buttonStyle('glass')]} />
                  <Button label="Prominent" onPress={() => setSheet(true)} modifiers={[buttonStyle('glassProminent')]} />
                </HStack>
              </GlassEffectContainer>
              <Text>{'Tapped ' + count + ' times'}</Text>
            </Section>
            <Section title="Controls" footer="Every control here is SwiftUI's own.">
              <Toggle label="Wi-Fi" isOn={wifi} onIsOnChange={setWifi} />
              <Slider value={volume} onValueChange={setVolume} />
              <Picker label="Theme" selection={theme} onSelectionChange={setTheme} modifiers={[pickerStyle('segmented')]}>
                <Text modifiers={[tag('light')]}>Light</Text>
                <Text modifiers={[tag('dark')]}>Dark</Text>
                <Text modifiers={[tag('system')]}>System</Text>
              </Picker>
              <TextField placeholder="Your name" text={name} onTextChange={setName} />
              <ProgressView value={volume} />
            </Section>
            <Section title="Actions">
              <Button label="Open sheet" systemImage="square.and.arrow.up" onPress={() => setSheet(true)} />
              <Menu label="More" systemImage="ellipsis">
                <Button label="Reset" onPress={() => setCount(0)} />
                <Button label="Delete" role="destructive" onPress={() => setCount(0)} />
              </Menu>
            </Section>
          </Form>
        </NavigationStack>
      </Tab>
      <Tab value="stats" title="Stats" systemImage="chart.line.uptrend.xyaxis">
        <NavigationStack modifiers={[environment('colorScheme', 'dark')]}>
          <ScrollView modifiers={[navigationTitle('Stats'), toolbarBackground('hidden'), background('#0b3d2e')]}>
            <VStack spacing={16} modifiers={[padding({ all: 20 }), frame({ maxWidth: 'infinity' })]}>
              <Image systemName="chart.line.uptrend.xyaxis" size={64} color="#34c759" />
              <Text modifiers={[font({ textStyle: 'largeTitle' }), foregroundStyle('white')]}>{'+' + Math.round(volume * 100) + '%'}</Text>
              <Text modifiers={[foregroundStyle('#a7f3d0')]}>{name ? 'Hello, ' + name : 'Set your name on Home'}</Text>
            </VStack>
          </ScrollView>
        </NavigationStack>
      </Tab>
      <Tab value="settings" title="Settings" systemImage="gearshape.fill" badge={wifi ? undefined : '!'}>
        <NavigationStack>
          <Form modifiers={[navigationTitle('Settings')]}>
            <Section>
              <Label title="Notifications" systemImage="bell.fill" />
              <Label title="Privacy" systemImage="person.fill" />
            </Section>
          </Form>
        </NavigationStack>
      </Tab>
    </TabView>
    <BottomSheet isPresented={sheet} onIsPresentedChange={setSheet}>
      <Group modifiers={[presentationDetents(['medium', 'large']), presentationDragIndicator('visible')]}>
        <VStack spacing={14} modifiers={[padding({ all: 24 })]}>
          <Text modifiers={[font({ textStyle: 'title2' }), font({ weight: 'bold' })]}>A native sheet</Text>
          <Text modifiers={[foregroundStyle('secondary')]}>Drag it between medium and large, or swipe it away.</Text>
          <BakeView class="css-card">
            <text class="css-title">CSS inside SwiftUI</text>
            <text class="css-sub">{'This card is page content (BakeView): tapped ' + count + ' times'}</text>
            <pressable class="css-btn" onPress={() => setCount(count + 1)}>Tap the CSS button</pressable>
          </BakeView>
          <TextField placeholder="Sheet name" text={name} onTextChange={setName} enterKeyHint="done" />
          <Button label="Done" onPress={() => setSheet(false)} modifiers={[buttonStyle('glassProminent'), controlSize('large')]} />
        </VStack>
      </Group>
    </BottomSheet>
  </Host>
}
