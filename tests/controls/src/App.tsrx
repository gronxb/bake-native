import { NativeChoice } from '../../host-views/NativeChoice.tsrx';
import { KeyboardAwareScrollView, Pressable, Switch, Text, TextInput, View } from '@bake-native/octane';
import { useState } from 'octane';
import { Picker, Slider } from '@bake-native/octane/ui';

// Native controls expose cancellable click and change separately. On the web
// Pressable owns activation and publishes the next value unless the handler vetoes it.
function Choice(props) @{
  const activate = () => {
    const next = props.role === 'radio' || !props.checked;
    if (props.onActivate(next) !== false) props.onValueChange?.(next);
  };
  @if (import.meta.env.BAKE_TARGET === 'web') {
    <Pressable class="choice" accessibilityRole={props.role} accessibilityLabel={props.label}
      testID={props.testID} accessibilityState={{ checked: props.checked }} onPress={activate}>
      <Text>{props.checked ? '● ' + props.label : '○ ' + props.label}</Text>
    </Pressable>
  } @else {
    <NativeChoice {...props} />
  }
}

export function App() @{
  const [checked, setChecked] = useState(false);
  const [ordered, setOrdered] = useState(false);
  const [count, setCount] = useState(0);
  const [nat, setNat] = useState(true);
  const [off, setOff] = useState(false);
  const [long, setLong] = useState(false);
  const [paint, setPaint] = useState(false);
  const [theme, setTheme] = useState('system');
  const [pickerEnabled, setPickerEnabled] = useState(true);
  const [pickerMounted, setPickerMounted] = useState(true);
  const [optionsPrepended, setOptionsPrepended] = useState(false);
  const [tickTimers, setTickTimers, getTickTimers] = useState(0);
  const [tickRafs, setTickRafs, getTickRafs] = useState(0);
  const [tickAnimEnded, setTickAnimEnded] = useState(false);
  const [tickAnimRunning, setTickAnimRunning] = useState(false);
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
  const startMenuActivityProbe = () => {
    setTickTimers(0);
    setTickRafs(0);
    setTickAnimEnded(false);
    setTickAnimRunning(false);
    setTimeout(() => {
      let active = true;
      const stopAt = Date.now() + 2500;
      const interval = setInterval(() => {
        const next = getTickTimers() + 1;
        setTickTimers(next);
        if (next === 2) setTickAnimRunning(true);
        if (Date.now() >= stopAt) {
          active = false;
          clearInterval(interval);
        }
      }, 40);
      const step = () => {
        if (!active) return;
        setTickRafs(getTickRafs() + 1);
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }, 250);
  };

  <KeyboardAwareScrollView style={{ height: '100dvh' }} contentContainerClass="page" bottomOffset={16}>
    <View class="row">
      <Pressable class="t" onPress={() => setNat(!nat)} accessibilityLabel="toggle native"><Text>toggle native</Text></Pressable>
      <Pressable class="t" onPress={() => setOff(!off)} accessibilityLabel="toggle disabled"><Text>toggle disabled</Text></Pressable>
      <Pressable class="t" onPress={() => setLong(!long)} accessibilityLabel="toggle title"><Text>toggle title</Text></Pressable>
      <Pressable class="t" onPress={() => setPaint(!paint)} accessibilityLabel="toggle paint"><Text>toggle paint</Text></Pressable>
    </View>
    <View class="row">
      <Pressable class="native" onPress={() => setCount(count + 1)}><Text>{'Clicked ' + count}</Text></Pressable>
      <Pressable class={nat ? 'native' : ''} onPress={() => setCount(count + 1)} accessibilityLabel="Maybe native"><Text>Maybe native</Text></Pressable>
      <Pressable class="native" disabled={off} onPress={() => setCount(count + 100)}><Text>{long ? 'A much longer native title' : 'Short'}</Text></Pressable>
      <Pressable class={paint ? 'native painted' : 'native'} onPress={() => setCount(count + 1)} accessibilityLabel="Paint me"><Text>Paint me</Text></Pressable>
      <Pressable class="native iconic" onPress={() => setCount(count + 1)}><Text class="icon">+ Icon</Text></Pressable>
      <Pressable disabled={off} onPress={() => setCount(count + 1000)} accessibilityLabel="Drawn, maybe disabled"><Text>Drawn, maybe disabled</Text></Pressable>
    </View>
    <View class="row">
      <TextInput class="native" placeholder="Native field" accessibilityLabel="Native field" testID="native-field" />
      <TextInput class="native" returnKeyType="search" editable={!off} placeholder="Search" accessibilityLabel="Search" testID="search" />
      <TextInput placeholder="Drawn field" accessibilityLabel="Drawn field" testID="drawn-field" />
      <Switch testID="native-switch" accessibilityLabel="Native switch" value={checked} onValueChange={setChecked} />
      <TextInput multiline={true} class="native" placeholder="Multi-line" accessibilityLabel="Multi-line" testID="multi-line" />
    </View>
    <View class="row">
      @if (pickerMounted) {
        <Picker accessibilityLabel="Color theme" selectedValue={theme} onValueChange={setTheme} enabled={pickerEnabled}>
          @if (optionsPrepended) {
            <Picker.Item label="Auto" value="auto" />
          }
          <Picker.Item label="System" value="system" />
          <Picker.Item label="Dark mode" value="dark" />
        </Picker>
      }
      <Pressable class="t" onPress={() => setPickerEnabled(!pickerEnabled)}><Text>{pickerEnabled ? 'Disable theme picker' : 'Enable theme picker'}</Text></Pressable>
      <Text>{'Theme setting: ' + theme}</Text>
    </View>
    <View class="row">
      <Choice testID="click-check" role="checkbox" label="Click only checkbox" checked={cbClicks % 2 === 1} onActivate={() => setCbClicks(getCbClicks() + 1)} />
      <Text>{'Checkbox clicks: ' + cbClicks}</Text>
      <Choice testID="click-radio" role="radio" label="Click only radio" checked={radioClicks > 0} onActivate={() => setRadioClicks(getRadioClicks() + 1)} />
      <Text>{'Radio clicks: ' + radioClicks}</Text>
    </View>
    <View class="row">
      <Choice testID="ordered" role="checkbox" label="Ordered checkbox" checked={ordered}
        onActivate={(next) => appendOrder('click:' + next)}
        onValueChange={(next) => { setOrdered(next); appendOrder('change:' + next); }} />
      <Text>{'Order: ' + (orderLog || 'none')}</Text>
    </View>
    <View class="row">
      <Choice testID="prevented" role="checkbox" label="Prevented checkbox" checked={false}
        onActivate={() => { appendPrevented('click'); return false; }}
        onValueChange={() => appendPrevented('change')} />
      <Text>{'Prevented: ' + (preventedLog || 'none')}</Text>
    </View>
    <View class="neg-z-block">
      <View class="row">
        <Text>{'Behind range: ' + behindRangeVal}</Text>
        <Text>{'Front cover clicks: ' + frontCoverClicks}</Text>
      </View>
      <View class="neg-z-stage">
        <View class="neg-z-front">
          <View class="neg-z-card"><Text>Front cover card</Text></View>
          <Pressable
            class="t" accessibilityLabel="Front cover button"
            onPress={() => setFrontCoverClicks(getFrontCoverClicks() + 1)}
          >
            <Text>Front cover button</Text>
          </Pressable>
        </View>
        <View class="neg-z-range" accessibilityLabel="Behind range slider">
          <Slider testID="behind-range" min={0} max={100} value={behindRangeVal} onValueChange={setBehindRangeVal} />
        </View>
      </View>
    </View>
    <View class="row">
      <Pressable class="t" onPress={startMenuActivityProbe}><Text>Arm menu timers</Text></Pressable>
      <Pressable class="t" onPress={() => setTimeout(() => setOptionsPrepended(true), 250)}><Text>Arm prepend option</Text></Pressable>
      <Pressable class="t" onPress={() => setTimeout(() => setPickerMounted(false), 250)}><Text>Arm unmount picker</Text></Pressable>
      <Text testID="menu-activity">{'Menu activity: t=' + tickTimers + ' r=' + tickRafs + ' a=' + (tickAnimEnded ? 1 : 0)}</Text>
      <Text>{'Prepended: ' + (optionsPrepended ? 'yes' : 'no')}</Text>
      <View
        class={tickAnimRunning ? 'picker-anim-box picker-anim-run' : 'picker-anim-box'}
        onAnimationEnd={() => setTickAnimEnded(true)}
      />
    </View>
    <View class="row">
      <Switch testID="disabled-switch" accessibilityLabel="Disabled switch" value={true} disabled />
      <View class="disabled-slider">
        <Slider testID="disabled-slider" min={0} max={100} value={40} disabled />
      </View>
    </View>
    <View class="same-fields">
      <TextInput class="same-field" value="MMMM" testID="value-enabled" accessibilityLabel="Enabled value" />
      <TextInput class="same-field" value="MMMM" editable={false} testID="value-disabled" accessibilityLabel="Disabled value" />
      <TextInput class="same-field" placeholder="MMMM" testID="placeholder-enabled" accessibilityLabel="Enabled placeholder" />
      <TextInput class="same-field" placeholder="MMMM" editable={false} testID="placeholder-disabled" accessibilityLabel="Disabled placeholder" />
    </View>
    <Text>End of the controls</Text>
  </KeyboardAwareScrollView>
}
