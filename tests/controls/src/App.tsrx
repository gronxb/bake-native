import { CUSTOM_TYPE } from '@bake-native/core/host';
import { Pressable, Switch, Text, TextInput, View } from '@bake-native/octane';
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
    <bake-custom customTypeId={props.role === 'radio' ? CUSTOM_TYPE.Radio : CUSTOM_TYPE.Checkbox}
      role={props.role} aria-label={props.label} data-testid={props.testID}
      checked={props.checked} onClick={(event) => {
        if (props.onActivate(event.target.checked) === false) event.preventDefault();
      }}
      onChange={props.onValueChange ? (event) => props.onValueChange(event.target.checked) : undefined}
    />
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

  <View class="page">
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
      <Picker accessibilityLabel="Color theme" selectedValue={theme} onValueChange={setTheme} enabled={pickerEnabled}>
        <Picker.Item label="System" value="system" />
        <Picker.Item label="Dark mode" value="dark" />
      </Picker>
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
  </View>
}
